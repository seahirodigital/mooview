import {
  DEFAULT_GEMINI_CHART_MODEL,
  normalizeGeminiChartModelId,
  type GeminiChartModelId,
} from './geminiModels';

export const DISCLOSURE_TAGS = [
  '短信',
  '決算説明',
  '適時開示',
  '上方修正',
  '下方修正',
  '業績修正',
  '増配',
  '自己株買い',
  '有報',
  'NOISE',
  'その他',
] as const;

export const DEFAULT_DISCLOSURE_NOISE_KEYWORDS = [
  '収益分配金見込額',
  'ETFの収益分配金',
  '譲渡制限付株式報酬',
  '株式報酬としての自己株式',
  '株式報酬としての新株式',
] as const;

export type DisclosureTag = typeof DISCLOSURE_TAGS[number];
export type DisclosureSource = 'edinet' | 'edinet-db' | 'tdnet' | 'tdnet-scrape';
export type DisclosureSourceGroup = 'edinet' | 'tdnet';
export type DisclosureSummaryProvider = 'gemini' | 'mlx';

export interface DisclosurePriorityFilter {
  id: string;
  label: string;
  description: string;
  keywords: string[];
  enabled: boolean;
}

// 過去の開示タイトルを分類して、投資判断に直結しやすい語群だけを通知対象にする。
export const DEFAULT_DISCLOSURE_PRIORITY_FILTERS: DisclosurePriorityFilter[] = [
  { id: 'earnings', label: '決算・業績', description: '決算、業績予想、売上・利益の大幅な変化', keywords: ['決算短信', '業績予想', '通期予想', '上方修正', '下方修正', '業績修正'], enabled: true },
  { id: 'shareholder-return', label: '配当・株主還元', description: '配当、優待、自己株式の取得・消却', keywords: ['配当', '増配', '減配', '自己株式', '自己株買い', '株主優待'], enabled: true },
  { id: 'capital-policy', label: '資本政策', description: '株式分割、増資、社債、新株予約権', keywords: ['株式分割', '公募増資', '第三者割当', '新株予約権', '転換社債', '社債'], enabled: true },
  { id: 'ma', label: 'M&A・再編', description: '買収、売却、TOB、合併、事業譲渡', keywords: ['株式取得', '株式譲渡', '買収', 'TOB', '公開買付', '合併', '会社分割', '事業譲渡'], enabled: true },
  { id: 'contract', label: '大型案件', description: '大型受注、提携、主要顧客・製品の重要変化', keywords: ['大型受注', '受注', '業務提携', '資本業務提携', '契約締結', '販売開始'], enabled: true },
  { id: 'risk', label: '重要リスク', description: '不祥事、訴訟、行政処分、事故、継続企業の懸念', keywords: ['不適切', '不正', '調査委員会', '訴訟', '行政処分', '事故', '継続企業の前提'], enabled: true },
];

export const DEFAULT_DISCLOSURE_GEMINI_PROMPT = `あなたは日本株の企業開示を読むアナリストです。
添付されたPDFを読み、投資家が短時間で重要点を把握できる日本語要約を作成してください。

次の順序で出力してください。
1. 開示の結論
2. 重要な数値・変更点
3. 業績・財務・株主への影響
4. 今後確認すべき点

推測と事実を明確に分け、資料にない数値を作らないでください。
訂正資料の場合は、訂正前後の差を優先して説明してください。`;

export const DEFAULT_TDNET_GEMINI_PROMPT = `あなたは日本株の適時開示を読むアナリストです。
添付されたTDNET資料を読み、株価への影響を短時間で判断できる日本語要約を作成してください。

次の順序で出力してください。
1. 開示の結論
2. ポジティブ・ネガティブ・中立の判定と理由
3. 重要な数値・業績予想・配当・自己株式の変更点
4. 株価と株主への想定影響
5. 今後確認すべき点

推測と事実を明確に分け、資料にない数値を作らないでください。
訂正資料の場合は、訂正前後の差を優先して説明してください。`;

export interface DisclosureSettings {
  newDisclosureNotificationsEnabled: boolean;
  tdnetDisclosureNotificationsEnabled: boolean;
  summaryNotificationsEnabled: boolean;
  geminiPrompt: string;
  tdnetGeminiPrompt: string;
  geminiModel: GeminiChartModelId;
  edinetPollMinutes: number;
  edinetDbPollMinutes: number;
  tdnetPollMinutes: number;
  tdnetScrapePollMinutes: number;
  backfillDays: number;
  noiseFilterKeywords: string[];
  priorityFilters: DisclosurePriorityFilter[];
}

export interface DisclosureApiSettings extends DisclosureSettings {
  apiConfigured: {
    edinet: boolean;
    edinetDb: boolean;
    tdnet: boolean;
    gemini: boolean;
    mlx: boolean;
    discord: boolean;
  };
}

export interface DisclosureListItem {
  id: number;
  source: DisclosureSource;
  sourceDocumentId: string;
  companyId: number | null;
  companyName: string;
  edinetCode: string | null;
  secCode: string | null;
  tickerCode: string | null;
  title: string;
  tag: DisclosureTag;
  publishedAt: string;
  discoveredAt: string;
  documentUrl: string | null;
  downloadUrl: string | null;
  sourceUrl: string | null;
  irUrl: string | null;
  edinetDbCompanyUrl: string | null;
  buffettCodeUrl: string | null;
  pdfAvailable: boolean;
  isLargeCap: boolean;
  companyNotifyEnabled: boolean;
  edinetCompanyNotifyEnabled: boolean;
  tdnetCompanyNotifyEnabled: boolean;
  summaryText: string | null;
  summaryModel: string | null;
  summaryUpdatedAt: string | null;
  summaryUrl: string | null;
}

export interface DisclosureListResponse {
  items: DisclosureListItem[];
  total: number;
  page: number;
  pageSize: number;
}

export interface DisclosureCompany {
  id: number;
  name: string;
  edinetCode: string | null;
  secCode: string | null;
  tickerCode: string | null;
  irUrl: string | null;
  buffettCodeUrl: string | null;
  topix100: boolean;
  nikkei225: boolean;
  isLargeCap: boolean;
  notifyEnabled: boolean;
  edinetNotifyEnabled: boolean;
  tdnetNotifyEnabled: boolean;
  updatedAt: string;
}

export interface DisclosureSyncSourceStatus {
  configured: boolean;
  running: boolean;
  baselineComplete: boolean;
  lastAttemptAt: string | null;
  lastSuccessAt: string | null;
  lastError: string | null;
}

export interface DisclosureSyncStatus {
  databasePath: string;
  largeCapCount: number;
  disclosureCount: number;
  sources: {
    edinet: DisclosureSyncSourceStatus;
    edinetDb: DisclosureSyncSourceStatus;
    tdnet: DisclosureSyncSourceStatus;
    tdnetScrape: DisclosureSyncSourceStatus;
  };
  mlxWorker: {
    configured: boolean;
    connected: boolean;
    connectedAt: string | null;
    lastError: string | null;
    queuedJobs: number;
    activeJobs: number;
  };
}

export interface DisclosurePriorityAnalysis {
  id: string;
  label: string;
  enabled: boolean;
  historicalMatches: number;
  keywords: string[];
}

export interface DisclosureMlxPrompt {
  source: DisclosureSourceGroup;
  text: string;
  updatedAt: string | null;
  path: string;
}

export interface DisclosureSyncRunSourceResult {
  source: DisclosureSource;
  configured: boolean;
  status: 'completed' | 'not-configured' | 'failed';
  processed: number;
  added: number;
  error: string | null;
}

export interface DisclosureSyncRunResult {
  message: string;
  processed: number;
  added: number;
  pruned: number;
  disclosureCount: number;
  backfillDays: number;
  startedAt: string;
  completedAt: string;
  sources: DisclosureSyncRunSourceResult[];
}

export interface DisclosureSearchRefreshResult {
  message: string;
  query: string;
  matchedCompanies: number;
  processed: number;
  added: number;
  pruned: number;
  disclosureCount: number;
}

export const DEFAULT_DISCLOSURE_SETTINGS: DisclosureSettings = {
  newDisclosureNotificationsEnabled: false,
  tdnetDisclosureNotificationsEnabled: false,
  summaryNotificationsEnabled: false,
  geminiPrompt: DEFAULT_DISCLOSURE_GEMINI_PROMPT,
  tdnetGeminiPrompt: DEFAULT_TDNET_GEMINI_PROMPT,
  geminiModel: DEFAULT_GEMINI_CHART_MODEL,
  edinetPollMinutes: 5,
  edinetDbPollMinutes: 30,
  tdnetPollMinutes: 5,
  tdnetScrapePollMinutes: 1,
  backfillDays: 100,
  noiseFilterKeywords: [...DEFAULT_DISCLOSURE_NOISE_KEYWORDS],
  priorityFilters: DEFAULT_DISCLOSURE_PRIORITY_FILTERS.map((filter) => ({
    ...filter,
    keywords: [...filter.keywords],
  })),
};

function clampInteger(value: unknown, fallback: number, minimum: number, maximum: number): number {
  const numeric = Number(value);
  if (!Number.isFinite(numeric)) return fallback;
  return Math.min(maximum, Math.max(minimum, Math.round(numeric)));
}

export function normalizeDisclosureSettings(value: unknown): DisclosureSettings {
  const source = value && typeof value === 'object'
    ? value as Partial<DisclosureSettings>
    : {};
  const prompt = typeof source.geminiPrompt === 'string'
    ? source.geminiPrompt.trim().slice(0, 30_000)
    : '';
  const tdnetPrompt = typeof source.tdnetGeminiPrompt === 'string'
    ? source.tdnetGeminiPrompt.trim().slice(0, 30_000)
    : '';
  const noiseFilterKeywords = Array.isArray(source.noiseFilterKeywords)
    ? Array.from(new Set(source.noiseFilterKeywords
        .filter((keyword): keyword is string => typeof keyword === 'string')
        .map((keyword) => keyword.trim().slice(0, 100))
        .filter(Boolean)))
        .slice(0, 100)
    : [...DEFAULT_DISCLOSURE_NOISE_KEYWORDS];
  const suppliedFilters = Array.isArray(source.priorityFilters) ? source.priorityFilters : [];
  const suppliedById = new Map(suppliedFilters
    .filter((filter): filter is Partial<DisclosurePriorityFilter> & { id: string } => (
      Boolean(filter) && typeof filter === 'object' && typeof (filter as { id?: unknown }).id === 'string'
    ))
    .map((filter) => [filter.id, filter]));
  const priorityFilters = DEFAULT_DISCLOSURE_PRIORITY_FILTERS.map((defaultFilter) => {
    const supplied = suppliedById.get(defaultFilter.id);
    const keywords = Array.isArray(supplied?.keywords)
      ? Array.from(new Set(supplied.keywords
        .filter((keyword): keyword is string => typeof keyword === 'string')
        .map((keyword) => keyword.trim().slice(0, 100))
        .filter(Boolean))).slice(0, 30)
      : [...defaultFilter.keywords];
    return {
      ...defaultFilter,
      keywords: keywords.length > 0 ? keywords : [...defaultFilter.keywords],
      enabled: supplied?.enabled === undefined ? defaultFilter.enabled : supplied.enabled === true,
    };
  });
  return {
    newDisclosureNotificationsEnabled: source.newDisclosureNotificationsEnabled === true,
    tdnetDisclosureNotificationsEnabled: source.tdnetDisclosureNotificationsEnabled === true,
    summaryNotificationsEnabled: source.summaryNotificationsEnabled === true,
    geminiPrompt: prompt || DEFAULT_DISCLOSURE_GEMINI_PROMPT,
    tdnetGeminiPrompt: tdnetPrompt || DEFAULT_TDNET_GEMINI_PROMPT,
    geminiModel: normalizeGeminiChartModelId(source.geminiModel),
    edinetPollMinutes: clampInteger(source.edinetPollMinutes, 5, 1, 180),
    edinetDbPollMinutes: clampInteger(source.edinetDbPollMinutes, 30, 5, 720),
    tdnetPollMinutes: clampInteger(source.tdnetPollMinutes, 5, 1, 180),
    tdnetScrapePollMinutes: clampInteger(source.tdnetScrapePollMinutes, 1, 1, 60),
    backfillDays: clampInteger(source.backfillDays, 100, 1, 365),
    noiseFilterKeywords,
    priorityFilters,
  };
}
