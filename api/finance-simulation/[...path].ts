import { createHash } from 'crypto';
import {
  readFinanceSimulationSheet,
  writeFinanceSimulationSheet,
} from '../../server/financeSimulationSheets.js';

// Hobbyプランの関数数上限対策で、旧 sync.ts / notify.ts / _state.ts を
// この1関数に統合した。URLは従来どおり
// /api/finance-simulation/sync と /api/finance-simulation/notify。
// 共有キャッシュが同一関数内になるため、通知によるキャッシュ無効化も確実に効く。

// Vercel関数の同一インスタンス内だけで共有する軽量キャッシュ。
// 永続ストアはスプレッドシート（Apps Script）が正本で、ここはHobby枠の
// 関数・GAS呼び出し回数を減らすためだけに使う。インスタンスが変われば消えてよい。
interface CachedFinanceSnapshot {
  spreadsheetId: string;
  state: unknown;
  revision: string;
  updatedAt: string;
  cachedAt: number;
}

let cached: CachedFinanceSnapshot | null = null;
let lastNotifiedRevision = '';
let lastNotifiedAt = '';

function getCachedFinanceSnapshot(spreadsheetId: string, maxAgeMs: number): CachedFinanceSnapshot | null {
  if (!cached || cached.spreadsheetId !== spreadsheetId) return null;
  if (Date.now() - cached.cachedAt > maxAgeMs) return null;
  return cached;
}

function setCachedFinanceSnapshot(snapshot: Omit<CachedFinanceSnapshot, 'cachedAt'>): CachedFinanceSnapshot {
  cached = { ...snapshot, cachedAt: Date.now() };
  return cached;
}

function invalidateFinanceCache(): void {
  cached = null;
}

function recordFinanceNotification(revision: string): void {
  lastNotifiedRevision = revision;
  lastNotifiedAt = new Date().toISOString();
  // スプシ側が変わったので、次回GETは必ずGASから読み直す。
  invalidateFinanceCache();
}

function financeNotificationState(): { revision: string; notifiedAt: string } {
  return { revision: lastNotifiedRevision, notifiedAt: lastNotifiedAt };
}

const DEFAULT_SPREADSHEET_ID = '1UZMJo5BEIux1sQku5aMfDM2_DjYAlG1vHTfncVHc2n4';
// 表示中のポーリングが重なってもGASを叩き続けないための短いキャッシュ。
const READ_CACHE_MS = 15_000;

function resolveSpreadsheetId(explicit: unknown): string {
  const requested = String(explicit || '').trim();
  if (requested) return requested;
  return process.env.FINANCE_SPREADSHEET_ID?.trim() || DEFAULT_SPREADSHEET_ID;
}

function revisionOf(state: unknown): string {
  return createHash('sha256').update(JSON.stringify(state ?? {})).digest('hex').slice(0, 32);
}

function sameOrigin(request: any): boolean {
  const origin = request.headers?.origin;
  if (!origin) return true;
  try {
    return new URL(origin).host === request.headers.host;
  } catch {
    return false;
  }
}

async function syncHandler(request: any, response: any) {
  response.setHeader('Cache-Control', 'no-store, private');
  if (!sameOrigin(request)) {
    return response.status(403).json({ error: '許可されていないオリジンです。' });
  }
  try {
    if (request.method === 'GET') {
      const spreadsheetId = resolveSpreadsheetId(request.query?.spreadsheetId);
      const force = request.query?.force === '1';
      const cached = force ? null : getCachedFinanceSnapshot(spreadsheetId, READ_CACHE_MS);
      if (cached) {
        return response.status(200).json({
          ok: true,
          state: cached.state,
          revision: cached.revision,
          updatedAt: cached.updatedAt,
          spreadsheetId,
          message: 'クラウド元帳から最新データを読み込みました。',
        });
      }
      const result = await readFinanceSimulationSheet(spreadsheetId);
      const state = result?.state ?? {};
      const snapshot = setCachedFinanceSnapshot({
        spreadsheetId,
        state,
        revision: String(result?.revision || revisionOf(state)),
        updatedAt: String(result?.updatedAt || new Date().toISOString()),
      });
      return response.status(200).json({
        ok: true,
        state: snapshot.state,
        revision: snapshot.revision,
        updatedAt: snapshot.updatedAt,
        spreadsheetId,
        message: 'クラウド元帳から最新データを読み込みました。',
      });
    }
    if (request.method === 'PUT') {
      if (!request.body?.state || typeof request.body.state !== 'object') {
        return response.status(400).json({ error: '保存データを指定してください。' });
      }
      const spreadsheetId = resolveSpreadsheetId(request.body?.spreadsheetId);
      const result = await writeFinanceSimulationSheet(spreadsheetId, request.body.state);
      // GASが正規化後のstateを返す場合はそれを正とし、無ければ送信内容を使う。
      const state = result?.state ?? request.body.state;
      const snapshot = setCachedFinanceSnapshot({
        spreadsheetId,
        state,
        revision: String(result?.revision || revisionOf(state)),
        updatedAt: String(result?.updatedAt || new Date().toISOString()),
      });
      return response.status(200).json({
        ok: true,
        state: snapshot.state,
        revision: snapshot.revision,
        updatedAt: snapshot.updatedAt,
        spreadsheetId,
        message: 'クラウド元帳へ保存しました。',
      });
    }
    return response.status(405).json({ error: '対応していない操作です。' });
  } catch (error) {
    return response.status(502).json({
      error: error instanceof Error ? error.message : 'スプレッドシートとの同期に失敗しました。',
    });
  }
}


// Apps Script の onEdit から呼ばれるプッシュ通知の受け口。
// 永続ストアは持たず、revisionをインスタンス内に覚えてクライアントの
// 軽量ポーリング（GET）で拾わせる。通知が別インスタンスに当たって
// 消えても、クライアント側の定期フル再読込（5分）で必ず追いつく。
function authorized(request: any): boolean {
  const expected = process.env.FINANCE_NOTIFY_TOKEN?.trim()
    || process.env.FINANCE_SIMULATION_SYNC_TOKEN?.trim();
  if (!expected) return false;
  const provided = String(
    request.headers?.['x-finance-notify-token'] || request.body?.token || '',
  ).trim();
  return provided !== '' && provided === expected;
}

async function notifyHandler(request: any, response: any) {
  response.setHeader('Cache-Control', 'no-store, private');
  if (request.method === 'GET') {
    // クライアントのrevision確認用。GASは呼ばないので安い。
    return response.status(200).json({ ok: true, ...financeNotificationState() });
  }
  if (request.method !== 'POST') {
    return response.status(405).json({ error: '対応していない操作です。' });
  }
  if (!authorized(request)) {
    return response.status(403).json({ error: '通知トークンが一致しません。' });
  }
  const revision = String(request.body?.revision || new Date().toISOString());
  recordFinanceNotification(revision);
  return response.status(200).json({ ok: true, revision });
}

function resolveRoute(request: any): string {
  const param = request.query?.path;
  const segments = Array.isArray(param)
    ? param
    : typeof param === 'string' && param
      ? param.split('/')
      : [];
  let candidate = segments.filter(Boolean).join('/');
  if (!candidate && typeof request.url === 'string') {
    const pathname = request.url.split('?')[0];
    const marker = '/api/finance-simulation/';
    const index = pathname.indexOf(marker);
    if (index >= 0) candidate = pathname.slice(index + marker.length).replace(/\/+$/, '');
  }
  return candidate;
}

export default async function handler(request: any, response: any) {
  const route = resolveRoute(request);
  if (route === 'sync') return syncHandler(request, response);
  if (route === 'notify') return notifyHandler(request, response);
  response.setHeader('Cache-Control', 'no-store, private');
  return response.status(404).json({ error: '対応していない操作です。' });
}
