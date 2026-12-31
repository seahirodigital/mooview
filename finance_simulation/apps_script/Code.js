const SYNC_SHEET_NAME = '_MooView同期';
const TOKEN_PROPERTY_KEY = 'FINANCE_SIMULATION_SYNC_TOKEN';
const NOTIFY_URL_PROPERTY_KEY = 'FINANCE_NOTIFY_URL';
// 正本は finance_simulation 1枚タブ。既存の他タブ（高配当方針・配当履歴等）は触らない。
const LEDGER_SHEET_NAME = 'finance_simulation';
// 家計CFの月次表は別タブ。過去月列の非表示が他表へ影響しないように分離する。
const CASHFLOW_SHEET_NAME = '家計CFの月次表';
const EDITABLE_SHEET_NAMES = [LEDGER_SHEET_NAME, CASHFLOW_SHEET_NAME];
// finance_simulationタブの同期は名前ベース: セクションは見出し名、列は
// 列見出し名（月列は月見出し）、行は同期用ID→行の名前で特定する。
// 空行・空列の削除、行・列の挿入や並び替えがあっても壊れない。
// 描画は値だけを書き換え、ユーザーの書式（配置・塗り等）は上書きしない。
// ユーザーが入れた計算式（=SUM(...)等）は描画で上書きせず式を保持し、
// 計算結果を手入力と同様にstateへ同期する。参照先が変われば結果も追随する。
// 月次計画・設定JSONは可視タブに出さず、非表示シート「_MooView同期」の
// state JSONで保持する（旧JSONセクションからの読み取り互換のみ残す）。
// 家計CFの月次表はアプリ資産管理タブと同一構成。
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
// 配当実績の証券会社別系列（過去実績）。アプリ types の DIVIDEND_ACTUAL_BROKERS と同一。
// 過去月は証券会社別、今後は銘柄別。同じ月に両方入れると二重計上になる。
const DIVIDEND_ACTUAL_BROKERS = [
  { id: 'broker_matsui', label: '松井証券' },
  { id: 'broker_sbi', label: 'SBI証券' },
  { id: 'broker_webull', label: 'Webull証券' },
];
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
  // 手入力月額はアプリ・calculatedDividends_ と同じく正の値だけを有効とする。
  // 0が入ったstate（旧クライアントや空欄の0化）を手入力として扱うと、
  // 利回り・投資額が正常でも月平均・年額手取りが全行0になる。
  if (number_(d.manualMonthlyDividend) > 0) {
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

/**
 * %列の読み戻し。書式情報が取れず小数（23%→0.23）のまま返り、前回値が
 * %ポイント（23）だった場合は100倍して読む。これを怠ると利回りが
 * 100分の1になり、月平均・年額手取りがほぼ0に縮小する。
 */
function percentCellValue_(section, row, header, previousValue) {
  const value = section.getPercent(row, header);
  const num = number_(value);
  const previous = number_(previousValue);
  if (value !== '' && value !== null && value !== undefined
    && num > 0 && num <= 1 && previous >= 5
    && Math.abs(num * 100 - previous) < Math.abs(num - previous)) {
    return Math.round(num * 10000) / 100;
  }
  return value;
}


// 壊れた収支項目のガード。旧レイアウトの配当実績セクションを月次表範囲として
// 誤読すると、月見出しセル（日付化した"2026-01"等）が項目名になり、
// 日付セルのタイムスタンプ（例:1772352000000）が金額として混入する。
// 項目名が日付文字列・金額が異常に大きい・既定名だけの空行は項目にしない。
const CASHFLOW_AMOUNT_LIMIT = 100000; // 万円。これを超える月額は誤読とみなす
function isDateLikeName_(name) {
  if (name instanceof Date) return true;
  const text = String(name === null || name === undefined ? '' : name).trim();
  if (!text) return false;
  if (/^(Mon|Tue|Wed|Thu|Fri|Sat|Sun)\s+(Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)\s+\d{1,2}\s+\d{4}/.test(text)) return true;
  if (/GMT[+-]\d{4}/.test(text) && /\d{4}/.test(text)) return true;
  if (/^\d{4}-\d{2}(-\d{2})?$/.test(text)) return true;
  return false;
}
function isCorruptCashflowItem_(item, defaultName) {
  if (!item || typeof item !== 'object') return true;
  if (isDateLikeName_(item.name)) return true;
  if (Math.abs(number_(item.amount)) > CASHFLOW_AMOUNT_LIMIT) return true;
  const name = String(item.name || '').trim();
  if ((name === defaultName || name === '支出' || name === '収入') && number_(item.amount) === 0) return true;
  if (!name && number_(item.amount) === 0) return true;
  return false;
}
function sanitizeCashflow_(items, defaultName) {
  return (Array.isArray(items) ? items : []).filter(function (item) {
    return !isCorruptCashflowItem_(item, defaultName);
  });
}
/** 月セル値として妥当か（空・異常値・日付は不可）。 */
function isSaneMonthValue_(value) {
  if (value === '' || value === null || value === undefined) return false;
  if (value instanceof Date) return false;
  const num = Number(value);
  return isFinite(num) && Math.abs(num) <= CASHFLOW_AMOUNT_LIMIT;
}

// 旧固定レイアウトの行位置。見出し検索で見つからない場合のフォールバック用。
const LEDGER_LAYOUT = {
  assets: { titleRow: 4, headerRow: 5, firstRow: 6, lastRow: 205,
    headers: ['順序', '区分', '資産名称', 'ティッカー', '口座 / 機関', '保有枚数/口数', '平均取得単価', '現在値', '現在評価額 (万円)', '構成比', '想定利回り', '支払月', '支払日', '備考', '同期用ID', '同期用連携ID'] },
  dividends: { titleRow: 207, headerRow: 208, firstRow: 209, lastRow: 308,
    headers: ['ティッカー', '銘柄名称', '市場 / 支払日', '分配頻度', '投資額 (万円)', '想定利回り', '税引後実質', '月平均手取り', '年額手取り', 'ポートフォリオ除外', '保有枚数/口数', '平均取得単価', '現在値', '米国税率 (%)', '日本税率 (%)', '支払月', '手入力月額 (万円)', '備考', '同期用ID', '同期用連携ID', '同期用頻度ラベル'] },
  monthly: { titleRow: 310, headerRow: 311, firstRow: 312, lastRow: 511 },
  actuals: { titleRow: 513, headerRow: 514, firstRow: 515, lastRow: 614 },
  snapshots: { titleRow: 616, headerRow: 617, firstRow: 618, lastRow: 717,
    headers: ['月', 'コア株式', '高配当', '現金', 'その他', '純資産', '配当実績', '固定日時', '収入合計', '支出合計', '同期用区分別JSON'] },
  planJsonRow: 720,
  settingsJsonRow: 723,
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
    const lock = LockService.getScriptLock();
    lock.waitLock(30000);
    try {
    const current = readState_(spreadsheet);
    // 可視シート側で削除された行を先に両側へ反映してから再結合する。
    // 先にreconcileすると削除行が相手側から復活するため、この順序を固定する。
    let state = refreshFromVisibleSheets_(spreadsheet, current);
    state = applyLedgerDeletion_(current, state);
    state = reconcileState_(state, 'asset');
    if (!sameState_(current, state)) state = writeState_(spreadsheet, state, 'asset');
    return response_({ ok: true, state: state, revision: revisionOf_(state), updatedAt: syncUpdatedAt_(spreadsheet), message: 'スプレッドシートから最新データを読み込みました。' });
    } finally { lock.releaseLock(); }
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
      // アプリ側の古いstateのpushで、スプシ側の未同期編集を上書きしない。
      // 保存済みstateと可視シートの差分（＝スプシ編集）を先に取り込み、
      // その差分をpushされたstateへ重ねてから書く。
      const saved = readState_(spreadsheet);
      const fromSheet = refreshFromVisibleSheets_(spreadsheet, saved);
      const merged = mergeSheetEdits_(saved, applyLedgerDeletion_(saved, fromSheet), request.state || {});
      const written = writeState_(spreadsheet, merged, 'asset');
      return response_({ ok: true, state: written, revision: revisionOf_(written), updatedAt: syncUpdatedAt_(spreadsheet), message: 'Googleスプレッドシートへ保存しました。' });
    } finally { lock.releaseLock(); }
  } catch (error) {
    return response_({ ok: false, error: error.message || String(error) });
  }
}

/**
 * スプシ側で編集された分（saved→fromSheetの差分）を、アプリからpushされた
 * stateへ重ねる。同じ項目を両側で変えた場合はスプシ編集を優先する
 * （「スプシに書いたのに上書きされる」を防ぐため）。
 */
function mergeSheetEdits_(saved, fromSheet, incoming) {
  const result = normalizeState_(incoming || {});
  const savedNorm = normalizeState_(saved || {});
  const sheetNorm = normalizeState_(fromSheet || {});
  ['assets', 'dividendStocks', 'incomes', 'expenses'].forEach(function (key) {
    const savedById = {}; const sheetById = {};
    savedNorm[key].forEach(function (item) { savedById[item.id] = item; });
    sheetNorm[key].forEach(function (item) { sheetById[item.id] = item; });
    result[key] = result[key].filter(function (item) {
      // スプシで削除された行はpushで復活させない。
      return !(savedById[item.id] && !sheetById[item.id]);
    }).map(function (item) {
      const sheetItem = sheetById[item.id];
      if (sheetItem && JSON.stringify(sheetItem) !== JSON.stringify(savedById[item.id] || null)) {
        return sheetItem;
      }
      // 手入力評価額は、古いアプリstate（株価再計算値）のpushで戻さない。
      const savedItem = savedById[item.id];
      if (savedItem && savedItem.amountIsManual && !item.amountIsManual) {
        const kept = Object.assign({}, item, { amountIsManual: true });
        if (savedItem.amount !== undefined) kept.amount = savedItem.amount;
        if (savedItem.investedAmount !== undefined) kept.investedAmount = savedItem.investedAmount;
        return kept;
      }
      return item;
    });
    sheetNorm[key].forEach(function (item) {
      if (!savedById[item.id] && !result[key].some(function (candidate) { return candidate.id === item.id; })) {
        result[key].push(item);
      }
    });
  });
  const mergeMonthMap = function (savedMap, sheetMap, targetMap) {
    const out = {};
    Object.keys(targetMap || {}).forEach(function (rowId) { out[rowId] = Object.assign({}, targetMap[rowId]); });
    const rowIds = {};
    [savedMap, sheetMap].forEach(function (map) {
      Object.keys(map || {}).forEach(function (rowId) { rowIds[rowId] = true; });
    });
    Object.keys(rowIds).forEach(function (rowId) {
      const months = {};
      [savedMap, sheetMap].forEach(function (map) {
        Object.keys((map || {})[rowId] || {}).forEach(function (month) { months[month] = true; });
      });
      Object.keys(months).forEach(function (month) {
        const savedValue = savedMap && savedMap[rowId] ? savedMap[rowId][month] : undefined;
        const sheetValue = sheetMap && sheetMap[rowId] ? sheetMap[rowId][month] : undefined;
        if (sheetValue === savedValue) return;
        if (!out[rowId]) out[rowId] = {};
        if (sheetValue === undefined) delete out[rowId][month];
        else out[rowId][month] = sheetValue;
      });
    });
    return out;
  };
  result.monthlyOverrides = mergeMonthMap(savedNorm.monthlyOverrides, sheetNorm.monthlyOverrides, result.monthlyOverrides);
  result.dividendActuals = mergeMonthMap(savedNorm.dividendActuals, sheetNorm.dividendActuals, result.dividendActuals);
  result.manualCellOverrides = mergeMonthMap(savedNorm.manualCellOverrides, sheetNorm.manualCellOverrides,
    Object.keys(result.manualCellOverrides || {}).length
      ? result.manualCellOverrides : savedNorm.manualCellOverrides);
  // 月末固定: スプシ編集（差分）を優先し、古いpushで保存済みを戻さない。
  // アプリ側で新規に固定された月だけ取り込む。
  const mergedSnapshots = Object.assign({}, result.monthlySnapshots);
  Object.keys(savedNorm.monthlySnapshots || {}).forEach(function (monthKey) {
    const sheetSnap = sheetNorm.monthlySnapshots[monthKey];
    if (sheetSnap && JSON.stringify(sheetSnap) !== JSON.stringify(savedNorm.monthlySnapshots[monthKey])) {
      mergedSnapshots[monthKey] = sheetSnap;
    } else if (!sheetSnap && sheetNorm.monthlySnapshots
      && Object.keys(sheetNorm.monthlySnapshots).length) {
      delete mergedSnapshots[monthKey];
    } else {
      mergedSnapshots[monthKey] = savedNorm.monthlySnapshots[monthKey];
    }
  });
  result.monthlySnapshots = mergedSnapshots;
  return result;
}

/** finance_simulationタブの直接編集をstateへ読み戻し、Vercelへプッシュ通知する。
 * UrlFetchAppを使うため単純トリガー(onEdit)ではなく、installFinanceTriggers()で
 * 作成するインストール型トリガーから呼ばれる。 */
function handleLedgerEdit(event) {
  const spreadsheet = event && event.source;
  if (!spreadsheet) return;
  const editedSheet = event.range.getSheet();
  const editedName = editedSheet.getName();
  // 計算式の参照先が他タブにある場合、その編集でも結果を同期する。
  if (EDITABLE_SHEET_NAMES.indexOf(editedName) === -1
    && (editedName === SYNC_SHEET_NAME || !hasFormulaCells_(spreadsheet))) return;
  const lock = LockService.getScriptLock();
  // ロックが取れないからと編集を取りこぼさない。待ってからシートを読み直す。
  lock.waitLock(30000);
  try {
    const syncFromSheet = function () {
      // 参照先の編集で計算式の結果が変わった分まで読み戻す。
      if (SpreadsheetApp.flush) SpreadsheetApp.flush();
      const current = readState_(spreadsheet);
      let state = refreshFromVisibleSheets_(spreadsheet, current);
      state = applyLedgerDeletion_(current, state);
      const written = writeState_(spreadsheet, state, 'asset');
      notifyVercel_(written);
      return written;
    };
    syncFromSheet();
    // 再描画の最中に書かれた単一セル編集が、描画で上書きされていたら
    // 編集値を戻して再度同期する（event.valueが編集直後の値）。
    if (event.value !== undefined && event.range.getNumRows() === 1 && event.range.getNumColumns() === 1) {
      const cell = editedSheet.getRange(event.range.getRow(), event.range.getColumn());
      // 計算式を入れた編集ではevent.valueが式文字列になる場合があり、
      // 計算結果と比べて「上書きされた」と誤判定して式を壊さない。
      const editedFormula = (cell.getFormula && cell.getFormula())
        || (typeof event.value === 'string' && event.value.indexOf('=') === 0);
      if (!editedFormula && !cellValuesEqual_(cell.getValue(), event.value)) {
        cell.setValue(textGuardValue_(event.value));
        syncFromSheet();
      }
    }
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
      dividendActualTotal: Math.round(dividendActualTotal * 10000) / 10000,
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
  const lock = LockService.getScriptLock();
  lock.waitLock(30000);
  try {
  const current = readState_(spreadsheet);
  // 保存stateだけを正として描き直すと、保存側で実績が欠けていた場合に
  // シートに残っている値まで消してしまう。可視シートの値を先に読み戻して
  // マージしてから描画する（doGetと同じ順序）。
  let state = refreshFromVisibleSheets_(spreadsheet, current);
  state = applyLedgerDeletion_(current, state);
  writeState_(spreadsheet, state, 'asset');
  } finally { lock.releaseLock(); }
}

/**
 * 配当実績・月末固定は、どの書き込み経路でも保存済みの値を消さない。
 * 古いクライアントや旧コードが実績なしのstateを書いても、保存済みと
 * マージして保持する（空セルを削除と扱わない既存方針と同じ。消したい
 * 月は0を明示する）。月末固定は固定済みを優先し、上書きしない。
 */
function mergePreservedState_(spreadsheet, state) {
  const incoming = normalizeState_(state || {});
  const existing = readState_(spreadsheet);
  // 系列が丸ごと欠けている場合だけ保存済みで補う（古いクライアント対策）。
  // 系列が存在する場合はその中身を正とし、月セルを消した削除も反映する。
  const actuals = {};
  Object.keys(existing.dividendActuals || {}).forEach(function (stockId) {
    actuals[stockId] = Object.assign({}, existing.dividendActuals[stockId]);
  });
  Object.keys(incoming.dividendActuals || {}).forEach(function (stockId) {
    actuals[stockId] = Object.assign({}, incoming.dividendActuals[stockId]);
  });
  incoming.dividendActuals = actuals;
  // 月末固定も同様: 何か入っていれば入力側を正とし、行削除を反映する。
  if (!Object.keys(incoming.monthlySnapshots || {}).length) {
    incoming.monthlySnapshots = existing.monthlySnapshots;
  }
  if (!Object.keys(incoming.manualCellOverrides || {}).length
    && Object.keys(existing.manualCellOverrides || {}).length
    && !(state && state.manualCellOverrides)) {
    incoming.manualCellOverrides = existing.manualCellOverrides;
  }
  // manualCellOverridesが明示的に空の場合は、計算行の手入力を消したものとして扱う。
  // 全行0化ガード: 既存の非0が一斉に0になる書き込みは異常（構成比%の
  // 読み違い・利回り0の伝播・株価取得失敗等）として既存値を保持する。
  // 個別行の0化（売却等）は従来どおり反映する。
  // 参照は保存stateだけでなく可視シートも見る。保存stateが既に0に汚染
  // されていても、シートに残る非0を描画で消さないため。
  let sheetState = null;
  try { sheetState = refreshFromVisibleSheets_(spreadsheet, existing); } catch (_) { sheetState = null; }
  const guardAllZero_ = function (items, key, field) {
    if (!items.length) return;
    const referenceById = {};
    [existing, sheetState].forEach(function (source) {
      ((source && source[key]) || []).forEach(function (item) {
        if (!item || !item.id) return;
        const kept = referenceById[item.id];
        if (!kept || Math.abs(number_(item[field])) > Math.abs(number_(kept[field]))) {
          referenceById[item.id] = item;
        }
      });
    });
    const referenceItems = Object.keys(referenceById).map(function (id) { return referenceById[id]; });
    if (!referenceItems.length) return;
    const referenceTotal = referenceItems.reduce(function (sum, item) { return sum + Math.abs(number_(item[field])); }, 0);
    const incomingTotal = items.reduce(function (sum, item) { return sum + Math.abs(number_(item[field])); }, 0);
    if (referenceTotal <= 0 || incomingTotal !== 0) return;
    items.forEach(function (item) {
      const kept = referenceById[item.id];
      if (kept) {
        item[field] = kept[field];
        if (field === 'amount' || field === 'investedAmount') item.amountIsManual = kept.amountIsManual;
        if (field === 'estimatedYield') item.estimatedYieldIsManual = kept.estimatedYieldIsManual;
      }
    });
  };
  ['amount', 'estimatedYield', 'shares', 'currentPrice'].forEach(function (field) {
    guardAllZero_(incoming.assets, 'assets', field);
  });
  ['investedAmount', 'estimatedYield', 'shares', 'currentPrice'].forEach(function (field) {
    guardAllZero_(incoming.dividendStocks, 'dividendStocks', field);
  });
  return incoming;
}

function writeState_(spreadsheet, state, preference) {
  const merged = mergePreservedState_(spreadsheet, state);
  let normalized = synchronizeCurrentPlan_(reconcileState_(merged, preference || 'asset'));
  writeLedgerSheet_(spreadsheet, normalized);
  // 計算式セルがある場合、描画で参照先が変わると結果も変わる。
  // 式の結果を正として一度だけ読み戻し、stateと表示を一致させる
  // （アプリ側の古い値・株価再計算で式の結果を上書きしないため）。
  if (hasFormulaCells_(spreadsheet)) {
    if (SpreadsheetApp.flush) SpreadsheetApp.flush();
    let refreshed = refreshFromVisibleSheets_(spreadsheet, normalized);
    refreshed = applyLedgerDeletion_(normalized, refreshed);
    const candidate = synchronizeCurrentPlan_(reconcileState_(refreshed, preference || 'asset'));
    if (!sameState_(normalized, candidate)) {
      writeLedgerSheet_(spreadsheet, candidate);
      normalized = candidate;
    }
  }
  saveState_(spreadsheet, normalized);
  return normalized;
}

/** 可視タブにユーザーの計算式セルがあるか。 */
function hasFormulaCells_(spreadsheet) {
  return EDITABLE_SHEET_NAMES.some(function (name) {
    const sheet = spreadsheet.getSheetByName(name);
    if (!sheet || !sheet.getLastRow() || !sheet.getLastColumn()) return false;
    return sheet.getRange(1, 1, sheet.getLastRow(), sheet.getLastColumn()).getFormulas()
      .some(function (row) {
        return (row || []).some(function (formula) {
          return typeof formula === 'string' && formula.indexOf('=') === 0;
        });
      });
  });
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

// ---- 名前ベース同期の共通部品 ----
// セクションは見出し名、列は列見出し名（月列は月見出し）、行は同期用ID、
// 無ければ行の名前（資産名称/ティッカー・項目名・銘柄名・月）で特定する。
// 空行・空列の削除、行・列の挿入や並び替えがあっても位置に依存しない。
// 描画は値だけを書き換え、書式（配置・塗り・フォント・罫線・列幅・行高）は
// 一切触らない。値が変わっていないセルは書かない。
function monthKeyOfDate_(date) {
  return date.getFullYear() + '-' + ('0' + (date.getMonth() + 1)).slice(-2);
}
function normCellText_(value) {
  if (value instanceof Date) return monthKeyOfDate_(value);
  return String(value === null || value === undefined ? '' : value).replace(/^'/, '').trim();
}
/** 月見出しを解釈する。{key:'YYYY-MM'} / {month:1-12}（年不明）/ null。 */
function parseMonthHeader_(value) {
  if (value instanceof Date) return { key: monthKeyOfDate_(value) };
  const text = normCellText_(value);
  let match = text.match(/^(\d{4})-(\d{1,2})(?:-\d{1,2})?$/);
  if (match) return { key: match[1] + '-' + ('0' + Number(match[2])).slice(-2) };
  match = text.match(/^(\d{4})年(\d{1,2})月$/);
  if (match) return { key: match[1] + '-' + ('0' + Number(match[2])).slice(-2) };
  match = text.match(/^(\d{4})\/(\d{1,2})$/);
  if (match) return { key: match[1] + '-' + ('0' + Number(match[2])).slice(-2) };
  match = text.match(/^(\d{1,2})月$/);
  if (match && Number(match[1]) >= 1 && Number(match[1]) <= 12) return { month: Number(match[1]) };
  return null;
}
function monthKeyFromIndex_(index) {
  return Math.floor(index / 12) + '-' + ('0' + ((index % 12) + 1)).slice(-2);
}
function monthIndexOfKey_(key) {
  const parts = String(key).split('-');
  return Number(parts[0]) * 12 + (Number(parts[1]) - 1);
}
/**
 * 見出し行から月列を特定する。expected: [{key,label}]（既知の月と表示名）。
 * 「M月」だけの見出しは、年付き見出しや並び順から年を補う。
 */
function resolveMonthColumns_(headers, expected, knownHeaders) {
  const labelToKey = {};
  const labelCounts = {};
  (expected || []).forEach(function (entry) {
    if (entry && entry.label) labelCounts[entry.label] = (labelCounts[entry.label] || 0) + 1;
  });
  (expected || []).forEach(function (entry) {
    if (!entry || !entry.key) return;
    labelToKey[entry.key] = entry.key;
    // 「10月」のように複数年で重なる表示名は単独では特定できないため、
    // 並び順からの年補完（下記）に任せる。
    if (entry.label && labelCounts[entry.label] === 1) labelToKey[entry.label] = entry.key;
  });
  const known = {};
  (knownHeaders || []).forEach(function (header) { known[header] = true; });
  const entries = [];
  headers.forEach(function (header, col) {
    const text = normCellText_(header);
    if (!text) return;
    if (labelToKey[text]) { entries.push({ col: col, key: labelToKey[text] }); return; }
    const parsed = parseMonthHeader_(header);
    if (parsed) { entries.push({ col: col, key: parsed.key || null, month: parsed.month || null }); return; }
    // 月見出しを書き換えた列（例:「10月分」）は、月列候補の中の並び順で月を特定する。
    if (!known[text] && (expected || []).length) entries.push({ col: col, key: null, renamed: true });
  });
  const takenKeys = {};
  entries.forEach(function (entry) { if (entry.key) takenKeys[entry.key] = true; });
  const freeExpected = (expected || []).filter(function (entry) { return !takenKeys[entry.key]; });
  let freeIndex = 0;
  entries.forEach(function (entry) {
    if (entry.renamed && freeExpected[freeIndex]) {
      entry.key = freeExpected[freeIndex].key;
      freeIndex += 1;
    }
  });
  // 年不明の「M月」は、最も近い年付き月列から並び順（連続月）で年を補う。
  entries.forEach(function (entry, position) {
    if (entry.key || !entry.month) return;
    let best = null;
    entries.forEach(function (other, otherPosition) {
      if (!other.key) return;
      const distance = Math.abs(otherPosition - position);
      if (!best || distance < best.distance) best = { other: other, otherPosition: otherPosition, distance: distance };
    });
    if (best) {
      const predicted = monthIndexOfKey_(best.other.key) + (position - best.otherPosition);
      let index = Math.floor(predicted / 12) * 12 + (entry.month - 1);
      if (index - predicted > 6) index -= 12;
      if (predicted - index > 6) index += 12;
      entry.key = monthKeyFromIndex_(index);
    } else if (expected && expected[position]) {
      entry.key = expected[position].key;
    } else {
      const now = new Date();
      entry.key = now.getFullYear() + '-' + ('0' + entry.month).slice(-2);
    }
  });
  const seen = {};
  return entries.filter(function (entry) {
    if (!entry.key || seen[entry.key]) return false;
    seen[entry.key] = true;
    return true;
  }).map(function (entry) { return { col: entry.col, key: entry.key }; });
}
const LEDGER_SECTION_TITLES = [
  ['actuals', '【配当実績'],
  ['assets', '【資産管理】'],
  ['dividends', '【配当】'],
  ['monthly', '【家計CFの月次表】'],
  ['snapshots', '【月末固定値'],
  ['planJson', '【月次計画JSON】'],
  ['settingsJson', '【設定JSON】'],
];
/** 見出し名でセクションを特定する（どの行・列にあってもよい）。 */
function locateLedgerSections_(grid) {
  const found = {};
  const signatures = [
    ['assets', ['資産名称', '現在評価額 (万円)']],
    ['dividends', ['銘柄名称', '投資額 (万円)']],
    ['snapshots', ['月', '純資産']],
    ['actuals', ['銘柄', '同期用ID']],
    ['monthly', ['項目名', '同期用ID']],
  ];
  grid.forEach(function (row, rowIndex) {
    (row || []).forEach(function (value, colIndex) {
      const text = normCellText_(value);
      if (text.indexOf('【') !== 0) return;
      LEDGER_SECTION_TITLES.forEach(function (entry) {
        if (!found[entry[0]] && text.indexOf(entry[1]) === 0) {
          found[entry[0]] = { titleRow: rowIndex + 1, titleCol: colIndex + 1, title: text };
        }
      });
    });
  });
  // セクション見出しを書き換えた場合は、列見出しの組み合わせで特定する。
  signatures.forEach(function (entry) {
    if (found[entry[0]]) return;
    for (let rowIndex = 0; rowIndex < grid.length; rowIndex += 1) {
      const texts = (grid[rowIndex] || []).map(function (value) { return normCellText_(value); });
      const hit = entry[1].every(function (header) { return texts.indexOf(header) >= 0; });
      const monthHit = entry[0] !== 'actuals' && entry[0] !== 'monthly'
        || texts.some(function (text) { return !!parseMonthHeader_(text); });
      if (hit && monthHit) {
        found[entry[0]] = { titleRow: Math.max(1, rowIndex), titleCol: 1, title: '' };
        break;
      }
    }
  });
  return found;
}
function sectionEndRow_(grid, sections, key) {
  const titleRow = sections[key].titleRow;
  let end = grid.length;
  Object.keys(sections).forEach(function (other) {
    const row = sections[other].titleRow;
    if (row > titleRow && row - 1 < end) end = row - 1;
  });
  return end;
}
/** 見出し行の次にある列見出し行を、既知の見出し名・月見出しで特定する。 */
function findHeaderRow_(grid, sections, key, knownHeaders) {
  const section = sections[key];
  const end = sectionEndRow_(grid, sections, key);
  const known = {};
  (knownHeaders || []).forEach(function (header) { known[header] = true; });
  for (let rowNum = section.titleRow + 1; rowNum <= end; rowNum += 1) {
    const row = grid[rowNum - 1] || [];
    let score = 0;
    row.forEach(function (value) {
      const text = normCellText_(value);
      if (known[text] || parseMonthHeader_(value)) score += 1;
    });
    if (score >= 2 || (score >= 1 && (knownHeaders || []).length <= 2)) return rowNum;
  }
  return 0;
}
function headerMapOf_(headers) {
  const map = {};
  headers.forEach(function (header, col) {
    const text = normCellText_(header);
    if (text && map[text] === undefined) map[text] = col;
  });
  return map;
}
/**
 * gridからセクションを読む。列は見出し名、月列は月見出しで対応付ける。
 * 見出しが見つからない旧レイアウトだけ固定範囲（fallback）で読む。
 */
function readLedgerSection_(grid, sections, key, fallback, knownHeaders, expectedMonths) {
  const section = sections[key];
  let headerRow = 0; let firstRow = 0; let lastRow = 0;
  if (section) {
    headerRow = findHeaderRow_(grid, sections, key, knownHeaders || (fallback && fallback.headers) || []);
    firstRow = (headerRow || section.titleRow) + 1;
    lastRow = sectionEndRow_(grid, sections, key);
  } else if (fallback) {
    headerRow = fallback.headerRow; firstRow = fallback.firstRow; lastRow = fallback.lastRow;
  } else {
    return { headers: [], headerMap: {}, monthCols: [], rows: [], rowNums: [], headerRow: 0,
      get: function () { return ''; }, getPercent: function () { return ''; },
      hasPercentFormat: function () { return false; }, hasFormula: function () { return false; } };
  }
  const headers = (grid[headerRow - 1] || []).map(function (value) { return normCellText_(value); });
  const headerMap = headerMapOf_(headers);
  // 列見出しを書き換えた場合は、元の列位置にある未知の見出しをその列として読む。
  const knownOrder = knownHeaders || (fallback && fallback.headers) || [];
  knownOrder.forEach(function (header, index) {
    if (headerMap[header] === undefined && headers[index]
      && knownOrder.indexOf(headers[index]) < 0 && !parseMonthHeader_(headers[index])) {
      headerMap[header] = index;
    }
  });
  const monthCols = resolveMonthColumns_(headers, expectedMonths || [], knownHeaders || (fallback && fallback.headers) || []);
  const rows = []; const rowNums = [];
  for (let rowNum = firstRow; rowNum <= Math.min(lastRow, grid.length); rowNum += 1) {
    const row = grid[rowNum - 1] || [];
    if (row.some(function (value) { return value !== '' && value !== null && value !== undefined; })) {
      rows.push(row); rowNums.push(rowNum);
    }
  }
  const formulaGrid = grid._formulas || [];
  const rowNumByRow = new Map();
  rows.forEach(function (row, index) { rowNumByRow.set(row, rowNums[index]); });
  return {
    headers: headers, headerMap: headerMap, monthCols: monthCols, rows: rows, rowNums: rowNums,
    headerRow: headerRow, firstRow: firstRow, lastRow: lastRow,
    get: function (row, name) {
      const col = headerMap[name];
      return col === undefined ? '' : row[col];
    },
    hasPercentFormat: function (row, name) {
      const rowNum = rowNumByRow.get(row);
      const col = headerMap[name];
      if (!rowNum || col === undefined) return false;
      const format = ((grid._numberFormats || [])[rowNum - 1] || [])[col];
      return typeof format === 'string' && format.indexOf('%') >= 0;
    },
    // パーセント列を%ポイント（23%→23）で読む。書式が%のセルは値が
    // 小数（0.23）で返るため100倍する。文字列「23%」も23として読む。
    getPercent: function (row, name) {
      const col = headerMap[name];
      if (col === undefined) return '';
      const raw = row[col];
      if (raw === '' || raw === null || raw === undefined) return '';
      if (typeof raw === 'string' && raw.indexOf('%') >= 0) return number_(raw.replace('%', ''));
      const rowNum = rowNumByRow.get(row);
      const format = rowNum ? ((grid._numberFormats || [])[rowNum - 1] || [])[col] : '';
      if (typeof format === 'string' && format.indexOf('%') >= 0) return number_(raw) * 100;
      return raw;
    },
    // セルにユーザーの計算式が入っているか（列番号または列見出し名で指定）。
    // 式の結果はgetValuesで読めるが、結果が前回値・計算値と一致していても
    // シート所有の手入力として扱う判定に使う。
    hasFormula: function (row, colOrName) {
      const rowNum = rowNumByRow.get(row);
      if (!rowNum) return false;
      const col = typeof colOrName === 'number' ? colOrName : headerMap[colOrName];
      if (col === undefined) return false;
      const formula = (formulaGrid[rowNum - 1] || [])[col];
      return typeof formula === 'string' && formula.indexOf('=') === 0;
    },
  };
}
function sheetGrid_(sheet, includeFormulas) {
  const lastRow = sheet.getLastRow();
  const lastColumn = sheet.getLastColumn();
  if (!lastRow || !lastColumn) return [];
  const range = sheet.getRange(1, 1, lastRow, lastColumn);
  const grid = range.getValues();
  // 計算式の有無を値グリッドと並行して持つ。描画で式を上書きしないため。
  // 非表示のstate保存シートでは使わない（JSONは常に値で書く）。
  if (includeFormulas) {
    grid._formulas = range.getFormulas();
    // パーセント書式のセルは値が小数（23%→0.23）で返る。利回り等の
    // state側の単位（%ポイント、23）と混同すると100分の1に縮小するため、
    // 書式も並行して持ち、読み書きで変換する。
    grid._numberFormats = range.getNumberFormats ? range.getNumberFormats() : [];
  }
  return grid;
}
/** 行挿入を値グリッドと計算式グリッドの両方へ反映する。 */
function insertGridRow_(grid, index) {
  grid.splice(index, 0, []);
  if (grid._formulas) grid._formulas.splice(index, 0, []);
  if (grid._numberFormats) grid._numberFormats.splice(index, 0, []);
}
/** 列挿入を値グリッドと計算式グリッドの両方へ反映する。 */
function insertGridColumn_(grid, index) {
  grid.forEach(function (row) { row.splice(index, 0, ''); });
  if (grid._formulas) grid._formulas.forEach(function (row) { row.splice(index, 0, ''); });
  if (grid._numberFormats) grid._numberFormats.forEach(function (row) { row.splice(index, 0, ''); });
}
function lastNonEmptyRow_(grid) {
  for (let rowNum = grid.length; rowNum >= 1; rowNum -= 1) {
    if ((grid[rowNum - 1] || []).some(function (value) {
      return value !== '' && value !== null && value !== undefined;
    })) return rowNum;
  }
  return 0;
}
function cellValuesEqual_(current, next) {
  const a = current === null || current === undefined ? '' : current;
  const b = next === null || next === undefined ? '' : next;
  if (a instanceof Date || b instanceof Date) return normCellText_(a) === normCellText_(b);
  const aText = normCellText_(a); const bText = normCellText_(b);
  if (aText === bText) return true;
  if (aText !== '' && bText !== '' && isFinite(Number(aText)) && isFinite(Number(bText))) {
    return Number(aText) === Number(bText);
  }
  return false;
}
/** 日付化・数式化を防ぐ値側の工夫（書式は変えない）。読み戻しで吸収する。 */
function textGuardValue_(value) {
  if (typeof value !== 'string') return value;
  if (/^\d{4}-\d{1,2}(-\d{1,2})?$/.test(value) || value.indexOf('=') === 0) return "'" + value;
  return value;
}
/** 値だけを書く。変わっていないセルは書かない。書式には触れない。 */
function setCellIfChanged_(sheet, grid, rowNum, colNum, value) {
  // ユーザーの計算式セルは描画で上書きしない（式を保持し、結果を同期する）。
  // 式を消して値・空にすれば通常の手入力・計算値の描画に戻る。
  const formula = grid._formulas && (grid._formulas[rowNum - 1] || [])[colNum - 1];
  if (typeof formula === 'string' && formula.indexOf('=') === 0) return false;
  const next = value === undefined || value === null ? '' : value;
  const current = grid[rowNum - 1] ? grid[rowNum - 1][colNum - 1] : '';
  if (cellValuesEqual_(current, next)) return false;
  sheet.getRange(rowNum, colNum).setValue(textGuardValue_(next));
  while (grid.length < rowNum) grid.push([]);
  grid[rowNum - 1][colNum - 1] = next;
  return true;
}
/**
 * セクションを名前で照合して描画する。
 * spec: {key,title,headers,expectedMonths:[{key,label}],nameHeaders,orderHeader,
 *        rows:[{id,nameKeys,cells:{見出し:値},monthCells:{YYYY-MM:値}}]}
 * 月見出しは「10月」のように複数年で重なるため、ラベル→キーの対応表では
 * 持たない（重なったラベルが後の年で上書きされ、列がずれる）。
 * 既存の列順・行順・書式はそのまま。不足する列は右端、不足する行は
 * セクション末尾へ足す。不要になった行は値だけ消す。
 */
function writeLedgerSection_(sheet, grid, spec) {
  const expectedMonths = spec.expectedMonths || Object.keys(spec.monthLabelToKey || {}).map(function (label) {
    return { key: spec.monthLabelToKey[label], label: label };
  });
  const monthHeaderLabels = {};
  expectedMonths.forEach(function (entry) { monthHeaderLabels[entry.label] = true; });
  let sections = locateLedgerSections_(grid);
  let section = sections[spec.key];
  if (!section) {
    const startRow = lastNonEmptyRow_(grid) ? lastNonEmptyRow_(grid) + 2 : 1;
    setCellIfChanged_(sheet, grid, startRow, 1, spec.title);
    spec.headers.forEach(function (header, index) {
      setCellIfChanged_(sheet, grid, startRow + 1, index + 1, header);
    });
    spec.rows.forEach(function (row, rowIndex) {
      writeSpecRow_(sheet, grid, spec, startRow + 2 + rowIndex,
        headerMapOf_(spec.headers), resolveMonthColumns_(spec.headers, expectedMonths, spec.headers), row);
    });
    writeOrderValues_(sheet, grid, spec, spec.rows.map(function (_, index) { return startRow + 2 + index; }),
      headerMapOf_(spec.headers));
    return;
  }
  let headerRow = findHeaderRow_(grid, sections, spec.key, spec.headers);
  if (!headerRow) {
    sheet.insertRowsAfter(section.titleRow, 1);
    insertGridRow_(grid, section.titleRow);
    headerRow = section.titleRow + 1;
    spec.headers.forEach(function (header, index) {
      setCellIfChanged_(sheet, grid, headerRow, section.titleCol + index, header);
    });
    sections = locateLedgerSections_(grid);
    section = sections[spec.key];
  }
  // 不足する列見出しは右端へ足す（既存の列順は変えない）。
  let headers = (grid[headerRow - 1] || []).map(function (value) { return normCellText_(value); });
  let headerMap = headerMapOf_(headers);
  let monthCols = resolveMonthColumns_(headers, expectedMonths, spec.headers);
  const monthColByKey = {};
  monthCols.forEach(function (entry) { monthColByKey[entry.key] = entry.col; });
  const appendHeader = function (header, monthKey) {
    let lastCol = 0;
    (grid[headerRow - 1] || []).forEach(function (value, col) {
      if (value !== '' && value !== null && value !== undefined) lastCol = col + 1;
    });
    let insertCol = lastCol + 1;
    if (monthKey) {
      // 月列は月順の位置へ挿入する（右端へ足すと家計CFと列がずれる）。
      // 既存の月列より前ならその直前、後なら同期用ID列の直前へ入れる。
      const later = monthCols.filter(function (entry) { return entry.key > monthKey; })
        .sort(function (a, b) { return a.col - b.col; })[0];
      if (later) insertCol = later.col + 1;
      else if (headerMap['同期用ID'] !== undefined) insertCol = headerMap['同期用ID'] + 1;
      if (insertCol <= lastCol) {
        sheet.insertColumnsBefore(insertCol, 1);
        insertGridColumn_(grid, insertCol - 1);
      }
    }
    setCellIfChanged_(sheet, grid, headerRow, insertCol, header);
    headers = (grid[headerRow - 1] || []).map(function (value) { return normCellText_(value); });
    headerMap = headerMapOf_(headers);
    monthCols = resolveMonthColumns_(headers, expectedMonths, spec.headers);
    Object.keys(monthColByKey).forEach(function (key) { delete monthColByKey[key]; });
    monthCols.forEach(function (entry) { monthColByKey[entry.key] = entry.col; });
  };
  spec.headers.forEach(function (header, index) {
    if (monthHeaderLabels[header] || headerMap[header] !== undefined) return;
    // 見出しを書き換えた列は元の位置の列をそのまま使う（重複列を足さない）。
    if (headers[index] && spec.headers.indexOf(headers[index]) < 0
      && !parseMonthHeader_(headers[index])) {
      headerMap[header] = index;
      return;
    }
    appendHeader(header);
  });
  // 月列は月キーごとに不足を判定する（同じ「10月」でも年が違えば別列）。
  expectedMonths.forEach(function (entry) {
    if (monthColByKey[entry.key] === undefined) appendHeader(entry.label, entry.key);
  });
  // 旧表記（2026-08等）の月見出しは家計CFと同じ表記へ揃える（値のみ）。
  monthCols.forEach(function (entry) {
    const expected = expectedMonths.filter(function (item) { return item.key === entry.key; })[0];
    if (expected) setCellIfChanged_(sheet, grid, headerRow, entry.col + 1, expected.label);
  });
  headers = (grid[headerRow - 1] || []).map(function (value) { return normCellText_(value); });
  headerMap = headerMapOf_(headers);
  // 既存行を同期用ID、次に名前で照合する。
  sections = locateLedgerSections_(grid);
  section = sections[spec.key];
  const endRow = sectionEndRow_(grid, sections, spec.key);
  const idCol = headerMap['同期用ID'];
  const existing = [];
  for (let rowNum = headerRow + 1; rowNum <= endRow; rowNum += 1) {
    const row = grid[rowNum - 1] || [];
    const names = (spec.nameHeaders || []).map(function (name) {
      const col = headerMap[name];
      return col === undefined ? '' : normCellText_(row[col]);
    }).filter(Boolean);
    existing.push({
      rowNum: rowNum,
      id: idCol === undefined ? '' : normCellText_(row[idCol]),
      names: names,
      matched: false,
    });
  }
  const placements = spec.rows.map(function () { return 0; });
  spec.rows.forEach(function (row, index) {
    if (!row.id) return;
    const hit = existing.filter(function (entry) { return !entry.matched && entry.id === row.id; })[0];
    if (hit) { hit.matched = true; placements[index] = hit.rowNum; }
  });
  const maxNameKeys = spec.rows.reduce(function (max, row) {
    return Math.max(max, (row.nameKeys || []).length);
  }, 0);
  for (let keyIndex = 0; keyIndex < maxNameKeys; keyIndex += 1) {
    spec.rows.forEach(function (row, index) {
      if (placements[index]) return;
      const nameKey = normCellText_((row.nameKeys || [])[keyIndex]);
      if (!nameKey) return;
      const hit = existing.filter(function (entry) {
        return !entry.matched && entry.names.indexOf(nameKey) >= 0;
      })[0];
      if (hit) { hit.matched = true; placements[index] = hit.rowNum; }
    });
  }
  // 不要になった行は値だけ消す（書式・対象外の列は残す）。
  const mappedCols = {};
  spec.headers.forEach(function (header) {
    if (monthHeaderLabels[header]) return;
    if (headerMap[header] !== undefined) mappedCols[headerMap[header]] = true;
  });
  monthCols.forEach(function (entry) { mappedCols[entry.col] = true; });
  if (spec.enforceOrder) {
    // 行順を仕様どおりに固定するセクション（配当実績: 証券会社→銘柄→月次合計）。
    // 既存行の位置には依存せず、見出し行の次から順に値を書く。重複行や
    // 余った行は値だけ消す（書式は残す）。不足する行は次セクションの前に足す。
    let currentEnd = sectionEndRow_(grid, locateLedgerSections_(grid), spec.key);
    while (headerRow + spec.rows.length > currentEnd) {
      const nextTitleRow = currentEnd + 1;
      const titles = locateLedgerSections_(grid);
      const hasNext = Object.keys(titles).some(function (key) { return titles[key].titleRow === nextTitleRow; });
      if (!hasNext) break;
      sheet.insertRowsBefore(nextTitleRow, 1);
      insertGridRow_(grid, nextTitleRow - 1);
      currentEnd += 1;
    }
    const orderedPlacements = spec.rows.map(function (_, index) { return headerRow + 1 + index; });
    for (let rowNum = headerRow + 1; rowNum <= currentEnd; rowNum += 1) {
      if (orderedPlacements.indexOf(rowNum) >= 0) continue;
      Object.keys(mappedCols).forEach(function (col) {
        setCellIfChanged_(sheet, grid, rowNum, Number(col) + 1, '');
      });
    }
    spec.rows.forEach(function (row, index) {
      writeSpecRow_(sheet, grid, spec, orderedPlacements[index], headerMap, monthCols, row);
    });
    writeOrderValues_(sheet, grid, spec, orderedPlacements, headerMap);
    return;
  }
  existing.forEach(function (entry) {
    if (entry.matched) return;
    Object.keys(mappedCols).forEach(function (col) {
      setCellIfChanged_(sheet, grid, entry.rowNum, Number(col) + 1, '');
    });
  });
  // 新規行はセクション内の空行を再利用し、無ければ末尾へ足す。
  spec.rows.forEach(function (row, index) {
    if (placements[index]) return;
    const blank = existing.filter(function (entry) {
      return !entry.matched && !entry.id && !entry.names.length
        && !Object.keys(mappedCols).some(function (col) {
          const value = (grid[entry.rowNum - 1] || [])[Number(col)];
          const formula = grid._formulas && (grid._formulas[entry.rowNum - 1] || [])[Number(col)];
          return (value !== '' && value !== null && value !== undefined)
            || (typeof formula === 'string' && formula.indexOf('=') === 0);
        });
    })[0];
    if (blank) { blank.matched = true; placements[index] = blank.rowNum; return; }
    const currentSections = locateLedgerSections_(grid);
    const currentEnd = sectionEndRow_(grid, currentSections, spec.key);
    const nextTitleRow = currentEnd + 1;
    if (nextTitleRow <= grid.length && locateLedgerSections_(grid)
      && Object.keys(currentSections).some(function (key) {
        return currentSections[key].titleRow === nextTitleRow;
      })) {
      sheet.insertRowsBefore(nextTitleRow, 1);
      insertGridRow_(grid, nextTitleRow - 1);
      placements[index] = nextTitleRow;
    } else {
      // 連続追加でも同じ行に重ならないよう、配置済みの最大行より下へ置く。
      placements[index] = Math.max(currentEnd, lastNonEmptyRow_(grid),
        placements.reduce(function (max, rowNum) { return Math.max(max, rowNum || 0); }, 0)) + 1;
    }
    existing.push({ rowNum: placements[index], id: row.id || '', names: row.nameKeys || [], matched: true });
  });
  spec.rows.forEach(function (row, index) {
    writeSpecRow_(sheet, grid, spec, placements[index], headerMap, monthCols, row);
  });
  writeOrderValues_(sheet, grid, spec, placements, headerMap);
}
const PERCENT_HEADERS_ = {
  '構成比': true, '想定利回り': true, '税引後実質': true,
  '米国税率 (%)': true, '日本税率 (%)': true,
};
function writeSpecRow_(sheet, grid, spec, rowNum, headerMap, monthCols, row) {
  const monthHeaderLabels = {};
  (spec.expectedMonths || []).forEach(function (entry) { monthHeaderLabels[entry.label] = true; });
  spec.headers.forEach(function (header) {
    if (header === spec.orderHeader || monthHeaderLabels[header]) return;
    const col = headerMap[header];
    if (col === undefined) return;
    let value = (row.cells || {})[header];
    // パーセント書式のセルへは小数（23%→0.23）で書く。%ポイントのまま
    // 書くと表示が2300%になり、読み戻し単位もずれる。
    if (PERCENT_HEADERS_[header] && value !== undefined && value !== null && value !== '') {
      const format = ((grid._numberFormats || [])[rowNum - 1] || [])[col];
      if (typeof format === 'string' && format.indexOf('%') >= 0) {
        value = number_(String(value).replace('%', '')) / 100;
      }
    }
    setCellIfChanged_(sheet, grid, rowNum, col + 1, value === undefined ? '' : value);
  });
  // 月セルは月キーで特定した列へ書く（見出しラベルの重複に依存しない）。
  monthCols.forEach(function (entry) {
    const value = (row.monthCells || {})[entry.key];
    setCellIfChanged_(sheet, grid, rowNum, entry.col + 1, value === undefined ? '' : value);
  });
}
function writeOrderValues_(sheet, grid, spec, placements, headerMap) {
  if (!spec.orderHeader || headerMap[spec.orderHeader] === undefined) return;
  const sorted = placements.slice().sort(function (a, b) { return a - b; });
  sorted.forEach(function (rowNum, index) {
    setCellIfChanged_(sheet, grid, rowNum, headerMap[spec.orderHeader] + 1, index + 1);
  });
}
/** 旧JSONセクションの値を消す（書式は残す）。JSONは非表示シートで保持する。 */
function clearLegacyJsonSections_(sheet, grid) {
  clearLegacySections_(sheet, grid, ['planJson', 'settingsJson']);
}
/** 旧位置セクションの値を消す（書式は残す）。 */
function clearLegacySections_(sheet, grid, keys) {
  const sections = locateLedgerSections_(grid);
  keys.forEach(function (key) {
    if (!sections[key]) return;
    const endRow = sectionEndRow_(grid, sections, key);
    for (let rowNum = sections[key].titleRow; rowNum <= endRow; rowNum += 1) {
      (grid[rowNum - 1] || []).forEach(function (value, col) {
        if (value !== '' && value !== null && value !== undefined) {
          setCellIfChanged_(sheet, grid, rowNum, col + 1, '');
        }
      });
    }
  });
}
function specRowFromArray_(headers, values, id, nameKeys) {
  const cells = {};
  headers.forEach(function (header, index) { cells[header] = values[index]; });
  return { id: id || '', nameKeys: nameKeys || [], cells: cells };
}

function writeLedgerSheet_(spreadsheet, state) {
  const sheet = getOrCreateSheet_(spreadsheet, LEDGER_SHEET_NAME);
  const grid = sheetGrid_(sheet, true);
  const L = LEDGER_LAYOUT;
  // メタ行は名前（更新日時/revision）で探して値だけ更新する。
  let updatedAtCell = null; let revisionCell = null;
  grid.forEach(function (row, rowIndex) {
    (row || []).forEach(function (value, colIndex) {
      const text = normCellText_(value);
      if (text === '更新日時' && !updatedAtCell) updatedAtCell = [rowIndex + 1, colIndex + 2];
      if (text === 'revision' && !revisionCell) revisionCell = [rowIndex + 1, colIndex + 2];
    });
  });
  if (!lastNonEmptyRow_(grid)) {
    setCellIfChanged_(sheet, grid, 1, 1, 'finance_simulation（MooView家計簿・正本）');
    setCellIfChanged_(sheet, grid, 1, 2, '更新日時');
    setCellIfChanged_(sheet, grid, 1, 4, '金額は万円。表の値を直接編集するとアプリへ同期します。id列は変更しないでください。');
    setCellIfChanged_(sheet, grid, 2, 1, 'revision');
    updatedAtCell = [1, 3]; revisionCell = [2, 2];
  } else {
    if (!updatedAtCell) {
      const rowNum = lastNonEmptyRow_(grid) + 2;
      setCellIfChanged_(sheet, grid, rowNum, 1, '更新日時');
      updatedAtCell = [rowNum, 2];
    }
    if (!revisionCell) {
      const rowNum = lastNonEmptyRow_(grid) + 1;
      setCellIfChanged_(sheet, grid, rowNum, 1, 'revision');
      revisionCell = [rowNum, 2];
    }
  }
  setCellIfChanged_(sheet, grid, updatedAtCell[0], updatedAtCell[1], new Date().toISOString());
  setCellIfChanged_(sheet, grid, revisionCell[0], revisionCell[1], revisionOf_(state));
  const totalAmount = state.assets.reduce(function (sum, a) { return sum + number_(a.amount); }, 0);
  writeLedgerSection_(sheet, grid, {
    key: 'assets', title: '【資産管理】', headers: L.assets.headers,
    nameHeaders: ['資産名称', 'ティッカー'], orderHeader: '順序',
    rows: state.assets.map(function (a, index) {
      return specRowFromArray_(L.assets.headers, [index + 1, assetCategoryLabel_(state, a.category), a.name, a.ticker || '', a.institution || '',
        a.shares, a.averageCost, a.currentPrice, a.amount,
        totalAmount > 0 ? Math.round(number_(a.amount) / totalAmount * 1000) / 10 + '%' : '',
        a.estimatedYield, (a.payoutMonths || []).join(','), a.payoutDay, a.note || '', a.id, a.linkedDividendId || ''],
        a.id, [a.name, a.ticker]);
    }),
  });
  writeLedgerSection_(sheet, grid, {
    key: 'dividends', title: '【配当】保有高配当銘柄一覧', headers: L.dividends.headers,
    nameHeaders: ['銘柄名称', 'ティッカー'],
    rows: state.dividendStocks.map(function (d) {
      const net = dividendNet_(d);
      const frequencyLabel = d.frequency === 'custom' && d.customFrequencyLabel
        ? d.customFrequencyLabel + ' (' + (d.payoutMonths || []).join('/') + '月)'
        : labelOf_(FREQUENCY_LABELS, d.frequency || 'monthly');
      return specRowFromArray_(L.dividends.headers, [d.ticker, d.name,
        labelOf_(MARKET_LABELS, d.market || 'OTHER') + (d.payoutDay ? ' / ' + d.payoutDay + '日' : ''),
        frequencyLabel, d.investedAmount, d.estimatedYield, net.netYield, net.monthlyNet, net.annualNet,
        d.excludeFromPortfolio ? '除外' : '', d.shares, d.averageCost, d.currentPrice,
        d.usTaxRate, d.jpTaxRate, (d.payoutMonths || []).join(','), d.manualMonthlyDividend,
        d.note || '', d.id, d.linkedAssetId || '', d.customFrequencyLabel || ''],
        d.id, [d.name, d.ticker]);
    }),
  });
  const cashflowSheet = getOrCreateSheet_(spreadsheet, CASHFLOW_SHEET_NAME);
  const cashflowGrid = sheetGrid_(cashflowSheet, true);
  const sharedMonths = sharedMonthColumns_(state);
  writeMonthlyMatrix_(cashflowSheet, cashflowGrid, state, sharedMonths);
  const months = sharedMonths.map(function (entry) { return entry.key; });
  // 配当実績は家計CFタブの1番下。月列はCFと列位置を揃えるため、
  // 先頭に区分列（空）を置き、銘柄列をCFの項目名列と同列にする。
  const actualHeaders = ['区分', '銘柄']
    .concat(sharedMonths.map(function (entry) { return entry.label; }))
    .concat(['同期用ID']);
  const actualExpectedMonths = sharedMonths;
  const actualSeries = DIVIDEND_ACTUAL_BROKERS.map(function (broker) {
    const label = labelFor_(state, broker.id, broker.label);
    return { id: broker.id, label: label, nameKeys: [label, broker.label] };
  }).concat(state.dividendStocks.map(function (d) {
    return { id: d.id, label: (d.ticker || '') + ' ' + (d.name || ''),
      nameKeys: [(d.ticker || '') + ' ' + (d.name || ''), d.name, d.ticker] };
  }));
  const actualRows = actualSeries.map(function (seriesItem) {
    const byMonth = state.dividendActuals[seriesItem.id] || {};
    const monthCells = {};
    months.forEach(function (m) { monthCells[m] = byMonth[m] === undefined ? '' : byMonth[m]; });
    return { id: seriesItem.id, nameKeys: seriesItem.nameKeys,
      cells: { '区分': '', '銘柄': seriesItem.label, '同期用ID': seriesItem.id }, monthCells: monthCells };
  });
  // アプリの配当実績グラフと同一の月次合計（証券会社別＋銘柄別、小数4桁丸め）。
  const totalMonthCells = {};
  months.forEach(function (m) {
    const manualTotal = manualCellValue_(state, 'row_dividend_actual_total', m);
    if (manualTotal !== undefined) { totalMonthCells[m] = manualTotal; return; }
    const total = actualSeries.reduce(function (sum, seriesItem) {
      return sum + number_(state.dividendActuals[seriesItem.id] && state.dividendActuals[seriesItem.id][m]);
    }, 0);
    totalMonthCells[m] = Math.round(total * 10000) / 10000;
  });
  actualRows.push({ id: 'row_dividend_actual_total', nameKeys: ['月次合計'],
    cells: { '区分': '', '銘柄': '月次合計', '同期用ID': 'row_dividend_actual_total' }, monthCells: totalMonthCells });
  writeLedgerSection_(cashflowSheet, cashflowGrid, {
    key: 'actuals', title: '【配当実績（手入力・万円）】', headers: actualHeaders,
    expectedMonths: actualExpectedMonths, nameHeaders: ['銘柄'], rows: actualRows, enforceOrder: true,
  });
  const snapshotRows = Object.keys(state.monthlySnapshots).sort().map(function (monthKey) {
    const snap = state.monthlySnapshots[monthKey] || {};
    const totals = snap.categoryTotals || {};
    return specRowFromArray_(L.snapshots.headers, [monthKey, totals.core_stocks, totals.dividend_stocks, totals.cash,
      totals.illiquid_other, snap.netWorth, snap.dividendActualTotal, snap.frozenAt || '',
      snap.incomeTotal, snap.expenseTotal, JSON.stringify(totals)], '', [monthKey]);
  });
  writeLedgerSection_(sheet, grid, {
    key: 'snapshots', title: '【月末固定値（過去月・振り返り用）】', headers: L.snapshots.headers,
    nameHeaders: ['月'], rows: snapshotRows,
  });
  // 月次計画・設定JSONは可視タブに出さない。非表示シート「_MooView同期」の
  // state JSONで保持する。旧JSON・旧CFセクションが残っていれば値だけ消す。
  clearLegacySections_(sheet, grid, ['monthly', 'actuals', 'planJson', 'settingsJson']);
}


/** アプリの labelFor（customLabels優先）と同一。 */
function labelFor_(state, id, fallback) {
  return (state.customLabels && state.customLabels[id]) || fallback;
}

/** timelineColumns。空ならアプリ既定（当月から28か月、1月のみ年表記）を生成する。 */
function timelineColumnsOf_(state) {
  if (Array.isArray(state.timelineColumns) && state.timelineColumns.length) return state.timelineColumns;
  const now = new Date();
  const startKey = now.getFullYear() * 12 + now.getMonth();
  const columns = [];
  for (let index = 0; index < 28; index += 1) {
    const key = startKey + index;
    const year = Math.floor(key / 12);
    const month = (key % 12) + 1;
    columns.push({
      id: year + '-' + ('0' + month).slice(-2),
      label: index === 0 || month === 1 ? year + '年' + month + '月' : month + '月',
      year: year, month: month, isCurrent: index === 0,
    });
  }
  return columns;
}

function isPastColumn_(column) {
  const now = new Date();
  return !!(column && column.year && column.month
    && (column.year * 12 + column.month - 1) < (now.getFullYear() * 12 + now.getMonth()));
}

function round1_(value) { return Math.round(number_(value) * 10) / 10; }

/**
 * アプリ AppContext calculatedDividends と同一の集計。
 * 同じティッカーが複数行（証券会社別）あっても銘柄単位で1つにまとめ、
 * 投資額は資産側の全行を合算する。行ごとに合算額を数えると二重計上になる
 * （例: 5G・FIDELITYがSBI/松井の2行ずつあると高配当合計が膨らむ）。
 */
function calculatedDividends_(state) {
  const groups = {};
  const order = [];
  (state.dividendStocks || []).forEach(function (stock) {
    const key = holdingKey_(stock);
    if (!groups[key]) { groups[key] = []; order.push(key); }
    groups[key].push(stock);
  });
  return order.map(function (key) {
    const group = groups[key];
    const stock = group.filter(function (item) { return item.market !== 'OTHER'; })[0] || group[0];
    const groupIds = {};
    group.forEach(function (item) { groupIds[item.id] = true; });
    const matching = (state.assets || []).filter(function (asset) {
      return groupIds[asset.linkedDividendId || '']
        || (normalizeTicker_(asset.ticker) && normalizeTicker_(asset.ticker) === normalizeTicker_(stock.ticker))
        || (!normalizeTicker_(asset.ticker)
          && String(asset.name || '').replace(/[\s()（）]/g, '').toUpperCase()
            === String(stock.name || '').replace(/[\s()（）]/g, '').toUpperCase());
    });
    const aggregated = matching.length
      ? round1_(matching.reduce(function (sum, asset) { return sum + number_(asset.amount); }, 0))
      : Math.max.apply(null, group.map(function (item) { return number_(item.investedAmount); }).concat([0]));
    const assetYieldRow = matching.filter(function (asset) { return number_(asset.estimatedYield) > 0; })[0];
    const effective = Object.assign({}, stock, {
      investedAmount: aggregated,
      estimatedYield: stock.estimatedYieldIsManual
        ? stock.estimatedYield
        : number_(stock.estimatedYield) > 0 ? stock.estimatedYield
          : (assetYieldRow ? assetYieldRow.estimatedYield : 0),
    });
    let annualNet; let monthlyNet; let netYield;
    if (effective.manualMonthlyDividend !== undefined && number_(effective.manualMonthlyDividend) > 0) {
      monthlyNet = number_(effective.manualMonthlyDividend);
      annualNet = monthlyNet * 12;
      netYield = effective.investedAmount > 0 ? (annualNet / effective.investedAmount) * 100 : 0;
    } else {
      const grossYield = number_(effective.estimatedYield);
      netYield = effective.market === 'US'
        ? grossYield * (1 - (effective.usTaxRate || 10) / 100) * (1 - (effective.jpTaxRate || 20) / 100)
        : grossYield * (1 - (effective.jpTaxRate || 20) / 100);
      annualNet = effective.investedAmount * (netYield / 100);
      monthlyNet = annualNet / 12;
    }
    return {
      stock: effective,
      netYield: Math.round(netYield * 100) / 100,
      annualNet: round1_(annualNet),
      monthlyNet: round1_(monthlyNet),
    };
  });
}

/** アプリ totalInvestedDividends と同一: 除外指定銘柄を除く投資額合計。 */
function investedDividendsTotal_(state) {
  return round1_(calculatedDividends_(state)
    .filter(function (item) { return !item.stock.excludeFromPortfolio; })
    .reduce(function (sum, item) { return sum + number_(item.stock.investedAmount); }, 0));
}

/** アプリ getMonthlyDividendForCol と同一: 支払月のみ年額手取り/支払回数。 */
function dividendForColumn_(state, column) {
  const month = (column && column.month) || 1;
  let sum = 0;
  calculatedDividends_(state).forEach(function (item) {
    const stock = item.stock;
    const months = Array.isArray(stock.payoutMonths) && stock.payoutMonths.length
      ? stock.payoutMonths
      : stock.frequency === 'semi_annual' ? [6, 12]
        : stock.frequency === 'quarterly' ? [3, 6, 9, 12]
          : stock.frequency === 'annual' ? [12]
            : [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12];
    if (months.indexOf(month) < 0) return;
    sum += number_(stock.manualMonthlyDividend) > 0
      ? number_(stock.manualMonthlyDividend)
      : item.annualNet / months.length;
  });
  return round1_(sum);
}

function incomeColAmount_(state, item, column) {
  const override = state.monthlyOverrides[item.id] && state.monthlyOverrides[item.id][column.id];
  if (override !== undefined) return number_(override);
  if (item.id === 'inc_dividend' || item.category === 'dividend') return dividendForColumn_(state, column);
  return number_(item.amount);
}

function expenseColAmount_(state, item, column) {
  // 家賃も単月上書き（月セルの手入力）を優先する。上書きは基準額と違う
  // 月だけに付くため、翌月以降が古い値に戻ることはない。
  const override = state.monthlyOverrides[item.id] && state.monthlyOverrides[item.id][column.id];
  if (override !== undefined) return number_(override);
  return number_(item.amount);
}
function manualCellValue_(state, rowId, monthKey) {
  const row = state.manualCellOverrides && state.manualCellOverrides[rowId];
  return row && row[monthKey] !== undefined ? number_(row[monthKey]) : undefined;
}

/**
 * アプリ資産管理タブ「家計CFの月次表」と同一の行構成・計算で表を作る。
 * 戻り値 rows: {category, name, values[], syncId, syncCategory, base, recurring, note, kind}
 * kind: computed（計算のみ）/ prog（資産推移・編集可）/ income / expense / section / total
 */
function monthlyMatrixRows_(state) {
  const columns = timelineColumnsOf_(state);
  const overrides = state.monthlyOverrides || {};
  const currentIdxRaw = columns.findIndex(function (column) { return column.isCurrent; });
  const currentIdx = currentIdxRaw >= 0 ? currentIdxRaw : 0;

  // 計算行の手入力（manualCellOverrides）は計算値より優先する。
  const incomeTotals = columns.map(function (column) {
    const manual = manualCellValue_(state, 'row_income_total', column.id);
    return manual !== undefined ? manual
      : round1_(state.incomes.reduce(function (sum, item) { return sum + incomeColAmount_(state, item, column); }, 0));
  });
  const expenseTotals = columns.map(function (column) {
    const manual = manualCellValue_(state, 'row_expense_total', column.id);
    return manual !== undefined ? -manual
      : round1_(state.expenses.reduce(function (sum, item) { return sum + expenseColAmount_(state, item, column); }, 0));
  });
  const surplus = columns.map(function (column, index) {
    const manual = manualCellValue_(state, 'row_surplus', column.id);
    return manual !== undefined ? manual : round1_(incomeTotals[index] - expenseTotals[index]);
  });

  const cumulativeSurplus = [];
  let running = 0;
  columns.forEach(function (_, index) {
    if (index > currentIdx) running += surplus[index - 1] || 0;
    cumulativeSurplus.push(index <= currentIdx ? 0 : round1_(running));
  });

  const cashTotal = Math.round(totalForCategory_(state.assets, 'cash'));
  const hasRentAccount = state.assets.some(function (asset) {
    const name = String(asset.name || '').replace(/[\s　]/g, '');
    const category = state.customAssetCategories.find(function (item) { return item && item.id === asset.category; });
    return name.indexOf('家賃口座') >= 0
      || String(category && category.label || '').replace(/[\s　]/g, '').indexOf('家賃口座') >= 0;
  });
  const rentInCash = state.assets.some(function (asset) {
    return asset.category === 'cash' && String(asset.name || '').replace(/[\s　]/g, '').indexOf('家賃口座') >= 0;
  });
  const cashPool = [];
  let accumulatedRent = 0;
  let accumulatedCashflow = 0;
  columns.forEach(function (column, index) {
    if (isPastColumn_(column)) {
      cashPool.push(number_(overrides.prog_cash_pool && overrides.prog_cash_pool[column.id]));
      return;
    }
    if (index > currentIdx) {
      accumulatedRent += state.expenses
        .filter(function (item) { return String(item.name || '').replace(/[\s　]/g, '').indexOf('家賃') >= 0; })
        .reduce(function (sum, item) { return sum + expenseColAmount_(state, item, column); }, 0);
      accumulatedCashflow += surplus[index - 1] || 0;
    }
    const rentDeduction = hasRentAccount && rentInCash ? round1_(accumulatedRent) : 0;
    cashPool.push(round1_(cashTotal + accumulatedCashflow - rentDeduction));
  });

  const customTotal = round1_(state.assets
    .filter(function (asset) { return ['cash', 'core_stocks', 'dividend_stocks', 'illiquid_other'].indexOf(asset.category) < 0; })
    .reduce(function (sum, asset) { return sum + number_(asset.amount); }, 0));
  const netWorthTotal = Math.round(totalForCategory_(state.assets, 'cash'))
    + Math.round(totalForCategory_(state.assets, 'core_stocks'))
    + Math.round(totalForCategory_(state.assets, 'dividend_stocks'))
    + Math.round(totalForCategory_(state.assets, 'illiquid_other'))
    + Math.round(customTotal);

  const progValue = function (rowId, column, fallback) {
    const manual = manualCellValue_(state, rowId, column.id);
    if (manual !== undefined) return manual;
    const override = overrides[rowId] && overrides[rowId][column.id];
    return override !== undefined ? number_(override) : fallback;
  };
  const rows = [];
  const push = function (row) {
    const customCategory = state.customLabels && state.customLabels['cf_category_' + row.syncId];
    if (customCategory !== undefined) row.category = customCategory;
    rows.push(row);
  };

  push({ category: '資産', name: labelFor_(state, 'prog_total_net_worth', '総純資産推計'), kind: 'computed',
    syncId: 'prog_total_net_worth',
    values: columns.map(function (column, index) {
      const manual = manualCellValue_(state, 'prog_total_net_worth', column.id);
      return manual !== undefined ? manual
        : Math.round(netWorthTotal + (cumulativeSurplus[index] || 0));
    }) });
  push({ category: '', name: labelFor_(state, 'prog_core_stocks', 'コア株式 (S&P500)'), kind: 'prog',
    syncId: 'prog_core_stocks',
    values: columns.map(function (column) {
      return progValue('prog_core_stocks', column, Math.round(totalForCategory_(state.assets, 'core_stocks')));
    }) });
  push({ category: '', name: labelFor_(state, 'prog_dividend_stocks', '高配当ポートフォリオ'), kind: 'prog',
    syncId: 'prog_dividend_stocks',
    values: columns.map(function (column) {
      return progValue('prog_dividend_stocks', column, investedDividendsTotal_(state));
    }) });
  push({ category: '', name: labelFor_(state, 'prog_cash_pool', '現金・投資余力累積'), kind: 'prog',
    syncId: 'prog_cash_pool',
    values: columns.map(function (column, index) {
      const manual = manualCellValue_(state, 'prog_cash_pool', column.id);
      if (manual !== undefined) return manual;
      return isPastColumn_(column) ? cashPool[index] : progValue('prog_cash_pool', column, cashPool[index]);
    }) });
  push({ category: '', name: labelFor_(state, 'prog_illiquid', '金・確定拠出・他'), kind: 'prog',
    syncId: 'prog_illiquid',
    values: columns.map(function (column) {
      return progValue('prog_illiquid', column, Math.round(totalForCategory_(state.assets, 'illiquid_other')));
    }) });
  state.customAssetCategories
    .filter(function (category) {
      return category && state.assets.some(function (asset) { return asset.category === category.id; });
    })
    .forEach(function (category) {
      const rowId = 'prog_category_' + category.id;
      const total = round1_(totalForCategory_(state.assets, category.id));
      push({ category: '', name: labelFor_(state, rowId, category.label || category.id), kind: 'prog',
        syncId: rowId,
        values: columns.map(function (column) { return progValue(rowId, column, total); }) });
    });

  push({ category: '', name: labelFor_(state, 'sec_income', '【1. 入金（月次収入内訳）】'), kind: 'section',
    syncId: 'sec_income', values: columns.map(function () { return ''; }) });
  state.incomes.forEach(function (item, index) {
    push({ category: index === 0 ? '収入' : '', name: item.name, kind: 'income', syncId: item.id,
      syncCategory: labelOf_(CASHFLOW_CATEGORY_LABELS, item.category), base: item.amount,
      recurring: item.isRecurring !== false ? '毎月' : '単発', note: item.note || '',
      values: columns.map(function (column) { return incomeColAmount_(state, item, column); }) });
  });
  push({ category: '', name: labelFor_(state, 'row_income_total', '収入小計'), kind: 'total',
    syncId: 'row_income_total', values: incomeTotals });

  push({ category: '', name: labelFor_(state, 'sec_expense', '【2. 出金（生活費の出費・固定費・変動費・税金・特損）】'), kind: 'section',
    syncId: 'sec_expense', values: columns.map(function () { return ''; }) });
  state.expenses.forEach(function (item, index) {
    push({ category: index === 0 ? '支出' : '', name: item.name, kind: 'expense', syncId: item.id,
      syncCategory: labelOf_(CASHFLOW_CATEGORY_LABELS, item.category), base: item.amount,
      recurring: '', note: item.note || '',
      values: columns.map(function (column) { return expenseColAmount_(state, item, column); }) });
  });
  push({ category: '', name: labelFor_(state, 'row_expense_total', '支出小計'), kind: 'total',
    syncId: 'row_expense_total',
    values: expenseTotals.map(function (value) { return -value; }) });
  push({ category: '余剰', name: labelFor_(state, 'row_surplus', '差引余剰 (投資積立原資)'), kind: 'total',
    syncId: 'row_surplus', values: surplus });

  return { columns: columns, rows: rows };
}

const MONTHLY_SYNC_HEADERS = ['同期用ID', '同期用分類', '同期用基準月額 (万円)', '同期用繰り返し', '同期用備考'];

/**
 * 家計CFと配当実績で共用する月列。CFの月列（timelineColumns）と配当実績の
 * 月（直近12か月＋入力済み月）の和集合を月順に並べ、同じ列に同じ月が来る
 * ようにする。CFに無い過去月（2026-08等）の実績も列追加で失わない。
 * 表記は家計CFと同じ（先頭と1月は「YYYY年M月」、他は「M月」。
 * timelineColumns側に年付き表記があればそれを優先する）。
 */
function sharedMonthColumns_(state) {
  const timeline = timelineColumnsOf_(state);
  const timelineLabels = {};
  timeline.forEach(function (column) {
    timelineLabels[column.id] = labelFor_(state, 'header_month_' + column.id, column.label);
  });
  const keys = {};
  timeline.forEach(function (column) { keys[column.id] = true; });
  actualMonths_(state).forEach(function (month) { keys[month] = true; });
  return Object.keys(keys).sort().map(function (key, index) {
    const parts = key.split('-');
    const month = Number(parts[1]);
    return { key: key, label: timelineLabels[key]
      || (index === 0 || month === 1 ? parts[0] + '年' + month + '月' : month + '月') };
  });
}

function writeMonthlyMatrix_(sheet, grid, state, sharedMonths) {
  const matrix = monthlyMatrixRows_(state);
  const expectedMonths = sharedMonths || sharedMonthColumns_(state);
  const monthHeaders = expectedMonths.map(function (entry) { return entry.label; });
  const headers = [labelFor_(state, 'header_category', '区分'), labelFor_(state, 'header_name', '項目名')]
    .concat(monthHeaders)
    .concat(MONTHLY_SYNC_HEADERS);
  writeLedgerSection_(sheet, grid, {
    key: 'monthly', title: '【家計CFの月次表】', headers: headers,
    expectedMonths: expectedMonths,
    nameHeaders: [labelFor_(state, 'header_name', '項目名')],
    rows: matrix.rows.map(function (row) {
      const monthCells = {};
      matrix.columns.forEach(function (column, index) { monthCells[column.id] = row.values[index]; });
      const cells = {};
      cells[labelFor_(state, 'header_category', '区分')] = row.category;
      cells[labelFor_(state, 'header_name', '項目名')] = row.name;
      cells['同期用ID'] = row.syncId || '';
      cells['同期用分類'] = row.syncCategory || '';
      cells['同期用基準月額 (万円)'] = row.base === undefined ? '' : row.base;
      cells['同期用繰り返し'] = row.recurring || '';
      cells['同期用備考'] = row.note || '';
      return { id: row.syncId || '', nameKeys: [row.name], cells: cells, monthCells: monthCells };
    }),
  });
}

/**
 * 家計CFの月次表を読み戻す。列は見出し名・月見出し、行は同期用ID→項目名で
 * 特定する。旧レイアウト（収支/項目名/分類/月額の項目リスト）も受ける。
 */
function readMonthlyMatrix_(grid, sections, result, previousState) {
  const categoryHeader = labelFor_(result, 'header_category', '区分');
  const nameHeader = labelFor_(result, 'header_name', '項目名');
  const columns = timelineColumnsOf_(result);
  const expectedMonths = columns.map(function (column) {
    return { key: column.id, label: labelFor_(result, 'header_month_' + column.id, column.label) };
  });
  const section = readLedgerSection_(grid, sections, 'monthly', LEDGER_LAYOUT.monthly,
    [categoryHeader, nameHeader, '区分', '項目名', '収支'].concat(MONTHLY_SYNC_HEADERS), expectedMonths);
  const values = section.rows;
  if (!values.length) return;

  if (section.headerMap['収支'] !== undefined && section.monthCols.length === 0) {
    // 旧レイアウト互換（列は見出し名で引く。見出しが無い場合のみ旧位置）
    const legacyGet = function (row, name, index) {
      return section.headerMap[name] !== undefined ? section.get(row, name) : row[index];
    };
    const items = values.filter(function (row) {
      const type = legacyGet(row, '収支', 0);
      if (String(type || '').trim().indexOf('【') === 0) return false;
      const legacyKeys = !legacyGet(row, '同期用ID', 7) && (type === 'income' || type === 'expense');
      const name = legacyKeys ? row[2] : legacyGet(row, '項目名', 1);
      const amount = legacyKeys ? row[4] : legacyGet(row, '月額 (万円)', 3);
      if (isDateLikeName_(name)) return false;
      if (!isSaneMonthValue_(amount) && amount !== '' && amount !== null && amount !== undefined) return false;
      const nameText = String(name || '').trim();
      if ((!nameText || nameText === '支出' || nameText === '収入') && number_(amount) === 0) return false;
      return true;
    }).map(function (row) {
      const type = legacyGet(row, '収支', 0);
      if (!legacyGet(row, '同期用ID', 7) && (type === 'income' || type === 'expense')) {
        return { type: type, id: row[1], name: row[2], category: keyOfLabel_(CASHFLOW_CATEGORY_LABELS, row[3]),
          amount: row[4], isRecurring: row[5], note: row[6] };
      }
      return { type: String(type).trim() === '収入' || type === 'income' ? 'income' : 'expense',
        name: legacyGet(row, '項目名', 1),
        category: keyOfLabel_(CASHFLOW_CATEGORY_LABELS, legacyGet(row, '分類', 2)),
        amount: legacyGet(row, '月額 (万円)', 3),
        note: legacyGet(row, '備考', 5),
        isRecurring: String(legacyGet(row, '繰り返し', 6)).trim() === '単発' ? 'false' : 'true',
        id: legacyGet(row, '同期用ID', 7) };
    });
    result.incomes = sanitizeCashflow_(items.filter(function (row) { return row.type === 'income'; }).map(incomeFromRow_), '収入');
    result.expenses = sanitizeCashflow_(items.filter(function (row) { return row.type === 'expense'; }).map(expenseFromRow_), '支出');
    return;
  }

  const overrides = result.monthlyOverrides || (result.monthlyOverrides = {});
  const manual = result.manualCellOverrides || (result.manualCellOverrides = {});
  const seenIncomeIds = {};
  const seenExpenseIds = {};
  let cfSection = '';
  let sawItemRow = false;
  const pendingComputedRows = [];

  // 前回表示値（保存済みstateから再計算）との差分で手入力を判定する。
  // 基準月額や配当計算が変わっただけの月セルを、手入力として凍結しない。
  const previous = normalizeState_(previousState || result);
  const prevMatrix = monthlyMatrixRows_(previous);
  const prevRowValues = {};
  const prevRowMeta = {};
  prevMatrix.rows.forEach(function (row) {
    const byMonth = {};
    prevMatrix.columns.forEach(function (column, index) { byMonth[column.id] = row.values[index]; });
    prevRowValues[row.syncId] = byMonth;
    prevRowMeta[row.syncId] = row;
  });
  const columnByKey = {};
  columns.forEach(function (column) { columnByKey[column.id] = column; });

  // 見出し（区分・項目名・月）の書き換えをカスタムラベルとして保持する。
  if (!result.customLabels) result.customLabels = {};
  if (section.headerMap[categoryHeader] === undefined && section.headers[0]) {
    result.customLabels.header_category = section.headers[0];
  }
  if (section.headerMap[nameHeader] === undefined && section.headers[1]) {
    result.customLabels.header_name = section.headers[1];
  }
  section.monthCols.forEach(function (entry) {
    const headerText = section.headers[entry.col];
    const expected = expectedMonths.filter(function (item) { return item.key === entry.key; })[0];
    if (headerText && expected && headerText !== expected.label) {
      result.customLabels['header_month_' + entry.key] = headerText;
    }
  });

  const getCell = function (row, name, fallbackName, fallbackCol) {
    if (section.headerMap[name] !== undefined) return section.get(row, name);
    if (fallbackName && section.headerMap[fallbackName] !== undefined) return section.get(row, fallbackName);
    return fallbackCol === undefined ? '' : row[fallbackCol];
  };
  const isEmptyCell = function (value) {
    return value === '' || value === null || value === undefined;
  };
  // 収入・支出の月セル: 前回表示と違う値だけを単月上書きにする。
  // 空にしたら上書きを消して基準額・計算値に戻す。0は明示値として残す。
  const applyMonthCells = function (rowId, row, expectedForMonth) {
    const next = Object.assign({}, overrides[rowId] || {});
    const prevValues = prevRowValues[rowId] || {};
    section.monthCols.forEach(function (entry) {
      const value = row[entry.col];
      const prevDisplayed = prevValues[entry.key];
      if (isEmptyCell(value)) {
        if (prevDisplayed !== undefined && prevDisplayed !== '') delete next[entry.key];
        return;
      }
      if (!isSaneMonthValue_(value)) return;
      const num = number_(value);
      if (section.hasFormula(row, entry.col)) {
        // 計算式の結果は、基準額・前回表示と一致していてもシート所有の
        // 単月上書きとして保持する（参照先変更で結果が追随するため）。
        next[entry.key] = num;
        return;
      }
      if (prevDisplayed !== undefined && prevDisplayed !== '' && num === number_(prevDisplayed)) {
        // 未編集。既存の上書きだけ保持し、新規の凍結はしない。
        if (next[entry.key] !== undefined && number_(next[entry.key]) !== num) delete next[entry.key];
        return;
      }
      const expected = expectedForMonth ? expectedForMonth(entry.key) : undefined;
      if (expected !== undefined && num === number_(expected)) delete next[entry.key];
      else next[entry.key] = num;
    });
    overrides[rowId] = next;
  };
  // 計算行（資産推移・小計・余剰・総純資産）の月セル: 手入力として保持し、
  // 空にするか計算値に戻したら手入力を消す。判定は全項目読み取り後に行う。
  const queueComputedRow = function (syncId, row) {
    pendingComputedRows.push({ syncId: syncId, row: row });
  };
  const applyComputedRows = function () {
    pendingComputedRows.forEach(function (pending) {
      const syncId = pending.syncId;
      const row = pending.row;
      const clone = normalizeState_(result);
      if (clone.manualCellOverrides[syncId]) delete clone.manualCellOverrides[syncId];
      const computedMatrix = monthlyMatrixRows_(clone);
      const computedRow = computedMatrix.rows.filter(function (candidate) {
        return candidate.syncId === syncId;
      })[0];
      const computedValues = {};
      if (computedRow) {
        computedMatrix.columns.forEach(function (column, index) {
          computedValues[column.id] = computedRow.values[index];
        });
      }
      const nextManual = Object.assign({}, manual[syncId] || {});
      const prevValues = prevRowValues[syncId] || {};
      section.monthCols.forEach(function (entry) {
        const value = row[entry.col];
        const prevDisplayed = prevValues[entry.key];
        if (isEmptyCell(value)) {
          if (prevDisplayed !== undefined && prevDisplayed !== '') delete nextManual[entry.key];
          return;
        }
        if (!isSaneMonthValue_(value)) return;
        const num = number_(value);
        if (section.hasFormula(row, entry.col)) {
          // 合計等の計算行に式を入れた場合も手入力と同様に保持する。
          nextManual[entry.key] = num;
          return;
        }
        if (prevDisplayed !== undefined && prevDisplayed !== '' && num === number_(prevDisplayed)) return;
        const computed = computedValues[entry.key];
        if (computed !== undefined && num === number_(computed)) delete nextManual[entry.key];
        else nextManual[entry.key] = num;
      });
      if (Object.keys(nextManual).length) manual[syncId] = nextManual;
      else delete manual[syncId];
      if (syncId.indexOf('prog_') === 0) {
        const nextOverride = Object.assign({}, overrides[syncId] || {});
        Object.keys(nextManual).forEach(function (month) { nextOverride[month] = nextManual[month]; });
        overrides[syncId] = nextOverride;
      }
    });
  };
  const captureRowLabels = function (syncId, name, category, defaultName) {
    if (!syncId) return;
    if (defaultName) {
      const prevName = labelFor_(previous, syncId, defaultName);
      if (name && name !== prevName) result.customLabels[syncId] = name;
      else if (!name && result.customLabels[syncId]) delete result.customLabels[syncId];
    }
    const prevCategory = prevRowMeta[syncId] ? prevRowMeta[syncId].category : undefined;
    if (prevCategory !== undefined && category !== prevCategory) {
      if (category) result.customLabels['cf_category_' + syncId] = category;
      else delete result.customLabels['cf_category_' + syncId];
    }
  };

  values.forEach(function (row) {
    const category = normCellText_(getCell(row, categoryHeader, '区分', 0));
    const name = normCellText_(getCell(row, nameHeader, '項目名', 1));
    const syncId = normCellText_(section.get(row, '同期用ID'));
    if (syncId === 'sec_income' || name.indexOf('【1. 入金') === 0) {
      cfSection = 'income';
      captureRowLabels('sec_income', name, category, '【1. 入金（月次収入内訳）】');
      return;
    }
    if (syncId === 'sec_expense' || name.indexOf('【2. 出金') === 0) {
      cfSection = 'expense';
      captureRowLabels('sec_expense', name, category, '【2. 出金（生活費の出費・固定費・変動費・税金・特損）】');
      return;
    }
    const computedDefaults = {
      prog_total_net_worth: '総純資産推計', row_income_total: '収入小計',
      row_expense_total: '支出小計', row_surplus: '差引余剰 (投資積立原資)',
    };
    if (computedDefaults[syncId]) {
      captureRowLabels(syncId, name, category, computedDefaults[syncId]);
      queueComputedRow(syncId, row);
      return;
    }
    if (syncId.indexOf('prog_') === 0) {
      captureRowLabels(syncId, name, category, prevRowMeta[syncId] ? prevRowMeta[syncId].name : name);
      queueComputedRow(syncId, row);
      return;
    }
    if (!name && !syncId) return;
    if (category.indexOf('【') === 0 || name.indexOf('【') === 0) return;
    if (isDateLikeName_(name)) return;
    const baseCell = section.get(row, '同期用基準月額 (万円)');
    const monthCells = section.monthCols.map(function (entry) { return row[entry.col]; });
    if (baseCell !== '' && baseCell !== null && baseCell !== undefined && !isSaneMonthValue_(baseCell)) return;
    if ((name === '支出' || name === '収入' || !name)
      && number_(baseCell) === 0
      && !monthCells.some(function (value) { return isSaneMonthValue_(value) && number_(value) !== 0; })) return;

    let kind = '';
    if (syncId && result.incomes.some(function (item) { return item.id === syncId; })) kind = 'income';
    else if (syncId && result.expenses.some(function (item) { return item.id === syncId; })) kind = 'expense';
    else if (category === '収入' || cfSection === 'income') kind = 'income';
    else if (category === '支出' || cfSection === 'expense') kind = 'expense';
    else if (result.incomes.some(function (item) { return item.name === name; })) kind = 'income';
    else if (result.expenses.some(function (item) { return item.name === name; })) kind = 'expense';
    if (!kind) return;
    // 区分列に「収入」「支出」と書き換えたら、その区分へ移す。
    const prevCategory = syncId && prevRowMeta[syncId] ? prevRowMeta[syncId].category : undefined;
    if ((category === '収入' || category === '支出') && category !== prevCategory) {
      kind = category === '収入' ? 'income' : 'expense';
    }
    sawItemRow = true;

    const sourceList = kind === 'income' ? result.incomes : result.expenses;
    const otherList = kind === 'income' ? result.expenses : result.incomes;
    let item = (syncId && sourceList.filter(function (candidate) { return candidate.id === syncId; })[0])
      || (syncId && otherList.filter(function (candidate) { return candidate.id === syncId; })[0])
      || sourceList.filter(function (candidate) {
        return candidate.name === name && !(kind === 'income' ? seenIncomeIds : seenExpenseIds)[candidate.id];
      })[0];
    if (!item) {
      item = kind === 'income'
        ? { id: syncId || Utilities.getUuid(), name: name, amount: 0, category: 'other', isRecurring: true, note: '' }
        : { id: syncId || Utilities.getUuid(), name: name, amount: 0, category: 'other', note: '' };
      sourceList.push(item);
    } else if (otherList.indexOf(item) >= 0) {
      otherList.splice(otherList.indexOf(item), 1);
      sourceList.push(item);
      if (kind === 'income' && item.isRecurring === undefined) item.isRecurring = true;
    }
    if (name) item.name = name;
    const syncCategory = section.get(row, '同期用分類');
    if (syncCategory) item.category = keyOfLabel_(CASHFLOW_CATEGORY_LABELS, syncCategory);
    if (baseCell !== '' && baseCell !== null && baseCell !== undefined) item.amount = number_(baseCell);
    if (kind === 'income') {
      const recurring = normCellText_(section.get(row, '同期用繰り返し'));
      if (recurring) item.isRecurring = recurring !== '単発';
      seenIncomeIds[item.id] = true;
    } else {
      seenExpenseIds[item.id] = true;
    }
    const note = section.get(row, '同期用備考');
    if (note !== undefined && note !== null && section.headerMap['同期用備考'] !== undefined) item.note = String(note);
    captureRowLabels(item.id, '', category, '');
    // 配当収入行も含め、月セル手入力は単月上書きとして保持する。
    const isDividendIncome = kind === 'income' && (item.id === 'inc_dividend' || item.category === 'dividend');
    applyMonthCells(item.id, row, function (monthKey) {
      const column = columnByKey[monthKey];
      if (isDividendIncome && column) return dividendForColumn_(result, column);
      return number_(item.amount);
    });
  });
  applyComputedRows();

  // シートで削除された収入・支出行はstateからも削除する。
  // ただし片方の区分しか読めていない部分読みでは、もう片方を全削除しない。
  if (sawItemRow && Object.keys(seenIncomeIds).length) {
    result.incomes = result.incomes.filter(function (item) { return seenIncomeIds[item.id]; });
  }
  if (sawItemRow && Object.keys(seenExpenseIds).length) {
    result.expenses = result.expenses.filter(function (item) { return seenExpenseIds[item.id]; });
  }
}

function refreshFromVisibleSheets_(spreadsheet, baseState) {
  const result = normalizeState_(baseState);
  const sheet = spreadsheet.getSheetByName(LEDGER_SHEET_NAME);
  if (!sheet) return refreshFromLegacySheets_(spreadsheet, result);
  const grid = sheetGrid_(sheet, true);
  const sections = locateLedgerSections_(grid);
  const cashflowSheetForCheck = spreadsheet.getSheetByName(CASHFLOW_SHEET_NAME);
  const hasLedger = Object.keys(sections).length > 0
    || !!(cashflowSheetForCheck && locateLedgerSections_(sheetGrid_(cashflowSheetForCheck, true)).monthly)
    || grid.some(function (row) {
    return (row || []).some(function (value) {
      return normCellText_(value).indexOf('finance_simulation') === 0;
    });
  });
  if (!hasLedger) return refreshFromLegacySheets_(spreadsheet, result);
  const L = LEDGER_LAYOUT;
  // 旧位置のJSONセクションが残っていれば読み取り互換として読む。
  // 無ければ非表示シートのstate（baseState）が正本。可視表の編集を上へ重ねる。
  const plan = readLedgerJson_(grid, sections, 'planJson') || readLedgerJson_(grid, null, 720) || readLedgerJson_(grid, null, 620);
  const settings = readLedgerJson_(grid, sections, 'settingsJson') || readLedgerJson_(grid, null, 723) || readLedgerJson_(grid, null, 623);
  // 旧JSONは移行互換用。配当実績・月末固定は非表示シートのstateが正本で、
  // 旧JSON側の古い値（空含む）で上書きして消してはならない。
  const baseActuals = result.dividendActuals;
  const baseSnapshots = result.monthlySnapshots;
  const baseOverrides = result.monthlyOverrides;
  const baseTimeline = result.timelineColumns;
  [plan, settings].forEach(function (json) {
    if (!json) return;
    delete json.dividendActuals;
    delete json.monthlySnapshots;
  });
  Object.assign(result, plan || {}, settings || {});
  result.dividendActuals = baseActuals;
  result.monthlySnapshots = baseSnapshots;
  // 月次上書き・月列も既存stateを優先し、旧JSONは不足分だけ補う。
  if (baseTimeline && baseTimeline.length) result.timelineColumns = baseTimeline;
  const mergedOverrides = {};
  Object.keys(result.monthlyOverrides || {}).forEach(function (rowId) {
    mergedOverrides[rowId] = Object.assign({}, result.monthlyOverrides[rowId]);
  });
  Object.keys(baseOverrides || {}).forEach(function (rowId) {
    mergedOverrides[rowId] = Object.assign({}, mergedOverrides[rowId] || {}, baseOverrides[rowId]);
  });
  result.monthlyOverrides = mergedOverrides;

  const previousAssetsAll = result.assets.slice();
  const previousStocksAll = result.dividendStocks.slice();
  const assetSection = readLedgerSection_(grid, sections, 'assets', L.assets);
  // 見出し行を特定できない部分読みでは既存資産を丸ごと置き換えない。
  if (assetSection.rows.length && assetSection.headerMap['資産名称'] !== undefined) {
    const previousAssets = result.assets.slice();
    const usedAssetIds = {};
    result.assets = assetSection.rows.filter(function (row) {
      const name = normCellText_(assetSection.get(row, '資産名称'));
      // 資産名称を空にしただけでは行を消さない（同期用IDがあれば既存行として読む）。
      return (name || normCellText_(assetSection.get(row, '同期用ID')))
        && name.indexOf('【') !== 0 && !isDateLikeName_(name);
    }).map(function (row) {
      const get = function (header) { return assetSection.get(row, header); };
      const name = normCellText_(get('資産名称'));
      const ticker = normCellText_(get('ティッカー'));
      // 同期用ID優先、無ければ資産名称→ティッカーで既存行と照合しIDを保持する。
      let previous = previousAssets.filter(function (asset) {
        return get('同期用ID') && asset.id === normCellText_(get('同期用ID'));
      })[0] || previousAssets.filter(function (asset) {
        return !usedAssetIds[asset.id] && asset.name === name;
      })[0] || previousAssets.filter(function (asset) {
        return !usedAssetIds[asset.id] && ticker && normalizeTicker_(asset.ticker) === normalizeTicker_(ticker);
      })[0];
      if (previous) usedAssetIds[previous.id] = true;
      const amountCell = get('現在評価額 (万円)');
      const sharesCell = get('保有枚数/口数');
      const priceCell = get('現在値');
      // 現在評価額を手入力したら、その値を正とする（株価×保有枚数の自動
      // 再計算で上書きしない）。保有枚数・現在値だけを変えた場合は再計算に戻す。
      let amountIsManual = previous ? !!previous.amountIsManual : false;
      if (assetSection.hasFormula(row, '現在評価額 (万円)')) {
        // 現在評価額に計算式があれば結果を正とし、株価再計算で戻さない。
        amountIsManual = true;
      } else if (previous && amountCell !== '' && amountCell !== null && amountCell !== undefined
        && number_(amountCell) !== number_(previous.amount)) {
        amountIsManual = true;
      } else if (previous
        && ((sharesCell !== '' && sharesCell !== null && sharesCell !== undefined
            && number_(sharesCell) !== number_(previous.shares))
          || (priceCell !== '' && priceCell !== null && priceCell !== undefined
            && number_(priceCell) !== number_(previous.currentPrice)))) {
        amountIsManual = false;
      }
      const asset = assetFromRow_({
        id: normCellText_(get('同期用ID')) || (previous && previous.id) || '',
        category: assetCategoryKey_(result, get('区分')),
        name: name || (previous && previous.name) || '', ticker: ticker,
        institution: get('口座 / 機関'), shares: get('保有枚数/口数'), averageCost: get('平均取得単価'),
        currentPrice: get('現在値'), amount: get('現在評価額 (万円)'),
        estimatedYield: percentCellValue_(assetSection, row, '想定利回り', previous && previous.estimatedYield), payoutMonths: get('支払月'), payoutDay: get('支払日'),
        note: get('備考'),
        linkedDividendId: normCellText_(get('同期用連携ID')) || (previous && previous.linkedDividendId) || '',
        amountIsManual: amountIsManual,
        estimatedYieldIsManual: assetSection.hasFormula(row, '想定利回り')
          || (previous && number_(percentCellValue_(assetSection, row, '想定利回り', previous.estimatedYield)) !== number_(previous.estimatedYield))
          ? true : !!(previous && previous.estimatedYieldIsManual),
      });
      asset._shareCell = get('構成比');
      asset._sharePercent = assetSection.getPercent(row, '構成比');
      asset._shareHasPercentFormat = assetSection.hasPercentFormat(row, '構成比');
      asset._orderCell = get('順序');
      asset._amountEdited = assetSection.hasFormula(row, '現在評価額 (万円)') || !!(previous
        && ((amountCell !== '' && amountCell !== null && amountCell !== undefined
            && number_(amountCell) !== number_(previous.amount))
          || ((amountCell === '' || amountCell === null || amountCell === undefined)
            && number_(previous.amount) !== 0)));
      return asset;
    });
    // 構成比（計算列）を書き換えたら、評価額へ換算して連動させる
    // （無言で戻さない）。現在評価額自体を変えた行は評価額を優先する。
    const totalForShare = result.assets.reduce(function (sum, a) { return sum + number_(a.amount); }, 0);
    result.assets.forEach(function (asset) {
      const shareText = normCellText_(asset._shareCell).replace('%', '');
      let shareValue = asset._sharePercent === '' || asset._sharePercent === undefined
        ? (shareText === '' ? NaN : Number(shareText)) : Number(asset._sharePercent);
      const shareHasPercentFormat = asset._shareHasPercentFormat;
      delete asset._shareCell; delete asset._sharePercent; delete asset._shareHasPercentFormat;
      const amountEdited = asset._amountEdited;
      delete asset._amountEdited;
      if (!isFinite(shareValue) || shareValue < 0 || shareValue >= 100 || amountEdited) return;
      const computedShare = totalForShare > 0
        ? Math.round(number_(asset.amount) / totalForShare * 1000) / 10 : 0;
      // 描画した「70.2%」はシート側で小数0.702に変換されて返る。書式情報が
      // 取れない場合も、計算構成比に近い解釈（%ポイント／小数）を採用する。
      // これを怠ると構成比0.702%と誤読して評価額を繰り返し縮小させ、全行0になる。
      if (!shareHasPercentFormat && shareValue > 0 && shareValue <= 1
        && Math.abs(shareValue * 100 - computedShare) < Math.abs(shareValue - computedShare)) {
        shareValue = shareValue * 100;
      }
      if (Math.abs(shareValue - computedShare) <= 0.05) return;
      const others = totalForShare - number_(asset.amount);
      asset.amount = Math.round(others * shareValue / (100 - shareValue) * 10) / 10;
      asset.amountIsManual = true;
    });
    // 順序列を書き換えたら、その順序で並び替える。
    const orderValues = result.assets.map(function (asset) {
      const value = asset._orderCell;
      delete asset._orderCell;
      return value === '' || value === null || value === undefined ? NaN : Number(value);
    });
    if (orderValues.every(function (value) { return isFinite(value); })
      && orderValues.some(function (value, index) { return value !== index + 1; })) {
      result.assets = result.assets
        .map(function (asset, index) { return { asset: asset, order: orderValues[index], index: index }; })
        .sort(function (a, b) { return a.order - b.order || a.index - b.index; })
        .map(function (entry) { return entry.asset; });
    }
  }
  const dividendSection = readLedgerSection_(grid, sections, 'dividends', L.dividends);
  if (dividendSection.rows.length
    && (dividendSection.headerMap['銘柄名称'] !== undefined || dividendSection.headerMap['ティッカー'] !== undefined)) {
    const previousStocks = result.dividendStocks.slice();
    const usedStockIds = {};
    result.dividendStocks = dividendSection.rows.filter(function (row) {
      const name = normCellText_(dividendSection.get(row, '銘柄名称'));
      const ticker = normCellText_(dividendSection.get(row, 'ティッカー'));
      return (name || ticker || normCellText_(dividendSection.get(row, '同期用ID')))
        && name.indexOf('【') !== 0 && !isDateLikeName_(name);
    }).map(function (row) {
      const get = function (header) { return dividendSection.get(row, header); };
      const name = normCellText_(get('銘柄名称'));
      const ticker = normCellText_(get('ティッカー'));
      let previous = previousStocks.filter(function (stock) {
        return get('同期用ID') && stock.id === normCellText_(get('同期用ID'));
      })[0] || previousStocks.filter(function (stock) {
        return !usedStockIds[stock.id] && stock.name === name;
      })[0] || previousStocks.filter(function (stock) {
        return !usedStockIds[stock.id] && ticker && normalizeTicker_(stock.ticker) === normalizeTicker_(ticker);
      })[0];
      if (previous) usedStockIds[previous.id] = true;
      const marketText = normCellText_(get('市場 / 支払日'));
      const marketDay = marketText.split('/');
      const marketName = marketDay.slice(0, -1).join('/').trim() || marketText;
      const dayMatch = marketText.match(/(\d{1,2})\s*日\s*$/);
      const frequencyText = normCellText_(get('分配頻度'));
      let frequency = keyOfLabel_(FREQUENCY_LABELS, frequencyText);
      let customFrequencyLabel = get('同期用頻度ラベル') || '';
      if (!FREQUENCY_LABELS[frequency]) {
        frequency = 'custom';
        if (!customFrequencyLabel) customFrequencyLabel = frequencyText.replace(/\s*\([0-9/]+月\)\s*$/, '');
      }
      const investedCell = get('投資額 (万円)');
      const divSharesCell = get('保有枚数/口数');
      const divPriceCell = get('現在値');
      let divAmountIsManual = previous ? !!previous.amountIsManual : false;
      if (dividendSection.hasFormula(row, '投資額 (万円)')) {
        divAmountIsManual = true;
      } else if (previous && investedCell !== '' && investedCell !== null && investedCell !== undefined
        && number_(investedCell) !== number_(previous.investedAmount)) {
        divAmountIsManual = true;
      } else if (previous
        && ((divSharesCell !== '' && divSharesCell !== null && divSharesCell !== undefined
            && number_(divSharesCell) !== number_(previous.shares))
          || (divPriceCell !== '' && divPriceCell !== null && divPriceCell !== undefined
            && number_(divPriceCell) !== number_(previous.currentPrice)))) {
        divAmountIsManual = false;
      }
      const stock = dividendFromRow_({
        id: normCellText_(get('同期用ID')) || (previous && previous.id) || '',
        ticker: ticker || (previous && previous.ticker) || '',
        name: name || (previous && previous.name) || '',
        market: keyOfLabel_(MARKET_LABELS, marketName),
        payoutDay: dayMatch ? Number(dayMatch[1]) : '', frequency: frequency,
        customFrequencyLabel: customFrequencyLabel, investedAmount: get('投資額 (万円)'),
        estimatedYield: percentCellValue_(dividendSection, row, '想定利回り', previous && previous.estimatedYield),
        excludeFromPortfolio: ['除外', 'true', 'TRUE', 'ON', 'はい'].indexOf(normCellText_(get('ポートフォリオ除外'))) >= 0,
        shares: get('保有枚数/口数'), averageCost: get('平均取得単価'), currentPrice: get('現在値'),
        usTaxRate: percentCellValue_(dividendSection, row, '米国税率 (%)', previous && previous.usTaxRate),
        jpTaxRate: percentCellValue_(dividendSection, row, '日本税率 (%)', previous && previous.jpTaxRate),
        payoutMonths: get('支払月'), manualMonthlyDividend: get('手入力月額 (万円)'),
        note: get('備考'),
        linkedAssetId: normCellText_(get('同期用連携ID')) || (previous && previous.linkedAssetId) || '',
        amountIsManual: divAmountIsManual,
        estimatedYieldIsManual: dividendSection.hasFormula(row, '想定利回り')
          || (previous && number_(percentCellValue_(dividendSection, row, '想定利回り', previous.estimatedYield)) !== number_(previous.estimatedYield))
          ? true : !!(previous && previous.estimatedYieldIsManual),
      });
      // 計算列（税引後実質・月平均手取り・年額手取り）を書き換えたら連動させる。
      // 入力列（投資額・利回り・税率・手入力月額）を同時に変えた場合は入力列を優先する。
      const inputsUnchanged = previous
        && number_(stock.investedAmount) === number_(previous.investedAmount)
        && number_(stock.estimatedYield) === number_(previous.estimatedYield)
        && number_(stock.usTaxRate) === number_(previous.usTaxRate)
        && number_(stock.jpTaxRate) === number_(previous.jpTaxRate)
        && number_(stock.manualMonthlyDividend) === number_(previous.manualMonthlyDividend);
      if (inputsUnchanged) {
        const net = dividendNet_(stock);
        const monthlyCell = get('月平均手取り');
        const annualCell = get('年額手取り');
        const netYieldCell = percentCellValue_(dividendSection, row, '税引後実質',
          dividendNet_(previous).netYield);
        // 計算列に式があれば、計算値と一致していても結果を手入力として保持する。
        if (monthlyCell !== '' && monthlyCell !== null && monthlyCell !== undefined
          && (dividendSection.hasFormula(row, '月平均手取り')
            || Math.abs(number_(monthlyCell) - net.monthlyNet) > 0.05)) {
          stock.manualMonthlyDividend = number_(monthlyCell);
        } else if (annualCell !== '' && annualCell !== null && annualCell !== undefined
          && (dividendSection.hasFormula(row, '年額手取り')
            || Math.abs(number_(annualCell) - net.annualNet) > 0.05)) {
          stock.manualMonthlyDividend = Math.round(number_(annualCell) / 12 * 10000) / 10000;
        } else if (netYieldCell !== '' && netYieldCell !== null && netYieldCell !== undefined
          && (dividendSection.hasFormula(row, '税引後実質')
            || Math.abs(number_(netYieldCell) - net.netYield) > 0.005)) {
          const taxFactor = stock.market === 'US'
            ? (1 - (stock.usTaxRate || 10) / 100) * (1 - (stock.jpTaxRate || 20) / 100)
            : (1 - (stock.jpTaxRate || 20) / 100);
          if (taxFactor > 0) {
            stock.estimatedYield = Math.round(number_(netYieldCell) / taxFactor * 100) / 100;
            stock.estimatedYieldIsManual = true;
            delete stock.manualMonthlyDividend;
          }
        }
      }
      return stock;
    });
  }
  // 資産⇔配当の対応行: 配当側だけが変わった項目は資産側へ、資産側だけが
  // 変わった項目は配当側へ反映する（片側の編集を相手側の古い値で戻さない）。
  result.assets.forEach(function (asset) {
    if (asset.category !== 'dividend_stocks') return;
    const stock = result.dividendStocks.filter(function (candidate) {
      return (asset.linkedDividendId && candidate.id === asset.linkedDividendId)
        || (candidate.linkedAssetId && candidate.linkedAssetId === asset.id);
    })[0] || result.dividendStocks.filter(function (candidate) {
      return sameHolding_(asset, candidate);
    })[0];
    if (!stock) return;
    const prevAsset = previousAssetsAll.filter(function (candidate) { return candidate.id === asset.id; })[0];
    const prevStock = previousStocksAll.filter(function (candidate) { return candidate.id === stock.id; })[0];
    if (!prevAsset || !prevStock) return;
    const fields = [
      ['amount', 'investedAmount'], ['shares', 'shares'], ['averageCost', 'averageCost'],
      ['currentPrice', 'currentPrice'], ['estimatedYield', 'estimatedYield'],
      ['payoutDay', 'payoutDay'], ['name', 'name'], ['ticker', 'ticker'], ['note', 'note'],
    ];
    fields.forEach(function (pair) {
      const assetChanged = JSON.stringify(asset[pair[0]] === undefined ? null : asset[pair[0]])
        !== JSON.stringify(prevAsset[pair[0]] === undefined ? null : prevAsset[pair[0]]);
      const stockChanged = JSON.stringify(stock[pair[1]] === undefined ? null : stock[pair[1]])
        !== JSON.stringify(prevStock[pair[1]] === undefined ? null : prevStock[pair[1]]);
      if (stockChanged && !assetChanged) asset[pair[0]] = stock[pair[1]];
      else if (assetChanged && !stockChanged) stock[pair[1]] = asset[pair[0]];
    });
    if (stock.amountIsManual && !prevStock.amountIsManual) asset.amountIsManual = true;
    if (asset.amountIsManual && !prevAsset.amountIsManual) stock.amountIsManual = true;
    if (!stock.amountIsManual && prevStock.amountIsManual
      && asset.amountIsManual === prevAsset.amountIsManual) asset.amountIsManual = false;
    if (!asset.amountIsManual && prevAsset.amountIsManual
      && stock.amountIsManual === prevStock.amountIsManual) stock.amountIsManual = false;
  });
  const cashflowSheet = spreadsheet.getSheetByName(CASHFLOW_SHEET_NAME);
  const cashflowGrid = cashflowSheet ? sheetGrid_(cashflowSheet, true) : [];
  const cashflowSections = locateLedgerSections_(cashflowGrid);
  if (cashflowSections.monthly) readMonthlyMatrix_(cashflowGrid, cashflowSections, result, baseState);
  else readMonthlyMatrix_(grid, sections, result, baseState); // 旧位置（finance_simulation内）互換
  // 配当実績は家計CFタブ末尾が正位置。旧位置（finance_simulation内）も
  // 読み取り互換として先に読み、新位置の値で上書きマージする。
  const mergeActualsSection_ = function (sectionData) {
    if (!sectionData.rows.length || !sectionData.monthCols.length) return;
    const previousActuals = (baseState && baseState.dividendActuals) || {};
    const previousManual = (baseState && baseState.manualCellOverrides) || {};
    // 系列・月が表示されていない分は既存stateを保持する。表示されている
    // セルを空にしたら削除として反映する（全セル空の未描画シートでは消さない）。
    const sectionHasValues = sectionData.rows.some(function (row) {
      return sectionData.monthCols.some(function (entry) { return isSaneMonthValue_(row[entry.col]); });
    });
    const nextActuals = {};
    Object.keys(result.dividendActuals || {}).forEach(function (stockId) {
      nextActuals[stockId] = Object.assign({}, result.dividendActuals[stockId]);
    });
    if (!result.customLabels) result.customLabels = {};
    let totalRow = null;
    sectionData.rows.forEach(function (row) {
      const label = normCellText_(sectionData.get(row, '銘柄'));
      let stockId = normCellText_(sectionData.get(row, '同期用ID'));
      if (stockId === 'row_dividend_actual_total' || label === '月次合計') { totalRow = row; return; }
      if (!stockId) {
        const broker = DIVIDEND_ACTUAL_BROKERS.filter(function (candidate) {
          return label === candidate.label
            || label === labelFor_(result, candidate.id, candidate.label);
        })[0];
        if (broker) stockId = broker.id;
      }
      let stock = null;
      if (!stockId) {
        stock = result.dividendStocks.filter(function (candidate) {
          return label === ((candidate.ticker || '') + ' ' + (candidate.name || '')).trim()
            || label === candidate.name || label === candidate.ticker;
        })[0];
        stockId = stock ? stock.id : '';
      } else {
        stock = result.dividendStocks.filter(function (candidate) { return candidate.id === stockId; })[0] || null;
      }
      if (!stockId) return;
      // 銘柄ラベルの書き換えを反映する（証券会社別はカスタムラベル、銘柄別は銘柄名）。
      const brokerDef = DIVIDEND_ACTUAL_BROKERS.filter(function (candidate) {
        return candidate.id === stockId;
      })[0];
      if (brokerDef && label && label !== labelFor_(baseState || result, brokerDef.id, brokerDef.label)) {
        result.customLabels[brokerDef.id] = label;
      } else if (stock && label) {
        const expectedLabel = ((stock.ticker || '') + ' ' + (stock.name || '')).trim();
        if (label !== expectedLabel) {
          stock.name = stock.ticker && label.indexOf(stock.ticker + ' ') === 0
            ? label.slice(stock.ticker.length + 1) : label;
        }
      }
      const byMonth = Object.assign({}, nextActuals[stockId] || {});
      sectionData.monthCols.forEach(function (entry) {
        const value = row[entry.col];
        if (isSaneMonthValue_(value)) byMonth[entry.key] = number_(value);
        else if (sectionHasValues && (value === '' || value === null || value === undefined)
          && previousActuals[stockId] && previousActuals[stockId][entry.key] !== undefined) {
          delete byMonth[entry.key];
        }
      });
      nextActuals[stockId] = byMonth;
    });
    result.dividendActuals = nextActuals;
    // 月次合計（計算行）の手入力は保持し、空・計算値に戻したら消す。
    if (totalRow) {
      if (!result.manualCellOverrides) result.manualCellOverrides = {};
      const nextManual = Object.assign({}, result.manualCellOverrides.row_dividend_actual_total || {});
      sectionData.monthCols.forEach(function (entry) {
        const value = totalRow[entry.col];
        const prevManual = previousManual.row_dividend_actual_total
          ? previousManual.row_dividend_actual_total[entry.key] : undefined;
        const prevComputed = Object.keys(previousActuals).reduce(function (sum, stockId) {
          return sum + number_(previousActuals[stockId] && previousActuals[stockId][entry.key]);
        }, 0);
        const prevDisplayed = prevManual !== undefined ? prevManual
          : Math.round(prevComputed * 10000) / 10000;
        if (value === '' || value === null || value === undefined) {
          if (sectionHasValues) delete nextManual[entry.key];
          return;
        }
        if (!isSaneMonthValue_(value)) return;
        const num = number_(value);
        if (sectionData.hasFormula(totalRow, entry.col)) {
          // 月次合計に式を入れた場合も手入力と同様に保持する。
          nextManual[entry.key] = num;
          return;
        }
        if (num === number_(prevDisplayed)) return;
        const computed = Object.keys(nextActuals).reduce(function (sum, stockId) {
          return sum + number_(nextActuals[stockId] && nextActuals[stockId][entry.key]);
        }, 0);
        if (num === Math.round(computed * 10000) / 10000) delete nextManual[entry.key];
        else nextManual[entry.key] = num;
      });
      if (Object.keys(nextManual).length) result.manualCellOverrides.row_dividend_actual_total = nextManual;
      else delete result.manualCellOverrides.row_dividend_actual_total;
    }
  };
  let legacyActuals = readLedgerSection_(grid, sections, 'actuals', L.actuals, ['銘柄', '同期用ID']);
  if (!legacyActuals.rows.length && !sections.actuals) {
    legacyActuals = readLedgerSection_(grid, {}, 'actuals', { headerRow: 414, firstRow: 415, lastRow: 514 }, ['銘柄', '同期用ID']);
  }
  mergeActualsSection_(legacyActuals);
  if (cashflowSections.actuals) {
    mergeActualsSection_(readLedgerSection_(cashflowGrid, cashflowSections, 'actuals', null, ['銘柄', '同期用ID']));
  }
  let snapshotSection = readLedgerSection_(grid, sections, 'snapshots', L.snapshots);
  if (!snapshotSection.rows.length && !sections.snapshots) {
    snapshotSection = readLedgerSection_(grid, {}, 'snapshots',
      { headerRow: 517, firstRow: 518, lastRow: 617, headers: L.snapshots.headers });
  }
  // 月末固定値もシートの表示を正とする（編集・行削除を反映する）。
  // セクションに有効な行がある場合だけ置き換える（未描画シートで消さない）。
  const sheetSnapshots = {};
  snapshotSection.rows.forEach(function (row) {
    const get = function (header) { return snapshotSection.get(row, header); };
    const parsed = parseMonthHeader_(get('月'));
    const monthKey = parsed && parsed.key ? parsed.key : normCellText_(get('月'));
    if (!/^\d{4}-\d{2}$/.test(monthKey)) return;
    const previousSnap = result.monthlySnapshots[monthKey] || {};
    const prevTotals = previousSnap.categoryTotals || {};
    // 区分別セルを書き換えたらその値を、JSONを書き換えたらJSONを優先する。
    let totals = {
      core_stocks: number_(get('コア株式')), dividend_stocks: number_(get('高配当')),
      cash: number_(get('現金')), illiquid_other: number_(get('その他')),
    };
    Object.keys(prevTotals).forEach(function (category) {
      if (totals[category] === undefined) totals[category] = prevTotals[category];
    });
    let jsonTotals = null;
    try { jsonTotals = JSON.parse(get('同期用区分別JSON') || 'null'); } catch (_) {}
    const cellsChanged = ['core_stocks', 'dividend_stocks', 'cash', 'illiquid_other']
      .some(function (category) { return number_(totals[category]) !== number_(prevTotals[category]); });
    if (jsonTotals && Object.keys(jsonTotals).length && !cellsChanged
      && JSON.stringify(jsonTotals) !== JSON.stringify(prevTotals)) {
      totals = jsonTotals;
    }
    sheetSnapshots[monthKey] = {
      monthKey: monthKey, frozenAt: String(get('固定日時') || previousSnap.frozenAt || ''),
      categoryTotals: totals, netWorth: number_(get('純資産')),
      dividendActualTotal: number_(get('配当実績')), incomeTotal: optionalNumber_(get('収入合計')),
      expenseTotal: optionalNumber_(get('支出合計')),
    };
  });
  if (Object.keys(sheetSnapshots).length) result.monthlySnapshots = sheetSnapshots;
  return normalizeState_(result);
}

/** 旧JSONセクション（可視タブ内）からの読み取り互換。無ければnull。 */
function readLedgerJson_(grid, sections, keyOrRow) {
  let rowsToScan = [];
  if (typeof keyOrRow === 'number') {
    rowsToScan = [keyOrRow, keyOrRow + 1];
  } else if (sections && sections[keyOrRow]) {
    const end = sectionEndRow_(grid, sections, keyOrRow);
    for (let rowNum = sections[keyOrRow].titleRow + 1; rowNum <= end; rowNum += 1) rowsToScan.push(rowNum);
  }
  for (let i = 0; i < rowsToScan.length; i += 1) {
    const row = grid[rowsToScan[i] - 1] || [];
    for (let col = 0; col < row.length; col += 1) {
      const value = row[col];
      if (typeof value === 'string' && value.trim().indexOf('{') === 0) {
        try { return JSON.parse(value); } catch (_) { return null; }
      }
    }
  }
  return null;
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
    result.incomes = sanitizeCashflow_(cashflow.filter(function (row) { return row.type === 'income'; }).map(incomeFromRow_), '収入');
    result.expenses = sanitizeCashflow_(cashflow.filter(function (row) { return row.type === 'expense'; }).map(expenseFromRow_), '支出');
  }
  const schedule = readJsonSheet_(spreadsheet, '月次計画');
  const settings = readJsonSheet_(spreadsheet, '設定');
  const baseActuals = result.dividendActuals;
  const baseSnapshots = result.monthlySnapshots;
  [schedule, settings].forEach(function (json) {
    if (!json) return;
    delete json.dividendActuals;
    delete json.monthlySnapshots;
  });
  Object.assign(result, schedule || {}, settings || {});
  result.dividendActuals = baseActuals;
  result.monthlySnapshots = baseSnapshots;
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
    // 手入力した現在評価額／投資額は、preferenceより優先して両側へ反映する。
    if (stock.amountIsManual && !asset.amountIsManual) {
      asset = Object.assign({}, asset, { amount: number_(stock.investedAmount), amountIsManual: true });
    } else if (asset.amountIsManual && !stock.amountIsManual) {
      stock.amountIsManual = true;
    }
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
    investedAmount: existing && existing.amountIsManual && !source.amountIsManual
      ? number_(existing.investedAmount) : source.amount,
    amountIsManual: !!(source.amountIsManual || (existing && existing.amountIsManual)),
    shares: source.shares,
    averageCost: source.averageCost,
    currentPrice: source.currentPrice,
    // 資産側の利回り未設定・0（手入力でない）で配当側の利回りを消さない。
    // 資産一覧では利回り欄が空の行が多く、0として伝播すると月平均・年額が全行0になる。
    estimatedYield: source.estimatedYield === undefined
      || (number_(source.estimatedYield) === 0 && !source.estimatedYieldIsManual
        && number_(existing && existing.estimatedYield) > 0)
      ? number_(existing && existing.estimatedYield) : source.estimatedYield,
    estimatedYieldIsManual: !!(source.estimatedYieldIsManual || (existing && existing.estimatedYieldIsManual)),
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
    amount: existing && existing.amountIsManual && !source.amountIsManual
      ? number_(existing.amount) : source.investedAmount,
    amountIsManual: !!(source.amountIsManual || (existing && existing.amountIsManual)),
    shares: source.shares,
    averageCost: source.averageCost,
    currentPrice: source.currentPrice,
    // 配当側の利回り0（手入力でない）で資産側の利回りを消さない（逆向きも同じ）。
    estimatedYield: number_(source.estimatedYield) === 0 && !source.estimatedYieldIsManual
      && number_(existing && existing.estimatedYield) > 0
      ? existing.estimatedYield : source.estimatedYield,
    estimatedYieldIsManual: !!(source.estimatedYieldIsManual || (existing && existing.estimatedYieldIsManual)),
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
    prog_core_stocks: Math.round(totalForCategory_(normalized.assets, 'core_stocks')),
    prog_dividend_stocks: investedDividendsTotal_(normalized),
    prog_cash_pool: Math.round(totalForCategory_(normalized.assets, 'cash')),
    prog_illiquid: Math.round(totalForCategory_(normalized.assets, 'illiquid_other')),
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
      const manualProg = column && column.id ? manualCellValue_(normalized, rowId, column.id) : undefined;
      if (manualProg !== undefined) {
        normalized.monthlyOverrides[rowId][column.id] = manualProg;
        return;
      }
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
  return round1_(calculatedDividends_({ assets: assets, dividendStocks: stocks })
    .reduce(function (sum, item) { return sum + item.monthlyNet; }, 0));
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
  const manualSurplus = columnId ? manualCellValue_(state, 'row_surplus', columnId) : undefined;
  if (manualSurplus !== undefined) return manualSurplus;
  const manualIncome = columnId ? manualCellValue_(state, 'row_income_total', columnId) : undefined;
  const manualExpense = columnId ? manualCellValue_(state, 'row_expense_total', columnId) : undefined;
  const incomeTotal = manualIncome !== undefined ? manualIncome : income;
  const expenseTotal = manualExpense !== undefined ? -manualExpense : expense;
  return Math.round((incomeTotal - expenseTotal) * 10) / 10;
}

function totalDividendForMonth_(assets, stocks, month) {
  return dividendForColumn_({ assets: assets, dividendStocks: stocks }, { month: month || 1 });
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

/** 配当実績を深くコピーし、異常値だけ落とす（参照共有による消失・汚染防止）。 */
function sanitizeDividendActuals_(actuals) {
  const result = {};
  if (!actuals || typeof actuals !== 'object') return result;
  Object.keys(actuals).forEach(function (stockId) {
    const byMonth = {};
    Object.keys(actuals[stockId] || {}).forEach(function (monthKey) {
      const value = actuals[stockId][monthKey];
      if (/^\d{4}-\d{2}$/.test(monthKey) && isSaneMonthValue_(value)) byMonth[monthKey] = number_(value);
    });
    result[stockId] = byMonth;
  });
  return result;
}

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
  const expenses = sanitizeCashflow_(state.expenses, '支出');
  const incomes = sanitizeCashflow_(state.incomes, '収入');
  // 壊れた項目に紐づく月次上書き（タイムスタンプ金額等）も一緒に落とす。
  const keepOverrideIds = {};
  incomes.concat(expenses).forEach(function (item) { if (item.id) keepOverrideIds[item.id] = true; });
  const monthlyOverrides = {};
  Object.keys(state.monthlyOverrides || {}).forEach(function (rowId) {
    if (rowId.indexOf('prog_') !== 0 && !keepOverrideIds[rowId]) return;
    const byMonth = {};
    Object.keys(state.monthlyOverrides[rowId] || {}).forEach(function (monthKey) {
      const value = state.monthlyOverrides[rowId][monthKey];
      if (isSaneMonthValue_(value)) byMonth[monthKey] = number_(value);
    });
    monthlyOverrides[rowId] = byMonth;
  });
  return {
    assets: assets,
    // 手入力月額0は未設定として落とす（残すと月平均・年額が全行0化する経路になる）。
    dividendStocks: (Array.isArray(state.dividendStocks) ? state.dividendStocks : []).map(function (stock) {
      if (!stock || number_(stock.manualMonthlyDividend) > 0) return stock;
      if (stock.manualMonthlyDividend === undefined) return stock;
      const copy = Object.assign({}, stock);
      delete copy.manualMonthlyDividend;
      return copy;
    }),
    expenses: expenses,
    incomes: incomes,
    sicknessSchedule: Array.isArray(state.sicknessSchedule) ? state.sicknessSchedule : [],
    simulationConfig: state.simulationConfig || {},
    timelineColumns: Array.isArray(state.timelineColumns) ? state.timelineColumns : [],
    monthlyOverrides: monthlyOverrides,
    customDividendFrequencies: Array.isArray(state.customDividendFrequencies) ? state.customDividendFrequencies : [],
    customAssetCategories: customAssetCategories,
    customLabels: state.customLabels || {},
    categoryOrder: Array.isArray(state.categoryOrder) ? state.categoryOrder : ['core_stocks', 'dividend_stocks', 'cash', 'illiquid_other'],
    assetTableLayout: state.assetTableLayout && typeof state.assetTableLayout === 'object' ? {
      columnOrder: Array.isArray(state.assetTableLayout.columnOrder) ? state.assetTableLayout.columnOrder : [],
      columnWidths: state.assetTableLayout.columnWidths && typeof state.assetTableLayout.columnWidths === 'object' ? state.assetTableLayout.columnWidths : {},
    } : { columnOrder: [], columnWidths: {} },
    dividendActuals: sanitizeDividendActuals_(state.dividendActuals),
    // 計算行（合計・小計・余剰・資産推移・配当実績月次合計）を手入力した値。
    // 計算値より優先して表示し、消したら計算値に戻る。
    manualCellOverrides: sanitizeDividendActuals_(state.manualCellOverrides),
    monthlySnapshots: state.monthlySnapshots && typeof state.monthlySnapshots === 'object'
      ? JSON.parse(JSON.stringify(state.monthlySnapshots)) : {},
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
    estimatedYield: optionalNumber_(row.estimatedYield), estimatedYieldIsManual: !!row.estimatedYieldIsManual,
    amountIsManual: !!row.amountIsManual,
    payoutMonths: String(row.payoutMonths || '').split(',').map(Number).filter(function (month) { return month >= 1 && month <= 12; }), payoutDay: optionalNumber_(row.payoutDay), institution: row.institution || '', note: row.note || '',
  };
}

function dividendFromRow_(row) {
  return {
    id: row.id || Utilities.getUuid(), linkedAssetId: row.linkedAssetId || undefined, ticker: normalizeTicker_(row.ticker) || 'ETF', name: row.name || '銘柄', market: row.market || 'OTHER',
    investedAmount: number_(row.investedAmount), shares: optionalNumber_(row.shares), averageCost: optionalNumber_(row.averageCost), currentPrice: optionalNumber_(row.currentPrice),
    estimatedYield: number_(row.estimatedYield), estimatedYieldIsManual: !!row.estimatedYieldIsManual,
    amountIsManual: !!row.amountIsManual,
    usTaxRate: number_(row.usTaxRate), jpTaxRate: number_(row.jpTaxRate),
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
  const grid = sheetGrid_(sheet, true);
  const values = [headers].concat(rows.map(function (row) {
    return headers.map(function (header) {
      const value = row[header];
      return Array.isArray(value) ? value.join(',') : (value === undefined || value === null ? '' : value);
    });
  }));
  values.forEach(function (row, rowIndex) {
    row.forEach(function (value, colIndex) {
      setCellIfChanged_(sheet, grid, rowIndex + 1, colIndex + 1, value);
    });
  });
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
  const grid = sheetGrid_(sheet, true);
  setCellIfChanged_(sheet, grid, 1, 1, 'JSONを直接編集した場合は、必ず有効なJSON形式にしてください。');
  setCellIfChanged_(sheet, grid, 2, 1, JSON.stringify(value));
}

function readJsonSheet_(spreadsheet, name) {
  const sheet = spreadsheet.getSheetByName(name);
  if (!sheet) return null;
  const value = sheet.getRange('A2').getValue();
  if (!value) return null;
  try { return JSON.parse(value); } catch (_) { return null; }
}

const STATE_JSON_CHUNK_SIZE = 40000; // 1セルの上限（5万文字）対策
const STATE_JSON_CHUNK_MARKER = '__MooViewStateChunks__:';
function saveState_(spreadsheet, state) {
  // 月次計画・設定を含むstate全体を非表示シートで保持する（可視タブに出さない）。
  // JSONが1セルの上限を超えると保存が壊れて次回読み戻しで全消失するため、
  // 大きい場合はA2にマーカー、A3以降へ分割して保持する。
  const sheet = getOrCreateSheet_(spreadsheet, SYNC_SHEET_NAME);
  const grid = sheetGrid_(sheet);
  setCellIfChanged_(sheet, grid, 1, 1, 'updatedAt');
  setCellIfChanged_(sheet, grid, 1, 2, new Date().toISOString());
  const json = JSON.stringify(normalizeState_(state));
  const chunks = [];
  for (let i = 0; i < json.length; i += STATE_JSON_CHUNK_SIZE) {
    chunks.push(json.slice(i, i + STATE_JSON_CHUNK_SIZE));
  }
  if (chunks.length <= 1) {
    setCellIfChanged_(sheet, grid, 2, 1, json);
  } else {
    setCellIfChanged_(sheet, grid, 2, 1, STATE_JSON_CHUNK_MARKER + chunks.length);
    chunks.forEach(function (chunk, index) {
      setCellIfChanged_(sheet, grid, 3 + index, 1, chunk);
    });
  }
  // 前回分割保存の残りチャンクを消す。
  const keepRows = chunks.length <= 1 ? 2 : 2 + chunks.length;
  for (let rowNum = keepRows + 1; rowNum <= grid.length; rowNum += 1) {
    if ((grid[rowNum - 1] || [])[0]) setCellIfChanged_(sheet, grid, rowNum, 1, '');
  }
  if (!sheet.isSheetHidden()) sheet.hideSheet();
}

function readState_(spreadsheet) {
  const sheet = spreadsheet.getSheetByName(SYNC_SHEET_NAME);
  if (!sheet) return normalizeState_({});
  try {
    const head = String(sheet.getRange('A2').getValue() || '{}');
    if (head.indexOf(STATE_JSON_CHUNK_MARKER) === 0) {
      const count = Number(head.slice(STATE_JSON_CHUNK_MARKER.length)) || 0;
      let json = '';
      for (let index = 0; index < count; index += 1) {
        json += String(sheet.getRange(3 + index, 1).getValue() || '');
      }
      return normalizeState_(JSON.parse(json || '{}'));
    }
    return normalizeState_(JSON.parse(head));
  } catch (_) { return normalizeState_({}); }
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
