import { financeNotificationState, recordFinanceNotification } from './_state.js';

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

export default async function handler(request: any, response: any) {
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
