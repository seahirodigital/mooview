export type TabType = 'assets' | 'dividend' | 'simulation' | 'living';

// Living expense row
export interface ExpenseItem {
  id: string;
  name: string;
  amount: number; // 基準月額 (万円)
  category: 'fixed' | 'variable' | 'tax' | 'spot' | 'other';
  note?: string;
}

// Cash inflow item (Dividend, Allowance, Side-income, etc.)
export interface IncomeItem {
  id: string;
  name: string;
  amount: number; // 基準月額 (万円)
  category?: 'dividend' | 'allowance' | 'affiliate' | 'salary' | 'other';
  isRecurring: boolean;
  note?: string;
}

export type DividendFrequency = 'monthly' | 'semi_annual' | 'quarterly' | 'annual' | 'custom';

export interface CustomDividendFrequency {
  label: string;
  payoutMonths: number[];
}

// High dividend holding
export interface DividendStock {
  id: string;
  linkedAssetId?: string; // 資産一覧の対応行を特定する固有ID
  ticker: string; // e.g. QQQI, IWMI, 5G, SPY
  name: string;
  market: 'US' | 'JP_TRUST' | 'JP_ETF' | 'OTHER';
  allocationPercent?: number; // target allocation %
  investedAmount: number; // in 万円 (e.g. 500 = 5,000,000 yen)
  shares?: number; // 保有枚数・口数
  averageCost?: number; // 平均取得単価 (円またはドル)
  currentPrice?: number; // MooViewチャートビューで取得した現在値
  estimatedYield: number; // Annual yield % (e.g. 13.0 for 13%)
  /** 配当タブで手入力した利回り。資産一覧との同期時も自動取得値で上書きしない。 */
  estimatedYieldIsManual?: boolean;
  /** 投資額（現在評価額）を手入力した。株価×保有枚数の自動再計算で上書きしない。 */
  amountIsManual?: boolean;
  usTaxRate: number; // e.g. 10 (%)
  jpTaxRate: number; // e.g. 20 (%)
  frequency?: DividendFrequency; // 毎月型('monthly') | 年2回型('semi_annual') | 年4回型('quarterly') | 年1回型('annual') | カスタム('custom')
  customFrequencyLabel?: string;
  payoutMonths?: number[]; // e.g. [1,2,3,4,5,6,7,8,9,10,11,12] or [6,12]
  payoutDay?: number; // e.g. 18th
  manualMonthlyDividend?: number; // Optional override in 万円
  /** trueの場合、投資額を高配当ポートフォリオ（円グラフ・投資額集計）から除外する。配当金額は集計する。 */
  excludeFromPortfolio?: boolean;
  note?: string;
}

// Asset management item
export type BuiltInAssetCategory = 'cash' | 'core_stocks' | 'dividend_stocks' | 'illiquid_other';
// ユーザーが追加する区分も同じ資産・月次・スプシのキーとして扱う。
export type AssetCategory = BuiltInAssetCategory | string;

export interface CustomAssetCategory {
  id: string;
  label: string;
  color: string;
}

export interface AssetItem {
  id: string;
  linkedDividendId?: string; // 配当一覧の対応行を特定する固有ID
  category: AssetCategory;
  name: string;
  ticker?: string;
  amount: number; // in 万円
  shares?: number; // 保有枚数・口数
  averageCost?: number; // 平均取得単価 (円またはドル)
  currentPrice?: number; // MooViewチャートビューで取得した現在値
  estimatedYield?: number; // 配当利回り (%)
  /** 配当タブまたは資産一覧で手入力した利回り。 */
  estimatedYieldIsManual?: boolean;
  /** 現在評価額を手入力した。株価×保有枚数の自動再計算で上書きしない。 */
  amountIsManual?: boolean;
  payoutDay?: number; // 支払日
  payoutMonths?: number[]; // 支払月
  institution?: string; // e.g. 住信SBI, MUFJ, 新生, JRE, 楽天, Webull
  monthlyContribution?: number; // 定期積立 (万円/月)
  note?: string;
  lastUpdated?: string;
}

export interface CustomCellStyle {
  bg?: string; // hex or color class
  color?: string;
  fontWeight?: 'normal' | 'bold' | 'semibold';
  fontStyle?: 'normal' | 'italic';
  textDecoration?: 'none' | 'underline' | 'line-through';
}

// 資産一覧の列配置もクラウド元帳に保存し、PC・スマホで同じ順序を再現する。
export interface AssetTableLayout {
  columnOrder: string[];
  columnWidths: Record<string, number>;
}

export interface TimelineColumn {
  id: string; // e.g. "2026-01", "2026-09", "2027-01", "custom_xxx"
  label: string;
  year?: number;
  month?: number;
  isCurrent?: boolean;
  isCustom?: boolean;
}

export interface CustomStylesState {
  cells: Record<string, CustomCellStyle>; // key: `${rowId}_${colId}`
  rows: Record<string, CustomCellStyle>; // key: rowId
  cols: Record<string, CustomCellStyle>; // key: colId
}

// Sickness allowance month entry (from spreadsheet)
export interface SicknessAllowanceMonth {
  month: string; // e.g. "2026/01"
  calendarDays: number; // e.g. 31
  businessDays: number; // e.g. 19
  amount: number; // in 万円 (e.g. 66.1)
  received: boolean;
}

// Lump sum inflow (相続, 退職金, 不動産売却 等)
export interface LumpSumItem {
  id: string;
  year: number; // 何年後 (1〜35)
  amount: number; // 万円
  label: string; // 例: "相続", "特別臨時金"
}

// Simulation parameters
export interface SimulationConfig {
  years: number; // 0〜10年後
  currentCoreAmount: number; // in 万円
  monthlyInvestment: number; // in 万円 / month
  baseAnnualRate: number; // e.g. 10 (%) - mid
  bullAnnualRate: number; // e.g. 15 (%) - max
  bearAnnualRate: number; // e.g. -7 (%) - bear mid
  minAnnualRate?: number; // e.g. 7 (%) - min
  bearMinAnnualRate?: number; // e.g. -5 (%) - bear min
  bearMaxAnnualRate?: number; // e.g. -10 (%) - bear max
  fireTargetAmount?: number; // e.g. 10000 (1億円)
  reinvestDividends: boolean;
  marketCrashYear?: number;
  lumpSums?: LumpSumItem[]; // 臨時金リスト
  // Aliases for convenience
  baseReturnRate?: number;
  bullReturnRate?: number;
  bearReturnRate?: number;
  coreGrowthRate?: number; // コア株式の個別成長率 (%)
  dividendGrowthRate?: number; // 高配当ポートフォリオの個別成長率 (%)
  minReturnRate?: number;
  bearMinReturnRate?: number;
  bearMaxReturnRate?: number;
  targetAmount?: number;
}

// 配当実績: 系列ID -> 'YYYY-MM' -> 実績額（万円、手入力）。
// 系列は銘柄IDに加え、過去実績用の証券会社別系列（broker_*）を含む。
// 過去月は証券会社別、今後は銘柄別に入力し、同じ月に両方入れると二重計上になる。
export type DividendActuals = Record<string, Record<string, number>>;

export const DIVIDEND_ACTUAL_BROKERS = [
  { id: 'broker_matsui', label: '松井証券' },
  { id: 'broker_sbi', label: 'SBI証券' },
  { id: 'broker_webull', label: 'Webull証券' },
] as const;

// 月末固定スナップショット: 'YYYY-MM' -> 固定値。過去月はこれを表示し、
// リアルタイム同期や現在値の変化では書き換えない。
export interface MonthlySnapshot {
  monthKey: string; // 'YYYY-MM'
  frozenAt: string; // ISO日時
  categoryTotals: Record<string, number>; // 万円（core_stocks等＋カスタム区分）
  netWorth: number; // 万円
  dividendActualTotal: number; // その月の配当実績合計（万円）
  incomeTotal?: number; // 万円
  expenseTotal?: number; // 万円
}
export type MonthlySnapshots = Record<string, MonthlySnapshot>;
