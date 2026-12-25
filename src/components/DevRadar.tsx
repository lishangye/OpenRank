import type { DevDimension } from '../lib/devProfile';
import { useI18n } from '../lib/i18n';

export function DevRadar({ dimensions }: { dimensions: DevDimension[] }) {
  const { lang } = useI18n();
  const size = 280;
  const center = size / 2;
  const maxRadius = 88;
  const count = Math.max(1, dimensions.length);
  const angleFor = (index: number) => -Math.PI / 2 + (index * 2 * Math.PI) / count;
  const pointFor = (index: number, ratio: number) => {
    const angle = angleFor(index);
    return [
      center + Math.cos(angle) * maxRadius * ratio,
      center + Math.sin(angle) * maxRadius * ratio,
    ] as const;
  };
  const gridLevels = [0.25, 0.5, 0.75, 1];
  const values = dimensions.map((dimension) =>
    Number.isFinite(dimension.score) ? Math.max(0, Math.min(100, dimension.score)) : 0,
  );
  const valuePoints = values
    .map((value, index) => {
      const [x, y] = pointFor(index, value / 100);
      return `${x.toFixed(1)},${y.toFixed(1)}`;
    })
    .join(' ');

  return (
    <svg className="radar-svg dev-radar-svg" viewBox={`0 0 ${size} ${size}`} role="img" aria-label={lang === 'en' ? 'Six-dimension developer radar chart' : '开发者六维画像雷达图'}>
      {gridLevels.map((level) => {
        const points = dimensions
          .map((_, index) => {
            const [x, y] = pointFor(index, level);
            return `${x.toFixed(1)},${y.toFixed(1)}`;
          })
          .join(' ');
        return (
          <polygon
            key={level}
            points={points}
            fill={level === 1 ? 'var(--surface-soft)' : 'none'}
            stroke="var(--border)"
            strokeWidth="1"
          />
        );
      })}
      {dimensions.map((dimension, index) => {
        const [x, y] = pointFor(index, 1);
        return (
          <line
            key={dimension.key}
            x1={center}
            y1={center}
            x2={x}
            y2={y}
            stroke="var(--border)"
            strokeWidth="1"
          />
        );
      })}
      <polygon
        points={valuePoints}
        fill="rgba(13, 148, 136, 0.18)"
        stroke="#0d9488"
        strokeWidth="2"
        strokeLinejoin="round"
      />
      {values.map((value, index) => {
        const [x, y] = pointFor(index, value / 100);
        return <circle key={dimensions[index].key} cx={x} cy={y} r="3.2" fill="#0d9488" />;
      })}
      {dimensions.map((dimension, index) => {
        const [x, y] = pointFor(index, 1.34);
        const anchor = Math.abs(x - center) < 10 ? 'middle' : x > center ? 'start' : 'end';
        return (
          <text
            key={dimension.key}
            x={x}
            y={y}
            textAnchor={anchor}
            dominantBaseline="middle"
            className="radar-label"
          >
            {lang === 'en' ? dimension.shortLabelEn : dimension.shortLabel}
            <tspan className="radar-label-score"> {Math.round(values[index])}</tspan>
          </text>
        );
      })}
    </svg>
  );
}
