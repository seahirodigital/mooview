import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { Menu, Plus, ArrowDownUp, Bookmark, CalendarDays } from 'lucide-react';
import { InteractiveCustomChart } from './InteractiveCustomChart';
import { sectorColor } from '../sectorColors';
import { SectorRotation } from './SectorRotation';
import { ForecastPanel, KnowledgeLibrary } from './SectorKnowledge';
import { baseEdges, extensions, type Edge, type Extraction } from '../sectorKnowledge';
import type { Candle, SymbolIndicatorSettings } from '../types';
import { benchmark, horizons, initialNews, nvidiaNews, macroNames, marketStart, measureMarket, sectors, shiftDate, tradingDate, basisNames, withBasis, type ReturnBasis, type FlowNews, type Market, type Scenario } from '../sectorFlow';
import './newsSectorFlow.css';

const endpoint = '/api/news-sector-flow';
const fmt = (value: number | null) => value == null ? '—' : (value > 0 ? '+' : '') + value.toFixed(2) + '%';
const tint = (v: number | null) => v == null ? 'muted' : v > 0 ? 'pos' : v < 0 ? 'neg' : '';
const periods = ['ニュース当日', ...horizons.map(n => n === 5 ? '1週後' : n === 10 ? '2週後' : n + '日後')];
const displayTime = (instant: string) => new Date(instant).toLocaleString('ja-JP', { timeZone: 'Asia/Tokyo', dateStyle: 'short', timeStyle: 'short' }) + ' JST';
const defaults = { US: ['SOXX', 'HACK', 'XLK', 'XLF', 'XLU'], JP: ['2644', '1615', '1625', '1627', '1626'] };
type Store = { news: FlowNews[]; scenarios: Scenario[]; knowledge?:Record<string,Extraction> };
type History = { series: Record<string, Candle[]>; missing: string[]; sources: Record<string, string> };
const empty: History = { series: {}, missing: [], sources: {} };
async function api<T>(path: string, options?: RequestInit): Promise<T> {
  const res = await fetch(endpoint + path, options);
  if (!res.ok) throw Error((await res.json().catch(() => ({}))).error || '取得できませんでした（HTTP ' + res.status + '）');
  return res.json();
}
const post = (data: unknown): RequestInit => ({ method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(data) });
const errorMessage = (e: unknown) => e instanceof Error ? e.message : '処理に失敗しました。';

function NewsForm({ onSaved }: { onSaved: (n: FlowNews) => void }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  return <form className="nf-form" onSubmit={async e => {
    e.preventDefault();
    const data = Object.fromEntries(new FormData(e.currentTarget));
    setBusy(true); setError('');
    try { onSaved(await api<FlowNews>('/news', post({ ...data, publishedAt: new Date(data.publishedAt + ':00+09:00').toISOString() }))); }
    catch (err) { setError(errorMessage(err)); } finally { setBusy(false); }
  }}>
    <h3>ニュースを登録</h3>
    <label>見出し<input name="title" maxLength={240} required /></label>
    <label>発表日時（日本時間）<input name="publishedAt" type="datetime-local" required /></label>
    <label>種別<select aria-label="種別" name="kind">{['企業', 'マクロ', '企業IR'].map(k => <option key={k}>{k}</option>)}</select></label>
    <label>出典URL<input name="url" type="url" placeholder="https://" /></label>
    <label>概要<textarea name="summary" rows={3} maxLength={6000} /></label>
    <button className="active" disabled={busy}>{busy ? '登録中…' : '登録して分析'}</button>{error && <p role="alert">{error}</p>}
  </form>;
}

function ScenarioDB({ records, open, initialTab,learned }: { records: Scenario[]; open: (s: Scenario) => void; initialTab: number;learned:Edge[] }) {
  const [tab, setTab] = useState(initialTab);
  const groups = [[], records.filter(r => r.kind !== '企業IR'), records.filter(r => r.kind === '企業IR')];
  const latest = [...records].sort((a,b) => b.date.localeCompare(a.date))[0];
  const leader = latest?.observations.filter(o => o.values[1] != null && o.values[1] > 0).sort((a,b) => b.values[1]! - a.values[1]!)[0];
  const earlier = latest && leader ? records.filter(s => s.market === latest.market && s.date < latest.date)
    .map(s => s.observations.find(o => o.symbol === leader.symbol))
    .filter(o => o && o.values[1] != null && o.values[1] > 0 && o.values[10] != null) : [];
  return <section className="nf-db"><h2>波及シナリオDB</h2><div className="nf-db-tabs">{['ベースシナリオ', 'ニュースの観測記録', '個別企業IRの反応'].map((s, i) =>
    <button className={tab === i ? 'active' : ''} key={s} onClick={() => setTab(i)}>{s}<strong>{i ? groups[i].length : baseEdges.length+extensions.length+learned.length}件</strong></button>)}</div>
    {latest && leader && <section className="nf-panel"><small>直近の記録 · {latest.date}</small><h3>{sectors[latest.market][leader.symbol]}の相対優位は継続したか</h3>
      <p>{latest.title}の1日後 {fmt(leader.values[1])} → 1週間後 {fmt(leader.values[5])} → 2週間後 {fmt(leader.values[10])}。</p>
      <p>同じ市場・ETFが1日後に指数を上回った過去の記録で、2週間後も上回った割合：
      {earlier.length ? Math.round(earlier.filter(o => o.values[10]! > 0).length / earlier.length * 100) + '%（' + earlier.length + '件中）' : '比較できる過去の記録はまだありません。'}</p></section>}
    {tab === 0 ? <KnowledgeLibrary learned={learned}/>
    : groups[tab].length === 0 ? <p>この分類にはまだ観測記録がありません。分析画面でニュースを選び、期間別の結果を記録できます。</p>
    : groups[tab].map(record => <article className="nf-panel" key={record.newsId + record.market}><small>{record.date} · {record.market}</small>
      <h3>{record.title}</h3><button onClick={() => open(record)}>分析画面で開く</button><div className="nf-over"><table><caption>すべてニュース前取引日終値からの累計</caption><thead><tr><th>セクター / ETF</th>{periods.map(p => <th key={p}>{p}</th>)}</tr></thead>
      <tbody>{record.observations.map(o => <tr key={o.symbol}><th>{sectors[record.market][o.symbol]} · {o.symbol}</th>{withBasis(o.values,'before').map((v, i) => <td key={i} className={tint(v)}>{fmt(v)}</td>)}</tr>)}</tbody></table></div></article>)}</section>;
}

export function NewsSectorFlow({ settings, openMenu }: { settings: SymbolIndicatorSettings; openMenu: () => void }) {
  const [store, setStore] = useState<Store>({ news: [initialNews, nvidiaNews], scenarios: [] });
  const [tab, setTab] = useState<'analysis' | 'db'>('analysis');
  const [dbTab, setDbTab] = useState(0);
  const [market, setMarket] = useState<Market>('US');
  const [newsId, setNewsId] = useState(initialNews.id);
  const [freeDay, setFreeDay] = useState('2026-10-14');
  const [unit, setUnit] = useState('週');
  const [count, setCount] = useState(6);
  const [custom, setCustom] = useState(false);
  const [from, setFrom] = useState('2026-10-01');
  const [to, setTo] = useState('2026-10-30');
  const [after, setAfter] = useState(false);
  const [selected, setSelected] = useState(defaults);
  const [macroSelection, setMacroSelection] = useState(Object.keys(macroNames));
  const [basis, setBasis] = useState<ReturnBasis>('before');
  const [metric, setMetric] = useState<'relative' | 'absolute'>('relative');
  const [allDays, setAllDays] = useState(false);
  const columns = allDays ? [0, ...horizons] : [0, 1, 2, 3, 4, 5, 10];
  const [sort, setSort] = useState({ column: 5, desc: true });
  const [zoom, setZoom] = useState(6);
  const [panDate, setPanDate] = useState('');
  const [scales, setScales] = useState([1, 1]);
  const [offsets, setOffsets] = useState([0, 0]);
  const [timeline, setTimeline] = useState({ dates: [] as string[], width: 0 });
  const syncTimeline = useCallback((dates: string[], width: number) => setTimeline({ dates, width }), []);
  const [form, setForm] = useState(false);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const [reload, setReload] = useState(0);
  const [history, setHistory] = useState<{ key: string; data: History; error?: string }>();
  useEffect(() => {
    const abort = new AbortController();
    api<Store>('', { signal: abort.signal }).then(setStore).catch(e => { if (!abort.signal.aborted) setMessage(errorMessage(e)); });
    return () => abort.abort();
  }, [reload]);
  const news = store.news.find(n => n.id === newsId);
  const learned=Object.values<Extraction>(store.knowledge||{}).flatMap(state=>state.edges);
  const extract=async()=>{
    try {
      const result=await api<Extraction>('/knowledge/'+encodeURIComponent(newsId),post({}));
      setStore(prev=>({...prev,knowledge:{...prev.knowledge,[newsId]:result}}));
    } catch(e){setMessage(errorMessage(e));}
  };
  const anchor = news ? marketStart(news.publishedAt, market) : freeDay;
  const span = unit === '日' ? count : unit === '週' ? count * 5 : count * 22;
  const customValid = from && to && from <= to && shiftDate(from, 735) >= to;
  const chartStart = custom && customValid ? from : after ? anchor : shiftDate(anchor, -Math.min(90, Math.max(10, span)));
  const monthEnd = new Date(anchor);
  monthEnd.setUTCDate(1);
  monthEnd.setUTCMonth(monthEnd.getUTCMonth() + count + 1, 0);
  monthEnd.setUTCDate(Math.min(monthEnd.getUTCDate(), new Date(anchor).getUTCDate()));
  const chartEnd = custom && customValid ? to : unit === 'か月' ? monthEnd.toISOString().slice(0,10) : shiftDate(anchor, Math.ceil(span * 1.65) + 10);
  // 任意の表示期間が起点から離れていても、期間別の集計には起点周辺の日足を使う。
  const eventStart = shiftDate(anchor, -150), eventEnd = shiftDate(anchor, 100);
  const chartHistoryStart = shiftDate(chartStart, -145);
  const start = chartHistoryStart < eventStart ? chartHistoryStart : eventStart;
  const end = chartEnd > eventEnd ? chartEnd : eventEnd;
  const separate = shiftDate(start, 800) < end;
  const key = [market, start, end, separate && eventStart, separate && eventEnd].join('/');
  useEffect(() => {
    const abort = new AbortController();
    const fetchRange = (a: string, b: string) => api<History>('/history?' + new URLSearchParams({ market, start: a, end: b }), { signal: abort.signal });
    const job = separate ? Promise.all([fetchRange(eventStart, eventEnd), fetchRange(shiftDate(chartStart, -Math.min(145,800-(Date.parse(chartEnd)-Date.parse(chartStart))/86400000)), chartEnd)]).then(([a,b]) => {
      const series: Record<string, Candle[]> = {};
      for (const symbol of new Set([...Object.keys(a.series), ...Object.keys(b.series)])) {
        const byDay = new Map([...(a.series[symbol] || []), ...(b.series[symbol] || [])].map(c => [tradingDate(c), c]));
        series[symbol] = [...byDay.values()].sort((l,r) => l.time - r.time);
      }
      return { series, sources: { ...a.sources, ...b.sources }, missing: [...new Set([...a.missing, ...b.missing])] };
    }) : fetchRange(start, end);
    job.then(data => { if (!abort.signal.aborted) setHistory({ key, data }); })
      .catch(e => { if (!abort.signal.aborted) setHistory({ key, data: empty, error: errorMessage(e) }); });
    return () => abort.abort();
  }, [key, reload]);
  const loading = history?.key !== key;
  const data = loading ? empty : history.data;
  const analysis = useMemo(() => measureMarket(market, data.series, anchor), [data.series, anchor, market]);
  const baseDay = analysis.day || anchor;
  const last = !custom && unit !== 'か月' ? data.series[benchmark[market]]?.filter(c => tradingDate(c) >= baseDay)[span] : undefined;
  const limit = last ? tradingDate(last) : chartEnd;
  const dates = useMemo(() => (data.series[benchmark[market]] || []).map(tradingDate)
    .filter(d => (!custom || (d >= chartStart && d <= chartEnd)) && (!after || d >= baseDay)), [data.series, market, custom, chartStart, chartEnd, after, baseDay]);
  const capacity = Math.max(4, Math.floor((timeline.width || 700) / 20));
  const requestedBars = custom ? dates.length : unit === 'か月' ? dates.filter(d => d >= baseDay && d <= limit).length : span + 1;
  const viewportBars = Math.max(2, Math.min(capacity, Math.round(Math.min(capacity, requestedBars || 6) * 6 / zoom)));
  const maxStart = Math.max(0, dates.length - viewportBars);
  const targetStart = panDate || (custom ? from : baseDay);
  const firstIndex = dates.findIndex(d => d >= targetStart);
  const viewIndex = Math.max(0, Math.min(maxStart, firstIndex < 0 ? maxStart : firstIndex));
  const scroll = maxStart ? viewIndex * 100 / maxStart : 0;
  const moveTo = (index: number) => setPanDate(dates[Math.max(0,Math.min(maxStart,index))] || '');
  const setScroll = (pct: number) => moveTo(Math.round(maxStart * pct / 100));
  const clock = useMemo(() => dates.map(timeStr => ({ time: Date.parse(timeStr)/1000, timeStr, open: 1, high: 1, low: 1, close: 1, volume: 0 })), [dates]);
  const checked = selected[market];
  const macroColors = Object.fromEntries(Object.keys(macroNames).map(s=>[s,sectorColor(s,Object.keys(macroNames))]));
  const sectorColors = Object.fromEntries(Object.keys(sectors[market]).map(s=>[s,sectorColor(s,Object.keys(sectors[market]))]));
  const chartData = useMemo(() => {
    const series: Record<string, Candle[]> = {};
    const normalize = (symbol: string, bars: Candle[], macro = false) => {
      const base = bars.find(c => tradingDate(c) === baseDay) || (macro ? bars.filter(c => tradingDate(c) < baseDay).at(-1) : undefined);
      if (!base) return;
      series[symbol] = bars.map(c => ({ ...c, close: c.close / base.close }));
    };
    Object.keys(macroNames).forEach(s => normalize(s, data.series[s] || [], true));
    analysis.rows.forEach(r => normalize(r.symbol, r.ratios));
    return series;
  }, [data.series, baseDay, analysis]);
  const showNews = (item: FlowNews) => { setNewsId(item.id); setCustom(false); setMessage(''); setPanDate(''); setZoom(6); };
  const toggle = (s: string) => setSelected(prev => ({ ...prev, [market]: checked.includes(s) ? checked.filter(x => x !== s) : [...checked, s] }));
  const selectUnit = (u: string, n: number) => { setCustom(false); setUnit(u); setCount(n); setPanDate(''); setZoom(6); };
  const sorted = analysis.rows.map(r => ({...r, [metric]:withBasis(r[metric], basis)})).sort((a, b) => {
    const x = a[metric][sort.column], y = b[metric][sort.column];
    return x == null ? (y == null ? 0 : 1) : y == null ? -1 : (sort.desc ? y-x : x-y);
  });
  const chart = (index: number, symbols: string[]) => <div className="nf-chart"><InteractiveCustomChart
    symbol={index ? 'セクター相対' : '主要指数'} candles={clock} timeframe="1d" indicatorSettings={settings}
    comparisonOnly indexedComparison viewportBars={viewportBars} seriesColors={index ? sectorColors : macroColors} comparisonSymbols={symbols} comparisonCandles={chartData} eventGuide={baseDay}
    onTimelineChange={index ? undefined : syncTimeline} zoomFactor={zoom} setZoomFactor={setZoom}
    scrollOffsetPct={scroll} setScrollOffsetPct={setScroll} priceScale={scales[index]} setPriceScale={v => setScales(prev => prev.map((x,i) => i === index ? v : x))}
    priceOffsetPct={offsets[index]} setPriceOffsetPct={v => setOffsets(prev => prev.map((x,i) => i === index ? v : x))}
    showVolume={false} showRsi={false} showMacd={false} rsiHeightPct={0} macdHeightPct={0} setRsiHeightPct={() => {}} setMacdHeightPct={() => {}}
    valuePrecision={3} emptyMessage={loading ? '日足を取得中…' : 'この期間のデータはありません'} /></div>;
  const markers = store.news.map(n => {
    const start = marketStart(n.publishedAt, market);
    const d = data.series[benchmark[market]]?.find(c => tradingDate(c) >= start);
    return { n, day: d && tradingDate(d) <= shiftDate(start, 10) ? tradingDate(d) : '' };
  });
  const lanes = [false,true].map(macro=>{
    const byDate=new Map<string,number>();
    const items=markers.filter(({n,day})=>(n.kind==='マクロ')===macro && timeline.dates.includes(day)).map(marker=>{
      const slot=byDate.get(marker.day)||0;
      byDate.set(marker.day,slot+1);
      return {...marker,slot};
    });
    return {items,height:Math.max(26,...[...byDate.values()].map(count=>count*21+5))};
  });
  const record = async () => {
    setBusy(true); setMessage('');
    try {
      const saved = await api<Scenario>('/scenarios', post({ newsId, market }));
      setStore(s => ({ ...s, scenarios: [...s.scenarios.filter(r => r.newsId !== newsId || r.market !== market), saved] }));
      setDbTab(saved.kind === '企業IR' ? 2 : 1); setTab('db');
    } catch (e) { setMessage(errorMessage(e)); } finally { setBusy(false); }
  };
  return <main className="nf"><header className="nf-head"><button aria-label="MooViewメニュー" onClick={openMenu}><Menu size={19}/></button><strong>MooView</strong><span>/</span><h1>ニュース波及分析</h1><nav>
    <button className={tab === 'analysis' ? 'active' : ''} onClick={() => setTab('analysis')}>相対チャート</button><button className={tab === 'db' ? 'active' : ''} onClick={() => setTab('db')}>波及シナリオDB</button></nav></header>
    {message && <div className="nf-alert" role="status">{message}</div>}
    {tab === 'db' ? <ScenarioDB records={store.scenarios} initialTab={dbTab} learned={learned} open={s => { setMarket(s.market); setNewsId(s.newsId); setPanDate(''); setCustom(false); setZoom(6);setTab('analysis'); }} /> : <>
      <div className="nf-toolbar"><div className="nf-switch">{(['US','JP'] as Market[]).map(m => <button key={m} className={market === m ? 'active' : ''} onClick={() => setMarket(m)}>{m === 'US' ? '米国 / S&P 500' : '日本 / TOPIX'}</button>)}</div>
      <label>分析起点<select aria-label="分析起点" value={newsId} onChange={e => { const n = store.news.find(n => n.id === e.target.value); if(n) showNews(n); else {setNewsId(''); setPanDate('');} }}>{[...store.news].sort((a,b) => b.publishedAt.localeCompare(a.publishedAt)).map(n => <option key={n.id} value={n.id}>{new Date(n.publishedAt).toLocaleDateString('ja-JP',{timeZone:'Asia/Tokyo',year:'numeric',month:'2-digit',day:'2-digit'})}_{n.title}</option>)}<option value="">任意の日付</option></select></label>
      {!news && <input aria-label="分析起点日" type="date" value={freeDay} onChange={e => e.target.value && setFreeDay(e.target.value)} />}
      <button onClick={() => setForm(!form)}><Plus size={14}/>ニュース登録</button></div>
      <div className="nf-toolbar compact"><strong>日足 · 1取引日刻み</strong><span>表示期間</span><button onClick={() => selectUnit('日',5)}>5日</button><button onClick={() => selectUnit('日',10)}>10日</button>
      <select aria-label="期間の数" value={count} onChange={e => selectUnit(unit, +e.target.value)}>{Array.from({length: unit === 'か月' ? 12 : 10},(_,i) => <option key={i}>{i+1}</option>)}</select>
      <select aria-label="期間の単位" value={unit} onChange={e => selectUnit(e.target.value, Math.min(count,10))}>{['日','週','か月'].map(u => <option key={u}>{u}</option>)}</select>
      <button className={custom ? 'active' : ''} onClick={() => setCustom(!custom)}><CalendarDays size={14}/>期間指定</button>
      {custom && <><input aria-label="表示開始" type="date" value={from} onChange={e => setFrom(e.target.value)}/><span>〜</span><input aria-label="表示終了" type="date" value={to} onChange={e => setTo(e.target.value)}/>{!customValid && <span>開始・終了日を735日以内で指定してください</span>}</>}
      <label><input type="checkbox" checked={after} onChange={e => setAfter(e.target.checked)}/>起点以降を表示</label></div>
      {form && <NewsForm onSaved={n => { setStore(s => ({ ...s, news: [...s.news.filter(x => x.id !== n.id), n] })); showNews(n); setForm(false);setReload(v=>v+1); }}/>}
      {(history?.error || data.missing.length > 0) && !loading && <p className="nf-alert">{history.error || '日足を取得できない銘柄：' + data.missing.join('、')} <button onClick={() => {setHistory(undefined); setReload(v => v+1);}}>再取得</button></p>}
      <div className="nf-grid"><div className="nf-main"><section className="nf-panel nf-stack"><h2>主要指数の推移 <small>基準値 1.000</small></h2>
      <div className="nf-chips nf-legend">{Object.entries(macroNames).map(([s,n]) => <button key={s} aria-pressed={macroSelection.includes(s)} style={macroSelection.includes(s) ? {color:macroColors[s],borderColor:macroColors[s]} : {}} onClick={() => setMacroSelection(prev => prev.includes(s) ? prev.filter(x => x!==s) : [...prev,s])}>{n}</button>)}</div>
      <div className="nf-pan"><button onClick={()=>{setCustom(false);setPanDate('');setZoom(6);}}>起点に戻る</button>
        <small>{timeline.dates[0]} 〜 {timeline.dates.at(-1)}</small></div>
      {chart(0,macroSelection)}
      {['個別ニュース','マクロニュース'].map((lane,i) => <div className="nf-lane" key={lane} style={{height:lanes[i].height}}><div style={{ width: timeline.width }}><i style={{left: timeline.dates.length > 1 && timeline.dates.includes(baseDay) ? (timeline.dates.indexOf(baseDay)/(timeline.dates.length-1)*100)+'%' : '-100px'}}/>
      {lanes[i].items.map(({n,day,slot}) => <button key={n.id} title={day+' '+n.title} aria-label={n.title} onClick={() => showNews(n)} className={n.id === newsId ? 'picked' : ''} style={{top:7+21*slot,left: timeline.dates.indexOf(day)/Math.max(1,timeline.dates.length-1)*100+'%'}}/>)}</div><span>{lane}</span></div>)}
      <div className="nf-news-picks" aria-label="ニュースを起点にする">{store.news.map(n=><button key={n.id} aria-pressed={n.id===newsId} onClick={()=>showNews(n)}>{marketStart(n.publishedAt,market).slice(5)} {n.title}</button>)}</div>
      <h2>セクターETFの相対強弱 <small>{market === 'US' ? 'ETF / SPY' : 'ETF / 1306'}</small></h2>
      <div className="nf-chips">{Object.keys(sectors[market]).map(s => <button key={s} aria-pressed={checked.includes(s)} title={sectors[market][s]} onClick={() => toggle(s)} style={checked.includes(s) ? {borderColor:sectorColors[s],color:sectorColors[s]} : {}}>{s}</button>)}</div>
      {checked.length ? chart(1,checked) : <p>比較するETFを選択してください。</p>}</section>
      <SectorRotation market={market} setMarket={setMarket} series={data.series} end={timeline.dates.at(-1)||baseDay}/>
      <section className="nf-panel"><div className="nf-section-head"><h2>期間別の騰落率</h2><div className="nf-switch">{(['relative','absolute'] as const).map(m => <button className={metric === m ? 'active' : ''} key={m} onClick={() => setMetric(m)}>{m === 'relative' ? '指数対比' : 'ETF単体'}</button>)}</div></div>
      <label>比較の基準 <select aria-label="騰落率の基準" value={basis} onChange={e=>setBasis(e.target.value as ReturnBasis)}>{Object.entries(basisNames).map(([k,v])=><option key={k} value={k}>{v}</option>)}</select></label>
      <p>{basis==='before' ? 'すべての列をニュース前取引日の終値と比較します。当日 −4.50%、翌日 −0.91% なら、翌日までに下落幅が縮小しています。' : basis==='event' ? 'ニュース当日終値を0%とします。翌日 −0.91% は、当日の下落後にさらに0.91%下落したことを示します。' : '各列は直前取引日の終値からの変化です。−4.50%、翌日 −0.91% なら、2日間の累計は約 −5.37%です。'} 1週＝5取引日、2週＝10取引日。</p>
      <label><input type="checkbox" checked={allDays} onChange={e => { setAllDays(e.target.checked); if (!e.target.checked && sort.column > 5 && sort.column < 10) setSort({column:5, desc:true}); }}/> 全10取引日を表示</label>
      <div className="nf-over"><table><thead><tr><th>表示</th><th>セクター / ETF</th>{columns.map(i => <th aria-sort={sort.column === i ? (sort.desc ? 'descending':'ascending') : 'none'} key={i}><button onClick={() => setSort({column:i,desc:sort.column === i ? !sort.desc : true})}>{periods[i]} <ArrowDownUp size={11}/></button><small>{(i ? analysis.targets[i-1] : analysis.day)?.slice(5) || '—'}</small></th>)}</tr></thead>
      <tbody>{sorted.map(r => <tr key={r.symbol}><td><input aria-label={r.name+'を表示'} type="checkbox" checked={checked.includes(r.symbol)} onChange={() => toggle(r.symbol)}/></td><th>{r.name}<small>{r.symbol}</small></th>{columns.map(i => <td className={tint(r[metric][i])} key={i}>{fmt(r[metric][i])}</td>)}</tr>)}</tbody></table></div></section></div>
      <aside><section className="nf-panel"><small>{news ? news.kind+'ニュース' : '日付指定'}</small><h2>{news?.title || freeDay+'からのセクター推移'}</h2>
      {news && <><time>{displayTime(news.publishedAt)}</time><p>{news.summary}</p>{news.url && <a href={news.url} target="_blank" rel="noreferrer">{[initialNews.url,nvidiaNews.url].includes(news.url)?'Reutersの報道':'報道・出典を開く'} ↗</a>}{news.id===nvidiaNews.id&&<> · <a href="https://nvidianews.nvidia.com/news/nvidia-announces-ceo-transition/" target="_blank" rel="noreferrer">NVIDIA発表 ↗</a></>}</>}
      <dl><dt>市場の起点日</dt><dd>{analysis.day || (loading ? '取得中…':'未確定')}</dd><dt>比較基準</dt><dd>{market === 'US' ? 'S&P 500（SPY）' : 'TOPIX（1306）'}</dd></dl></section>
      {news&&<ForecastPanel news={news} learned={learned.filter(e=>!e.newsId || (store.news.find(n=>n.id===e.newsId)?.publishedAt||'')<=news.publishedAt)} result={store.knowledge?.[newsId]} onExtract={extract}/>}
      <section className="nf-panel"><h2>波及の経過</h2><p>当日はニュース前日終値比、1週・2週はニュース当日終値比で比較します。</p>
      {[[0,'初動','当日反応'],[5,'1次からの広がり','1週間後'],[10,'継続・反転','2週間後']].map(([col,title,label]) => {
        const idx = Number(col); const rs = analysis.rows.filter(r => r.relative[idx] !== null).sort((a,b) => b.relative[idx]!-a.relative[idx]!);
        return <div className="nf-phase" key={col}><small>{label}</small><h3>{title}</h3>{[rs.find(r => r.relative[idx]! > 0), [...rs].reverse().find(r => r.relative[idx]! < 0)].map((r,i) => <div key={i}><span>{i ? '相対劣後' : '相対優位'}</span>{r ? <b className={tint(r.relative[idx])}>{r.name} {fmt(r.relative[idx])}</b> : '—'}</div>)}</div>;
      })}{news && <button className="active nf-save" disabled={busy || !analysis.day} onClick={record}><Bookmark size={14}/>{busy ? '記録中…' : 'この波及をシナリオDBへ記録'}</button>}</section>
      <p className="nf-source">{loading ? '日足を取得中…' : '日足の取得元：'+([...new Set(Object.values(data.sources))].join('、') || '未取得')}<br/>「—」は未到達または欠測。</p></aside></div></>}
  </main>;
}
