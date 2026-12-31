import { handleGeminiChartAnalysis } from '../../server/geminiHandler.js';

export default async function handler(request: any, response: any) {
  const origin = request.headers.origin;
  if (origin) {
    try { if (new URL(origin).host !== request.headers.host) return response.status(403).json({ error: '許可されていないオリジンです。' }); }
    catch { return response.status(403).json({ error: '許可されていないオリジンです。' }); }
  }
  if (request.method !== 'POST') return response.status(405).json({ error: 'POSTメソッドを使用してください。' });
  return handleGeminiChartAnalysis(request, response);
}
