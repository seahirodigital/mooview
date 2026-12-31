import { timingSafeEqual } from 'node:crypto';
import type { Server } from 'node:http';
import { WebSocketServer } from 'ws';

import { notifyDiscordText } from './discordNotifier';
import { matchDisclosurePriorityFilters } from './disclosureClassification';
import {
  claimNextMlxSummaryJob,
  completeMlxSummaryJob,
  enqueueDisclosureSummaryJobs,
  failMlxSummaryJob,
  getDisclosure,
  listDisclosureReplicaRecords,
  getMlxSummaryQueueCounts,
  readDisclosureSettings,
  requeueDispatchedMlxSummaryJobs,
  type MlxSummaryJob,
} from './disclosureStore';
import type { DisclosureMlxPrompt, DisclosureSourceGroup } from '../disclosureTypes';

interface WorkerConnection {
  send: (data: string) => void;
  close: () => void;
  ready: boolean;
}

interface MlxWorkerStatus {
  configured: boolean;
  connected: boolean;
  connectedAt: string | null;
  lastError: string | null;
  queuedJobs: number;
  activeJobs: number;
}

interface PromptWaiter {
  resolve: (value: DisclosureMlxPrompt) => void;
  reject: (error: Error) => void;
  timeout: ReturnType<typeof setTimeout>;
}

let worker: WorkerConnection | null = null;
let connectedAt: string | null = null;
let lastError: string | null = null;
let dispatching = false;
const prompts = new Map<DisclosureSourceGroup, DisclosureMlxPrompt>();
const promptWaiters = new Map<string, PromptWaiter>();

function workerToken(): string {
  return process.env.MOOVIEW_MLX_WORKER_TOKEN?.trim() || '';
}

function absoluteUrl(relativePath: string): string | null {
  const base = process.env.MOOVIEW_PUBLIC_URL?.trim();
  if (!base) return null;
  try {
    return new URL(relativePath, base.endsWith('/') ? base : `${base}/`).toString();
  } catch {
    return null;
  }
}

function safeSend(payload: Record<string, unknown>): boolean {
  if (!worker?.ready) return false;
  try {
    worker.send(JSON.stringify(payload));
    return true;
  } catch (error) {
    lastError = error instanceof Error ? error.message : 'MLXワーカーへの送信に失敗しました。';
    return false;
  }
}

function parseSource(value: unknown): DisclosureSourceGroup | null {
  return value === 'edinet' || value === 'tdnet' ? value : null;
}

function parsePrompt(value: unknown): DisclosureMlxPrompt | null {
  if (!value || typeof value !== 'object') return null;
  const source = parseSource((value as { source?: unknown }).source);
  const text = (value as { text?: unknown }).text;
  const path = (value as { path?: unknown }).path;
  if (!source || typeof text !== 'string' || typeof path !== 'string') return null;
  return {
    source,
    text,
    path,
    updatedAt: typeof (value as { updatedAt?: unknown }).updatedAt === 'string'
      ? (value as { updatedAt: string }).updatedAt
      : null,
  };
}

function jobPayload(job: MlxSummaryJob): Record<string, unknown> | null {
  const disclosure = getDisclosure(job.disclosureId);
  const pdfUrl = absoluteUrl(`/api/disclosures/${job.disclosureId}/pdf`);
  if (!disclosure || !pdfUrl) {
    failMlxSummaryJob(job.id, !disclosure
      ? '要約対象の開示情報が見つかりません。'
      : 'MOOVIEW_PUBLIC_URLが未設定のため、Mac miniからPDFを取得できません。');
    return null;
  }
  return {
    type: 'summary.run',
    job: {
      id: job.id,
      disclosureId: disclosure.id,
      source: disclosure.source,
      companyName: disclosure.companyName,
      secCode: disclosure.secCode,
      title: disclosure.title,
      publishedAt: disclosure.publishedAt,
      tag: disclosure.tag,
      pdfUrl,
      summaryUrl: absoluteUrl(`/api/disclosures/${disclosure.id}/summary.md`),
    },
  };
}

function sendReplicaRecords(ids?: number[]): void {
  const records = listDisclosureReplicaRecords(ids);
  for (let offset = 0; offset < records.length; offset += 250) {
    if (!safeSend({ type: 'replica.upsert', records: records.slice(offset, offset + 250) })) break;
  }
}

export function synchronizeDisclosureReplica(ids: number[]): void {
  if (ids.length === 0 || !worker?.ready) return;
  sendReplicaRecords(ids);
}

async function notifyCompletedMlxSummary(disclosureId: number, text: string): Promise<void> {
  const settings = readDisclosureSettings();
  if (!settings.summaryNotificationsEnabled) return;
  const disclosure = getDisclosure(disclosureId);
  if (!disclosure) return;
  const summaryUrl = absoluteUrl(`/api/disclosures/${disclosureId}/summary.md`);
  await notifyDiscordText([
    '📝 **企業開示DB MLX要約**',
    disclosure ? `企業: ${disclosure.companyName}${disclosure.secCode ? `（${disclosure.secCode}）` : ''}` : '',
    disclosure ? `タイトル: ${disclosure.title}` : '',
    summaryUrl ? `要約URL: ${summaryUrl}` : '',
    '',
    text,
  ].filter(Boolean).join('\n'));
}

/**
 * 新着開示のうち、管理画面でONになっている重要分類に一致するPDFだけを
 * MLXキューへ追加する。Discord送信可否とは独立しているため、手動要約は
 * この判定を通さない。
 */
export function enqueuePriorityMlxSummaryJobs(ids: number[]): number {
  const settings = readDisclosureSettings();
  const eligibleIds = ids.filter((id) => {
    const disclosure = getDisclosure(id);
    return Boolean(
      disclosure
      && disclosure.pdfAvailable
      && disclosure.tag !== 'NOISE'
      && matchDisclosurePriorityFilters(disclosure.title, settings.priorityFilters).length > 0,
    );
  });
  if (eligibleIds.length === 0) return 0;

  const queued = enqueueDisclosureSummaryJobs(eligibleIds, 'mlx');
  dispatchMlxSummaryJobs();
  return queued.filter((item) => 'id' in item).length;
}

export function dispatchMlxSummaryJobs(): void {
  if (dispatching || !worker?.ready) return;
  dispatching = true;
  try {
    const job = claimNextMlxSummaryJob();
    if (!job) return;
    const payload = jobPayload(job);
    if (!payload || !safeSend(payload)) {
      if (payload) failMlxSummaryJob(job.id, lastError || 'MLXワーカーにジョブを渡せませんでした。');
      return;
    }
  } catch (error) {
    lastError = error instanceof Error ? error.message : 'MLX要約ジョブの送信に失敗しました。';
  } finally {
    dispatching = false;
  }
}

export function getMlxWorkerStatus(): MlxWorkerStatus {
  return {
    configured: Boolean(workerToken()),
    connected: Boolean(worker?.ready),
    connectedAt,
    lastError,
    ...getMlxSummaryQueueCounts(),
  };
}

export function getMlxPrompt(source: DisclosureSourceGroup): DisclosureMlxPrompt | null {
  return prompts.get(source) || null;
}

export function saveMlxPrompt(source: DisclosureSourceGroup, text: string): Promise<DisclosureMlxPrompt> {
  const normalized = text.trim();
  if (!worker?.ready) return Promise.reject(new Error('Mac miniのMLXワーカーが未接続です。'));
  if (!normalized || normalized.length > 30_000) {
    return Promise.reject(new Error('MLX要約プロンプトは1～30,000文字で入力してください。'));
  }
  const requestId = `${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
  return new Promise<DisclosureMlxPrompt>((resolve, reject) => {
    const timeout = setTimeout(() => {
      promptWaiters.delete(requestId);
      reject(new Error('Mac miniのMLXワーカーからプロンプト保存の応答がありません。'));
    }, 10_000);
    promptWaiters.set(requestId, { resolve, reject, timeout });
    if (!safeSend({ type: 'prompt.save', requestId, source, text: normalized })) {
      clearTimeout(timeout);
      promptWaiters.delete(requestId);
      reject(new Error(lastError || 'MLXワーカーへプロンプトを送信できませんでした。'));
    }
  });
}

function handleWorkerMessage(raw: unknown): void {
  let payload: Record<string, unknown>;
  try {
    payload = JSON.parse(String(raw)) as Record<string, unknown>;
  } catch {
    lastError = 'MLXワーカーから不正なメッセージを受信しました。';
    return;
  }
  if (payload.type === 'worker.ready') {
    if (worker) worker.ready = true;
    connectedAt = new Date().toISOString();
    lastError = null;
    const workerPrompts = Array.isArray(payload.prompts) ? payload.prompts : [];
    for (const candidate of workerPrompts) {
      const prompt = parsePrompt(candidate);
      if (prompt) prompts.set(prompt.source, prompt);
    }
    sendReplicaRecords();
    dispatchMlxSummaryJobs();
    return;
  }
  if (payload.type === 'prompt.state') {
    const prompt = parsePrompt(payload.prompt);
    if (!prompt) return;
    prompts.set(prompt.source, prompt);
    const requestId = typeof payload.requestId === 'string' ? payload.requestId : '';
    const waiter = promptWaiters.get(requestId);
    if (waiter) {
      clearTimeout(waiter.timeout);
      promptWaiters.delete(requestId);
      waiter.resolve(prompt);
    }
    return;
  }
  if (payload.type === 'job.completed') {
    const jobId = Number(payload.jobId);
    const text = typeof payload.text === 'string' ? payload.text : '';
    const model = typeof payload.model === 'string' ? payload.model : 'Gemma 4 26B MLX';
    const markdownPath = typeof payload.markdownPath === 'string' ? payload.markdownPath : '';
    try {
      const job = completeMlxSummaryJob(jobId, text, model, markdownPath);
      void notifyCompletedMlxSummary(job.disclosureId, text).catch((error) => {
        lastError = error instanceof Error ? error.message : 'MLX要約のDiscord通知に失敗しました。';
      });
    } catch (error) {
      lastError = error instanceof Error ? error.message : 'MLX要約結果を保存できませんでした。';
    }
    dispatchMlxSummaryJobs();
    return;
  }
  if (payload.type === 'job.failed') {
    const jobId = Number(payload.jobId);
    const message = typeof payload.error === 'string' ? payload.error : 'Mac miniのMLX要約に失敗しました。';
    if (Number.isInteger(jobId) && jobId > 0) failMlxSummaryJob(jobId, message);
    lastError = message;
    dispatchMlxSummaryJobs();
  }
}

function tokenMatches(value: string | undefined): boolean {
  const expected = workerToken();
  if (!expected || !value) return false;
  const actualBuffer = Buffer.from(value);
  const expectedBuffer = Buffer.from(expected);
  return actualBuffer.length === expectedBuffer.length && timingSafeEqual(actualBuffer, expectedBuffer);
}

export function attachMlxWorkerWebSocket(server: Server): void {
  const websocketServer = new WebSocketServer({ noServer: true });
  server.on('upgrade', (request, socket, head) => {
    const requestUrl = new URL(request.url || '/', 'http://localhost');
    if (requestUrl.pathname !== '/api/disclosures/mlx-worker') return;
    const authorization = request.headers.authorization || '';
    const token = authorization.startsWith('Bearer ') ? authorization.slice(7).trim() : '';
    if (!tokenMatches(token)) {
      socket.write('HTTP/1.1 401 Unauthorized\r\nConnection: close\r\n\r\n');
      socket.destroy();
      return;
    }
    websocketServer.handleUpgrade(request, socket, head, (connection) => {
      websocketServer.emit('connection', connection);
    });
  });
  websocketServer.on('connection', (connection) => {
    if (worker) {
      requeueDispatchedMlxSummaryJobs();
      worker.close();
    }
    const current: WorkerConnection = { send: (data) => connection.send(data), close: () => connection.close(), ready: false };
    worker = current;
    connection.on('message', (raw) => {
      if (worker === current) handleWorkerMessage(raw);
    });
    connection.on('error', (error) => { lastError = error.message; });
    connection.on('close', () => {
      if (worker !== current) {
        // 新しい接続へ切り替わった後のcloseでは、現行ワーカーを巻き戻さない。
        return;
      }
      worker = null;
      connectedAt = null;
      requeueDispatchedMlxSummaryJobs();
    });
  });
}
