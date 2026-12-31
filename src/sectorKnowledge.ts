import type { FlowNews } from './sectorFlow';

export const relationships = ['BOOSTS','SUPPRESSES','CONTROLS','BELONGS_TO','SUPPLIES_TO','CORRELATED_NEGATIVE'] as const;
export type Relation = typeof relationships[number];
export interface Edge {
  from: string; relation: Relation; to: string; condition: string; evidence: string;
  source?: string; newsId?: string; model?: string; excluded?: boolean;
}
export interface Extraction {status:'ready'|'unavailable';edges:Edge[];model?:string;updated:string}
// 各行は出発点、関係、到達点、発動条件、根拠。条件の異なる同一ペアも保持する。
const supplied = `FRB|CONTROLS|米政策金利|利上げ|FOMCの0.25ポイントの利上げという事例。
NVIDIA|SUPPRESSES|NASDAQ|辞任、解任、問題、急落|NVIDIAを巡る問題がAI関連株の重しになる局面。
半導体輸出規制|CONTROLS|NVIDIA|中国、規制対象|中国向けの対象チップへのアクセスが制限される。
NVIDIA|BOOSTS|NASDAQ|反発、上昇、好決算|NVIDIAを含むテック株の上昇が指数を支える。
FRB|CONTROLS|12月の米利上げ|12月、12月会合|12月会合での政策判断に関する観測。
半導体輸出規制|SUPPRESSES|NVIDIA|強化、販売制限、禁輸|規制強化は中国向け半導体販売を圧迫し得る。
イラン戦争|BOOSTS|WTI原油|供給、戦争、戦闘|供給懸念が強まる場合に原油価格が上昇する。
NVIDIA|BELONGS_TO|米半導体セクター|NVIDIA、エヌビディア|半導体メーカーとして所属する。
インド準備銀行|CONTROLS|インド政策金利|利上げ、利下げ|インド準備銀行の政策決定。
米CPI|BOOSTS|米政策金利|粘着、上振れ、インフレ加速|持続的なインフレが利上げ観測を強める。
量子コンピューター|SUPPRESSES|ビットコイン|暗号、計算能力|将来、十分な計算能力に達する場合の暗号リスク仮説。
FRB|CONTROLS|米政策金利|インフレ抑制|物価安定のために政策金利を調整する。
人工知能|SUPPRESSES|ビットコイン|暗号技術、暗号の弱点|暗号の安全性に重大な弱点が見つかる場合の仮説。
FRB|CONTROLS|米政策金利|フェデラルファンド、FOMC|FF金利の誘導目標を設定する。
米政策金利|SUPPRESSES|米CPI|利上げ、金融引き締め|引き締めによる需要減速を通じた遅行効果。
米政策金利|SUPPRESSES|米CPI|高金利、インフレ抑制|高金利の持続が需要と物価に影響する。
OpenAI|SUPPRESSES|NASDAQ|売上未達、目標に届か、売上目標に届か|売上目標の未達報道がAI関連株の成長期待を弱める。
米中貿易休戦|SUPPRESSES|米中貿易摩擦|延長、合意|貿易休戦の延長が当面の緊張を和らげる。
ホリデーシーズン消費支出|BOOSTS|小売セクター|増加、好調、1兆ドル|年末商戦の需要増が小売を支える。
ロシア・ウクライナ休戦合意|SUPPRESSES|ロシア・ウクライナ戦争|休戦、停戦|履行期間中の戦闘を抑える。
AIインフラ資金調達コスト|SUPPRESSES|アジア株式市場|懸念、上昇、調達難|AI設備投資の資金調達懸念が関連するアジア株に波及する。
Nscale|SUPPRESSES|NASDAQ|資金調達の遅れ、建設停止|資金調達難と拠点建設の停止がAI関連株の重しになる。
テンセント|BOOSTS|ユービーアイソフト|借り換え、支援|債務借り換えの支援が財務懸念を緩和する。
WTI原油|SUPPRESSES|米CPI|緩和、原油安、下落|原油価格が下がる場合、エネルギー経由で総合CPIを押し下げる。
米政策金利|SUPPRESSES|NASDAQ|利上げ、金利上昇、追加利上げ|割引率上昇が成長株の評価を圧迫する。
米政策金利|SUPPRESSES|米CPI|政策金利引き上げ|利上げの物価抑制効果には時間差がある。
人工知能|BOOSTS|サイバー攻撃被害|攻撃者、攻撃被害|攻撃能力の高度化で被害が増えるシナリオ。
航空燃料|SUPPRESSES|航空セクター|上昇、燃料高|燃料費上昇が航空会社の採算を圧迫する。
FRB|SUPPRESSES|米10年債利回り|安心、ハト派|会見が安心感を与えた際の債券買いで長期利回りが低下する。
WTI原油|BOOSTS|米CPI|上昇、原油高、急騰|エネルギー価格の上昇が総合物価に転嫁される。
FRB|SUPPRESSES|ビットコイン|追加利上げ、引き締め|金融引き締め観測がリスク資産の負担になる。
シリア内戦|SUPPRESSES|シリア経済|内戦、戦闘|破壊や経済活動の中断で生産が減少する。
NVIDIA|SUPPLIES_TO|Megaspeed|顧客、チップ、輸出|先端チップの販売先としての供給関係。
タンカーへの攻撃|BOOSTS|WTI原油|攻撃、供給懸念|海上輸送のリスクが原油供給への不安を強める。
米食品医薬品局|SUPPRESSES|Cogent Biosciences|追加措置、安全管理|追加の安全管理措置が開発と承認の見通しを圧迫する。
FRB|CONTROLS|米国の小口免税制度廃止|要確認|提供された根拠は米金利の決定についてで、この制度の管轄を裏付けない。
NASDAQ|BOOSTS|米国債先物|テック株下落、株安、安全資産|テック株が下落する場合の逃避需要が米国債を支える。
ガス紛争の和解金|SUPPRESSES|リライアンス・インダストリーズ|和解、支払い|約17.7億ドルの和解金が資金負担になる。
EU移民・庇護協定|BOOSTS|未成年者の移民拘禁|拘禁、国境手続き|国境手続きに伴う拘禁増加を懸念する見解。
EU移民・庇護協定|CONTROLS|EU加盟国の国境庇護手続き|国境、庇護手続き|協定が加盟国に手続きの実施を求める。
量子コンピューティングセクター|SUPPRESSES|企業のデジタルセキュリティ|暗号、計算能力|計算能力が一定水準に達した場合の暗号リスク。
量子コンピューティングセクター|BOOSTS|創薬研究|分子、創薬|分子シミュレーションによる創薬支援の仮説。
企業のAI導入|BOOSTS|フォワードデプロイドエンジニア需要|導入、実装|AIを実務に組み込む人材への需要が拡大する。
フォワードデプロイドエンジニア人材不足|BOOSTS|フォワードデプロイドエンジニア給与水準|不足、採用難|英国での人材不足が給与水準を押し上げる事例。
年金給付のインフレ連動|SUPPRESSES|フランス2027年度予算の歳出削減|連動、物価|年金の物価連動により予定された歳出削減が縮小する。
テクニカス・レウニダス|BELONGS_TO|IBEX 35|採用、構成銘柄|スペインの株価指数への所属。
Advent International|BOOSTS|Sify Infinit Spaces|出資、投資、invest|IPO前の出資交渉が資金調達を支える可能性。
カタルーニャ分離主義|BOOSTS|Voxへの支持|反対、支持|分離主義への反対が支持拡大の一因になる。
450億ユーロのウクライナ融資|BOOSTS|EU債のソブリン債認定|認定、要請|融資を機に認定を求める議論が強まる。
AI株|CORRELATED_NEGATIVE|インド株式市場|分散、資金移動|AI株から投資資金が分散する局面での逆相関仮説。`;
export const baseEdges: Edge[] = supplied.split('\n').map(line=>{
  const [from,relation,to,condition,evidence]=line.split('|');
  return {from,relation:relation as Relation,to,condition,evidence,excluded:condition==='要確認'};
});
export const extensions: Edge[] = [
  {from:'AIインフラ資金調達コスト',relation:'SUPPRESSES',to:'米半導体セクター',condition:'懸念、債務、調達難',evidence:'設備投資の延期がGPUの発注に及ぶ場合の検証仮説。'},
  {from:'NVIDIA',relation:'SUPPRESSES',to:'米半導体セクター',condition:'辞任、解任',evidence:'経営の不確実性が同業他社のリスク評価に波及する場合。'},
  {from:'WTI原油',relation:'BOOSTS',to:'航空燃料',condition:'原油高、上昇、急騰',evidence:'原油高が精製品価格に転嫁される場合。'},
  {from:'円高',relation:'SUPPRESSES',to:'日本の輸出関連株',condition:'円高、円上昇',evidence:'海外売上の円換算額が減る場合。'},
];
export const relationNames: Record<Relation,string>={BOOSTS:'押し上げ',SUPPRESSES:'押し下げ',CONTROLS:'決定・制約',BELONGS_TO:'所属',SUPPLIES_TO:'供給',CORRELATED_NEGATIVE:'逆相関候補'};
const aliases: Record<string,string[]>={
  NVIDIA:['エヌビディア','NVDA','フアンCEO','ジェンスン・フアン'],FRB:['FOMC','米連邦準備制度'],NASDAQ:['ナスダック','米ハイテク','テック株'],米CPI:['米消費者物価','米国CPI'],
  米政策金利:['米国政策金利','FF金利','フェデラルファンド金利','米利上げ','米国の追加利上げ'],WTI原油:['原油','WTI'],AIインフラ資金調達コスト:['AIインフラの資金調達','AI設備投資の資金調達','CoreWeave','コアウィーブ'],
  人工知能:['AIモデル','AIエージェント'],インド準備銀行:['RBI'],米食品医薬品局:['FDA'],テンセント:['Tencent'],航空燃料:['ジェット燃料'],半導体輸出規制:['半導体の輸出規制','チップ輸出規制'],
};
export const instruments:Record<string,string>={NASDAQ:'QQQ・XLK',米半導体セクター:'SOXX・SMH・2644',小売セクター:'XLY・1630',航空セクター:'1628',日本の輸出関連株:'1622・1625',アジア株式市場:'1306（日本部分）',WTI原油:'XLE・1618（関連株）',企業のデジタルセキュリティ:'HACK（関連株）',創薬研究:'XLV・1621（関連株）'};
export interface Forecast { path: Edge[]; related?: string }
export function inferNews(news:FlowNews, learned:Edge[]):Forecast[] {
  const text=(news.title+' '+news.summary).toLowerCase();
  const contains=(s:string)=>text.includes(s.toLowerCase());
  const matches=(e:Edge)=>e.condition.split('、').some(contains);
  const known=[...baseEdges,...extensions,...learned].filter(e=>!e.excluded);
  const starts=known.filter(e=>e.newsId===news.id || ([e.from,...(aliases[e.from]||[])].some(contains) && matches(e)));
  const paths: Edge[][]=starts.map(e=>[e]);
  for(let cursor=0;cursor<paths.length && paths.length<90;cursor++){
    const path=paths[cursor],last=path.at(-1)!;
    if(path.length>=3 || !['BOOSTS','SUPPRESSES'].includes(last.relation)) continue;
    for(const next of known.filter(e=>e.from===last.to && !path.some(p=>p.from===e.to))){
      // 符号を反転させる条件は明示する。金利低下を「利上げ」ルールに流さない。
      const signals=next.condition.split('、');
      const compatible=last.relation==='BOOSTS' ? /上昇|急騰|原油高|利上げ|引き締め/ : /下落|株安|原油安|緩和/;
      if(!signals.some(s=>compatible.test(s))) continue;
      paths.push([...path,next]);
    }
  }
  const seen=new Set<string>();
  return paths.filter(path=>{
    const key=path.map(e=>[e.from,e.relation,e.to].join('/')).join('>');
    if(seen.has(key))return false; seen.add(key);return true;
  }).map(path=>({path,related:instruments[path.at(-1)!.to]}));
}
