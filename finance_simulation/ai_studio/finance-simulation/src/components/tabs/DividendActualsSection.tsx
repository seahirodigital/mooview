import React, { useMemo, useState } from 'react';
import { Bar, BarChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { useApp } from '../../context/AppContext';
import type { MonthlySnapshot } from '../../types';

// 配当実績の手入力（銘柄×月）と月次合計グラフ、月末固定値の振り返り。
// 入力値はstate経由でスプレッドシート（finance_simulationタブ）と双方向同期する。
export const DividendActualsSection: React.FC = () => {
  const { dividendStocks, dividendActuals, updateDividendActual, monthlySnapshots, theme } = useApp();
  const isDark = theme === 'dark';
  const [yearOffset, setYearOffset] = useState(0);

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
    total: Math.round(dividendStocks.reduce(
      (sum, stock) => sum + (Number(dividendActuals[stock.id]?.[monthKey]) || 0), 0,
    ) * 100) / 100,
  })), [months, dividendStocks, dividendActuals]);

  const snapshotRows = useMemo(
    () => (Object.values(monthlySnapshots) as MonthlySnapshot[]).sort((a, b) => a.monthKey.localeCompare(b.monthKey)),
    [monthlySnapshots],
  );

  const border = isDark ? 'border-white/10' : 'border-black/10';
  const muted = isDark ? 'text-white/50' : 'text-[#1d1d1f]/50';

  return (
    <section className={`mt-8 border ${border} p-4`}>
      <div className="flex items-center justify-between gap-3 flex-wrap">
        <h2 className="text-sm font-semibold">配当実績（手入力・万円）</h2>
        <div className="flex items-center gap-2 text-xs">
          <button type="button" onClick={() => setYearOffset((v) => v - 1)}
            className={`px-2 py-1 border ${border}`}>前年</button>
          <span className={muted}>{months[0]?.monthKey} 〜 {months[11]?.monthKey}</span>
          <button type="button" onClick={() => setYearOffset((v) => Math.min(0, v + 1))}
            className={`px-2 py-1 border ${border}`}>翌年</button>
        </div>
      </div>
      <p className={`text-[11px] mt-1 ${muted}`}>
        スプレッドシートの finance_simulation タブ「配当実績」欄と双方向同期します。空欄は未入力です。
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
            {dividendStocks.map((stock) => (
              <tr key={stock.id}>
                <td className={`border ${border} px-2 py-1 whitespace-nowrap`}>
                  {stock.ticker} {stock.name}
                </td>
                {months.map((m) => {
                  const value = dividendActuals[stock.id]?.[m.monthKey];
                  return (
                    <td key={m.monthKey} className={`border ${border} p-0`}>
                      <input
                        type="number"
                        inputMode="decimal"
                        step="0.1"
                        min="0"
                        defaultValue={value ?? ''}
                        key={`${stock.id}-${m.monthKey}-${value ?? ''}`}
                        aria-label={`${stock.ticker} ${m.monthKey} 配当実績`}
                        onBlur={(event) => {
                          const raw = event.target.value.trim();
                          updateDividendActual(stock.id, m.monthKey, raw === '' ? null : Number(raw));
                        }}
                        className="w-full min-w-[56px] px-1 py-1 bg-transparent text-right outline-none"
                      />
                    </td>
                  );
                })}
              </tr>
            ))}
            <tr className="font-semibold">
              <td className={`border ${border} px-2 py-1`}>月次合計</td>
              {monthlyTotals.map((row) => (
                <td key={row.monthKey} className={`border ${border} px-1 py-1 text-right`}>
                  {row.total ? row.total.toFixed(1) : '—'}
                </td>
              ))}
            </tr>
          </tbody>
        </table>
      </div>

      <div className="mt-4 h-[220px]">
        <ResponsiveContainer width="100%" height="100%">
          <BarChart data={monthlyTotals}>
            <CartesianGrid strokeDasharray="3 3" opacity={0.25} />
            <XAxis dataKey="label" tick={{ fontSize: 11 }} />
            <YAxis tick={{ fontSize: 11 }} unit="万" />
            <Tooltip formatter={(value: any) => [`${Number(value).toFixed(1)}万円`, '配当実績']} />
            <Bar dataKey="total" fill="#0071e3" />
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
                      {snapshot.dividendActualTotal ? snapshot.dividendActualTotal.toFixed(1) : '—'}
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
