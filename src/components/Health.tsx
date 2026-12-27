import type { HealthInfo, LiveGuardrail, RiskFlag, VerdictKey } from '../types';
import {
  DIMENSION_ORDER,
  DIMENSION_WEIGHTS,
  containsHan,
  formatGuardrailNotice,
  formatScore,
  hasLiveGuardrailDowngrade,
  localizedFlagEvidence,
  localizedFlagLabel,
  notableRiskCount,
} from '../lib/health';
import { useI18n } from '../lib/i18n';


function guardrailFallbackReasonEn(rule: string, capScore: number): string {
  switch (rule) {
    case 'archived':
      return `Live GitHub metadata reports repository is archived (archived=true); capped at caution (<=${capScore})`;
    case 'disabled':
      return `Live GitHub metadata reports repository is disabled (disabled=true); capped at caution (<=${capScore})`;
    case 'inactive-365d':
      return `No GitHub push for 365+ days; capped at caution (<=${capScore})`;
    case 'stale-180d':
      return `No GitHub push for 180+ days; capped at fair (<=${capScore})`;
    default:
      return `Live GitHub activity guardrail applied; capped at ${capScore}`;
  }
}

function englishGuardrailReason(guardrail: LiveGuardrail): string {
  const reason = guardrail.reason_en;
  if (reason && reason.trim() && !containsHan(reason)) return reason;
  return guardrailFallbackReasonEn(guardrail.rule, guardrail.capScore);
}

export function VerdictBadge({
  verdict,
  label,
  className = '',
}: {
  verdict: VerdictKey;
  label?: string;
  className?: string;
}) {
  const { lang, t } = useI18n();
  const localizedFallback = t(`verdict.${verdict}`);
  const resolvedLabel =
    lang === 'en'
      ? label && !containsHan(label)
        ? label
        : localizedFallback
      : label ?? localizedFallback;
  return (
    <span className={`verdict-badge verdict-${verdict} ${className}`.trim()}>
      {resolvedLabel}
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
  const { lang, t } = useI18n();
  const downgraded = hasLiveGuardrailDowngrade(health);
  const noticeHealth =
    lang === 'en' && health.liveGuardrail
      ? {
          ...health,
          liveGuardrail: {
            ...health.liveGuardrail,
            reason_en: englishGuardrailReason(health.liveGuardrail),
          },
        }
      : health;
  return (
    <div
      className={`health-badge verdict-${health.verdict} ${large ? 'health-badge-large' : ''}`}
      title={formatGuardrailNotice(noticeHealth, lang) ?? undefined}
    >
      <span className="health-score">{health.score === null ? '—' : formatScore(health.score)}</span>
      <span className="health-badge-text">
        <span className="health-verdict">
          {lang === 'en' ? t(`verdict.${health.verdict}`) : health.verdictLabel}
        </span>
        <span className="health-sub">
          {downgraded && typeof health.historicalScore === 'number'
            ? t('health.guardrailDowngraded', { score: formatScore(health.historicalScore) })
            : t('health.healthScoreConfidence', { confidence: t(`confidence.${health.confidence}`) })}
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
  const { lang, t } = useI18n();
  const guardrail = health.liveGuardrail;
  if (!guardrail || !guardrail.downgraded) return null;
  const verdictLabels = {
    excellent: t('verdict.excellent'),
    good: t('verdict.good'),
    fair: t('verdict.fair'),
    caution: t('verdict.caution'),
    insufficient: t('verdict.insufficient'),
  };
  const histVerdict =
    verdictLabels[guardrail.historicalVerdict] ?? guardrail.historicalVerdict;
  const reason = lang === 'en' ? englishGuardrailReason(guardrail) : guardrail.reason_zh;
  const finalVerdict =
    lang === 'en' ? t(`verdict.${health.verdict}`) : health.verdictLabel;
  if (compact) {
    return (
      <p className="guardrail-inline" title={reason}>
        <strong>{t('health.guardrailCompactTitle')}</strong>
        {t('health.guardrailCompactBody', {
          hist: formatScore(guardrail.historicalScore),
          histVerdict,
          score: formatScore(health.score),
          verdict: finalVerdict,
          reason,
        })}
      </p>
    );
  }
  return (
    <div className="guardrail-callout" role="note">
      <div className="guardrail-callout-head">
        <strong>{t('health.guardrailEffective')}</strong>
        <span className="guardrail-score-diff">
          {t('health.guardrailHist', {
            hist: formatScore(guardrail.historicalScore),
            histVerdict,
            score: formatScore(health.score),
            verdict: finalVerdict,
          })}
        </span>
      </div>
      <p>{lang === 'en' ? reason.replace(/[。]+$/, '') + '.' : `${reason}。`}</p>
    </div>
  );
}

export function DimensionMiniBars({ health }: { health: HealthInfo }) {
  const { t } = useI18n();
  return (
    <div className="mini-bars" aria-label={t('health.miniBarsAria')}>
      {DIMENSION_ORDER.map((key) => {
        const score = health.dimensions?.[key] ?? null;
        const width = score === null ? 0 : Math.max(2, Math.min(100, score));
        const label = t(`dimension.${key}`);
        return (
          <div
            className="mini-bar-row"
            key={key}
            title={t('health.dimensionTitle', {
              label,
              value: score === null ? t('health.dataInsufficient') : formatScore(score),
            })}
          >
            <span className="mini-bar-label">{t(`dimension.short.${key}`)}</span>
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
  const { t } = useI18n();
  return (
    <div className="dimension-bars">
      {DIMENSION_ORDER.map((key) => {
        const score = health.dimensions?.[key] ?? null;
        const width = score === null ? 0 : Math.max(2, Math.min(100, score));
        return (
          <div className="dimension-row" key={key}>
            <div className="dimension-row-head">
              <span className="dimension-name">{t(`dimension.${key}`)}</span>
              <span className="dimension-weight">
                {t('health.weight', { weight: Math.round(DIMENSION_WEIGHTS[key] * 100) })}
              </span>
              <strong className="dimension-score">
                {score === null ? t('health.dataInsufficient') : formatScore(score)}
              </strong>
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
  const { t } = useI18n();
  const size = 240;
  const center = size / 2;
  const maxRadius = 82;
  const count = DIMENSION_ORDER.length;

  const angleFor = (index: number) => -Math.PI / 2 + (index * 2 * Math.PI) / count;
  const pointFor = (index: number, ratio: number) => {
    const angle = angleFor(index);
    return [
      center + Math.cos(angle) * maxRadius * ratio,
      center + Math.sin(angle) * maxRadius * ratio,
    ] as const;
  };
  const gridLevels = [0.25, 0.5, 0.75, 1];
  const values = DIMENSION_ORDER.map((key) => {
    const score = health.dimensions?.[key];
    return typeof score === 'number' && Number.isFinite(score)
      ? Math.max(0, Math.min(100, score))
      : 0;
  });
  const valuePoints = values
    .map((value, index) => {
      const [x, y] = pointFor(index, value / 100);
      return `${x.toFixed(1)},${y.toFixed(1)}`;
    })
    .join(' ');

  return (
    <svg
      className="radar-svg"
      viewBox={`0 0 ${size} ${size}`}
      role="img"
      aria-label={t('health.radarAria')}
    >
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
            {t(`dimension.short.${key}`)}
            <tspan className="radar-label-score"> {score === null ? '—' : Math.round(score)}</tspan>
          </text>
        );
      })}
    </svg>
  );
}

export function RiskFlagsList({ flags }: { flags: RiskFlag[] }) {
  const { lang, t } = useI18n();
  if (flags.length === 0) {
    return <p className="empty-note">{t('health.riskNone')}</p>;
  }
  return (
    <ul className="risk-list">
      {flags.map((flag) => (
        <li key={flag.id} className={`risk-item severity-${flag.severity}`}>
          <div className="risk-item-head">
            <span className={`severity-badge severity-${flag.severity}`}>
              {t(`severity.${flag.severity}`)}
            </span>
            <strong>{localizedFlagLabel(flag, lang)}</strong>
            <span className="risk-id">{flag.id}</span>
          </div>
          <p className="risk-evidence">{localizedFlagEvidence(flag, lang)}</p>
        </li>
      ))}
    </ul>
  );
}

export function RiskCountBadge({ health }: { health: HealthInfo }) {
  const { t } = useI18n();
  const count = notableRiskCount(health);
  const hasRisk = health.flags.some((flag) => flag.severity === 'risk');
  if (count === 0) {
    return <span className="risk-count risk-count-clear">{t('health.riskClear')}</span>;
  }
  return (
    <span className={`risk-count ${hasRisk ? 'risk-count-high' : 'risk-count-warn'}`}>
      {t('health.riskCount', { count })}
    </span>
  );
}
