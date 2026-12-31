import React, { useMemo } from 'react';
import { Bar, BarChart, CartesianGrid, Legend, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { DIVIDEND_ACTUAL_BROKERS } from '../../types';
import type { DividendActuals, DividendStock } from '../../types';

// 系列ごとの積み上げ色。系列数が増えたら循環する。
export const DIVIDEND_ACTUAL_SERIES_COLORS = [
  '#0071e3', '#34c759', '#ff9500', '#af52de', '#ff3b30',
  '#5ac8fa', '#ffcc00', '#ff2d55', '#64d2ff', '#30d158',
  '#bf5af2', '#ffd60a',
];

export interface DividendActualSeries {
  id: string;
  label: string;
  group: 'broker' | 'stock';
}

export const roundActual4 = (value: number) => Math.round(value * 10000) / 10000;
// 画面表示は万円を小数第2位まで（末尾の0は落とす。例: 119.6、7.19）。
// 入力値・内部計算・スプシの値は小数4桁のまま保持する。
export const formatActual = (value: number) => String(Math.round(value * 100) / 100);
// CSV出力など、保持している小数4桁をそのまま出す場合用。
export const formatActual4 = (value: number) => String(roundActual4(value));

// 配当実績の系列: 証券会社別（過去実績）＋銘柄別（今後の入力）。
export const buildDividendActualSeries = (
  dividendStocks: DividendStock[],
  customLabels?: Record<string, string>,
): DividendActualSeries[] => [
  ...DIVIDEND_ACTUAL_BROKERS.map((broker) => ({
    id: broker.id, label: customLabels?.[broker.id] || broker.label, group: 'broker' as const,
  })),
  ...dividendStocks.map((stock) => ({ id: stock.id, label: `${stock.ticker} ${stock.name}`, group: 'stock' as const })),
];

// 当月を末尾とする直近12か月（yearOffsetで前年へずらす）。
export const buildDividendActualMonths = (yearOffset = 0) => {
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
};

interface Props {
  months: { monthKey: string; label: string }[];
  series: DividendActualSeries[];
  dividendActuals: DividendActuals;
  isDark: boolean;
  showLegend?: boolean;
  tickFontSize?: number;
  angledLabels?: boolean;
}

// 配当実績の月額積み上げ棒グラフ（証券会社別＋銘柄別、未入力は0）。
export const DividendActualsStackedChart: React.FC<Props> = ({
  months, series, dividendActuals, isDark, showLegend = true, tickFontSize = 11, angledLabels = false,
}) => {
  const chartData = useMemo(() => months.map(({ monthKey, label }) => {
    const row: Record<string, string | number> = { label, monthKey };
    let total = 0;
    series.forEach((item) => {
      const value = Number(dividendActuals[item.id]?.[monthKey]) || 0;
      row[item.id] = roundActual4(value);
      total += value;
    });
    row.total = roundActual4(total);
    return row;
  }), [months, series, dividendActuals]);

  const border = isDark ? 'border-white/10' : 'border-black/10';
  const muted = isDark ? 'text-white/50' : 'text-[#1d1d1f]/50';

  return (
    <ResponsiveContainer width="100%" height="100%">
      <BarChart data={chartData}>
        <CartesianGrid strokeDasharray="3 3" opacity={0.25} />
        <XAxis dataKey="label" tick={{ fontSize: tickFontSize }} {...(angledLabels ? { interval: 0, angle: -35, textAnchor: 'end' as const, height: 44 } : {})} />
        <YAxis tick={{ fontSize: tickFontSize }} unit="万" width={44} />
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
        {showLegend && <Legend wrapperStyle={{ fontSize: 11 }} />}
        {series.map((item, index) => (
          <Bar
            key={item.id}
            dataKey={item.id}
            name={item.label}
            stackId="dividendActuals"
            fill={DIVIDEND_ACTUAL_SERIES_COLORS[index % DIVIDEND_ACTUAL_SERIES_COLORS.length]}
          />
        ))}
      </BarChart>
    </ResponsiveContainer>
  );
};
