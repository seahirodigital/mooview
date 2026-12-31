import app from '../../server/newsSectorApp.js';

// Hobbyプランの関数数上限対策で、旧 index.ts（/api/news-sector-flow）と
// [...path].ts（/api/news-sector-flow/...）をこの1関数に統合した。
// 素の /api/news-sector-flow は vercel.json の rewrite で
// /api/news-sector-flow/__root として届くので、Expressへ渡す前に戻す。
export default function handler(request: any, response: any) {
  if (typeof request.url === 'string') {
    request.url = request.url.replace(
      /^(\/api\/news-sector-flow)\/__root(?=\?|$)/,
      '$1',
    );
  }
  return app(request, response);
}
