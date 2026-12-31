import { fetchYahooFinanceQuote } from '../../server/yahooFinanceClient.js';

export default async function handler(request: any, response: any) {
  response.setHeader('Cache-Control', 'no-store');
  if (request.method !== 'POST') return response.status(405).json({ success: false, error: 'POSTメソッドを使用してください。' });
  try {
    return response.status(200).json({ success: true, ...await fetchYahooFinanceQuote(request.body?.symbol || request.body?.ticker) });
  } catch (error) {
    return response.status(502).json({ success: false, error: error instanceof Error ? error.message : '相場を取得できません。' });
  }
}
