import React,{useState} from 'react';
import type { FlowNews } from '../sectorFlow';
import {baseEdges,extensions,inferNews,relationNames,type Edge,type Extraction} from '../sectorKnowledge';

export function KnowledgeLibrary({learned}:{learned:Edge[]}) {
  const [filter,setFilter]=useState('');
  const edges=[...baseEdges,...extensions,...learned];
  const nodes=new Set(edges.flatMap(e=>[e.from,e.to]));
  const query=filter.trim().toLowerCase();
  const rows=edges.filter(e=>[e.from,e.to,e.condition,e.evidence,relationNames[e.relation]].some(s=>s.toLowerCase().includes(query)))
    .sort((a,b)=>a.from.localeCompare(b.from,'ja') || a.to.localeCompare(b.to,'ja') || a.relation.localeCompare(b.relation));
  return <section className="nf-panel"><h2>投資ナレッジグラフ</h2><p>{nodes.size}ノード · 提供された関係 {baseEdges.length}件 · 追加仮説 {extensions.length}件 · ニュースからの抽出 {learned.length}件</p>
    <label>ノード・条件を検索 <input type="search" value={filter} onChange={e=>setFilter(e.target.value)} placeholder="NVIDIA、米政策金利、原油…"/></label>
    <div className="nf-over"><table className="nf-edges"><thead><tr><th>起点</th><th>関係</th><th>波及先</th><th>発動条件・根拠</th></tr></thead><tbody>{rows.map((e,i)=><tr key={i}><td><button onClick={()=>setFilter(e.from)}>{e.from}</button></td><td>{relationNames[e.relation]} →</td><td><button onClick={()=>setFilter(e.to)}>{e.to}</button></td><td><strong>{e.excluded?'要確認・推論対象外':e.condition}</strong><br/>{e.evidence} {e.source&&<a href={e.source} target="_blank" rel="noreferrer">記事</a>}</td></tr>)}</tbody></table></div>
    {!rows.length&&<p>一致する関係はありません。</p>}</section>;
}
export function ForecastPanel({news,learned,result,onExtract}:{news:FlowNews;learned:Edge[];result?:Extraction;onExtract:()=>Promise<void>}) {
  const [busy,setBusy]=useState(false);
  const candidates=inferNews(news,learned);
  return <section className="nf-panel"><h2>ニュースからの波及仮説</h2><p>発表時点の見出し・概要に一致する条件から、直接・間接の波及先をたどります。</p>
    {candidates.slice(0,12).map(({path,related},i)=><div className="nf-phase" key={i}><small>{path.length}次 · {path.some(e=>e.newsId)?'記事から抽出':'ベースシナリオ'}</small>
      <h3>{path[0].from}{path.map((e,j)=><React.Fragment key={j}> → {e.to} <small>（{relationNames[e.relation]}）</small></React.Fragment>)}</h3>
      <p>{path.at(-1)!.evidence}{related&&<><br/>確認するETF：{related}</>}</p></div>)}
    {!candidates.length&&<p>該当する仮説はありません。</p>}
    <small>{result?.status==='ready' ? 'AI抽出済み · '+result.model+' · '+result.edges.length+'件' : result ? 'AI抽出は利用できません。現在は登録済みルールで照合しています。' : 'この記事のAI抽出は未実行です。'}</small>
    {result?.status!=='ready'&&<button disabled={busy} onClick={async()=>{setBusy(true);try{await onExtract();}finally{setBusy(false);}}}>{busy?'抽出中…':'記事の関係を抽出'}</button>}</section>;
}
