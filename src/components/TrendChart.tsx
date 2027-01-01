import { formatCompact } from '../lib/format';
import {
  buildMonthDomain,
  splitContiguousMonths,
  toDatedMonthPoint,
  xForMonthIndex,
  type DatedMonthPoint,
} from '../lib/chartTimeline';
import { useI18n } from '../lib/i18n';

export interface TrendPoint {
  period: string;
  value: number | null;
}

interface TrendChartProps {
  title: string;
  color: string;
  points: TrendPoint[];
  formatValue: (value: number) => string;
}

const WIDTH = 560;
const HEIGHT = 190;
const PADDING = { top: 18, right: 20, bottom: 30, left: 58 };

export function TrendChart({ title, color, points, formatValue }: TrendChartProps) {
  const { t } = useI18n();
  const dated = points
    .map(toDatedMonthPoint)
    .filter((point): point is DatedMonthPoint => point !== null)
    .sort((a, b) => a.month - b.month);
  const domain = buildMonthDomain(dated.map((point) => point.period));
  const valid = dated.filter(
    (point): point is DatedMonthPoint & { value: number } =>
      point.value !== null && Number.isFinite(point.value),
  );
  if (!domain || valid.length === 0) return null;

  const values = valid.map((point) => point.value);
  const rawMin = Math.min(...values);
  const rawMax = Math.max(...values);
  const span = rawMax - rawMin;
  const pad = span === 0 ? Math.max(Math.abs(rawMax) * 0.1, 1) : span * 0.08;
  const min = rawMin - pad;
  const max = rawMax + pad;

  const plotWidth = WIDTH - PADDING.left - PADDING.right;
  const plotHeight = HEIGHT - PADDING.top - PADDING.bottom;
  const xOf = (month: number) => xForMonthIndex(month, domain, PADDING.left, plotWidth);
  const yOf = (value: number) =>
    PADDING.top + plotHeight - ((value - min) / (max - min)) * plotHeight;

  const coords = valid.map((point) => ({
    month: point.month,
    x: xOf(point.month),
    y: yOf(point.value),
  }));
  const runs = splitContiguousMonths(coords);
  const isolatedCoords = runs.flatMap((run) => (run.length === 1 ? run : []));
  const lastCoord = coords[coords.length - 1];
  const lastPoint = valid[valid.length - 1];
  const latestPeriod = lastPoint.period;
  const ticks = [max, (max + min) / 2, min];
  const { firstPeriod, lastPeriod } = domain;

  return (
    <div className="chart-card">
      <div className="chart-head">
        <h3>{title}</h3>
        <span className="chart-latest" style={{ color }}>
          {formatValue(lastPoint.value)}
          {latestPeriod ? <span className="chart-period"> · {latestPeriod}</span> : null}
        </span>
      </div>
      <svg
        className="trend-svg"
        viewBox={`0 0 ${WIDTH} ${HEIGHT}`}
        role="img"
        aria-label={t('trend.chart.aria', { title, firstPeriod, lastPeriod })}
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
        {runs.map((run, index) => (
          <polyline
            key={`run-${index}`}
            points={run.map((point) => `${point.x.toFixed(1)},${point.y.toFixed(1)}`).join(' ')}
            fill="none"
            stroke={color}
            strokeWidth="2.5"
            strokeLinejoin="round"
            strokeLinecap="round"
          />
        ))}
        {coords.length <= 24 ? (
          coords.map((point) => (
            <circle key={point.month} cx={point.x} cy={point.y} r="2.4" fill={color} />
          ))
        ) : (
          <>
            {isolatedCoords
              .filter((point) => point.month !== lastCoord.month)
              .map((point) => (
                <circle
                  key={`isolated-${point.month}`}
                  cx={point.x}
                  cy={point.y}
                  r="2.4"
                  fill={color}
                />
              ))}
            <circle cx={lastCoord.x} cy={lastCoord.y} r="4" fill={color} />
          </>
        )}
        <text x={PADDING.left} y={HEIGHT - 8} className="chart-axis-label">
          {firstPeriod}
        </text>
        {lastPeriod !== firstPeriod ? (
          <text
            x={WIDTH - PADDING.right}
            y={HEIGHT - 8}
            textAnchor="end"
            className="chart-axis-label"
          >
            {lastPeriod}
          </text>
        ) : null}
      </svg>
    </div>
  );
}
