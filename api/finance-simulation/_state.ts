// Vercel関数の同一インスタンス内だけで共有する軽量キャッシュ。
// 永続ストアはスプレッドシート（Apps Script）が正本で、ここはHobby枠の
// 関数・GAS呼び出し回数を減らすためだけに使う。インスタンスが変われば消えてよい。
export interface CachedFinanceSnapshot {
  spreadsheetId: string;
  state: unknown;
  revision: string;
  updatedAt: string;
  cachedAt: number;
}

let cached: CachedFinanceSnapshot | null = null;
let lastNotifiedRevision = '';
let lastNotifiedAt = '';

export function getCachedFinanceSnapshot(spreadsheetId: string, maxAgeMs: number): CachedFinanceSnapshot | null {
  if (!cached || cached.spreadsheetId !== spreadsheetId) return null;
  if (Date.now() - cached.cachedAt > maxAgeMs) return null;
  return cached;
}

export function setCachedFinanceSnapshot(snapshot: Omit<CachedFinanceSnapshot, 'cachedAt'>): CachedFinanceSnapshot {
  cached = { ...snapshot, cachedAt: Date.now() };
  return cached;
}

export function invalidateFinanceCache(): void {
  cached = null;
}

export function recordFinanceNotification(revision: string): void {
  lastNotifiedRevision = revision;
  lastNotifiedAt = new Date().toISOString();
  // スプシ側が変わったので、次回GETは必ずGASから読み直す。
  invalidateFinanceCache();
}

export function financeNotificationState(): { revision: string; notifiedAt: string } {
  return { revision: lastNotifiedRevision, notifiedAt: lastNotifiedAt };
}
