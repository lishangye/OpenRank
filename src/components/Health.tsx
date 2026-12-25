import type { HealthInfo, RiskFlag, VerdictKey } from '../types';
import {
  CONFIDENCE_LABELS,
  DIMENSION_LABELS,
  DIMENSION_ORDER,
  DIMENSION_WEIGHTS,
  SEVERITY_LABELS,
  VERDICT_LABELS,
  formatGuardrailNotice,
  formatScore,
  hasLiveGuardrailDowngrade,
  notableRiskCount,
} from '../lib/health';

export function VerdictBadge({
  verdict,
  label,
  className = '',
}: {
  verdict: VerdictKey;
  label?: string;
  className?: string;
}) {
  return (
    <span className={`verdict-badge verdict-${verdict} ${className}`.trim()}>
      {label ?? verdict}
    </span>
  );
}

export function HealthBadge({
  health,
  large = false,
}: {
  health: HealthInfo;
  large?: boolean;
}) {
  const downgraded = hasLiveGuardrailDowngrade(health);
  return (
    <div
      className={`health-badge verdict-${health.verdict} ${large ? 'health-badge-large' : ''}`}
      title={formatGuardrailNotice(health) ?? undefined}
    >
      <span className="health-score">{health.score === null ? '—' : formatScore(health.score)}</span>
      <span className="health-badge-text">
        <span className="health-verdict">{health.verdictLabel}</span>
        <span className="health-sub">
          {downgraded && typeof health.historicalScore === 'number'
            ? `实时护栏降级 · 历史 ${formatScore(health.historicalScore)}`
            : `健康分 · 置信度${CONFIDENCE_LABELS[health.confidence]}`}
        </span>
      </span>
    </div>
  );
}

export function GuardrailCallout({
  health,
  compact = false,
}: {
  health: HealthInfo;
  compact?: boolean;
}) {
  const guardrail = health.liveGuardrail;
  if (!guardrail || !guardrail.downgraded) return null;
  const histVerdict = VERDICT_LABELS[guardrail.historicalVerdict] ?? guardrail.historicalVerdict;
  if (compact) {
    return (
      <p className="guardrail-inline" title={guardrail.reason_zh}>
        <strong>实时护栏降级：</strong>
        历史分 {formatScore(guardrail.historicalScore)}（{histVerdict}）→ {formatScore(health.score)}（{health.verdictLabel}）·{' '}
        {guardrail.reason_zh}
      </p>
    );
  }
  return (
    <div className="guardrail-callout" role="note">
      <div className="guardrail-callout-head">
        <strong>实时活跃护栏已生效（未隐藏 OpenDigger 历史分）</strong>
        <span className="guardrail-score-diff">
          历史 OpenDigger 校准分 {formatScore(guardrail.historicalScore)}（{histVerdict}）→ 最终健康分{' '}
          {formatScore(health.score)}（{health.verdictLabel}）
        </span>
      </div>
      <p>{guardrail.reason_zh}。</p>
    </div>
  );
}

const RADAR_SHORT_LABELS: Record<string, string> = {
  activity: '活跃',
  community: '社区',
  growth: '增长',
  sustainability: '可持续',
  influence: '影响',
};

export function DimensionMiniBars({ health }: { health: HealthInfo }) {
  return (
    <div className="mini-bars" aria-label="五维健康分">
      {DIMENSION_ORDER.map((key) => {
        const score = health.dimensions?.[key] ?? null;
        const width = score === null ? 0 : Math.max(2, Math.min(100, score));
        return (
          <div className="mini-bar-row" key={key} title={`${DIMENSION_LABELS[key]}：${score === null ? '数据不足' : formatScore(score)}`}>
            <span className="mini-bar-label">{RADAR_SHORT_LABELS[key]}</span>
            <span className="mini-bar-track">
              <span
                className={`mini-bar-fill ${score === null ? 'is-missing' : ''}`}
                style={{ width: `${width}%` }}
              />
            </span>
            <span className="mini-bar-value">{score === null ? '—' : Math.round(score)}</span>
          </div>
        );
      })}
    </div>
  );
}

export function DimensionBars({ health }: { health: HealthInfo }) {
  return (
    <div className="dimension-bars">
      {DIMENSION_ORDER.map((key) => {
        const score = health.dimensions?.[key] ?? null;
        const width = score === null ? 0 : Math.max(2, Math.min(100, score));
        return (
          <div className="dimension-row" key={key}>
            <div className="dimension-row-head">
              <span className="dimension-name">{DIMENSION_LABELS[key]}</span>
              <span className="dimension-weight">权重 {Math.round(DIMENSION_WEIGHTS[key] * 100)}%</span>
              <strong className="dimension-score">{score === null ? '数据不足' : formatScore(score)}</strong>
            </div>
            <div className="dimension-track" aria-hidden="true">
              <span
                className={`dimension-fill ${score === null ? 'is-missing' : ''}`}
                style={{ width: `${width}%` }}
              />
            </div>
          </div>
        );
      })}
    </div>
  );
}

export function RadarChart({ health }: { health: HealthInfo }) {
  const size = 240;
  const center = size / 2;
  const maxRadius = 82;
  const count = DIMENSION_ORDER.length;

  const angleFor = (index: number) => -Math.PI / 2 + (index * 2 * Math.PI) / count;
  const pointFor = (index: number, ratio: number) => {
    const angle = angleFor(index);
    return [center + Math.cos(angle) * maxRadius * ratio, center + Math.sin(angle) * maxRadius * ratio] as const;
  };
  const gridLevels = [0.25, 0.5, 0.75, 1];
  const values = DIMENSION_ORDER.map((key) => {
    const score = health.dimensions?.[key];
    return typeof score === 'number' && Number.isFinite(score) ? Math.max(0, Math.min(100, score)) : 0;
  });
  const valuePoints = values
    .map((value, index) => {
      const [x, y] = pointFor(index, value / 100);
      return `${x.toFixed(1)},${y.toFixed(1)}`;
    })
    .join(' ');

  return (
    <svg className="radar-svg" viewBox={`0 0 ${size} ${size}`} role="img" aria-label="五维健康雷达图">
      {gridLevels.map((level) => {
        const points = DIMENSION_ORDER.map((_, index) => {
          const [x, y] = pointFor(index, level);
          return `${x.toFixed(1)},${y.toFixed(1)}`;
        }).join(' ');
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
      {DIMENSION_ORDER.map((key, index) => {
        const [x, y] = pointFor(index, 1);
        return (
          <line
            key={key}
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
        fill="rgba(37, 99, 235, 0.18)"
        stroke="#2563eb"
        strokeWidth="2"
        strokeLinejoin="round"
      />
      {values.map((value, index) => {
        const [x, y] = pointFor(index, value / 100);
        return <circle key={DIMENSION_ORDER[index]} cx={x} cy={y} r="3.2" fill="#2563eb" />;
      })}
      {DIMENSION_ORDER.map((key, index) => {
        const [x, y] = pointFor(index, 1.24);
        const anchor = Math.abs(x - center) < 8 ? 'middle' : x > center ? 'start' : 'end';
        const score = health.dimensions?.[key];
        return (
          <text
            key={key}
            x={x}
            y={y}
            textAnchor={anchor}
            dominantBaseline="middle"
            className="radar-label"
          >
            {RADAR_SHORT_LABELS[key]}
            <tspan className="radar-label-score"> {score === null ? '—' : Math.round(score)}</tspan>
          </text>
        );
      })}
    </svg>
  );
}

export function RiskFlagsList({ flags }: { flags: RiskFlag[] }) {
  if (flags.length === 0) {
    return <p className="empty-note">未发现明显风险或预警信号。</p>;
  }
  return (
    <ul className="risk-list">
      {flags.map((flag) => (
        <li key={flag.id} className={`risk-item severity-${flag.severity}`}>
          <div className="risk-item-head">
            <span className={`severity-badge severity-${flag.severity}`}>
              {SEVERITY_LABELS[flag.severity]}
            </span>
            <strong>{flag.label_zh}</strong>
            <span className="risk-id">{flag.id}</span>
          </div>
          <p className="risk-evidence">{flag.evidence}</p>
        </li>
      ))}
    </ul>
  );
}

export function RiskCountBadge({ health }: { health: HealthInfo }) {
  const count = notableRiskCount(health);
  const hasRisk = health.flags.some((flag) => flag.severity === 'risk');
  if (count === 0) {
    return <span className="risk-count risk-count-clear">无明显风险</span>;
  }
  return (
    <span className={`risk-count ${hasRisk ? 'risk-count-high' : 'risk-count-warn'}`}>
      风险/预警 {count}
    </span>
  );
}
