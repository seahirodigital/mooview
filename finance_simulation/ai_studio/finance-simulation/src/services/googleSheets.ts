// MooView サーバーを経由して、Apps Script を正規データストアとして利用する。

export interface GoogleSheetsSyncConfig {
  spreadsheetId: string;
  autoSync: boolean;
  lastSyncedAt: string | null;
}

export const DEFAULT_SHEETS_CONFIG: GoogleSheetsSyncConfig = {
  spreadsheetId: '1UZMJo5BEIux1sQku5aMfDM2_DjYAlG1vHTfncVHc2n4',
  autoSync: true,
  lastSyncedAt: null,
};

// 旧台帳（移行前）のスプレッドシート。端末の保存設定に残っていると
// 実績の無い旧シートを読み続けてしまうため、正本へ自動で移行する。
const LEGACY_SPREADSHEET_IDS = new Set([
  '1RTOkvn7eV6ddcvGEPIgPYRgHqkVEswUZ6avz_FV6P3A',
]);

export function normalizeSheetsConfig(saved: unknown): GoogleSheetsSyncConfig {
  const config = saved && typeof saved === 'object'
    ? saved as Partial<GoogleSheetsSyncConfig>
    : {};
  const spreadsheetId = String(config.spreadsheetId || '').trim();
  return {
    spreadsheetId: !spreadsheetId || LEGACY_SPREADSHEET_IDS.has(spreadsheetId)
      ? DEFAULT_SHEETS_CONFIG.spreadsheetId
      : spreadsheetId,
    autoSync: config.autoSync !== false,
    lastSyncedAt: config.lastSyncedAt ?? null,
  };
}

// 配当実績は系列×月でマージする。片側が空でも、もう片側の実績を消さない。
export function mergeDividendActuals(
  base: Record<string, Record<string, number>> | undefined,
  incoming: Record<string, Record<string, number>> | undefined,
): Record<string, Record<string, number>> {
  const merged: Record<string, Record<string, number>> = {};
  for (const source of [base, incoming]) {
    if (!source || typeof source !== 'object') continue;
    for (const [seriesId, byMonth] of Object.entries(source)) {
      if (!byMonth || typeof byMonth !== 'object') continue;
      merged[seriesId] = { ...(merged[seriesId] || {}) };
      for (const [monthKey, value] of Object.entries(byMonth)) {
        const amount = Number(value);
        if (/^\d{4}-\d{2}$/.test(monthKey) && Number.isFinite(amount)) {
          merged[seriesId][monthKey] = amount;
        }
      }
    }
  }
  return merged;
}

export interface FinanceSheetState {
  assets: any[];
  dividendStocks: any[];
  expenses: any[];
  incomes?: any[];
  sicknessSchedule?: any[];
  simulationConfig?: any;
  timelineColumns?: any[];
  monthlyOverrides?: any;
  customDividendFrequencies?: any[];
  customAssetCategories?: any[];
  customLabels?: Record<string, string>;
  categoryOrder?: string[];
  assetTableLayout?: { columnOrder?: string[]; columnWidths?: Record<string, number> };
  customStyles?: { cells?: Record<string, unknown>; rows?: Record<string, unknown>; cols?: Record<string, unknown> };
  dividendActuals?: Record<string, Record<string, number>>;
  monthlySnapshots?: Record<string, unknown>;
  manualCellOverrides?: Record<string, Record<string, number>>;
}

export interface FinanceCloudSnapshot {
  state: FinanceSheetState;
  revision: string;
  updatedAt: string;
  spreadsheetId?: string;
}

/** スプレッドシート上の表構造と画面のデータ構造を確認しやすくするクリップボード用整形。 */
export function formatDataForGoogleSheets(state: FinanceSheetState) {
  const assetsRows = [
    ['カテゴリ', '資産名称', 'ティッカー', '保有枚数/口数', '平均取得単価', '現在値', '残高(万円)', '金融機関'],
    ...state.assets.map((asset: any) => [asset.category, asset.name, asset.ticker || '', asset.shares || 0, asset.averageCost || 0, asset.currentPrice || '', asset.amount, asset.institution || '']),
  ];
  const dividendRows = [
    ['ティッカー', '銘柄名', '市場', '投資額(万円)', '想定利回り(%)', '分配頻度', 'ポートフォリオ除外'],
    ...state.dividendStocks.map((stock: any) => [
      stock.ticker,
      stock.name,
      stock.market,
      stock.investedAmount,
      stock.estimatedYield,
      stock.customFrequencyLabel || stock.frequency || 'monthly',
      Boolean(stock.excludeFromPortfolio),
    ]),
  ];
  const expensesRows = [
    ['項目名', '分類', '月額(万円)'],
    ...state.expenses.map((expense: any) => [expense.name, expense.category, expense.amount]),
  ];
  return { assetsRows, dividendRows, expensesRows };
}

async function requestFinanceSync<T>(path: string, init?: RequestInit): Promise<T> {
  const response = await fetch(`/api/finance-simulation/${path}`, {
    ...init,
    cache: 'no-store',
    headers: { 'Content-Type': 'application/json', ...(init?.headers || {}) },
  });
  const payload = await response.json().catch(() => ({}));
  if (!response.ok) {
    throw new Error(payload.error || 'Google スプレッドシート連携に失敗しました。');
  }
  return payload as T;
}

export async function pushToGoogleSheet(
  spreadsheetId: string | undefined,
  _accessToken: string,
  state: FinanceSheetState,
): Promise<{ success: boolean; message: string; snapshot?: FinanceCloudSnapshot }> {
  try {
    const result = await requestFinanceSync<FinanceCloudSnapshot & { message?: string }>('sync', {
      method: 'PUT',
      body: JSON.stringify({ spreadsheetId: spreadsheetId || undefined, state }),
    });
    return {
      success: true,
      message: result.message || 'クラウド元帳へ保存しました。',
      snapshot: result.state ? result : undefined,
    };
  } catch (error) {
    return { success: false, message: error instanceof Error ? error.message : '書き込みに失敗しました。' };
  }
}

export async function pullFromGoogleSheet(
  spreadsheetId: string | undefined,
  _accessToken: string,
): Promise<{ success: boolean; data?: FinanceSheetState; snapshot?: FinanceCloudSnapshot; message: string }> {
  try {
    const query = spreadsheetId ? `?spreadsheetId=${encodeURIComponent(spreadsheetId)}` : '';
    const result = await requestFinanceSync<FinanceCloudSnapshot & { message?: string }>(
      `sync${query}`,
    );
    return {
      success: true,
      data: result.state,
      snapshot: result.state ? result : undefined,
      message: result.message || 'クラウド元帳から読み込みました。',
    };
  } catch (error) {
    return { success: false, message: error instanceof Error ? error.message : '読み込みに失敗しました。' };
  }
}
