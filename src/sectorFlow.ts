import type { Candle } from './types';
import { combineExpressionCandles } from './symbolExpression.js';

export type Market = 'US' | 'JP';
export type NewsKind = '企業' | 'マクロ' | '企業IR';
export interface FlowNews {
  id: string; title: string; summary: string; publishedAt: string; url: string; kind: NewsKind;
}
export const initialNews: FlowNews = {
  id: 'coreweave-20261014', kind: '企業', publishedAt: '2026-10-14T16:12:00Z',
  title: 'CoreWeaveショック｜AIインフラの資金調達懸念',
  summary: '米国の追加利上げ観測を受け、借入依存度の高いAIインフラ企業が下落。ReutersはCoreWeaveなどの信用リスクを織り込む動きを米国取引時間中に報じた。',
  url: 'https://www.marketscreener.com/news/ai-infrastructure-firms-slump-as-us-rate-hike-bets-rise-ce785dd2de80fe20',
};
export const nvidiaNews: FlowNews = {
  id: 'nvidia-ceo-20261112', kind: '企業IR', publishedAt: '2026-11-12T13:53:00Z',
  title: 'NVIDIA、ジェンスン・フアンCEOの辞任を発表',
  summary: '11月12日、NVIDIAはフアン氏が社長・CEO・取締役を辞任し、CFOのコレット・クレス氏が暫定CEOを兼任すると発表。Reutersが米国の取引開始前に報じた。',
  url: 'https://www.investing.com/news/stock-market-news/nvidia-ceo-jensen-huang-resigns-in-blow-to-ai-boom-5021980',
};
export const sectors: Record<Market, Record<string, string>> = {
  US: { SOXX: '半導体', HACK: 'サイバーセキュリティ', XLK: '情報技術', XLF: '金融', XLU: '公益', XLI: '資本財', XLE: 'エネルギー', XLY: '一般消費財', XLP: '生活必需品', XLV: 'ヘルスケア', XLRE: '不動産', XLB: '素材', XLC: '通信サービス' },
  JP: { '2644': '半導体関連', '1615': '銀行業', '1617': '食品', '1618': 'エネルギー資源', '1619': '建設・資材', '1620': '素材・化学', '1621': '医薬品', '1622': '自動車・輸送機', '1623': '鉄鋼・非鉄', '1624': '機械', '1625': '電機・精密', '1626': '情報通信・サービスその他', '1627': '電力・ガス', '1628': '運輸・物流', '1629': '商社・卸売', '1630': '小売', '1632': '金融（除く銀行）', '1633': '不動産' },
};
export const benchmark = { US: 'SPY', JP: '1306' };
export const macroNames = { SPY: 'S&P 500 · SPY', QQQ: 'NASDAQ 100 · QQQ', '^N225': '日経平均', '1306': 'TOPIX · 1306' };
export const horizons = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10] as const;
export function shiftDate(date: string, days: number) {
  return new Date(Date.parse(date) + days * 86400000).toISOString().slice(0, 10);
}
export function marketStart(instant: string, market: Market) {
  const parts = new Intl.DateTimeFormat('en-CA', { timeZone: market === 'US' ? 'America/New_York' : 'Asia/Tokyo', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).formatToParts(new Date(instant));
  const values = Object.fromEntries(parts.map(p => [p.type, p.value]));
  const date = [values.year, values.month, values.day].join('-');
  return values.hour + values.minute >= (market === 'US' ? '1600' : '1530') ? shiftDate(date, 1) : date;
}
export function tradingDate(candle: Candle) { return candle.timeStr.slice(0, 10); }
export function percentChange(latest: number, base: number) {
  const denominator = Math.abs(base) > 0.0000001 ? Math.abs(base) : 1;
  return ((latest - base) / denominator) * 100;
}
export interface FlowRow {
  symbol: string; name: string; prices: Candle[]; ratios: Candle[];
  relative: (number | null)[]; absolute: (number | null)[];
}
export function measureMarket(market: Market, series: Record<string, Candle[]>, anchor: string) {
  const baseSymbol = benchmark[market];
  const calendar = (series[baseSymbol] ?? []).map(tradingDate);
  const index = calendar.findIndex(date => date >= anchor);
  const day = index < 0 ? '' : calendar[index];
  const targets = horizons.map(h => index < 0 ? undefined : calendar[index + h]);
  const measure = (candles: Candle[]) => {
    const closes = new Map(candles.map(c => [tradingDate(c), c.close]));
    const base = closes.get(day);
    const delta = (last?: number, first?: number) => last && first ? percentChange(last, first) : null;
    return [delta(base, closes.get(calendar[index - 1])), ...targets.map(d => delta(closes.get(d), base))];
  };
  const rows = Object.entries(sectors[market]).map(([symbol, name]): FlowRow => {
    const prices = series[symbol] || [];
    const ratios = combineExpressionCandles({ left: symbol, right: baseSymbol, operator: '/' }, prices, series[baseSymbol] || [], '1d');
    return { symbol, name, prices, ratios, relative: measure(ratios), absolute: measure(prices) };
  });
  return { day, targets, rows };
}
export interface Scenario {
  newsId: string; market: Market; date: string; kind: NewsKind; title: string;
  observations: { symbol: string; values: (number | null)[] }[];
}
export type ReturnBasis = 'before' | 'event' | 'daily';
export const basisNames: Record<ReturnBasis, string> = {
  before: 'ニュース前日からの累計', event: 'ニュース当日終値から', daily: '各日の前日比',
};
// 保存済みの当日反応・当日終値比から、同じ価格系列の基準を換算する。
export function withBasis(values: (number | null)[], basis: ReturnBasis) {
  if (basis === 'event') return values.map((v,i) => i === 0 ? (v === null && values.every(x => x === null) ? null : 0) : v);
  return values.map((v,i) => {
    if (i === 0 || v == null) return v;
    if (basis === 'before') return values[0] == null ? null : 100 * ((1 + values[0] / 100) * (1 + v / 100) - 1);
    const previous = i === 1 ? 0 : values[i-1];
    return previous == null || previous <= -100 ? null : 100 * ((1 + v / 100) / (1 + previous / 100) - 1);
  });
}
