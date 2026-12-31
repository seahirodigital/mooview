import { createHash } from 'crypto';
import {
  readFinanceSimulationSheet,
  writeFinanceSimulationSheet,
} from '../../server/financeSimulationSheets.js';
import {
  getCachedFinanceSnapshot,
  setCachedFinanceSnapshot,
} from './_state.js';

// 同期先の既定スプレッドシート（貯蓄シミュレーション6_mooview同期）。
// 変更する場合はVercelの環境変数 FINANCE_SPREADSHEET_ID で上書きする。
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

export default async function handler(request: any, response: any) {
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
