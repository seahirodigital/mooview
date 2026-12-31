type Action = 'status' | 'quote' | 'quotes' | 'kline' | 'search';
type Request = { method?: string; body?: Record<string, any> };
type Response = { status: (code: number) => Response; json: (value: unknown) => unknown; setHeader: (key: string, value: string) => void };

const intervals: Record<string, { interval: string; range: string }> = {
  '1m': { interval: '1m', range: '5d' }, '3m': { interval: '1m', range: '5d' },
  '5m': { interval: '5m', range: '5d' }, '10m': { interval: '5m', range: '1mo' },
  '30m': { interval: '30m', range: '1mo' }, '1h': { interval: '60m', range: '3mo' },
  '4h': { interval: '60m', range: '3mo' }, '1d': { interval: '1d', range: '5y' },
  '1w': { interval: '1wk', range: '10y' }, '1mo': { interval: '1mo', range: 'max' },
};
const memory = new Map<string, { expires: number; data: any }>();
const symbols: Record<string, string> = { 'JP..N225': '^N225', 'JP..TOPIX': '^TOPX', 'US..DJI': '^DJI', 'US..SPX': '^GSPC', 'US..IXIC': '^IXIC' };

export function yahooSymbol(raw: string): string {
  const symbol = String(raw || '').trim().toUpperCase();
  if (symbols[symbol]) return symbols[symbol];
  if (symbol.startsWith('JP.')) return symbol.slice(3) + '.T';
  if (symbol.startsWith('US.')) return symbol.slice(3);
  if (symbol.startsWith('HK.')) return symbol.slice(3).replace(/^0+(?=\d)/, '').padStart(4, '0') + '.HK';
  return symbol;
}

async function fetchJson(url: string, ttl: number): Promise<any> {
  const cached = memory.get(url);
  if (cached && cached.expires > Date.now()) return cached.data;
  const response = await fetch(url, { headers: { 'User-Agent': 'Mozilla/5.0', Accept: 'application/json' }, signal: AbortSignal.timeout(12000) });
  if (!response.ok) throw new Error(`Yahoo Finance HTTP ${response.status}`);
  const data = await response.json();
  if (memory.size > 500) memory.delete(memory.keys().next().value!);
  memory.set(url, { data, expires: Date.now() + ttl });
  return data;
}

async function chart(symbol: string, timeframe: string, shortRange = false) {
  const mapped = yahooSymbol(symbol);
  if (!mapped || mapped.length > 40 || !/^[A-Z0-9.^=+_-]+$/.test(mapped)) throw new Error('銘柄コードが正しくありません。');
  const spec = intervals[timeframe];
  if (!spec) throw new Error('未対応の時間足です。');
  const url = `https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(mapped)}?${new URLSearchParams({ interval: spec.interval, range: shortRange ? '5d' : spec.range })}`;
  const body = await fetchJson(url, timeframe === '1d' ? 120000 : 30000);
  const result = body.chart?.result?.[0];
  if (!result) throw new Error(body.chart?.error?.description || '相場データが見つかりません。');
  return result;
}

async function quote(symbol: string) {
  const result = await chart(symbol, '1d', true);
  const meta = result.meta || {};
  const closes = (result.indicators?.quote?.[0]?.close || []).filter((value: unknown) => typeof value === 'number' && Number.isFinite(value));
  const price = Number(meta.regularMarketPrice || closes.at(-1));
  const previousClose = Number(meta.regularMarketPreviousClose || closes.at(-2) || 0);
  if (!(price > 0)) throw new Error(`${symbol}の価格を取得できません。`);
  return { success: true, symbol, name: meta.longName || meta.shortName || symbol, price, previousClose,
    changePct: previousClose > 0 ? (price / previousClose - 1) * 100 : 0,
    open: Number(meta.regularMarketOpen || 0), high: Number(meta.regularMarketDayHigh || 0),
    low: Number(meta.regularMarketDayLow || 0), volume: Number(meta.regularMarketVolume || 0), source: 'yahoo-chart' };
}

async function kline(symbol: string, timeframe: string, count: number) {
  const result = await chart(symbol, timeframe);
  const q = result.indicators?.quote?.[0] || {};
  const timezone = result.meta?.exchangeTimezoneName || 'UTC';
  const format = new Intl.DateTimeFormat('en-CA', { timeZone: timezone, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23' });
  const rawCandles = (result.timestamp || []).flatMap((time: number, i: number) => {
    const close = q.close?.[i];
    if (typeof close !== 'number' || !Number.isFinite(close)) return [];
    const parts = Object.fromEntries(format.formatToParts(new Date(time * 1000)).map((part) => [part.type, part.value]));
    return [{ time, timeStr: `${parts.year}-${parts.month}-${parts.day} ${parts.hour}:${parts.minute}:${parts.second}`, open: q.open?.[i] ?? close, high: q.high?.[i] ?? close, low: q.low?.[i] ?? close, close, volume: q.volume?.[i] ?? 0 }];
  });
  const bucketMinutes = timeframe === '3m' ? 3 : timeframe === '10m' ? 10 : timeframe === '4h' ? 240 : 0;
  const aggregated: typeof rawCandles = [];
  let previousBucket = '';
  for (const candle of rawCandles) {
    const [day, clock] = candle.timeStr.split(' ');
    const [hour, minute] = clock.split(':').map(Number);
    const bucket = bucketMinutes ? `${day}:${Math.floor((hour * 60 + minute) / bucketMinutes)}` : String(candle.time);
    if (bucketMinutes && bucket === previousBucket) {
      const last = aggregated[aggregated.length - 1];
      last.high = Math.max(last.high, candle.high); last.low = Math.min(last.low, candle.low);
      last.close = candle.close; last.volume += candle.volume;
    } else aggregated.push({ ...candle });
    previousBucket = bucket;
  }
  const candles = aggregated.slice(-Math.max(1, Math.min(1000, count)));
  if (!candles.length) throw new Error('チャートの履歴がありません。');
  return { success: true, symbol, timeframe, requestedTimeframe: timeframe, effectiveTimeframe: bucketMinutes ? timeframe : intervals[timeframe].interval, source: 'yahoo-chart', candles };
}

async function search(query: string, limit: number) {
  if (!query || query.length > 100) throw new Error('銘柄名を入力してください。');
  const lookup = /^(JP|US|HK)\./i.test(query) ? yahooSymbol(query) : query;
  const url = `https://query1.finance.yahoo.com/v1/finance/search?${new URLSearchParams({ q: lookup, quotesCount: String(Math.max(1, Math.min(limit, 20))), newsCount: '0' })}`;
  const data = await fetchJson(url, 300000);
  const candidates = (data.quotes || []).filter((item: any) => typeof item.symbol === 'string').map((item: any) => {
    const yahoo = item.symbol as string;
    const jp = yahoo.endsWith('.T'); const hk = yahoo.endsWith('.HK');
    const code = jp ? yahoo.slice(0, -2) : hk ? yahoo.slice(0, -3) : yahoo;
    const market = jp ? 'JP' : hk ? 'HK' : 'US';
    return { symbol: `${market}.${code}`, code, name: item.shortname || item.longname || code, nameEn: item.longname || item.shortname || code, market, category: item.quoteType || '' };
  });
  return { success: true, query, candidates };
}

export async function handleYahooMarket(action: Action, request: Request, response: Response) {
  response.setHeader('Cache-Control', 'no-store');
  if (request.method !== 'POST') return response.status(405).json({ success: false, error: 'POSTメソッドを使用してください。' });
  const body = request.body || {};
  try {
    if (action === 'status') {
      await chart('US.SPY', '1d', true);
      return response.status(200).json({ success: true, connected: true, source: 'Yahoo Finance' });
    }
    if (action === 'search') return response.status(200).json(await search(String(body.query || '').trim(), Number(body.limit) || 8));
    if (action === 'quote') return response.status(200).json(await quote(String(body.symbol || '').trim()));
    if (action === 'kline') return response.status(200).json(await kline(String(body.symbol || '').trim(), String(body.timeframe || '5m'), Number(body.reqNum) || 200));
    if (!Array.isArray(body.symbols) || body.symbols.length > 400) return response.status(400).json({ success: false, error: '銘柄一覧を確認してください。' });
    const input: string[] = [...new Set<string>(body.symbols.map((symbol: unknown) => String(symbol).trim()).filter(Boolean))];
    const quotes: Record<string, unknown> = {};
    for (let i = 0; i < input.length; i += 8) {
      await Promise.all(input.slice(i, i + 8).map(async (symbol) => {
        try { quotes[symbol] = await quote(symbol); }
        catch (error) { quotes[symbol] = { success: false, symbol, error: error instanceof Error ? error.message : '取得に失敗しました。' }; }
      }));
    }
    return response.status(200).json({ success: true, quotes });
  } catch (error) {
    return response.status(502).json({ success: false, error: error instanceof Error ? error.message : 'Yahoo Financeから取得できません。' });
  }
}
