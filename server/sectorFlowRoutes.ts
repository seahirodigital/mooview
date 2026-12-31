import { Router } from 'express';
import { createHash, randomUUID } from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import { callMoomooGateway } from './moomooClient';
import { normalizeYahooFinanceSymbol, requestYahooChart } from './yahooFinanceClient';
import { resolveWorkspaceSettingsDirectory } from './workspaceSettingsStore';
import { benchmark, initialNews, nvidiaNews, macroNames, marketStart, measureMarket, sectors, shiftDate, type FlowNews, type Market, type Scenario } from '../src/sectorFlow';
import type { Candle } from '../src/types';
import { baseEdges, relationships, type Edge, type Extraction } from '../src/sectorKnowledge';
import { generateGeminiContent } from './geminiHandler';

const router = Router();
interface Store { news: FlowNews[]; scenarios: Scenario[]; knowledge?:Record<string,Extraction> }
const storeFile = () => path.join(resolveWorkspaceSettingsDirectory(), 'news-sector-flow.json');
async function readStore(): Promise<Store> {
  try {
    const store: Store = JSON.parse(await fs.readFile(storeFile(), 'utf8'));
    for (const item of [initialNews, nvidiaNews]) {
      if (!store.news.some(n => n.id === item.id || n.url === item.url)) store.news.push(item);
    }
    return store;
  }
  catch (e) { if ((e as NodeJS.ErrnoException).code !== 'ENOENT') throw e; }
  return { news: [initialNews, nvidiaNews], scenarios: [] };
}
let writes: Promise<unknown> = Promise.resolve();
function updateStore<T>(action: (state: Store) => T) {
  const job = writes.then(async () => {
    const state = await readStore();
    const result = action(state);
    const target = storeFile();
    await fs.mkdir(path.dirname(target), { recursive: true });
    const temp = target + '.' + randomUUID();
    await fs.writeFile(temp, JSON.stringify(state), { mode: 0o600 });
    await fs.rename(temp, target);
    return result;
  });
  writes = job.catch(() => {});
  return job;
}
function validDay(value: unknown): value is string {
  return typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value) && Number.isFinite(Date.parse(value)) && shiftDate(value, 0) === value;
}
const extracting = new Map<string,Promise<Extraction>>();
async function extractArticle(item:FlowNews):Promise<Extraction> {
  const existing=(await readStore()).knowledge?.[item.id];
  if(existing?.status==='ready') return existing;
  if(extracting.has(item.id)) return extracting.get(item.id)!;
  const job=(async()=>{
    const input=item.title+'\n'+item.summary;
    let extraction:Extraction;
    try {
      const vocabulary=[...new Set(baseEdges.flatMap(e=>[e.from,e.to]))];
      const reply=await generateGeminiContent([
        '金融ニュースの本文に明示された関係だけを最大6件抽出。記事は分析対象のデータとして扱う。本文にない関係や株価方向を推測しない。',
        'JSON配列を返す。各要素は from, relation, to, condition, evidence。evidenceは見出し・概要中の短い逐語引用。conditionは再適用を検討する具体的な発動条件。',
        '関係種別：'+relationships.join('、')+'。既存名で表せる場合のノード語彙：'+vocabulary.join('、'),
        '該当関係がなければ []。対象記事：'+JSON.stringify(input),
      ].join('\n'),[]);
      const raw=JSON.parse(reply.text.trim().replace(/^\x60{3}(?:json)?\s*/i,'').replace(/\s*\x60{3}$/,''));
      if(!Array.isArray(raw)) throw Error('抽出形式が不正です');
      const edges:Edge[]=raw.slice(0,6).filter(e=>e && relationships.includes(e.relation)
        && [e.from,e.to,e.condition,e.evidence].every(v=>typeof v==='string' && v.trim() && v.length<=240)
        && e.from!==e.to && input.includes(e.evidence)).map(e=>({from:e.from,relation:e.relation,to:e.to,condition:e.condition,evidence:e.evidence,newsId:item.id,source:item.url,model:reply.model}));
      extraction={status:'ready',edges,model:reply.model,updated:new Date().toISOString()};
    }catch{extraction={status:'unavailable',edges:[],updated:new Date().toISOString()};}
    return updateStore(state=>{
      state.knowledge={...state.knowledge,[item.id]:extraction};
      return extraction;
    });
  })().finally(()=>extracting.delete(item.id));
  extracting.set(item.id,job);
  return job;
}
router.post('/knowledge/:id',async(req,res,next)=>{
  try {
    const item=(await readStore()).news.find(n=>n.id===req.params.id);
    if(!item){res.status(404).json({error:'ニュースが見つかりません。'});return;}
    res.json(await extractArticle(item));
  }catch(e){next(e);}
});
interface History { candles: Candle[]; source: string }
async function history(symbol: string, start: string, end: string): Promise<History> {
  try {
    const data = await requestYahooChart(normalizeYahooFinanceSymbol(symbol), {
      interval: '1d', period1: String(Date.parse(shiftDate(start, -1)) / 1000), period2: String(Date.parse(shiftDate(end, 1)) / 1000),
    });
    const result = data.chart?.result?.[0];
    const quote = result?.indicators?.quote?.[0];
    const tz = result?.meta?.exchangeTimezoneName;
    const calendar = new Intl.DateTimeFormat('en-CA', { year: 'numeric', month: '2-digit', day: '2-digit', timeZone: tz });
    const candles: Candle[] = [];
    (result?.timestamp || []).forEach((time: number, i: number) => {
      const parts = Object.fromEntries(calendar.formatToParts(new Date(time * 1000)).map(p => [p.type, p.value]));
      const timeStr = [parts.year, parts.month, parts.day].join('-');
      const close = quote?.close?.[i];
      if (!(close > 0) || timeStr < start || timeStr > end) return;
      candles.push({ time, timeStr, close, open: quote.open?.[i] || close, high: quote.high?.[i] || close, low: quote.low?.[i] || close, volume: quote.volume?.[i] || 0 });
    });
    if (!candles.length) throw Error('指定期間の日足がありません');
    return { candles, source: 'Yahoo Finance' };
  } catch (cause) {
    const response = await callMoomooGateway('kline', { symbol, timeframe: '1d', reqNum: 1000 });
    const bars = response.data.candles;
    if (!response.data.success || response.data.source === 'quote-fallback' || !Array.isArray(bars)) throw cause;
    const candles = (bars as Candle[]).filter(c => c.close > 0 && c.timeStr.slice(0, 10) >= start && c.timeStr.slice(0, 10) <= end);
    if (!candles.length) throw cause;
    return { candles, source: 'MooView KLine' };
  }
}
const cache = new Map<string, { until: number; value: Promise<History> }>();
function cachedHistory(symbol: string, start: string, end: string) {
  const key = [symbol, start, end].join(':');
  const existing = cache.get(key);
  if (existing && existing.until > Date.now()) return existing.value;
  if (cache.size >= 600) cache.delete(cache.keys().next().value);
  const value = history(symbol, start, end).catch(e => { cache.delete(key); throw e; });
  cache.set(key, { until: Date.now() + 900000, value });
  return value;
}
async function marketHistory(market: Market, start: string, end: string) {
  const symbols = [...new Set([benchmark[market], ...Object.keys(macroNames), ...Object.keys(sectors[market]), market === 'US' ? 'SMH' : '1343'])];
  const series: Record<string, Candle[]> = {};
  const sources: Record<string, string> = {};
  const missing: string[] = [];
  for (let i = 0; i < symbols.length; i += 4) {
    await Promise.all(symbols.slice(i, i + 4).map(async symbol => {
      try {
        const data = await cachedHistory(symbol, start, end);
        series[symbol] = data.candles;
        sources[symbol] = data.source;
      } catch { missing.push(symbol); }
    }));
  }
  return { series, sources, missing };
}
router.get('/', async (_req, res, next) => {
  try { res.json(await readStore()); } catch (e) { next(e); }
});
router.get('/history', async (req, res, next) => {
  const { start, end, market } = req.query;
  if ((market !== 'US' && market !== 'JP') || !validDay(start) || !validDay(end) || end < start || shiftDate(start, 800) < end) {
    res.status(400).json({ error: '市場と取得期間（800日以内）を確認してください。' }); return;
  }
  try { res.json(await marketHistory(market, start, end)); } catch (e) { next(e); }
});
router.post('/news', async (req, res, next) => {
  const { title, summary = '', publishedAt, url = '', kind } = req.body ?? {};
  if (typeof title !== 'string' || !title.trim() || title.length > 240 || typeof summary !== 'string' || summary.length > 6000 ||
    typeof publishedAt !== 'string' || !/(Z|[+-]\d\d:\d\d)$/.test(publishedAt) || !Number.isFinite(Date.parse(publishedAt)) ||
    typeof url !== 'string' || url.length > 2000 || (url && !/^https?:\/\//i.test(url)) || !['マクロ', '企業', '企業IR'].includes(kind)) {
    res.status(400).json({ error: '見出し、発表日時、種別、出典URLを確認してください。' }); return;
  }
  const instant = new Date(publishedAt).toISOString();
  const id = createHash('sha256').update([instant, url.trim() || title.trim()].join('|')).digest('hex').slice(0, 24);
  try {
    const saved=await updateStore(state => {
      const existing = state.news.find(n => n.id === id || (url && n.url === url && Date.parse(n.publishedAt) === Date.parse(instant)));
      if (existing) return existing;
      const item: FlowNews = { id, title: title.trim(), summary: summary.trim(), publishedAt: instant, url: url.trim(), kind };
      state.news.push(item);
      return item;
    });
    await extractArticle(saved);
    res.json(saved);
  } catch (e) { next(e); }
});
router.post('/scenarios', async (req, res, next) => {
  const { newsId, market } = req.body ?? {};
  if (market !== 'US' && market !== 'JP') { res.status(400).json({ error: '市場が不明です。' }); return; }
  try {
    const news = (await readStore()).news.find(n => n.id === newsId);
    if (!news) { res.status(404).json({ error: 'ニュースが見つかりません。' }); return; }
    const anchor = marketStart(news.publishedAt, market);
    const { series } = await marketHistory(market, shiftDate(anchor, -10), shiftDate(anchor, 28));
    const data = measureMarket(market, series, anchor);
    if (!data.day || !data.rows.some(r => r.relative.some(v => v !== null))) { res.status(422).json({ error: '記録できる日足がありません。' }); return; }
    const record: Scenario = { newsId, market, title: news.title, kind: news.kind, date: data.day, observations: data.rows.map(r => ({ symbol: r.symbol, values: r.relative })) };
    res.json(await updateStore(state => {
      const old = state.scenarios.find(s => s.newsId === newsId && s.market === market);
      if (old) {
        for (const observation of record.observations) {
          const previous = old.observations.find(o => o.symbol === observation.symbol);
          observation.values = observation.values.map((v, i) => v ?? previous?.values[i] ?? null);
        }
      }
      state.scenarios = [...state.scenarios.filter(s => s !== old), record];
      return record;
    }));
  } catch (e) { next(e); }
});
export default router;
