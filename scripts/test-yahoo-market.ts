import assert from 'node:assert/strict';
import { handleYahooMarket, yahooSymbol } from '../server/yahooMarket';

async function run() {
  assert.equal(yahooSymbol('JP.7203'), '7203.T');
  assert.equal(yahooSymbol('US.NVDA'), 'NVDA');
  assert.equal(yahooSymbol('HK.00700'), '0700.HK');
  const realFetch = globalThis.fetch;
  globalThis.fetch = async () => new Response(JSON.stringify({ chart: { result: [{
    meta: { regularMarketPrice: 120, exchangeTimezoneName: 'UTC' },
    timestamp: [0, 60, 120, 180, 240, 300],
    indicators: { quote: [{ open: [100,101,102,103,104,105], high: [102,103,104,105,106,107], low: [99,100,101,102,103,104], close: [101,102,103,104,105,120], volume: [1,2,3,4,5,6] }] },
  }] } }), { status: 200 });
  try {
    const call = async (action: 'quote' | 'kline', body: Record<string, unknown>) => {
      let result: any; let status = 0;
      const response = { setHeader() {}, status(code: number) { status = code; return this; }, json(value: unknown) { result = value; } };
      await handleYahooMarket(action, { method: 'POST', body }, response);
      assert.equal(status, 200);
      return result;
    };
    const quote = await call('quote', { symbol: 'US.TEST' });
    assert.equal(quote.previousClose, 105);
    assert.equal(quote.price, 120);
    const result = await call('kline', { symbol: 'US.TEST', timeframe: '3m' });
    assert.equal(result.candles.length, 2);
    assert.deepEqual({ open: result.candles[0].open, high: result.candles[0].high, low: result.candles[0].low, close: result.candles[0].close, volume: result.candles[0].volume }, { open: 100, high: 104, low: 99, close: 103, volume: 6 });
    console.log('相場コード変換・前日比・時間足集計の検証に成功しました。');
  } finally { globalThis.fetch = realFetch; }
}

void run();
