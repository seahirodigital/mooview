import React, { useMemo, useState } from 'react';
import type { Candle } from '../types';
import { combineExpressionCandles } from '../symbolExpression';
import { benchmark, sectors, tradingDate, type Market } from '../sectorFlow';

const colors = ['#78a7df','#e8aa80','#8bbca9','#bc9cd3','#d58d9b','#8cbcc9','#c5bd8e','#a4abd1','#c4a894','#8bb0a5','#c99cbd','#abb8ca','#cea499','#9db9bc','#c4b0d4','#9ea7ad','#d0b695','#a6beb0','#b5a7a4'];
const phases = ['優位','減速','劣後','改善'];
interface Point { x: number; y: number; date: string }
const phase = (p: Point) => p.x >= 100 ? (p.y >= 100 ? '優位' : '減速') : p.y >= 100 ? '改善' : '劣後';
function relativeToAverage(values: (number | undefined)[], index: number, length: number) {
  if (index < length-1) return;
  const window = values.slice(index-length+1,index+1);
  if (window.some(v => v == null || v <= 0)) return;
  return values[index]! * 100 / (window.reduce((a,b)=>a!+b!,0)! / length);
}
export function rotationRows(market: Market, denominator: string, series: Record<string,Candle[]>, end: string) {
  const reference = (series[denominator] || []).filter(c=>tradingDate(c)<=end);
  const dates = reference.map(tradingDate);
  const names = market === 'US' ? {...sectors.US, SMH:'半導体（VanEck）'} : {...sectors.JP,'1343':'東証REIT指数'};
  return Object.entries(names).map(([symbol,name], index) => {
    const candles = combineExpressionCandles({left:symbol,right:denominator,operator:'/'},series[symbol] || [],reference,'1d');
    const ratios = new Map(candles.map(c=>[tradingDate(c),c.close]));
    const values = dates.map(d=>ratios.get(d));
    const strength = values.map((_,i)=>relativeToAverage(values,i,20));
    const tail: Point[] = [];
    const last = dates.length-1;
    for(let i=last-25;i<=last;i+=5) {
      if(i<0) continue;
      const x=strength[i], y=relativeToAverage(strength,i,5);
      if(x==null || y==null) { tail.length=0; continue; }
      tail.push({x,y,date:dates[i]});
    }
    const now=tail.at(-1), previous=tail.at(-2);
    return {symbol,name,color:colors[index%colors.length],tail, state:now ? phase(now) : '', prior:previous ? phase(previous) : '',
      change:values[last] && values[last-20] ? (values[last]!/values[last-20]!-1)*100 : null};
  }).sort((a,b)=> (a.state ? phases.indexOf(a.state) : 4)-(b.state ? phases.indexOf(b.state) : 4) || (b.change ?? -Infinity)-(a.change ?? -Infinity));
}
export function SectorRotation({market, setMarket, series, end}: {market:Market;setMarket:(market:Market)=>void;series:Record<string,Candle[]>;end:string}) {
  const [japan,setJapan]=useState('^N225');
  const [hover,setHover]=useState(''), [pin,setPin]=useState('');
  const denominator=market==='US' ? benchmark.US : japan;
  const rows=useMemo(()=>rotationRows(market,denominator,series,end),[market,denominator,series,end]);
  const points=rows.flatMap(r=>r.tail);
  const bound=(axis:'x'|'y')=>Math.max(0.25,...points.map(p=>Math.abs(p[axis]-100))) * 1.14;
  const bx=bound('x'), by=bound('y');
  const x=(p:Point)=>205+(p.x-100)*174/bx, y=(p:Point)=>188-(p.y-100)*156/by;
  const active=rows.some(r=>r.symbol===(hover||pin)) ? hover||pin : '';
  const pick=(symbol:string)=>setPin(p=>p===symbol?'':symbol);
  const changes=rows.filter(r=>r.prior && r.prior!==r.state);
  return <section className="nf-panel nf-rotation"><div className="nf-section-head"><h2>セクターローテーションの軌跡</h2>
    <small>{end || '取得中'} 時点</small><div className="nf-switch">{(['US','JP'] as Market[]).map(m=><button key={m} aria-pressed={market===m} className={market===m?'active':''} onClick={()=>setMarket(m)}>{m==='US'?'米国':'日本'}</button>)}</div>{market==='JP' ? <select aria-label="ローテーション図の比較指数" value={japan} onChange={e=>setJapan(e.target.value)}><option value="^N225">日経平均比</option><option value="1306">TOPIX（1306）比</option></select> : <small>S&amp;P 500（SPY）比</small>}</div>
    {changes.length>0 && <details open><summary>直近5取引日で局面が変わったETF（{changes.length}）</summary><div className="nf-transitions">{changes.map(r=><button key={r.symbol} onClick={()=>pick(r.symbol)}>{r.symbol} {r.name}　{r.prior} → {r.state}</button>)}</div></details>}
    <div className="nf-rotation-grid"><svg viewBox="0 0 410 375" aria-label="相対強弱と勢いの四象限図">
      <rect x="22" y="19" width="366" height="338" fill="#101814" stroke="#38453e"/><path d="M205 19V357 M22 188H388" stroke="#6b7870" strokeDasharray="4 4"/>
      {[[31,37,'改善'],[352,37,'優位'],[31,348,'劣後'],[352,348,'減速']].map(([a,b,t])=><text key={t} x={a} y={b} fill="#97aba1" fontSize={11}>{t}</text>)}
      <text x="205" y="373" textAnchor="middle" fill="#a6b4ad" fontSize="10">相対強弱 →</text><text x="10" y="188" transform="rotate(-90 10 188)" textAnchor="middle" fill="#a6b4ad" fontSize="10">勢い →</text>
      <defs>{rows.map(r=><marker id={'nf-arrow-'+r.symbol} key={r.symbol} viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto"><path d="M0 0L10 5L0 10Z" fill={r.color}/></marker>)}</defs>
      {[...rows.filter(r=>r.symbol!==active),...rows.filter(r=>r.symbol===active)].map(r=>{
        const last=r.tail.at(-1), prev=r.tail.at(-2);
        if(!last) return null;
        return <g key={r.symbol} data-etf={r.symbol} opacity={active && active!==r.symbol ? .12 : 1} role="button" tabIndex={0} aria-label={r.symbol+' '+r.name+'を強調'} aria-pressed={pin===r.symbol}
          onMouseEnter={()=>setHover(r.symbol)} onMouseLeave={()=>setHover('')} onFocus={()=>setHover(r.symbol)} onBlur={()=>setHover('')} onClick={()=>pick(r.symbol)} onKeyDown={e=>{if(e.key==='Enter'||e.key===' '){e.preventDefault();pick(r.symbol);}}}>
          <polyline points={r.tail.map(p=>x(p)+','+y(p)).join(' ')} fill="none" stroke={r.color} strokeWidth={active===r.symbol?1.3:0.65}/>
          {r.tail.map((p,i)=><circle key={p.date} cx={x(p)} cy={y(p)} r={i===r.tail.length-1?3.5:2} fill={r.color}><title>{r.name} · {p.date}　強弱 {p.x.toFixed(2)} / 勢い {p.y.toFixed(2)}</title></circle>)}
          {prev && <line x1={x(prev)} y1={y(prev)} x2={x(last)} y2={y(last)} stroke={r.color} strokeWidth="0.9" markerEnd={'url(#nf-arrow-'+r.symbol+')'}/>}
          <text x={x(last)+(x(last)>330?-5:5)} y={y(last)-3} textAnchor={x(last)>330?'end':'start'} fontSize="10" fontWeight="bold" fill={r.color}>{r.symbol}</text>
        </g>;
      })}
    </svg><div className="nf-rot-list">{rows.map(r=><button key={r.symbol} aria-pressed={pin===r.symbol} className={active===r.symbol?'active':''}
      onMouseEnter={()=>setHover(r.symbol)} onMouseLeave={()=>setHover('')} onFocus={()=>setHover(r.symbol)} onBlur={()=>setHover('')} onClick={()=>pick(r.symbol)}>
      <span style={{color:r.color}}>● {r.symbol}</span><span>{r.name}</span><small>{r.state||'欠測'}</small><b className={r.change==null?'':r.change>=0?'pos':'neg'}>{r.change==null?'—':(r.change>0?'+':'')+r.change.toFixed(1)+'%'}</b></button>)}</div></div>
    <p>横軸はETF／指数の20取引日移動平均比、縦軸はその強弱の5取引日移動平均比です。中心はともに100。各点は5取引日刻み、矢印は直近の進行方向、右端の％は指数対比の20取引日騰落率です。</p>
  </section>;
}
