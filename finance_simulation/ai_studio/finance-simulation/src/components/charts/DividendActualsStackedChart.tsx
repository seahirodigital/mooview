import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Bar, BarChart, CartesianGrid, LabelList, Legend, ResponsiveContainer, Tooltip, XAxis, YAxis,
  usePlotArea, useXAxisScale, useYAxisScale,
} from 'recharts';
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

const monthLabel = (key: number, isFirst: boolean) => {
  const year = Math.floor(key / 12);
  const month = (key % 12) + 1;
  return {
    monthKey: `${year}-${String(month).padStart(2, '0')}`,
    label: month === 1 || isFirst ? `${year}/${month}` : `${month}月`,
  };
};

// 当月を末尾とする直近12か月（yearOffsetで前年へずらす）。
export const buildDividendActualMonths = (yearOffset = 0) => {
  const now = new Date();
  const endKey = now.getFullYear() * 12 + now.getMonth() + yearOffset * 12;
  return Array.from({ length: 12 }, (_, index) => monthLabel(endKey - 11 + index, index === 0));
};

// 横スクロール用: 入力済みの最古月（無ければ11か月前）から、
// 今後12か月先（将来の入力があればその月）までを辿れる全期間。
export const buildDividendActualMonthRange = (
  dividendActuals: DividendActuals,
  manualTotals?: Record<string, number>,
) => {
  const now = new Date();
  const currentKey = now.getFullYear() * 12 + now.getMonth();
  let startKey = currentKey - 11;
  let endKey = currentKey + 12;
  const consider = (monthKey: string) => {
    const match = /^(\d{4})-(\d{2})$/.exec(monthKey);
    if (!match) return;
    const key = Number(match[1]) * 12 + Number(match[2]) - 1;
    if (key < startKey) startKey = key;
    if (key > endKey) endKey = key;
  };
  Object.values(dividendActuals).forEach((byMonth) => Object.keys(byMonth || {}).forEach(consider));
  Object.keys(manualTotals || {}).forEach(consider);
  const months = Array.from({ length: endKey - startKey + 1 }, (_, index) => monthLabel(startKey + index, index === 0));
  const currentMonthKey = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`;
  return { months, currentMonthKey };
};

interface Props {
  months: { monthKey: string; label: string }[];
  series: DividendActualSeries[];
  dividendActuals: DividendActuals;
  isDark: boolean;
  showLegend?: boolean;
  tickFontSize?: number;
  angledLabels?: boolean;
  // 横スクロール／横スワイプで月を移動する（トップの4つ目用）。
  scrollable?: boolean;
  // 初期表示で右端に来る月（当月）。直近12か月が見える位置へ寄せる。
  initialEndMonthKey?: string;
  // 月次合計の手入力（スプシ編集）。あれば合計表示に優先する。
  manualTotals?: Record<string, number>;
  // 予測配当（月キー→万円）。薄い灰色の棒を実績の後ろに表示する。
  forecastByMonth?: Record<string, number>;
  // 予測棒を出さない月（当月）。
  forecastExcludeMonthKey?: string;
}

type ChartRow = Record<string, string | number>;

// 予測配当の薄い灰色の縦棒。実績の積み上げ棒の後ろに、少し太く描く。
const ForecastBars: React.FC<{ data: ChartRow[]; isDark: boolean }> = ({ data, isDark }) => {
  const xScale = useXAxisScale();
  const yScale = useYAxisScale();
  const plotArea = usePlotArea();
  if (!xScale || !yScale || !plotArea) return null;
  const zeroY = yScale(0);
  if (zeroY === undefined) return null;
  // 隣り合う月の中心間隔から棒幅を決める。
  const centers = data.map((row) => xScale(row.label, { position: 'middle' }));
  const spacing = centers.length > 1 && centers[0] !== undefined && centers[1] !== undefined
    ? Math.abs(centers[1] - centers[0])
    : 24;
  const barWidth = Math.max(6, spacing * 0.82);
  return (
    <g aria-hidden="true">
      {data.map((row, index) => {
        const forecast = Number(row.forecast) || 0;
        const center = centers[index];
        if (forecast <= 0 || center === undefined) return null;
        const topY = yScale(forecast);
        if (topY === undefined) return null;
        return (
          <rect
            key={String(row.monthKey)}
            x={center - barWidth / 2}
            y={topY}
            width={barWidth}
            height={Math.max(0, zeroY - topY)}
            fill={isDark ? 'rgba(235,235,245,0.28)' : 'rgba(60,60,67,0.22)'}
          />
        );
      })}
    </g>
  );
};

// 配当実績の月額積み上げ棒グラフ（証券会社別＋銘柄別、未入力は0）。
export const DividendActualsStackedChart: React.FC<Props> = ({
  months, series, dividendActuals, isDark, showLegend = true, tickFontSize = 11, angledLabels = false,
  scrollable = false, initialEndMonthKey, manualTotals, forecastByMonth, forecastExcludeMonthKey,
}) => {
  const chartData = useMemo<ChartRow[]>(() => months.map(({ monthKey, label }) => {
    const row: ChartRow = { label, monthKey };
    const [year, month] = monthKey.split('-');
    row.fullLabel = `${year}年${Number(month)}月`;
    let total = 0;
    series.forEach((item) => {
      const value = Number(dividendActuals[item.id]?.[monthKey]) || 0;
      row[item.id] = roundActual4(value);
      total += value;
    });
    const manualTotal = manualTotals?.[monthKey];
    row.total = roundActual4(manualTotal !== undefined ? manualTotal : total);
    // 当月は予測の灰色棒を出さない。
    row.forecast = monthKey === forecastExcludeMonthKey
      ? 0
      : roundActual4(Number(forecastByMonth?.[monthKey]) || 0);
    row.forecastRaw = roundActual4(Number(forecastByMonth?.[monthKey]) || 0);
    return row;
  }), [months, series, dividendActuals, manualTotals, forecastByMonth, forecastExcludeMonthKey]);

  const hasForecast = Boolean(forecastByMonth);
  // Y軸の上限は実績・予測の大きい方に合わせる（実績が予測を超えたら実績が上に出る）。
  const yMax = useMemo(() => {
    const max = chartData.reduce((acc, row) => Math.max(acc, Number(row.total) || 0, Number(row.forecast) || 0), 0);
    return max > 0 ? Math.ceil(max * 1.18) : undefined;
  }, [chartData]);

  const border = isDark ? 'border-white/10' : 'border-black/10';
  const muted = isDark ? 'text-white/50' : 'text-[#1d1d1f]/50';

  // axisOnly: 横スクロール時に左へ固定するY軸だけの描画。hideYAxis: スクロール側（軸は固定側に出す）。
  const renderChart = (options?: { axisOnly?: boolean; hideYAxis?: boolean }) => (
    <BarChart data={chartData} margin={{ top: 14, right: options?.axisOnly ? 0 : 4, bottom: 0, left: 0 }}>
      {!options?.axisOnly && <CartesianGrid strokeDasharray="3 3" opacity={0.25} />}
      <XAxis
        dataKey="label"
        tick={options?.axisOnly ? false : { fontSize: tickFontSize }}
        axisLine={!options?.axisOnly}
        tickLine={!options?.axisOnly}
        {...(angledLabels ? { interval: 0, angle: -35, textAnchor: 'end' as const, height: 44 } : {})}
      />
      <YAxis hide={options?.hideYAxis} tick={{ fontSize: tickFontSize }} unit="万" width={44} domain={[0, yMax ?? 'auto']} />
      {!options?.axisOnly && <Tooltip
        content={({ active, payload }: any) => {
          if (!active || !payload?.length) return null;
          const rows = payload.filter((entry: any) => Number(entry.value) > 0);
          const row = payload[0]?.payload || {};
          const total = Number(row.total) || 0;
          const forecast = Number(row.forecastRaw) || 0;
          return (
            <div className={`border ${border} px-3 py-2 text-xs ${isDark ? 'bg-[#1c1c1e]' : 'bg-white'}`}>
              <div className="font-semibold mb-1">{row.fullLabel || row.label} 配当実績</div>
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
                <span>実績合計</span>
                <span>{formatActual(total)}万円</span>
              </div>
              {hasForecast && (
                <div className={`flex items-center justify-between gap-4 ${muted}`}>
                  <span>
                    <span className="inline-block w-2 h-2 mr-1" style={{ backgroundColor: isDark ? 'rgba(235,235,245,0.45)' : 'rgba(60,60,67,0.35)' }} />
                    予測
                  </span>
                  <span>{formatActual(forecast)}万円</span>
                </div>
              )}
            </div>
          );
        }}
      />}
      {showLegend && !options?.axisOnly && <Legend wrapperStyle={{ fontSize: 11 }} />}
      {hasForecast && !options?.axisOnly && <ForecastBars data={chartData} isDark={isDark} />}
      {series.map((item, index) => (
        <Bar
          key={item.id}
          dataKey={item.id}
          name={item.label}
          stackId="dividendActuals"
          fill={options?.axisOnly ? 'transparent' : DIVIDEND_ACTUAL_SERIES_COLORS[index % DIVIDEND_ACTUAL_SERIES_COLORS.length]}
        >
          {scrollable && !options?.axisOnly && index === series.length - 1 && (
            <LabelList
              dataKey="total"
              position="top"
              content={(props: any) => {
                const value = Number(props.value) || 0;
                if (value <= 0 || props.x === undefined || props.y === undefined) return null;
                return (
                  <text
                    x={Number(props.x) + Number(props.width || 0) / 2}
                    y={Number(props.y) - 3}
                    textAnchor="middle"
                    fontSize={8}
                    fill={isDark ? 'rgba(245,245,247,0.75)' : 'rgba(29,29,31,0.75)'}
                  >
                    {formatActual(value)}
                  </text>
                );
              }}
            />
          )}
        </Bar>
      ))}
    </BarChart>
  );

  const forecastLegend = hasForecast && !showLegend ? (
    <div className={`flex items-center gap-3 text-[10px] ${muted}`}>
      <span className="inline-flex items-center gap-1">
        <span className="inline-block h-2 w-3" style={{ backgroundColor: isDark ? 'rgba(235,235,245,0.35)' : 'rgba(60,60,67,0.28)' }} />
        予測
      </span>
      <span className="inline-flex items-center gap-1">
        <span className="inline-block h-2 w-3" style={{ backgroundColor: DIVIDEND_ACTUAL_SERIES_COLORS[0] }} />
        実績
      </span>
      <span>横スクロールで月移動</span>
    </div>
  ) : null;

  if (!scrollable) {
    return (
      <div className="flex h-full flex-col">
        {forecastLegend}
        <div className="min-h-0 flex-1">
          <ResponsiveContainer width="100%" height="100%">
            {renderChart()}
          </ResponsiveContainer>
        </div>
      </div>
    );
  }

  return (
    <ScrollableDividendChart
      months={months}
      initialEndMonthKey={initialEndMonthKey}
      legend={forecastLegend}
      renderChart={renderChart}
    />
  );
};

// 横スクロール／横スワイプで月を移動するラッパー。
// 初期表示は直近12か月（initialEndMonthKeyが右端）。月幅は表示幅の1/12。
const ScrollableDividendChart: React.FC<{
  months: { monthKey: string; label: string }[];
  initialEndMonthKey?: string;
  legend: React.ReactNode;
  renderChart: (options?: { axisOnly?: boolean; hideYAxis?: boolean }) => React.ReactElement;
}> = ({ months, initialEndMonthKey, legend, renderChart }) => {
  const scrollRef = useRef<HTMLDivElement>(null);
  const [containerWidth, setContainerWidth] = useState(0);
  const initializedForRef = useRef<string>('');

  useEffect(() => {
    const element = scrollRef.current;
    if (!element) return undefined;
    const update = () => setContainerWidth(element.clientWidth);
    update();
    const observer = new ResizeObserver(update);
    observer.observe(element);
    return () => observer.disconnect();
  }, []);

  const monthWidth = containerWidth > 0 ? containerWidth / 12 : 28;
  const chartWidth = Math.max(containerWidth, Math.round(monthWidth * months.length));

  // 初期位置: 当月が右端に来る直近12か月。データ更新では動かさない。
  useEffect(() => {
    const element = scrollRef.current;
    if (!element || containerWidth === 0) return;
    const signature = `${initialEndMonthKey || ''}:${months[0]?.monthKey || ''}`;
    if (initializedForRef.current === signature) return;
    initializedForRef.current = signature;
    const endIndex = initialEndMonthKey
      ? months.findIndex((month) => month.monthKey === initialEndMonthKey)
      : months.length - 1;
    const startIndex = Math.max(0, (endIndex === -1 ? months.length - 1 : endIndex) - 11);
    element.scrollLeft = Math.round(monthWidth * startIndex);
  }, [containerWidth, initialEndMonthKey, months, monthWidth]);

  // PC: ホイール（縦回転も横移動に変換）とドラッグで月を移動する。
  useEffect(() => {
    const element = scrollRef.current;
    if (!element) return undefined;
    const onWheel = (event: WheelEvent) => {
      const delta = Math.abs(event.deltaX) > Math.abs(event.deltaY) ? event.deltaX : event.deltaY;
      if (delta === 0) return;
      const maxScroll = element.scrollWidth - element.clientWidth;
      const next = Math.min(maxScroll, Math.max(0, element.scrollLeft + delta));
      if (next === element.scrollLeft) return;
      event.preventDefault();
      element.scrollLeft = next;
    };
    element.addEventListener('wheel', onWheel, { passive: false });
    return () => element.removeEventListener('wheel', onWheel);
  }, []);

  const dragRef = useRef<{ pointerId: number; startX: number; startScroll: number } | null>(null);
  const onPointerDown = (event: React.PointerEvent<HTMLDivElement>) => {
    if (event.pointerType !== 'mouse') return;
    dragRef.current = { pointerId: event.pointerId, startX: event.clientX, startScroll: event.currentTarget.scrollLeft };
  };
  const onPointerMove = (event: React.PointerEvent<HTMLDivElement>) => {
    const drag = dragRef.current;
    if (!drag || drag.pointerId !== event.pointerId) return;
    event.currentTarget.scrollLeft = drag.startScroll - (event.clientX - drag.startX);
  };
  const endDrag = () => { dragRef.current = null; };

  return (
    <div className="flex h-full flex-col">
      {legend}
      <div className="flex min-h-0 flex-1">
        {/* Y軸は左に固定し、月だけが横に流れる */}
        <div className="h-full w-[44px] shrink-0" aria-hidden="true">
          <ResponsiveContainer width={44} height="100%">
            {renderChart({ axisOnly: true })}
          </ResponsiveContainer>
        </div>
      <div
        ref={scrollRef}
        className="min-h-0 min-w-0 flex-1 cursor-grab overflow-x-auto overflow-y-hidden active:cursor-grabbing"
        style={{
          // グラフ上の横スワイプは月移動に使い、円グラフ並びのカード送りへ連鎖させない。
          overscrollBehaviorX: 'contain',
          touchAction: 'pan-x pan-y',
          scrollSnapType: 'x proximity',
          scrollbarWidth: 'thin',
        }}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={endDrag}
        onPointerCancel={endDrag}
        onPointerLeave={endDrag}
        aria-label="配当実績グラフ（横スクロールで月を移動）"
      >
        <div className="relative h-full" style={{ width: chartWidth }}>
          {/* 月単位で止まりやすくするスナップ位置（表示には出ない） */}
          <div className="pointer-events-none absolute inset-0 flex" aria-hidden="true">
            {months.map((month) => (
              <div key={month.monthKey} style={{ width: monthWidth, scrollSnapAlign: 'start' }} className="h-full shrink-0" />
            ))}
          </div>
          <ResponsiveContainer width={chartWidth} height="100%">
            {renderChart({ hideYAxis: true })}
          </ResponsiveContainer>
        </div>
      </div>
      </div>
    </div>
  );
};
