import React, { useMemo, useState } from 'react';
import { Bar, BarChart, CartesianGrid, Legend, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';

// 系列ごとの積み上げ色。系列数が増えたら循環する。
const SERIES_COLORS = [
  '#0071e3', '#34c759', '#ff9500', '#af52de', '#ff3b30',
  '#5ac8fa', '#ffcc00', '#ff2d55', '#64d2ff', '#30d158',
  '#bf5af2', '#ffd60a',
];
import { useApp } from '../../context/AppContext';
import { DIVIDEND_ACTUAL_BROKERS } from '../../types';
import type { MonthlySnapshot } from '../../types';

interface ActualSeries {
  id: string;
  label: string;
  group: 'broker' | 'stock';
}

const round4 = (value: number) => Math.round(value * 10000) / 10000;
// 万円を小数4桁まで保持し、末尾の0は落として表示する（例: 7.1896、27）。
const formatActual = (value: number) => String(round4(value));

// 配当実績の手入力（系列×月）と月次合計グラフ、月末固定値の振り返り。
// 系列は証券会社別（過去実績）と銘柄別（今後の入力）。同じ月に両方入れると
// 二重計上になるため、過去月は証券会社別、今後は銘柄別で使う。
// 入力値はstate経由でスプレッドシート（finance_simulationタブ）と双方向同期する。
export const DividendActualsSection: React.FC = () => {
  const { dividendStocks, dividendActuals, updateDividendActual, monthlySnapshots, theme } = useApp();
  const isDark = theme === 'dark';
  const [yearOffset, setYearOffset] = useState(0);

  const series = useMemo<ActualSeries[]>(() => [
    ...DIVIDEND_ACTUAL_BROKERS.map((broker) => ({ id: broker.id, label: broker.label, group: 'broker' as const })),
    ...dividendStocks.map((stock) => ({ id: stock.id, label: `${stock.ticker} ${stock.name}`, group: 'stock' as const })),
  ], [dividendStocks]);

  const months = useMemo(() => {
    const now = new Date();
    const endKey = now.getFullYear() * 12 + now.getMonth() + yearOffset * 12;
    return Array.from({ length: 12 }, (_, index) => {
      const key = endKey - 11 + index;
      const year = Math.floor(key / 12);
      const month = (key % 12) + 1;
      return {
        monthKey: `${year}-${String(month).padStart(2, '0')}`,
        label: month === 1 || index === 0 ? `${year}/${month}` : `${month}月`,
      };
    });
  }, [yearOffset]);

  const monthlyTotals = useMemo(() => months.map(({ monthKey, label }) => ({
    label,
    monthKey,
    total: round4(series.reduce(
      (sum, item) => sum + (Number(dividendActuals[item.id]?.[monthKey]) || 0), 0,
    )),
  })), [months, series, dividendActuals]);

  // 月額の積み上げ棒グラフ用: 月ごとに系列別実績額（未入力は0）。
  const chartData = useMemo(() => months.map(({ monthKey, label }) => {
    const row: Record<string, string | number> = { label, monthKey };
    let total = 0;
    series.forEach((item) => {
      const value = Number(dividendActuals[item.id]?.[monthKey]) || 0;
      row[item.id] = round4(value);
      total += value;
    });
    row.total = round4(total);
    return row;
  }), [months, series, dividendActuals]);

  const snapshotRows = useMemo(
    () => (Object.values(monthlySnapshots) as MonthlySnapshot[]).sort((a, b) => a.monthKey.localeCompare(b.monthKey)),
    [monthlySnapshots],
  );

  // 過去分を含む全期間の配当実績をCSVで書き出す（証券会社別・銘柄別・月次合計）。
  const exportActualsCsv = () => {
    const monthKeys = Array.from(new Set(
      Object.values(dividendActuals).flatMap((byMonth) => Object.keys(byMonth || {})),
    )).filter((key) => /^\d{4}-\d{2}$/.test(key)).sort();
    const escape = (value: string | number) => {
      const text = String(value);
      return /[",\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
    };
    const lines: string[] = [];
    lines.push(['区分', '系列', ...monthKeys, '合計'].map(escape).join(','));
    series.forEach((item) => {
      const values = monthKeys.map((monthKey) => dividendActuals[item.id]?.[monthKey]);
      const total = round4(values.reduce<number>((sum, value) => sum + (Number(value) || 0), 0));
      lines.push([
        item.group === 'broker' ? '証券会社別' : '銘柄別',
        item.label,
        ...values.map((value) => (value === undefined ? '' : formatActual(Number(value)))),
        formatActual(total),
      ].map(escape).join(','));
    });
    const totals = monthKeys.map((monthKey) => round4(series.reduce(
      (sum, item) => sum + (Number(dividendActuals[item.id]?.[monthKey]) || 0), 0,
    )));
    lines.push([
      '合計', '月次合計',
      ...totals.map((total) => formatActual(total)),
      formatActual(round4(totals.reduce((sum, total) => sum + total, 0))),
    ].map(escape).join(','));
    const blob = new Blob(['\uFEFF' + lines.join('\r\n')], { type: 'text/csv;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `dividend_actuals_${new Date().toISOString().slice(0, 10)}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const border = isDark ? 'border-white/10' : 'border-black/10';
  const muted = isDark ? 'text-white/50' : 'text-[#1d1d1f]/50';

  const renderSeriesRows = (group: ActualSeries['group']) => series
    .filter((item) => item.group === group)
    .map((item) => (
      <tr key={item.id}>
        <td className={`border ${border} px-2 py-1 whitespace-nowrap`}>{item.label}</td>
        {months.map((m) => {
          const value = dividendActuals[item.id]?.[m.monthKey];
          return (
            <td key={m.monthKey} className={`border ${border} p-0`}>
              <input
                type="number"
                inputMode="decimal"
                step="0.0001"
                min="0"
                defaultValue={value ?? ''}
                key={`${item.id}-${m.monthKey}-${value ?? ''}`}
                aria-label={`${item.label} ${m.monthKey} 配当実績`}
                onBlur={(event) => {
                  const raw = event.target.value.trim();
                  updateDividendActual(item.id, m.monthKey, raw === '' ? null : Number(raw));
                }}
                className="w-full min-w-[56px] px-1 py-1 bg-transparent text-right outline-none"
              />
            </td>
          );
        })}
      </tr>
    ));

  return (
    <section className={`mt-8 border ${border} p-4`}>
      <div className="flex items-center justify-between gap-3 flex-wrap">
        <h2 className="text-sm font-semibold">配当実績（手入力・万円）</h2>
        <div className="flex items-center gap-2 text-xs">
          <button type="button" onClick={exportActualsCsv}
            className={`px-2 py-1 border ${border}`}>配当実績CSV出力</button>
          <button type="button" onClick={() => setYearOffset((v) => v - 1)}
            className={`px-2 py-1 border ${border}`}>前年</button>
          <span className={muted}>{months[0]?.monthKey} 〜 {months[11]?.monthKey}</span>
          <button type="button" onClick={() => setYearOffset((v) => Math.min(0, v + 1))}
            className={`px-2 py-1 border ${border}`}>翌年</button>
        </div>
      </div>
      <p className={`text-[11px] mt-1 ${muted}`}>
        スプレッドシートの finance_simulation タブ「配当実績」欄と双方向同期します。空欄は未入力です。
        過去月は証券会社別、今後は銘柄別に入力してください。同じ月に両方入れると二重計上になります。
      </p>

      <div className="overflow-x-auto mt-3">
        <table className="text-xs border-collapse min-w-[760px] w-full">
          <thead>
            <tr>
              <th className={`border ${border} px-2 py-1 text-left`}>銘柄</th>
              {months.map((m) => (
                <th key={m.monthKey} className={`border ${border} px-1 py-1 font-medium`}>{m.label}</th>
              ))}
            </tr>
          </thead>
          <tbody>
            <tr>
              <td colSpan={months.length + 1} className={`border ${border} px-2 py-1 font-semibold ${muted}`}>
                証券会社別（過去実績）
              </td>
            </tr>
            {renderSeriesRows('broker')}
            <tr>
              <td colSpan={months.length + 1} className={`border ${border} px-2 py-1 font-semibold ${muted}`}>
                銘柄別（今後の入力）
              </td>
            </tr>
            {renderSeriesRows('stock')}
            <tr className="font-semibold">
              <td className={`border ${border} px-2 py-1`}>月次合計</td>
              {monthlyTotals.map((row) => (
                <td key={row.monthKey} className={`border ${border} px-1 py-1 text-right`}>
                  {row.total ? formatActual(row.total) : '—'}
                </td>
              ))}
            </tr>
          </tbody>
        </table>
      </div>

      <div className="mt-4 h-[260px]">
        <ResponsiveContainer width="100%" height="100%">
          <BarChart data={chartData}>
            <CartesianGrid strokeDasharray="3 3" opacity={0.25} />
            <XAxis dataKey="label" tick={{ fontSize: 11 }} />
            <YAxis tick={{ fontSize: 11 }} unit="万" />
            <Tooltip
              content={({ active, payload, label }: any) => {
                if (!active || !payload?.length) return null;
                const rows = payload.filter((entry: any) => Number(entry.value) > 0);
                const total = Number(payload[0]?.payload?.total) || 0;
                return (
                  <div className={`border ${border} px-3 py-2 text-xs ${isDark ? 'bg-[#1c1c1e]' : 'bg-white'}`}>
                    <div className="font-semibold mb-1">{label} 配当実績</div>
                    {rows.length === 0 && <div className={muted}>入力なし</div>}
                    {rows.map((entry: any) => (
                      <div key={entry.dataKey} className="flex items-center justify-between gap-4">
                        <span>
                          <span
                            className="inline-block w-2 h-2 mr-1"
                            style={{ backgroundColor: entry.fill || entry.color }}
                          />
                          {entry.name}
                        </span>
                        <span>{formatActual(Number(entry.value))}万円</span>
                      </div>
                    ))}
                    <div className={`flex items-center justify-between gap-4 font-semibold border-t ${border} mt-1 pt-1`}>
                      <span>月合計</span>
                      <span>{formatActual(total)}万円</span>
                    </div>
                  </div>
                );
              }}
            />
            <Legend wrapperStyle={{ fontSize: 11 }} />
            {series.map((item, index) => (
              <Bar
                key={item.id}
                dataKey={item.id}
                name={item.label}
                stackId="dividendActuals"
                fill={SERIES_COLORS[index % SERIES_COLORS.length]}
              />
            ))}
          </BarChart>
        </ResponsiveContainer>
      </div>

      {snapshotRows.length > 0 && (
        <div className="mt-4">
          <h3 className="text-xs font-semibold">月末固定値（過去月・振り返り用）</h3>
          <div className="overflow-x-auto mt-2">
            <table className="text-xs border-collapse min-w-[560px] w-full">
              <thead>
                <tr>
                  {['月', 'コア株式', '高配当', '現金', 'その他', '純資産', '配当実績'].map((label) => (
                    <th key={label} className={`border ${border} px-2 py-1 text-right first:text-left`}>{label}</th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {snapshotRows.map((snapshot) => (
                  <tr key={snapshot.monthKey}>
                    <td className={`border ${border} px-2 py-1`}>{snapshot.monthKey}</td>
                    {['core_stocks', 'dividend_stocks', 'cash', 'illiquid_other'].map((category) => (
                      <td key={category} className={`border ${border} px-2 py-1 text-right`}>
                        {snapshot.categoryTotals[category]?.toLocaleString('ja-JP') ?? '—'}
                      </td>
                    ))}
                    <td className={`border ${border} px-2 py-1 text-right font-semibold`}>
                      {snapshot.netWorth.toLocaleString('ja-JP')}
                    </td>
                    <td className={`border ${border} px-2 py-1 text-right`}>
                      {snapshot.dividendActualTotal ? formatActual(snapshot.dividendActualTotal) : '—'}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <p className={`text-[11px] mt-1 ${muted}`}>金額は万円。固定済みの月は現在の資産・株価が変わっても書き換わりません。</p>
        </div>
      )}
    </section>
  );
};
