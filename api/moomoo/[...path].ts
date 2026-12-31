import { handleYahooMarket } from '../../server/yahooMarket.js';

// Hobbyプランの関数数上限対策で、旧 api/moomoo/{kline,quote,quotes,search,status}.ts
// の5関数をこの1関数に統合した。URLは従来どおり /api/moomoo/<action>。
const ACTIONS = ['kline', 'quote', 'quotes', 'search', 'status'] as const;
type Action = (typeof ACTIONS)[number];

function resolveAction(request: any): Action | null {
  const param = request.query?.path;
  const segments = Array.isArray(param)
    ? param
    : typeof param === 'string' && param
      ? param.split('/')
      : [];
  let candidate = segments.filter(Boolean).join('/');
  if (!candidate && typeof request.url === 'string') {
    // queryが渡らない環境向けにURLパスからも拾う。
    const pathname = request.url.split('?')[0];
    const marker = '/api/moomoo/';
    const index = pathname.indexOf(marker);
    if (index >= 0) candidate = pathname.slice(index + marker.length).replace(/\/+$/, '');
  }
  return (ACTIONS as readonly string[]).includes(candidate) ? (candidate as Action) : null;
}

export default async function handler(request: any, response: any) {
  const action = resolveAction(request);
  if (!action) {
    return response.status(404).json({ success: false, error: '対応していない操作です。' });
  }
  return handleYahooMarket(action, request, response);
}
