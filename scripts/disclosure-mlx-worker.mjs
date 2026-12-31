#!/usr/bin/env node

import { spawn } from 'node:child_process';
import { DatabaseSync } from 'node:sqlite';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import WebSocket from 'ws';

const serverBaseUrl = String(process.env.MOOVIEW_MLX_WORKER_SERVER_URL || '').replace(/\/$/, '');
const workerToken = String(process.env.MOOVIEW_MLX_WORKER_TOKEN || '').trim();
const mlxBaseUrl = String(process.env.MOOVIEW_MLX_BASE_URL || 'http://127.0.0.1:8001').replace(/\/$/, '');
const mlxModel = String(process.env.MOOVIEW_MLX_MODEL || 'mlx-community/gemma-4-26B-A4B-it-qat-4bit').trim();
const pdfPythonPath = String(process.env.MOOVIEW_MLX_PDF_PYTHON || 'python3').trim();
const dataDirectory = path.resolve(
  String(process.env.MOOVIEW_MLX_WORKER_DATA_DIR || path.join(os.homedir(), 'Library', 'Application Support', 'MooView')),
);
const promptsDirectory = path.join(dataDirectory, 'prompts');
const pdfDirectory = path.join(dataDirectory, 'disclosure-pdfs');
const markdownDirectory = path.join(dataDirectory, 'disclosure-summaries');

const defaultPrompt = `あなたは日本株の企業開示を読むアナリストです。
PDFから抽出された本文だけを根拠に、投資家が短時間で判断できる日本語Markdown要約を作成してください。

次の順で記載してください。
## 結論
## 重要な数値・変更点
## 株主・株価への想定影響
## 今後確認すべき点

事実と推測を明確に分け、資料にない数値を作らないでください。`;

function promptPath(source) {
  // EDINETの正本は要求された単一Markdownファイルに置き、TDNETだけは用途別の補助ファイルにする。
  return source === 'tdnet'
    ? path.join(promptsDirectory, 'disclosure-mlx-tdnet-prompt.md')
    : path.join(promptsDirectory, 'disclosure-mlx-prompt.md');
}

function localDatabase() {
  const database = new DatabaseSync(path.join(dataDirectory, 'disclosure-mlx-worker.sqlite'));
  database.exec(`
    PRAGMA journal_mode = WAL;
    CREATE TABLE IF NOT EXISTS disclosure_replica (
      disclosure_id INTEGER PRIMARY KEY,
      source TEXT NOT NULL,
      company_name TEXT NOT NULL,
      sec_code TEXT,
      title TEXT NOT NULL,
      published_at TEXT NOT NULL,
      tag TEXT NOT NULL,
      pdf_path TEXT,
      updated_at TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS summary_runs (
      job_id INTEGER PRIMARY KEY,
      disclosure_id INTEGER NOT NULL,
      status TEXT NOT NULL,
      markdown_path TEXT,
      error_text TEXT,
      updated_at TEXT NOT NULL
    );
  `);
  return database;
}

async function ensureDirectories() {
  await Promise.all([promptsDirectory, pdfDirectory, markdownDirectory].map((directory) => (
    fs.mkdir(directory, { recursive: true, mode: 0o750 })
  )));
}

async function readPrompt(source) {
  const target = promptPath(source);
  try {
    const text = (await fs.readFile(target, 'utf8')).trim();
    if (text) return { source, text, path: target, updatedAt: (await fs.stat(target)).mtime.toISOString() };
  } catch (error) {
    if (error?.code !== 'ENOENT') throw error;
  }
  await fs.writeFile(target, `${defaultPrompt}\n`, { encoding: 'utf8', mode: 0o640 });
  return { source, text: defaultPrompt, path: target, updatedAt: (await fs.stat(target)).mtime.toISOString() };
}

async function writePrompt(source, text) {
  const normalized = String(text || '').trim();
  if (!normalized || normalized.length > 30_000) throw new Error('MLX要約プロンプトは1～30,000文字で入力してください。');
  const target = promptPath(source);
  const temporary = `${target}.${process.pid}.${Date.now()}.tmp`;
  await fs.writeFile(temporary, `${normalized}\n`, { encoding: 'utf8', mode: 0o640 });
  await fs.rename(temporary, target);
  return readPrompt(source);
}

function run(command, argumentsList) {
  return new Promise((resolve, reject) => {
    const child = spawn(command, argumentsList, { stdio: ['ignore', 'pipe', 'pipe'] });
    let stderr = '';
    child.stderr.on('data', (chunk) => { stderr += String(chunk); });
    child.once('error', reject);
    child.once('close', (code) => {
      if (code === 0) resolve();
      else reject(new Error(`${command}に失敗しました（終了コード ${code}）。${stderr.trim().slice(0, 500)}`));
    });
  });
}

function runCapture(command, argumentsList) {
  return new Promise((resolve, reject) => {
    const child = spawn(command, argumentsList, { stdio: ['ignore', 'pipe', 'pipe'] });
    let stdout = '';
    let stderr = '';
    child.stdout.on('data', (chunk) => { stdout += String(chunk); });
    child.stderr.on('data', (chunk) => { stderr += String(chunk); });
    child.once('error', reject);
    child.once('close', (code) => {
      if (code === 0) resolve(stdout);
      else reject(new Error(`${command}に失敗しました（終了コード ${code}）。${stderr.trim().slice(0, 500)}`));
    });
  });
}

async function downloadPdf(url, jobId) {
  const response = await fetch(url, { headers: { Accept: 'application/pdf' } });
  if (!response.ok) throw new Error(`OCIからPDFを取得できません（HTTP ${response.status}）。`);
  const bytes = Buffer.from(await response.arrayBuffer());
  if (bytes.length === 0 || bytes.length > 50 * 1024 * 1024) throw new Error('PDFサイズが0または50MB超です。');
  const target = path.join(pdfDirectory, `${jobId}.pdf`);
  await fs.writeFile(target, bytes, { mode: 0o640 });
  return target;
}

async function extractPdfText(pdfPath, jobId) {
  const textPath = path.join(pdfDirectory, `${jobId}.txt`);
  let text = '';
  try {
    await run('pdftotext', ['-layout', '-enc', 'UTF-8', pdfPath, textPath]);
    text = await fs.readFile(textPath, 'utf8');
  } catch (error) {
    try {
      text = await runCapture(pdfPythonPath, [
        '-c',
        'import sys; from pypdf import PdfReader; print("\\n".join((page.extract_text() or "") for page in PdfReader(sys.argv[1]).pages))',
        pdfPath,
      ]);
    } catch (fallbackError) {
      throw new Error(`PDFのテキスト抽出に失敗しました。pdftotextまたはpypdfを利用できるPythonが必要です。${fallbackError.message || error.message}`);
    }
  }
  const normalized = text.replace(/\u0000/g, '').trim();
  if (normalized.length < 80) throw new Error('PDF本文を十分に抽出できませんでした。画像PDFは現時点では要約対象外です。');
  return normalized.slice(0, 45_000);
}

async function requestMlx(prompt, document) {
  const response = await fetch(`${mlxBaseUrl}/v1/chat/completions`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      model: mlxModel,
      temperature: 0.2,
      max_tokens: 3_500,
      messages: [
        { role: 'system', content: prompt },
        { role: 'user', content: document },
      ],
    }),
  });
  const payload = await response.json().catch(() => null);
  if (!response.ok) throw new Error(`MLXサーバーが要約を返しません（HTTP ${response.status}）。`);
  const content = payload?.choices?.[0]?.message?.content;
  if (typeof content !== 'string' || !content.trim()) throw new Error('MLXサーバーから空の要約が返りました。');
  return content.trim();
}

function safeSegment(value) {
  return String(value || '').replace(/[^0-9A-Za-z_-]/g, '_').slice(0, 80) || 'disclosure';
}

async function saveMarkdown(job, summary) {
  const date = new Date(job.publishedAt);
  const year = Number.isNaN(date.getTime()) ? 'unknown' : String(date.getUTCFullYear());
  const month = Number.isNaN(date.getTime()) ? 'unknown' : String(date.getUTCMonth() + 1).padStart(2, '0');
  const directory = path.join(markdownDirectory, year, month);
  await fs.mkdir(directory, { recursive: true, mode: 0o750 });
  const target = path.join(directory, `${job.disclosureId}-${safeSegment(job.secCode || job.companyName)}.md`);
  const content = [
    `# ${job.companyName}${job.secCode ? `（${job.secCode}）` : ''}`,
    '',
    `- 開示日時: ${job.publishedAt}`,
    `- タイトル: ${job.title}`,
    `- タグ: ${job.tag}`,
    `- 要約モデル: ${mlxModel}`,
    '',
    summary,
    '',
  ].join('\n');
  await fs.writeFile(target, content, { encoding: 'utf8', mode: 0o640 });
  return target;
}

function persistReplica(database, job, pdfPath) {
  const now = new Date().toISOString();
  database.prepare(`
    INSERT INTO disclosure_replica (disclosure_id, source, company_name, sec_code, title, published_at, tag, pdf_path, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(disclosure_id) DO UPDATE SET
      source = excluded.source, company_name = excluded.company_name, sec_code = excluded.sec_code,
      title = excluded.title, published_at = excluded.published_at, tag = excluded.tag,
      pdf_path = COALESCE(excluded.pdf_path, disclosure_replica.pdf_path), updated_at = excluded.updated_at
  `).run(job.disclosureId, job.source, job.companyName, job.secCode, job.title, job.publishedAt, job.tag, pdfPath, now);
  database.prepare(`
    INSERT INTO summary_runs (job_id, disclosure_id, status, updated_at) VALUES (?, ?, 'running', ?)
    ON CONFLICT(job_id) DO UPDATE SET status = 'running', error_text = NULL, updated_at = excluded.updated_at
  `).run(job.id, job.disclosureId, now);
}

function persistReplicaMetadata(database, records) {
  const statement = database.prepare(`
    INSERT INTO disclosure_replica (disclosure_id, source, company_name, sec_code, title, published_at, tag, pdf_path, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, NULL, ?)
    ON CONFLICT(disclosure_id) DO UPDATE SET
      source = excluded.source, company_name = excluded.company_name, sec_code = excluded.sec_code,
      title = excluded.title, published_at = excluded.published_at, tag = excluded.tag,
      updated_at = excluded.updated_at
  `);
  const now = new Date().toISOString();
  for (const record of records) {
    if (!record || !Number.isInteger(record.disclosureId) || record.disclosureId <= 0) continue;
    statement.run(record.disclosureId, record.source, record.companyName, record.secCode, record.title, record.publishedAt, record.tag, now);
  }
}

function persistRun(database, job, status, markdownPath = null, errorText = null) {
  database.prepare(`
    UPDATE summary_runs SET status = ?, markdown_path = ?, error_text = ?, updated_at = ? WHERE job_id = ?
  `).run(status, markdownPath, errorText, new Date().toISOString(), job.id);
}

async function executeJob(socket, database, job) {
  try {
    const pdfPath = await downloadPdf(job.pdfUrl, job.id);
    persistReplica(database, job, pdfPath);
    const [prompt, pdfText] = await Promise.all([readPrompt(job.source === 'tdnet' ? 'tdnet' : 'edinet'), extractPdfText(pdfPath, job.id)]);
    const document = [
      '--- 対象資料 ---',
      `企業名: ${job.companyName}`,
      `証券コード: ${job.secCode || '不明'}`,
      `開示日時: ${job.publishedAt}`,
      `タグ: ${job.tag}`,
      `タイトル: ${job.title}`,
      '',
      '--- PDF抽出本文 ---',
      pdfText,
    ].join('\n');
    const summary = await requestMlx(prompt.text, document);
    const markdownPath = await saveMarkdown(job, summary);
    persistRun(database, job, 'completed', markdownPath);
    socket.send(JSON.stringify({ type: 'job.completed', jobId: job.id, text: summary, model: mlxModel, markdownPath }));
  } catch (error) {
    const message = error instanceof Error ? error.message : 'MLX要約に失敗しました。';
    persistRun(database, job, 'failed', null, message);
    socket.send(JSON.stringify({ type: 'job.failed', jobId: job.id, error: message }));
  }
}

async function start() {
  if (!serverBaseUrl || !workerToken) {
    throw new Error('MOOVIEW_MLX_WORKER_SERVER_URLとMOOVIEW_MLX_WORKER_TOKENを設定してください。');
  }
  await ensureDirectories();
  const database = localDatabase();
  const websocketUrl = `${serverBaseUrl.replace(/^http:/, 'ws:').replace(/^https:/, 'wss:')}/api/disclosures/mlx-worker`;
  let reconnecting = false;
  const connect = () => {
    const socket = new WebSocket(websocketUrl, { headers: { Authorization: `Bearer ${workerToken}` } });
    socket.on('open', async () => {
      reconnecting = false;
      const prompts = await Promise.all([readPrompt('edinet'), readPrompt('tdnet')]);
      socket.send(JSON.stringify({ type: 'worker.ready', prompts }));
      console.log(`企業開示MLXワーカー接続済み: ${websocketUrl}`);
    });
    socket.on('message', async (raw) => {
      try {
        const payload = JSON.parse(String(raw));
        if (payload.type === 'replica.upsert' && Array.isArray(payload.records)) {
          persistReplicaMetadata(database, payload.records);
          return;
        }
        if (payload.type === 'summary.run' && payload.job) await executeJob(socket, database, payload.job);
        if (payload.type === 'prompt.save') {
          const source = payload.source === 'tdnet' ? 'tdnet' : 'edinet';
          const prompt = await writePrompt(source, payload.text);
          socket.send(JSON.stringify({ type: 'prompt.state', requestId: payload.requestId, prompt }));
        }
      } catch (error) {
        console.error('企業開示MLXワーカー処理エラー:', error instanceof Error ? error.message : error);
      }
    });
    socket.on('error', (error) => console.error('企業開示MLXワーカー接続エラー:', error.message));
    socket.on('close', () => {
      if (reconnecting) return;
      reconnecting = true;
      console.error('企業開示MLXワーカーが切断されました。5秒後に再接続します。');
      setTimeout(connect, 5_000).unref();
    });
  };
  connect();
}

start().catch((error) => {
  console.error(error instanceof Error ? error.message : error);
  process.exitCode = 1;
});
