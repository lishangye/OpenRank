import { formatCompact } from '../lib/format';
import {
  buildMonthDomain,
  parseMonthIndex,
  splitContiguousMonths,
  toDatedMonthPoint,
  xForMonthIndex,
  type DatedMonthPoint,
} from '../lib/chartTimeline';
import { buildForecastLagNotice } from '../lib/health';
import { useI18n } from '../lib/i18n';
import type { ForecastInfo, LiveActivity } from '../types';
import type { TrendPoint } from './TrendChart';

interface ForecastChartProps {
  historical: TrendPoint[];
  forecast: ForecastInfo;
  formatValue: (value: number) => string;
  color?: string;
  liveFetchedAt?: string | null;
  latestPeriod?: string | null;
  liveActivity?: LiveActivity | null;
}

const WIDTH = 720;
const HEIGHT = 230;
const PADDING = { top: 20, right: 24, bottom: 34, left: 62 };

export function ForecastChart({
  historical,
  forecast,
  formatValue,
  color = '#2563eb',
  liveFetchedAt = null,
  latestPeriod = null,
  liveActivity = null,
}: ForecastChartProps) {
  const { lang, t } = useI18n();
  const lagNotice = buildForecastLagNotice(forecast, {
    liveFetchedAt,
    latestPeriod,
    liveActivity,
  });
  const datedHistory = historical
    .map(toDatedMonthPoint)
    .filter((point): point is DatedMonthPoint => point !== null)
    .sort((a, b) => a.month - b.month);
  const history = datedHistory.filter(
    (point): point is DatedMonthPoint & { value: number } =>
      point.value !== null && Number.isFinite(point.value),
  );
  const future: Array<{ month: string; openrank: number; monthIndex: number }> = [];
  for (const point of forecast.points) {
    const monthIndex = parseMonthIndex(point.month);
    if (monthIndex === null || !Number.isFinite(point.openrank) || point.openrank < 0) continue;
    future.push({ month: point.month, openrank: point.openrank, monthIndex });
  }
  if (history.length === 0 || future.length === 0) return null;

  const domain = buildMonthDomain([
    ...datedHistory.map((point) => point.period),
    ...future.map((point) => point.month),
  ]);
  if (!domain) return null;

  const horizon = future.length;
  const bandPct = forecast.bandPct > 0 ? forecast.bandPct : 10;
  const bandPoints = future.map((point, index) => {
    const factor = Math.sqrt((index + 1) / Math.max(1, horizon));
    const width = (bandPct / 100) * factor;
    return {
      month: point.month,
      monthIndex: point.monthIndex,
      value: point.openrank,
      low: Math.max(0, point.openrank * (1 - width)),
      high: point.openrank * (1 + width),
    };
  });

  const values: number[] = [
    ...history.map((point) => point.value),
    ...bandPoints.flatMap((point) => [point.low, point.high, point.value]),
  ];
  const rawMin = Math.min(...values);
  const rawMax = Math.max(...values);
  const span = rawMax - rawMin;
  const pad = span === 0 ? Math.max(Math.abs(rawMax) * 0.1, 1) : span * 0.08;
  const min = Math.max(0, rawMin - pad);
  const max = rawMax + pad;

  const plotWidth = WIDTH - PADDING.left - PADDING.right;
  const plotHeight = HEIGHT - PADDING.top - PADDING.bottom;
  const xOfMonth = (month: number) => xForMonthIndex(month, domain, PADDING.left, plotWidth);
  const yOf = (value: number) =>
    PADDING.top + plotHeight - ((value - min) / (max - min || 1)) * plotHeight;

  const historyCoords = history.map((point) => ({
    month: point.month,
    x: xOfMonth(point.month),
    y: yOf(point.value),
  }));
  const historyRuns = splitContiguousMonths(historyCoords);
  const forecastCoords = bandPoints.map((point) => ({
    month: point.monthIndex,
    x: xOfMonth(point.monthIndex),
    y: yOf(point.value),
  }));
  const lastHistory = history[history.length - 1];
  const lastHistoryCoord = historyCoords[historyCoords.length - 1];
  const forecastLine = [
    { x: lastHistoryCoord.x, y: lastHistoryCoord.y },
    ...forecastCoords,
  ];
  const upper = [
    { x: lastHistoryCoord.x, y: lastHistoryCoord.y },
    ...bandPoints.map((point) => ({ x: xOfMonth(point.monthIndex), y: yOf(point.high) })),
  ];
  const lower = [
    ...bandPoints
      .slice()
      .reverse()
      .map((point) => ({ x: xOfMonth(point.monthIndex), y: yOf(point.low) })),
    { x: lastHistoryCoord.x, y: lastHistoryCoord.y },
  ];
  const bandPolygon = [...upper, ...lower]
    .map((point) => `${point.x.toFixed(1)},${point.y.toFixed(1)}`)
    .join(' ');
  const forecastPolyline = forecastLine
    .map((point) => `${point.x.toFixed(1)},${point.y.toFixed(1)}`)
    .join(' ');

  const ticks = [max, (max + min) / 2, min];
  const finalPoint = future[future.length - 1];
  const firstPeriod = domain.firstPeriod;
  const axisLastPeriod = domain.lastPeriod;
  const lastPeriod = finalPoint.month;

  return (
    <div className="chart-card forecast-chart-card">
      <div className="chart-head">
        <h3>{t('forecast.chart.title')}</h3>
        <span className="chart-latest" style={{ color }}>
          {t('forecast.chart.forecast', { value: formatValue(finalPoint.openrank) })}
          <span className="chart-period"> · {lastPeriod}</span>
        </span>
      </div>
      <div className="forecast-legend" aria-hidden="true">
        <span><i className="legend-solid" />{t('forecast.chart.historyLegend', { period: lastHistory.period })}</span>
        <span><i className="legend-dashed" />{t('forecast.chart.forecastLegend', { months: forecast.horizonMonths, period: forecast.sourcePeriod })}</span>
        <span><i className="legend-band" />{t('forecast.chart.bandLegend', { band: bandPct })}</span>
      </div>
      {lagNotice ? (
        <div className="forecast-lag-callout" role="note">
          {lang === 'en' ? lagNotice.messageEn : lagNotice.messageZh}
        </div>
      ) : null}
      <svg
        className="trend-svg"
        viewBox={`0 0 ${WIDTH} ${HEIGHT}`}
        role="img"
        aria-label={t('forecast.chart.aria', { historyPeriod: lastHistory.period, lastPeriod })}
      >
        {ticks.map((tick, index) => {
          const y = yOf(tick);
          return (
            <g key={index}>
              <line
                x1={PADDING.left}
                x2={WIDTH - PADDING.right}
                y1={y}
                y2={y}
                className="chart-grid"
              />
              <text x={PADDING.left - 8} y={y + 4} textAnchor="end" className="chart-axis-label">
                {formatCompact(tick)}
              </text>
            </g>
          );
        })}
        <line
          x1={lastHistoryCoord.x}
          x2={lastHistoryCoord.x}
          y1={PADDING.top}
          y2={HEIGHT - PADDING.bottom}
          className="forecast-divider"
        />
        <polygon points={bandPolygon} className="forecast-band" />
        {historyRuns.map((run, index) => (
          <polyline
            key={`history-${index}`}
            points={run.map((point) => `${point.x.toFixed(1)},${point.y.toFixed(1)}`).join(' ')}
            fill="none"
            stroke={color}
            strokeWidth="2.5"
            strokeLinejoin="round"
            strokeLinecap="round"
          />
        ))}
        <polyline
          points={forecastPolyline}
          fill="none"
          stroke="#7c3aed"
          strokeWidth="2.4"
          strokeDasharray="6 5"
          strokeLinejoin="round"
          strokeLinecap="round"
        />
        {historyCoords.map((point, index) => (
          <circle key={`h-${index}`} cx={point.x} cy={point.y} r="2.3" fill={color} />
        ))}
        {forecastCoords.map((point, index) => (
          <circle
            key={`f-${index}`}
            cx={point.x}
            cy={point.y}
            r="2.6"
            fill="#fff"
            stroke="#7c3aed"
            strokeWidth="1.8"
          />
        ))}
        <text x={PADDING.left} y={HEIGHT - 8} className="chart-axis-label">
          {firstPeriod}
        </text>
        {axisLastPeriod !== firstPeriod ? (
          <text
            x={WIDTH - PADDING.right}
            y={HEIGHT - 8}
            textAnchor="end"
            className="chart-axis-label"
          >
            {axisLastPeriod}
          </text>
        ) : null}
        <text
          x={lastHistoryCoord.x - 4}
          y={PADDING.top - 5}
          textAnchor="end"
          className="chart-axis-label forecast-marker"
        >
          {t('forecast.chart.historyUntil', { period: lastHistory.period })}
        </text>
      </svg>
    </div>
  );
}
