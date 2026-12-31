import { fetchYahooFinanceQuote } from '../../server/yahooFinanceClient.js';

// Hobby枠配慮: 同一銘柄の取得をインスタンス内キャッシュで間引く。
// 東証時間中（平日9:00-11:30 / 12:30-15:30 JST）は60秒、時間外は15分。
const quoteCache = new Map<string, { payload: unknown; expiresAt: number }>();

function tokyoMarketOpen(now = new Date()): boolean {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: 'Asia/Tokyo', weekday: 'short', hour: '2-digit', minute: '2-digit', hour12: false,
  }).formatToParts(now);
  const get = (type: string) => parts.find((part) => part.type === type)?.value || '';
  if (['Sat', 'Sun'].includes(get('weekday'))) return false;
  const minutes = Number(get('hour')) * 60 + Number(get('minute'));
  return (minutes >= 9 * 60 && minutes <= 11 * 60 + 30)
    || (minutes >= 12 * 60 + 30 && minutes <= 15 * 60 + 30);
}

export default async function handler(request: any, response: any) {
  if (request.method !== 'POST') {
    response.setHeader('Cache-Control', 'no-store');
    return response.status(405).json({ success: false, error: 'POSTメソッドを使用してください。' });
  }
  const symbol = String(request.body?.symbol || request.body?.ticker || '').trim().toUpperCase();
  const ttlMs = tokyoMarketOpen() ? 60_000 : 15 * 60_000;
  const cached = symbol ? quoteCache.get(symbol) : undefined;
  if (cached && cached.expiresAt > Date.now()) {
    response.setHeader('Cache-Control', `private, max-age=${Math.floor(ttlMs / 1000)}`);
    return response.status(200).json(cached.payload);
  }
  try {
    const payload = { success: true, ...await fetchYahooFinanceQuote(request.body?.symbol || request.body?.ticker) };
    if (symbol) quoteCache.set(symbol, { payload, expiresAt: Date.now() + ttlMs });
    response.setHeader('Cache-Control', `private, max-age=${Math.floor(ttlMs / 1000)}`);
    return response.status(200).json(payload);
  } catch (error) {
    response.setHeader('Cache-Control', 'no-store');
    return response.status(502).json({ success: false, error: error instanceof Error ? error.message : '相場を取得できません。' });
  }
}
