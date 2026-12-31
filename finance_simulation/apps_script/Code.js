const SYNC_SHEET_NAME = '_MooView同期';
const TOKEN_PROPERTY_KEY = 'FINANCE_SIMULATION_SYNC_TOKEN';
const NOTIFY_URL_PROPERTY_KEY = 'FINANCE_NOTIFY_URL';
// 正本は finance_simulation 1枚タブ。既存の他タブ（高配当方針・配当履歴等）は触らない。
const LEDGER_SHEET_NAME = 'finance_simulation';
const EDITABLE_SHEET_NAMES = [LEDGER_SHEET_NAME];
// finance_simulationタブの固定レイアウト（行は1始まり）。
// 1:タイトル 2:メタ(revision/更新日時) 3:空行
// 資産: 見出し4 / 列見出し5 / データ6-205
// 配当銘柄: 見出し207 / 列見出し208 / データ209-308
// 月次収支: 見出し310 / 列見出し311 / データ312-411
// 配当実績: 見出し413 / 列見出し414(A=id,B=銘柄,C以降=YYYY-MM) / データ415-514
// 月末固定: 見出し516 / 列見出し517 / データ518-617
// 月次計画JSON: 見出し619 / A620にJSON
// 設定JSON: 見出し622 / A623にJSON
// 列見出し・列順・表示名はVercelアプリ画面（資産管理／配当タブ）と同一。
// アプリに無い同期用項目は右端に寄せる。
const ASSET_CATEGORY_LABELS = {
  core_stocks: 'コア株式 (S&P500)',
  dividend_stocks: '高配当資産 (ETF/投信)',
  cash: '生活防衛資金 (預金)',
  illiquid_other: '金・確定拠出・その他',
};
const MARKET_LABELS = {
  US: '米国株・ETF (US)',
  JP_ETF: '日本高配当ETF (JP_ETF)',
  JP_TRUST: '毎月分配投信 (JP_TRUST)',
  OTHER: 'その他 (OTHER)',
};
const FREQUENCY_LABELS = {
  monthly: '毎月型 (年12回)',
  semi_annual: '年2回型 (6月・12月)',
  quarterly: '四半期型 (3/6/9/12月)',
  annual: '年1回型 (12月)',
};
const CASHFLOW_CATEGORY_LABELS = {
  fixed: '固定費', variable: '変動費', tax: '税金', other: 'その他',
  dividend: '配当', allowance: '傷病手当', affiliate: 'アフィリエイト',
};

function labelOf_(map, key) { return map[key] || key || ''; }
function keyOfLabel_(map, value) {
  const text = String(value || '').trim();
  if (!text) return '';
  if (map[text]) return text; // 内部キーで書かれていても読める
  const keys = Object.keys(map);
  for (let i = 0; i < keys.length; i += 1) if (map[keys[i]] === text) return keys[i];
  return text;
}
function assetCategoryLabel_(state, category) {
  if (ASSET_CATEGORY_LABELS[category]) return ASSET_CATEGORY_LABELS[category];
  const custom = (state.customAssetCategories || []).filter(function (c) { return c && c.id === category; })[0];
  return custom ? (custom.label || category) : (category || '');
}
function assetCategoryKey_(state, value) {
  const key = keyOfLabel_(ASSET_CATEGORY_LABELS, value);
  if (ASSET_CATEGORY_LABELS[key]) return key;
  const custom = (state.customAssetCategories || []).filter(function (c) { return c && (c.id === key || c.label === key); })[0];
  return custom ? custom.id : key;
}
function dividendNet_(d) {
  let netYield = 0; let annualNet = 0; let monthlyNet = 0;
  if (d.manualMonthlyDividend !== undefined && d.manualMonthlyDividend !== null && d.manualMonthlyDividend !== '') {
    monthlyNet = number_(d.manualMonthlyDividend);
    annualNet = monthlyNet * 12;
    netYield = number_(d.investedAmount) > 0 ? (annualNet / number_(d.investedAmount)) * 100 : 0;
  } else {
    const grossYield = number_(d.estimatedYield);
    if (d.market === 'US') {
      netYield = grossYield * (1 - (d.usTaxRate || 10) / 100) * (1 - (d.jpTaxRate || 20) / 100);
    } else {
      netYield = grossYield * (1 - (d.jpTaxRate || 20) / 100);
    }
    annualNet = number_(d.investedAmount) * (netYield / 100);
    monthlyNet = annualNet / 12;
  }
  const round = function (v, n) { const f = Math.pow(10, n); return Math.round(v * f) / f; };
  return { netYield: round(netYield, 2), monthlyNet: round(monthlyNet, 1), annualNet: round(annualNet, 1) };
}

const LEDGER_LAYOUT = {
  assets: { titleRow: 4, headerRow: 5, firstRow: 6, lastRow: 205,
    headers: ['順序', '区分', '資産名称', 'ティッカー', '口座 / 機関', '保有枚数/口数', '平均取得単価', '現在値', '現在評価額 (万円)', '構成比', '想定利回り', '支払月', '支払日', '備考', '同期用ID', '同期用連携ID'] },
  dividends: { titleRow: 207, headerRow: 208, firstRow: 209, lastRow: 308,
    headers: ['ティッカー', '銘柄名称', '市場 / 支払日', '分配頻度', '投資額 (万円)', '想定利回り', '税引後実質', '月平均手取り', '年額手取り', 'ポートフォリオ除外', '保有枚数/口数', '平均取得単価', '現在値', '米国税率 (%)', '日本税率 (%)', '支払月', '手入力月額 (万円)', '備考', '同期用ID', '同期用連携ID', '同期用頻度ラベル'] },
  cashflow: { titleRow: 310, headerRow: 311, firstRow: 312, lastRow: 411,
    headers: ['収支', '項目名', '分類', '月額 (万円)', '年間換算', '備考', '繰り返し', '同期用ID'] },
  actuals: { titleRow: 413, headerRow: 414, firstRow: 415, lastRow: 514 },
  snapshots: { titleRow: 516, headerRow: 517, firstRow: 518, lastRow: 617,
    headers: ['月', 'コア株式', '高配当', '現金', 'その他', '純資産', '配当実績', '固定日時', '収入合計', '支出合計', '同期用区分別JSON'] },
  planJsonRow: 620,
  settingsJsonRow: 623,
};

function configureFinanceSimulationSyncToken(token) {
  if (typeof token !== 'string' || token.length < 32) {
    throw new Error('同期トークンは32文字以上で設定してください。');
  }
  PropertiesService.getScriptProperties().setProperty(TOKEN_PROPERTY_KEY, token);
  return { configured: true };
}

function doGet(event) {
  try {
    const params = event.parameter || {};
    assertAuthorized_(params.token);
    if (params.action !== 'read') throw new Error('未対応の操作です。');
    const spreadsheet = SpreadsheetApp.openById(required_(params.spreadsheetId, 'スプレッドシートID'));
    const current = readState_(spreadsheet);
    // 可視シート側で削除された行を先に両側へ反映してから再結合する。
    // 先にreconcileすると削除行が相手側から復活するため、この順序を固定する。
    let state = refreshFromVisibleSheets_(spreadsheet, current);
    state = applyLedgerDeletion_(current, state);
    state = reconcileState_(state, 'asset');
    if (!sameState_(current, state)) writeState_(spreadsheet, state, 'asset');
    return response_({ ok: true, state: state, revision: revisionOf_(state), updatedAt: syncUpdatedAt_(spreadsheet), message: 'スプレッドシートから最新データを読み込みました。' });
  } catch (error) {
    return response_({ ok: false, error: error.message || String(error) });
  }
}

function doPost(event) {
  try {
    const request = JSON.parse(event.postData && event.postData.contents || '{}');
    assertAuthorized_(request.token);
    if (request.action !== 'write') throw new Error('未対応の操作です。');
    const spreadsheet = SpreadsheetApp.openById(required_(request.spreadsheetId, 'スプレッドシートID'));
    const lock = LockService.getScriptLock();
    lock.waitLock(20000);
    try {
      const written = writeState_(spreadsheet, request.state || {}, 'asset');
      return response_({ ok: true, state: written, revision: revisionOf_(written), updatedAt: syncUpdatedAt_(spreadsheet), message: 'Googleスプレッドシートへ保存しました。' });
    } finally { lock.releaseLock(); }
  } catch (error) {
    return response_({ ok: false, error: error.message || String(error) });
  }
}

/** finance_simulationタブの直接編集をstateへ読み戻し、Vercelへプッシュ通知する。
 * UrlFetchAppを使うため単純トリガー(onEdit)ではなく、installFinanceTriggers()で
 * 作成するインストール型トリガーから呼ばれる。 */
function handleLedgerEdit(event) {
  const spreadsheet = event && event.source;
  if (!spreadsheet) return;
  const editedName = event.range.getSheet().getName();
  if (EDITABLE_SHEET_NAMES.indexOf(editedName) === -1) return;
  const lock = LockService.getScriptLock();
  if (!lock.tryLock(10000)) return;
  try {
    const current = readState_(spreadsheet);
    let state = refreshFromVisibleSheets_(spreadsheet, current);
    state = applyLedgerDeletion_(current, state);
    state = carryEditedHoldingValues_(current, state, '資産一覧');
    const written = writeState_(spreadsheet, state, 'asset');
    notifyVercel_(written);
  } finally { lock.releaseLock(); }
}

/** スプシ編集をVercelへ即通知する。URL未設定なら何もしない（定期再読込で追いつく）。 */
function notifyVercel_(state) {
  const url = PropertiesService.getScriptProperties().getProperty(NOTIFY_URL_PROPERTY_KEY);
  if (!url) return;
  const token = PropertiesService.getScriptProperties().getProperty(TOKEN_PROPERTY_KEY);
  try {
    UrlFetchApp.fetch(url, {
      method: 'post',
      contentType: 'application/json',
      payload: JSON.stringify({ token: token, revision: revisionOf_(state) }),
      muteHttpExceptions: true,
    });
  } catch (_) {}
}

/** 編集トリガーと月次固定トリガーを作成する（初回に1回だけ手動実行）。 */
function installFinanceTriggers() {
  const spreadsheet = SpreadsheetApp.getActive();
  ScriptApp.getProjectTriggers().forEach(function (trigger) {
    if (['handleLedgerEdit', 'freezeMonthEndSnapshot'].indexOf(trigger.getHandlerFunction()) >= 0) {
      ScriptApp.deleteTrigger(trigger);
    }
  });
  ScriptApp.newTrigger('handleLedgerEdit').forSpreadsheet(spreadsheet).onEdit().create();
  ScriptApp.newTrigger('freezeMonthEndSnapshot').timeBased().onMonthDay(1).atHour(1).create();
  return { installed: true };
}

function configureFinanceNotifyUrl(url) {
  PropertiesService.getScriptProperties().setProperty(NOTIFY_URL_PROPERTY_KEY, String(url || ''));
  return { configured: !!url };
}

/**
 * 月末固定。月次トリガー（毎月1日）で実行すると前月分を固定する。
 * 月末日に手動実行した場合は当月分を固定する。固定済みの月は上書きしない。
 */
function freezeMonthEndSnapshot() {
  const spreadsheet = SpreadsheetApp.getActive();
  const lock = LockService.getScriptLock();
  lock.waitLock(20000);
  try {
    const state = refreshFromVisibleSheets_(spreadsheet, readState_(spreadsheet));
    const now = new Date();
    const target = now.getDate() === 1
      ? new Date(now.getFullYear(), now.getMonth() - 1, 1)
      : new Date(now.getFullYear(), now.getMonth(), 1);
    const monthKey = target.getFullYear() + '-' + ('0' + (target.getMonth() + 1)).slice(-2);
    if (state.monthlySnapshots[monthKey]) return { monthKey: monthKey, frozen: false, reason: 'already-frozen' };
    const categoryTotals = {
      core_stocks: totalForCategory_(state.assets, 'core_stocks'),
      dividend_stocks: totalForCategory_(state.assets, 'dividend_stocks'),
      cash: totalForCategory_(state.assets, 'cash'),
      illiquid_other: totalForCategory_(state.assets, 'illiquid_other'),
    };
    state.customAssetCategories.forEach(function (category) {
      if (category && category.id) categoryTotals[category.id] = totalForCategory_(state.assets, category.id);
    });
    const dividendActualTotal = Object.keys(state.dividendActuals).reduce(function (sum, stockId) {
      return sum + number_(state.dividendActuals[stockId][monthKey]);
    }, 0);
    state.monthlySnapshots[monthKey] = {
      monthKey: monthKey,
      frozenAt: new Date().toISOString(),
      categoryTotals: categoryTotals,
      netWorth: Math.round(Object.keys(categoryTotals).reduce(function (sum, key) { return sum + categoryTotals[key]; }, 0) * 10) / 10,
      dividendActualTotal: Math.round(dividendActualTotal * 100) / 100,
      incomeTotal: Math.round(state.incomes.reduce(function (sum, item) { return sum + number_(item.amount); }, 0) * 10) / 10,
      expenseTotal: Math.round(state.expenses.reduce(function (sum, item) { return sum + number_(item.amount); }, 0) * 10) / 10,
    };
    const written = writeState_(spreadsheet, state, 'asset');
    notifyVercel_(written);
    return { monthKey: monthKey, frozen: true };
  } finally { lock.releaseLock(); }
}

function initializeFinanceSimulationSheet() {
  const spreadsheet = SpreadsheetApp.getActive();
  const current = readState_(spreadsheet);
  writeState_(spreadsheet, current);
}

function writeState_(spreadsheet, state, preference) {
  const normalized = synchronizeCurrentPlan_(reconcileState_(normalizeState_(state), preference || 'asset'));
  writeLedgerSheet_(spreadsheet, normalized);
  saveState_(spreadsheet, normalized);
  return normalized;
}

function actualMonths_(state) {
  const months = {};
  Object.keys(state.dividendActuals || {}).forEach(function (stockId) {
    Object.keys(state.dividendActuals[stockId] || {}).forEach(function (monthKey) { months[monthKey] = true; });
  });
  const now = new Date();
  for (let i = 11; i >= 0; i -= 1) {
    const d = new Date(now.getFullYear(), now.getMonth() - i, 1);
    months[d.getFullYear() + '-' + ('0' + (d.getMonth() + 1)).slice(-2)] = true;
  }
  return Object.keys(months).sort().slice(-24);
}

function writeLedgerSheet_(spreadsheet, state) {
  const sheet = getOrCreateSheet_(spreadsheet, LEDGER_SHEET_NAME);
  sheet.clear();
  const L = LEDGER_LAYOUT;
  sheet.getRange(1, 1).setValue('finance_simulation（MooView家計簿・正本）');
  sheet.getRange(1, 2).setValue('更新日時');
  sheet.getRange(1, 3).setValue(new Date().toISOString());
  sheet.getRange(1, 4).setValue('金額は万円。表の値を直接編集するとアプリへ同期します。id列は変更しないでください。');
  sheet.getRange(2, 1).setValue('revision');
  sheet.getRange(2, 2).setValue(revisionOf_(state));
  sheet.getRange(1, 1, 1, 1).setFontWeight('bold').setFontSize(13);
  const totalAmount = state.assets.reduce(function (sum, a) { return sum + number_(a.amount); }, 0);
  writeLedgerSection_(sheet, L.assets, '【資産管理】', state.assets.map(function (a, index) {
    return [index + 1, assetCategoryLabel_(state, a.category), a.name, a.ticker || '', a.institution || '',
      a.shares, a.averageCost, a.currentPrice, a.amount,
      totalAmount > 0 ? Math.round(number_(a.amount) / totalAmount * 1000) / 10 + '%' : '',
      a.estimatedYield, (a.payoutMonths || []).join(','), a.payoutDay, a.note || '', a.id, a.linkedDividendId || ''];
  }));
  writeLedgerSection_(sheet, L.dividends, '【配当】保有高配当銘柄一覧', state.dividendStocks.map(function (d) {
    const net = dividendNet_(d);
    const frequencyLabel = d.frequency === 'custom' && d.customFrequencyLabel
      ? d.customFrequencyLabel + ' (' + (d.payoutMonths || []).join('/') + '月)'
      : labelOf_(FREQUENCY_LABELS, d.frequency || 'monthly');
    return [d.ticker, d.name,
      labelOf_(MARKET_LABELS, d.market || 'OTHER') + (d.payoutDay ? ' / ' + d.payoutDay + '日' : ''),
      frequencyLabel, d.investedAmount, d.estimatedYield, net.netYield, net.monthlyNet, net.annualNet,
      d.excludeFromPortfolio ? '除外' : '', d.shares, d.averageCost, d.currentPrice,
      d.usTaxRate, d.jpTaxRate, (d.payoutMonths || []).join(','), d.manualMonthlyDividend,
      d.note || '', d.id, d.linkedAssetId || '', d.customFrequencyLabel || ''];
  }));
  const cashflow = state.incomes.map(function (item) { return Object.assign({ type: 'income' }, item); })
    .concat(state.expenses.map(function (item) { return Object.assign({ type: 'expense' }, item); }));
  writeLedgerSection_(sheet, L.cashflow, '【家計CFの月次表】生活費一覧・月次収入内訳', cashflow.map(function (item) {
    return [item.type === 'income' ? '収入' : '支出', item.name,
      labelOf_(CASHFLOW_CATEGORY_LABELS, item.category), item.amount,
      Math.round(number_(item.amount) * 12 * 10) / 10, item.note || '',
      item.type === 'income' ? (item.isRecurring !== false ? '毎月' : '単発') : '', item.id];
  }));
  const months = actualMonths_(state);
  const actualLayout = Object.assign({}, L.actuals, { headers: ['銘柄'].concat(months).concat(['同期用ID']) });
  writeLedgerSection_(sheet, actualLayout, '【配当実績（手入力・万円）】', state.dividendStocks.map(function (d) {
    const byMonth = state.dividendActuals[d.id] || {};
    return [(d.ticker || '') + ' ' + (d.name || '')].concat(months.map(function (m) {
      return byMonth[m] === undefined ? '' : byMonth[m];
    })).concat([d.id]);
  }));
  const snapshotRows = Object.keys(state.monthlySnapshots).sort().map(function (monthKey) {
    const snap = state.monthlySnapshots[monthKey] || {};
    const totals = snap.categoryTotals || {};
    return [monthKey, totals.core_stocks, totals.dividend_stocks, totals.cash,
      totals.illiquid_other, snap.netWorth, snap.dividendActualTotal, snap.frozenAt || '',
      snap.incomeTotal, snap.expenseTotal, JSON.stringify(totals)];
  });
  writeLedgerSection_(sheet, L.snapshots, '【月末固定値（過去月・振り返り用）】', snapshotRows);
  sheet.getRange(L.planJsonRow - 1, 1).setValue('【月次計画JSON】').setFontWeight('bold');
  sheet.getRange(L.planJsonRow, 1).setValue(JSON.stringify({
    timelineColumns: state.timelineColumns,
    monthlyOverrides: state.monthlyOverrides,
    sicknessSchedule: state.sicknessSchedule,
  }));
  sheet.getRange(L.settingsJsonRow - 1, 1).setValue('【設定JSON】').setFontWeight('bold');
  sheet.getRange(L.settingsJsonRow, 1).setValue(JSON.stringify({
    simulationConfig: state.simulationConfig,
    customDividendFrequencies: state.customDividendFrequencies,
    customAssetCategories: state.customAssetCategories,
    customLabels: state.customLabels,
    categoryOrder: state.categoryOrder,
    assetTableLayout: state.assetTableLayout,
    customStyles: state.customStyles,
  }));
  sheet.setFrozenRows(2);
  sheet.setColumnWidth(1, 180);
  sheet.setColumnWidth(2, 150);
  sheet.setColumnWidth(3, 220);
}

function writeLedgerSection_(sheet, layout, title, rows) {
  sheet.getRange(layout.titleRow, 1).setValue(title).setFontWeight('bold').setFontSize(12).setBackground('#dbeafe');
  sheet.getRange(layout.headerRow, 1, 1, layout.headers.length).setValues([layout.headers])
    .setFontWeight('bold').setBackground('#eff6ff');
  const capacity = layout.lastRow - layout.firstRow + 1;
  const limited = rows.slice(0, capacity);
  if (!limited.length) return;
  const values = limited.map(function (row) {
    return layout.headers.map(function (_, index) {
      const value = row[index];
      return value === undefined || value === null ? '' : value;
    });
  });
  sheet.getRange(layout.firstRow, 1, values.length, layout.headers.length).setValues(values);
}

function readLedgerSection_(sheet, layout) {
  const count = layout.lastRow - layout.firstRow + 1;
  const width = sheet.getLastColumn();
  if (!width) return { headers: [], rows: [] };
  const headers = sheet.getRange(layout.headerRow, 1, 1, width).getValues()[0].map(String);
  const values = sheet.getRange(layout.firstRow, 1, count, width).getValues();
  const rows = values.filter(function (row) {
    return row.some(function (value) { return value !== ''; });
  });
  return { headers: headers, rows: rows };
}

function refreshFromVisibleSheets_(spreadsheet, baseState) {
  const result = normalizeState_(baseState);
  const sheet = spreadsheet.getSheetByName(LEDGER_SHEET_NAME);
  const hasLedger = sheet && String(sheet.getRange(1, 1).getValue() || '').indexOf('finance_simulation') === 0;
  if (!hasLedger) return refreshFromLegacySheets_(spreadsheet, result);
  const L = LEDGER_LAYOUT;
  const assets = readLedgerSection_(sheet, L.assets).rows;
  if (assets.length) {
    result.assets = assets.map(function (row) {
      // 旧レイアウト（A=id）互換: 同期用ID列が空でA列が数値でない場合は旧形式とみなす
      if (!row[14] && row[0] && isNaN(Number(row[0]))) {
        return assetFromRow_({
          id: row[0], category: assetCategoryKey_(result, row[1]), name: row[2], ticker: row[3], amount: row[4], shares: row[5],
          averageCost: row[6], currentPrice: row[7], estimatedYield: row[8], payoutMonths: row[9],
          payoutDay: row[10], institution: row[11], note: row[12], linkedDividendId: row[13],
        });
      }
      return assetFromRow_({
        id: row[14], category: assetCategoryKey_(result, row[1]), name: row[2], ticker: row[3],
        institution: row[4], shares: row[5], averageCost: row[6], currentPrice: row[7], amount: row[8],
        estimatedYield: row[10], payoutMonths: row[11], payoutDay: row[12], note: row[13],
        linkedDividendId: row[15],
      });
    });
  }
  const dividends = readLedgerSection_(sheet, L.dividends).rows;
  if (dividends.length) {
    result.dividendStocks = dividends.map(function (row) {
      if (!row[18] && row[3] && MARKET_LABELS[String(row[3]).trim()]) {
        // 旧レイアウト互換
        return dividendFromRow_({
          id: row[0], ticker: row[1], name: row[2], market: row[3], investedAmount: row[4], shares: row[5],
          averageCost: row[6], currentPrice: row[7], estimatedYield: row[8], usTaxRate: row[9], jpTaxRate: row[10],
          frequency: keyOfLabel_(FREQUENCY_LABELS, row[11]), payoutMonths: row[12], payoutDay: row[13],
          manualMonthlyDividend: row[14], excludeFromPortfolio: row[15], note: row[16],
          linkedAssetId: row[17], customFrequencyLabel: row[18],
        });
      }
      const marketDay = String(row[2] || '').split('/');
      const marketText = marketDay.slice(0, -1).join('/').trim() || String(row[2] || '').trim();
      const dayMatch = String(row[2] || '').match(/(\d{1,2})\s*日\s*$/);
      const frequencyText = String(row[3] || '').trim();
      let frequency = keyOfLabel_(FREQUENCY_LABELS, frequencyText);
      let customFrequencyLabel = row[20] || '';
      if (!FREQUENCY_LABELS[frequency]) {
        frequency = 'custom';
        if (!customFrequencyLabel) customFrequencyLabel = frequencyText.replace(/\s*\([0-9/]+月\)\s*$/, '');
      }
      return dividendFromRow_({
        id: row[18], ticker: row[0], name: row[1], market: keyOfLabel_(MARKET_LABELS, marketText),
        payoutDay: dayMatch ? Number(dayMatch[1]) : '', frequency: frequency,
        customFrequencyLabel: customFrequencyLabel, investedAmount: row[4], estimatedYield: row[5],
        excludeFromPortfolio: ['除外', 'true', 'TRUE', 'ON', 'はい'].indexOf(String(row[9]).trim()) >= 0,
        shares: row[10], averageCost: row[11], currentPrice: row[12], usTaxRate: row[13], jpTaxRate: row[14],
        payoutMonths: row[15], manualMonthlyDividend: row[16], note: row[17], linkedAssetId: row[19],
      });
    });
  }
  const cashflow = readLedgerSection_(sheet, L.cashflow).rows;
  if (cashflow.length) {
    const items = cashflow.map(function (row) {
      if (!row[7] && (row[0] === 'income' || row[0] === 'expense')) {
        return { type: row[0], id: row[1], name: row[2], category: keyOfLabel_(CASHFLOW_CATEGORY_LABELS, row[3]),
          amount: row[4], isRecurring: row[5], note: row[6] };
      }
      return { type: String(row[0]).trim() === '収入' || row[0] === 'income' ? 'income' : 'expense',
        name: row[1], category: keyOfLabel_(CASHFLOW_CATEGORY_LABELS, row[2]), amount: row[3],
        note: row[5], isRecurring: String(row[6]).trim() === '単発' ? 'false' : 'true', id: row[7] };
    });
    result.incomes = items.filter(function (row) { return row.type === 'income'; }).map(incomeFromRow_);
    result.expenses = items.filter(function (row) { return row.type === 'expense'; }).map(expenseFromRow_);
  }
  const actuals = readLedgerSection_(sheet, L.actuals);
  if (actuals.rows.length) {
    const idIndex = actuals.headers.indexOf('同期用ID');
    const legacy = idIndex === -1; // 旧: A=id,B=銘柄,C以降=月
    const monthStart = legacy ? 2 : 1;
    const monthEnd = legacy ? actuals.headers.length : idIndex;
    const months = actuals.headers.slice(monthStart, monthEnd);
    const nextActuals = {};
    actuals.rows.forEach(function (row) {
      const stockId = String((legacy ? row[0] : row[idIndex]) || '');
      if (!stockId) return;
      const byMonth = {};
      months.forEach(function (monthKey, index) {
        const value = row[index + monthStart];
        if (/^\d{4}-\d{2}$/.test(String(monthKey)) && value !== '' && value !== null && value !== undefined) {
          byMonth[monthKey] = number_(value);
        }
      });
      if (Object.keys(byMonth).length) nextActuals[stockId] = byMonth;
    });
    Object.keys(result.dividendActuals).forEach(function (stockId) {
      nextActuals[stockId] = Object.assign({}, result.dividendActuals[stockId], nextActuals[stockId] || {});
    });
    result.dividendActuals = nextActuals;
  }
  const snapshots = readLedgerSection_(sheet, L.snapshots).rows;
  snapshots.forEach(function (row) {
    const monthKey = String(row[0] || '');
    if (!/^\d{4}-\d{2}$/.test(monthKey) || result.monthlySnapshots[monthKey]) return;
    let totals = {};
    try { totals = JSON.parse(row[10] || '{}'); } catch (_) {}
    if (!Object.keys(totals).length) {
      totals = { core_stocks: number_(row[1]), dividend_stocks: number_(row[2]),
        cash: number_(row[3]), illiquid_other: number_(row[4]) };
    }
    result.monthlySnapshots[monthKey] = {
      monthKey: monthKey, frozenAt: String(row[7] || ''),
      categoryTotals: totals, netWorth: number_(row[5]),
      dividendActualTotal: number_(row[6]), incomeTotal: optionalNumber_(row[8]),
      expenseTotal: optionalNumber_(row[9]),
    };
  });
  const plan = readLedgerJson_(sheet, L.planJsonRow);
  const settings = readLedgerJson_(sheet, L.settingsJsonRow);
  Object.assign(result, plan || {}, settings || {});
  return normalizeState_(result);
}

function readLedgerJson_(sheet, row) {
  const value = sheet.getRange(row, 1).getValue();
  if (!value) return null;
  try { return JSON.parse(value); } catch (_) { return null; }
}

function applyLedgerDeletion_(previous, next) {
  const state = normalizeState_(next);
  previous.assets.filter(function (asset) { return asset.category === 'dividend_stocks'; }).forEach(function (asset) {
    if (!state.assets.some(function (candidate) { return candidate.id === asset.id; })) {
      state.dividendStocks = state.dividendStocks.filter(function (stock) { return !sameHolding_(asset, stock); });
    }
  });
  previous.dividendStocks.forEach(function (stock) {
    if (!state.dividendStocks.some(function (candidate) { return candidate.id === stock.id; })) {
      state.assets = state.assets.filter(function (asset) { return !sameHolding_(asset, stock); });
    }
  });
  return state;
}

function revisionOf_(state) {
  const digest = Utilities.computeDigest(
    Utilities.DigestAlgorithm.SHA_256, JSON.stringify(normalizeState_(state)));
  return digest.map(function (byte) {
    return ('0' + (byte & 0xff).toString(16)).slice(-2);
  }).join('').slice(0, 32);
}

function syncUpdatedAt_(spreadsheet) {
  const sheet = spreadsheet.getSheetByName(SYNC_SHEET_NAME);
  return sheet ? String(sheet.getRange('B1').getValue() || '') : '';
}

function refreshFromLegacySheets_(spreadsheet, baseState) {
  const result = normalizeState_(baseState);
  const assets = readTable_(spreadsheet, '資産一覧');
  const dividends = readTable_(spreadsheet, '配当一覧');
  const cashflow = readTable_(spreadsheet, '月次収支');
  if (assets.length) result.assets = assets.map(assetFromRow_);
  if (dividends.length) result.dividendStocks = dividends.map(dividendFromRow_);
  if (cashflow.length) {
    result.incomes = cashflow.filter(function (row) { return row.type === 'income'; }).map(incomeFromRow_);
    result.expenses = cashflow.filter(function (row) { return row.type === 'expense'; }).map(expenseFromRow_);
  }
  const schedule = readJsonSheet_(spreadsheet, '月次計画');
  const settings = readJsonSheet_(spreadsheet, '設定');
  Object.assign(result, schedule || {}, settings || {});
  return normalizeState_(result);
}

function reconcileState_(state, preference) {
  const normalized = normalizeState_(state);
  const linkedAssets = normalized.assets.filter(function (asset) { return asset.category === 'dividend_stocks'; });
  const remainingStocks = normalized.dividendStocks.slice();
  const mergedAssets = {};
  const mergedStocks = {};
  const createdStocks = [];
  const appendedAssets = [];

  linkedAssets.forEach(function (asset) {
    const stockIndex = findMatchingStockIndex_(asset, remainingStocks);
    if (stockIndex < 0) {
      const created = dividendFromAsset_(asset);
      mergedAssets[asset.id] = normalizeAsset_(asset);
      createdStocks.push(created);
      return;
    }
    const stock = remainingStocks.splice(stockIndex, 1)[0];
    if (preference === 'dividend') {
      const mergedStock = normalizeDividend_(Object.assign({}, stock, { linkedAssetId: asset.id }));
      mergedAssets[asset.id] = assetFromDividend_(asset, mergedStock);
      mergedStocks[stock.id] = mergedStock;
    } else {
      const mergedAsset = normalizeAsset_(asset);
      mergedAssets[asset.id] = mergedAsset;
      mergedStocks[stock.id] = dividendFromAsset_(mergedAsset, stock);
    }
  });

  remainingStocks.forEach(function (stock) {
    const normalizedStock = normalizeDividend_(stock);
    appendedAssets.push(assetFromDividend_(null, normalizedStock));
  });
  // 資産一覧は入力された元の行順を維持する。配当側にしか存在しない行だけ末尾へ追加する。
  const assets = normalized.assets.map(function (asset) {
    return asset.category === 'dividend_stocks' ? (mergedAssets[asset.id] || normalizeAsset_(asset)) : asset;
  }).concat(appendedAssets);
  // 配当一覧も元の行順を維持し、資産側から新設された配当行だけを末尾へ追加する。
  const dividendStocks = normalized.dividendStocks.map(function (stock) {
    return mergedStocks[stock.id] || normalizeDividend_(stock);
  }).concat(createdStocks);
  return Object.assign({}, normalized, { assets: assets, dividendStocks: dividendStocks });
}

function normalizeTicker_(value) { return String(value === null || value === undefined ? '' : value).trim().toUpperCase(); }
function holdingKey_(item) {
  const ticker = normalizeTicker_(item && item.ticker);
  return ticker ? 'ticker:' + ticker : 'name:' + String(item && item.name || '').replace(/[\s()（）]/g, '').toUpperCase();
}
function sameHolding_(left, right) {
  if (left && right && left.linkedDividendId && right.id === left.linkedDividendId) return true;
  if (left && right && right.linkedAssetId && left.id === right.linkedAssetId) return true;
  return holdingKey_(left) === holdingKey_(right);
}

function findMatchingStockIndex_(asset, stocks) {
  var index = stocks.findIndex(function (stock) {
    return (asset.linkedDividendId && stock.id === asset.linkedDividendId) || (stock.linkedAssetId && stock.linkedAssetId === asset.id);
  });
  if (index >= 0) return index;
  index = stocks.findIndex(function (stock) {
    return normalizeTicker_(stock.ticker) === normalizeTicker_(asset.ticker)
      && String(stock.name || '').replace(/[\s()（）]/g, '').toUpperCase() === String(asset.name || '').replace(/[\s()（）]/g, '').toUpperCase();
  });
  if (index >= 0) return index;
  var candidates = stocks.map(function (stock, candidateIndex) { return { stock: stock, index: candidateIndex }; }).filter(function (entry) {
    return normalizeTicker_(entry.stock.ticker) !== '' && normalizeTicker_(entry.stock.ticker) === normalizeTicker_(asset.ticker);
  });
  return candidates.length === 1 ? candidates[0].index : -1;
}

function normalizeAsset_(asset) {
  return Object.assign({}, asset, { ticker: normalizeTicker_(asset.ticker), amount: number_(asset.amount), currentPrice: optionalNumber_(asset.currentPrice) });
}

function normalizeDividend_(stock) {
  return Object.assign({}, stock, { ticker: normalizeTicker_(stock.ticker), investedAmount: number_(stock.investedAmount), currentPrice: optionalNumber_(stock.currentPrice) });
}

function dividendFromAsset_(asset, existing) {
  const source = normalizeAsset_(asset);
  return Object.assign({}, existing || {}, {
    id: existing && existing.id || 'div_' + source.id,
    linkedAssetId: source.id,
    ticker: source.ticker || source.name,
    name: source.name,
    market: existing && existing.market || 'OTHER',
    investedAmount: source.amount,
    shares: source.shares,
    averageCost: source.averageCost,
    currentPrice: source.currentPrice,
    estimatedYield: source.estimatedYield === undefined ? number_(existing && existing.estimatedYield) : source.estimatedYield,
    payoutMonths: source.payoutMonths !== undefined ? source.payoutMonths : existing && existing.payoutMonths || [],
    payoutDay: source.payoutDay !== undefined ? source.payoutDay : existing && existing.payoutDay,
    usTaxRate: existing && existing.usTaxRate === undefined ? 0 : existing && existing.usTaxRate,
    jpTaxRate: existing && existing.jpTaxRate === undefined ? 20 : existing && existing.jpTaxRate,
    frequency: existing && existing.frequency || 'monthly',
    note: source.note !== undefined ? source.note : existing && existing.note || '',
  });
}

function assetFromDividend_(existing, stock) {
  const source = normalizeDividend_(stock);
  return Object.assign({}, existing || {}, {
    id: existing && existing.id || 'asset_' + source.id,
    linkedDividendId: source.id,
    category: 'dividend_stocks',
    ticker: source.ticker,
    name: source.name,
    amount: source.investedAmount,
    shares: source.shares,
    averageCost: source.averageCost,
    currentPrice: source.currentPrice,
    estimatedYield: source.estimatedYield,
    payoutMonths: source.payoutMonths,
    payoutDay: source.payoutDay,
    institution: existing && existing.institution || (source.market === 'US' ? '証券口座' : '金融機関'),
    note: source.note !== undefined ? source.note : existing && existing.note || '',
  });
}

function applyVisibleDeletion_(previous, next, editedName) {
  const state = normalizeState_(next);
  if (editedName === '資産一覧') {
    previous.assets.filter(function (asset) { return asset.category === 'dividend_stocks'; }).forEach(function (asset) {
      const stillExists = state.assets.some(function (candidate) { return candidate.id === asset.id; });
      if (!stillExists) {
        state.dividendStocks = state.dividendStocks.filter(function (stock) {
          return !sameHolding_(asset, stock);
        });
      }
    });
  }
  if (editedName === '配当一覧') {
    previous.dividendStocks.forEach(function (stock) {
      const stillExists = state.dividendStocks.some(function (candidate) { return candidate.id === stock.id; });
      if (!stillExists) {
        state.assets = state.assets.filter(function (asset) {
          return !sameHolding_(asset, stock);
        });
      }
    });
  }
  return state;
}

function carryEditedHoldingValues_(previous, next, editedName) {
  const state = normalizeState_(next);
  if (editedName === '資産一覧') {
    state.assets.filter(function (asset) { return asset.category === 'dividend_stocks'; }).forEach(function (asset) {
      const oldAsset = previous.assets.find(function (candidate) { return candidate.id === asset.id; });
      if (!oldAsset) return;
      const index = oldAsset.linkedDividendId
        ? state.dividendStocks.findIndex(function (stock) { return stock.id === oldAsset.linkedDividendId; })
        : state.dividendStocks.findIndex(function (stock) { return sameHolding_(oldAsset, stock); });
      if (index >= 0) state.dividendStocks[index] = dividendFromAsset_(asset, state.dividendStocks[index]);
    });
  }
  if (editedName === '配当一覧') {
    state.dividendStocks.forEach(function (stock) {
      const oldStock = previous.dividendStocks.find(function (candidate) { return candidate.id === stock.id; });
      if (!oldStock) return;
      const index = oldStock.linkedAssetId
        ? state.assets.findIndex(function (asset) { return asset.id === oldStock.linkedAssetId; })
        : state.assets.findIndex(function (asset) { return asset.category === 'dividend_stocks' && sameHolding_(oldStock, asset); });
      if (index >= 0) state.assets[index] = assetFromDividend_(state.assets[index], stock);
    });
  }
  return state;
}

function synchronizeCurrentPlan_(state) {
  const normalized = normalizeState_(state);
  const monthlyDividend = totalMonthlyDividend_(normalized.assets, normalized.dividendStocks);
  normalized.incomes = normalized.incomes.map(function (item) {
    return item.id === 'inc_dividend' || item.category === 'dividend'
      ? Object.assign({}, item, { amount: monthlyDividend })
      : item;
  });
  const totals = {
    prog_core_stocks: totalForCategory_(normalized.assets, 'core_stocks'),
    prog_dividend_stocks: totalForCategory_(normalized.assets, 'dividend_stocks'),
    prog_cash_pool: totalForCategory_(normalized.assets, 'cash'),
    prog_illiquid: totalForCategory_(normalized.assets, 'illiquid_other'),
  };
  const hasRentAccount = normalized.assets.some(function (asset) {
    const name = String(asset.name || '').replace(/[\s　]/g, '');
    const category = normalized.customAssetCategories.find(function (item) { return item && item.id === asset.category; });
    return name.indexOf('家賃口座') >= 0 || String(category && category.label || '').replace(/[\s　]/g, '').indexOf('家賃口座') >= 0;
  });
  normalized.customAssetCategories.forEach(function (category) {
    if (!category || !category.id) return;
    totals['prog_category_' + category.id] = totalForCategory_(normalized.assets, category.id);
  });
  const currentIndex = normalized.timelineColumns.findIndex(function (column) { return column && column.isCurrent; });
  const rentInCash = normalized.assets.some(function (asset) {
    return asset.category === 'cash' && String(asset.name || '').replace(/[\s　]/g, '').indexOf('家賃口座') >= 0;
  });
  let accumulatedRent = 0;
  const rentCumulativeByCol = {};
  normalized.timelineColumns.forEach(function (column, index) {
    if (!column || !column.id) return;
    if (index > (currentIndex >= 0 ? currentIndex : 0)) {
      accumulatedRent += normalized.expenses
        .filter(function (item) { return String(item.name || '').replace(/[\s　]/g, '').indexOf('家賃') >= 0; })
        .reduce(function (sum, item) { return sum + number_(item.amount); }, 0);
    }
    rentCumulativeByCol[column.id] = Math.round(accumulatedRent * 10) / 10;
  });
  let accumulatedCashflow = 0;
  const nowForPlan = new Date();
  const currentMonthKey = nowForPlan.getFullYear() * 12 + nowForPlan.getMonth();
  const isPastColumn = function (column) {
    return column && column.year && column.month
      && (column.year * 12 + column.month - 1) < currentMonthKey;
  };
  Object.keys(totals).forEach(function (rowId) {
    normalized.monthlyOverrides[rowId] = Object.assign({}, normalized.monthlyOverrides[rowId] || {}, {});
    normalized.timelineColumns.forEach(function (column, index) {
      if (isPastColumn(column)) return;
      if (column && column.id && rowId !== 'prog_cash_pool') normalized.monthlyOverrides[rowId][column.id] = totals[rowId];
      if (column && column.id && rowId === 'prog_cash_pool') {
        if (index > (currentIndex >= 0 ? currentIndex : 0)) {
          const previousColumn = normalized.timelineColumns[index - 1];
          accumulatedCashflow += monthlySurplusForColumn_(normalized, previousColumn);
        }
        const rentDeduction = hasRentAccount && rentInCash ? (rentCumulativeByCol[column.id] || 0) : 0;
        normalized.monthlyOverrides[rowId][column.id] = Math.round((totals[rowId] + accumulatedCashflow - rentDeduction) * 10) / 10;
      }
      if (column && column.id && rowId.indexOf('prog_category_') === 0) {
        const categoryId = rowId.slice('prog_category_'.length);
        const category = normalized.customAssetCategories.find(function (item) { return item && item.id === categoryId; });
        if (category && String(category.label || '').replace(/[\s　]/g, '').indexOf('家賃口座') >= 0 && hasRentAccount) {
          normalized.monthlyOverrides[rowId][column.id] = Math.round((totals[rowId] - (rentCumulativeByCol[column.id] || 0)) * 10) / 10;
        }
      }
    });
  });
  return normalized;
}

function totalMonthlyDividend_(assets, stocks) {
  return Math.round(stocks.reduce(function (sum, stock) {
    const matchingAssets = assets.filter(function (asset) {
      return (
        asset.linkedDividendId === stock.id
        || normalizeTicker_(asset.ticker) === normalizeTicker_(stock.ticker)
        || (!normalizeTicker_(asset.ticker) && String(asset.name || '').replace(/[\s()（）]/g, '').toUpperCase() === String(stock.name || '').replace(/[\s()（）]/g, '').toUpperCase())
      );
    });
    const investedAmount = matchingAssets.length
      ? matchingAssets.reduce(function (assetSum, asset) { return assetSum + number_(asset.amount); }, 0)
      : number_(stock.investedAmount);
    const grossYield = number_(stock.estimatedYield);
    if (stock.manualMonthlyDividend !== undefined && number_(stock.manualMonthlyDividend) > 0) {
      return sum + number_(stock.manualMonthlyDividend);
    }
    const netYield = stock.market === 'US'
      ? grossYield * (1 - number_(stock.usTaxRate || 10) / 100) * (1 - number_(stock.jpTaxRate || 20) / 100)
      : grossYield * (1 - number_(stock.jpTaxRate || 20) / 100);
    return sum + investedAmount * (netYield / 100) / 12;
  }, 0) * 10) / 10;
}

function monthlySurplusForColumn_(state, column) {
  const columnId = column && column.id;
  const income = state.incomes.reduce(function (sum, item) {
    const override = columnId && state.monthlyOverrides[item.id] && state.monthlyOverrides[item.id][columnId];
    if (override !== undefined) return sum + number_(override);
    if (item.id === 'inc_dividend' || item.category === 'dividend') return sum + totalDividendForMonth_(state.assets, state.dividendStocks, column && column.month);
    return sum + number_(item.amount);
  }, 0);
  const expense = state.expenses.reduce(function (sum, item) {
    const override = columnId && state.monthlyOverrides[item.id] && state.monthlyOverrides[item.id][columnId];
    return sum + (override !== undefined ? number_(override) : number_(item.amount));
  }, 0);
  return Math.round((income - expense) * 10) / 10;
}

function totalDividendForMonth_(assets, stocks, month) {
  return stocks.reduce(function (sum, stock) {
    const payoutMonths = Array.isArray(stock.payoutMonths) && stock.payoutMonths.length
      ? stock.payoutMonths
      : stock.frequency === 'semi_annual' ? [6, 12]
        : stock.frequency === 'quarterly' ? [3, 6, 9, 12]
          : stock.frequency === 'annual' ? [12]
            : [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12];
    if (month && payoutMonths.indexOf(month) < 0) return sum;
    const matchingAssets = assets.filter(function (asset) {
      return asset.linkedDividendId === stock.id
        || normalizeTicker_(asset.ticker) === normalizeTicker_(stock.ticker)
        || (!normalizeTicker_(asset.ticker) && String(asset.name || '').replace(/[\s()（）]/g, '').toUpperCase() === String(stock.name || '').replace(/[\s()（）]/g, '').toUpperCase());
    });
    const investedAmount = matchingAssets.length
      ? matchingAssets.reduce(function (assetSum, asset) { return assetSum + number_(asset.amount); }, 0)
      : number_(stock.investedAmount);
    if (stock.manualMonthlyDividend !== undefined && number_(stock.manualMonthlyDividend) > 0) return sum + number_(stock.manualMonthlyDividend);
    const grossYield = number_(stock.estimatedYield);
    const netYield = stock.market === 'US'
      ? grossYield * (1 - number_(stock.usTaxRate || 10) / 100) * (1 - number_(stock.jpTaxRate || 20) / 100)
      : grossYield * (1 - number_(stock.jpTaxRate || 20) / 100);
    return sum + (investedAmount * (netYield / 100)) / payoutMonths.length;
  }, 0);
}

function applyCurrentPlanToAssets_(state) {
  const normalized = normalizeState_(state);
  const current = normalized.timelineColumns.find(function (column) { return column && column.isCurrent; });
  if (!current || !current.id) return normalized;
  const mapping = { prog_core_stocks: 'core_stocks', prog_dividend_stocks: 'dividend_stocks', prog_cash_pool: 'cash', prog_illiquid: 'illiquid_other' };
  normalized.customAssetCategories.forEach(function (category) {
    if (category && category.id) mapping['prog_category_' + category.id] = category.id;
  });
  Object.keys(mapping).forEach(function (rowId) {
    const amount = normalized.monthlyOverrides[rowId] && normalized.monthlyOverrides[rowId][current.id];
    if (amount !== undefined) normalized.assets = distributeCategory_(normalized.assets, mapping[rowId], number_(amount));
  });
  return normalized;
}

function distributeCategory_(assets, category, amount) {
  const members = assets.filter(function (asset) { return asset.category === category; });
  if (!members.length) return amount === 0 ? assets : assets.concat([{ id: 'asset_summary_' + category, category: category, name: '月次表から追加', ticker: '', amount: amount, institution: '月次計画', note: '月次表からの連動入力' }]);
  const total = members.reduce(function (sum, asset) { return sum + number_(asset.amount); }, 0);
  let distributed = 0;
  const lastId = members[members.length - 1].id;
  return assets.map(function (asset) {
    if (asset.category !== category) return asset;
    const nextAmount = asset.id === lastId ? Math.max(0, amount - distributed) : (total > 0 ? Math.round(number_(asset.amount) / total * amount * 10) / 10 : (asset.id === members[0].id ? amount : 0));
    distributed += nextAmount;
    return Object.assign({}, asset, { amount: nextAmount });
  });
}

function totalForCategory_(assets, category) { return Math.round(assets.filter(function (asset) { return asset.category === category; }).reduce(function (sum, asset) { return sum + number_(asset.amount); }, 0) * 10) / 10; }
function sameState_(left, right) { return JSON.stringify(normalizeState_(left)) === JSON.stringify(normalizeState_(right)); }

function normalizeState_(state) {
  const assets = Array.isArray(state.assets) ? state.assets : [];
  const customAssetCategories = Array.isArray(state.customAssetCategories) ? state.customAssetCategories.slice() : [];
  const builtInCategories = ['cash', 'core_stocks', 'dividend_stocks', 'illiquid_other'];
  // スプシの資産一覧で直接入力された新規区分も、画面のプルダウンと月次行に登録する。
  assets.forEach(function (asset) {
    const category = String(asset && asset.category || '').trim();
    if (!category || builtInCategories.indexOf(category) >= 0) return;
    if (!customAssetCategories.some(function (item) { return item && item.id === category; })) {
      customAssetCategories.push({ id: category, label: category, color: '#5ac8fa' });
    }
  });
  return {
    assets: assets,
    dividendStocks: Array.isArray(state.dividendStocks) ? state.dividendStocks : [],
    expenses: Array.isArray(state.expenses) ? state.expenses : [],
    incomes: Array.isArray(state.incomes) ? state.incomes : [],
    sicknessSchedule: Array.isArray(state.sicknessSchedule) ? state.sicknessSchedule : [],
    simulationConfig: state.simulationConfig || {},
    timelineColumns: Array.isArray(state.timelineColumns) ? state.timelineColumns : [],
    monthlyOverrides: state.monthlyOverrides || {},
    customDividendFrequencies: Array.isArray(state.customDividendFrequencies) ? state.customDividendFrequencies : [],
    customAssetCategories: customAssetCategories,
    customLabels: state.customLabels || {},
    categoryOrder: Array.isArray(state.categoryOrder) ? state.categoryOrder : ['core_stocks', 'dividend_stocks', 'cash', 'illiquid_other'],
    assetTableLayout: state.assetTableLayout && typeof state.assetTableLayout === 'object' ? {
      columnOrder: Array.isArray(state.assetTableLayout.columnOrder) ? state.assetTableLayout.columnOrder : [],
      columnWidths: state.assetTableLayout.columnWidths && typeof state.assetTableLayout.columnWidths === 'object' ? state.assetTableLayout.columnWidths : {},
    } : { columnOrder: [], columnWidths: {} },
    dividendActuals: state.dividendActuals && typeof state.dividendActuals === 'object' ? state.dividendActuals : {},
    monthlySnapshots: state.monthlySnapshots && typeof state.monthlySnapshots === 'object' ? state.monthlySnapshots : {},
    customStyles: state.customStyles && typeof state.customStyles === 'object' ? {
      cells: state.customStyles.cells && typeof state.customStyles.cells === 'object' ? state.customStyles.cells : {},
      rows: state.customStyles.rows && typeof state.customStyles.rows === 'object' ? state.customStyles.rows : {},
      cols: state.customStyles.cols && typeof state.customStyles.cols === 'object' ? state.customStyles.cols : {},
    } : { cells: {}, rows: {}, cols: {} },
  };
}

function assetFromRow_(row) {
  return {
    id: row.id || Utilities.getUuid(), linkedDividendId: row.linkedDividendId || undefined, category: row.category || 'cash', name: row.name || '資産', ticker: normalizeTicker_(row.ticker),
    amount: number_(row.amount), shares: optionalNumber_(row.shares), averageCost: optionalNumber_(row.averageCost), currentPrice: optionalNumber_(row.currentPrice),
    estimatedYield: optionalNumber_(row.estimatedYield), payoutMonths: String(row.payoutMonths || '').split(',').map(Number).filter(function (month) { return month >= 1 && month <= 12; }), payoutDay: optionalNumber_(row.payoutDay), institution: row.institution || '', note: row.note || '',
  };
}

function dividendFromRow_(row) {
  return {
    id: row.id || Utilities.getUuid(), linkedAssetId: row.linkedAssetId || undefined, ticker: normalizeTicker_(row.ticker) || 'ETF', name: row.name || '銘柄', market: row.market || 'OTHER',
    investedAmount: number_(row.investedAmount), shares: optionalNumber_(row.shares), averageCost: optionalNumber_(row.averageCost), currentPrice: optionalNumber_(row.currentPrice),
    estimatedYield: number_(row.estimatedYield), usTaxRate: number_(row.usTaxRate), jpTaxRate: number_(row.jpTaxRate),
    frequency: row.frequency || 'monthly', customFrequencyLabel: row.customFrequencyLabel || undefined,
    payoutMonths: String(row.payoutMonths || '').split(',').map(Number).filter(function (month) { return month >= 1 && month <= 12; }),
    payoutDay: optionalNumber_(row.payoutDay), manualMonthlyDividend: optionalNumber_(row.manualMonthlyDividend),
    excludeFromPortfolio: String(row.excludeFromPortfolio).toLowerCase() === 'true' || row.excludeFromPortfolio === true,
    note: row.note || '',
  };
}

function incomeFromRow_(row) {
  return { id: row.id || Utilities.getUuid(), name: row.name || '収入', amount: number_(row.amount), category: row.category || 'other', isRecurring: String(row.isRecurring) !== 'false', note: row.note || '' };
}

function expenseFromRow_(row) {
  return { id: row.id || Utilities.getUuid(), name: row.name || '支出', amount: number_(row.amount), category: row.category || 'other', note: row.note || '' };
}

function writeTable_(spreadsheet, name, headers, rows) {
  const sheet = getOrCreateSheet_(spreadsheet, name);
  sheet.clear();
  const values = [headers].concat(rows.map(function (row) {
    return headers.map(function (header) {
      const value = row[header];
      return Array.isArray(value) ? value.join(',') : (value === undefined || value === null ? '' : value);
    });
  }));
  sheet.getRange(1, 1, values.length, headers.length).setValues(values);
  sheet.getRange(1, 1, 1, headers.length).setFontWeight('bold').setBackground('#dbeafe');
  sheet.setFrozenRows(1);
  sheet.autoResizeColumns(1, headers.length);
}

function readTable_(spreadsheet, name) {
  const sheet = spreadsheet.getSheetByName(name);
  if (!sheet || sheet.getLastRow() < 2) return [];
  const values = sheet.getRange(1, 1, sheet.getLastRow(), sheet.getLastColumn()).getValues();
  const headers = values[0].map(String);
  return values.slice(1).filter(function (row) { return row.some(function (value) { return value !== ''; }); }).map(function (row) {
    const item = {};
    headers.forEach(function (header, index) { item[header] = row[index]; });
    return item;
  });
}

function writeJsonSheet_(spreadsheet, name, value) {
  const sheet = getOrCreateSheet_(spreadsheet, name);
  sheet.clear();
  sheet.getRange('A1').setValue('JSONを直接編集した場合は、必ず有効なJSON形式にしてください。');
  sheet.getRange('A2').setValue(JSON.stringify(value));
  sheet.setColumnWidth(1, 900);
}

function readJsonSheet_(spreadsheet, name) {
  const sheet = spreadsheet.getSheetByName(name);
  if (!sheet) return null;
  const value = sheet.getRange('A2').getValue();
  if (!value) return null;
  try { return JSON.parse(value); } catch (_) { return null; }
}

function saveState_(spreadsheet, state) {
  const sheet = getOrCreateSheet_(spreadsheet, SYNC_SHEET_NAME);
  sheet.clear();
  sheet.getRange('A1').setValue('updatedAt');
  sheet.getRange('B1').setValue(new Date().toISOString());
  sheet.getRange('A2').setValue(JSON.stringify(normalizeState_(state)));
  sheet.hideSheet();
}

function readState_(spreadsheet) {
  const sheet = spreadsheet.getSheetByName(SYNC_SHEET_NAME);
  if (!sheet) return normalizeState_({});
  try { return normalizeState_(JSON.parse(sheet.getRange('A2').getValue() || '{}')); } catch (_) { return normalizeState_({}); }
}

function getOrCreateSheet_(spreadsheet, name) {
  return spreadsheet.getSheetByName(name) || spreadsheet.insertSheet(name);
}

function assertAuthorized_(token) {
  const expected = PropertiesService.getScriptProperties().getProperty(TOKEN_PROPERTY_KEY);
  if (!expected || token !== expected) throw new Error('同期トークンが一致しません。');
}

function required_(value, label) {
  if (!value) throw new Error(label + 'を指定してください。');
  return value;
}

function number_(value) { return Number(value) || 0; }
function optionalNumber_(value) { return value === '' || value === null || value === undefined ? undefined : number_(value); }
function response_(value) { return ContentService.createTextOutput(JSON.stringify(value)).setMimeType(ContentService.MimeType.JSON); }
