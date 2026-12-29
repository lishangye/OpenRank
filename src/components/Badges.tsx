import { formatSignedPercent } from '../lib/health';
import { formatSigned } from '../lib/format';
import { useI18n } from '../lib/i18n';
import { getLiveStatus } from '../lib/live';
import type { Trend } from '../lib/trend';
import type {
  Domain,
  ForecastInfo,
  ForecastSummary,
  LiveActivity,
  LiveInfo,
  LiveSummary,
  ReviewSource,
  Segment,
} from '../types';

const SEGMENT_ORDER: Segment[] = ['radar', 'established', 'legacy', 'high-score'];

export function SegmentBadges({ segments, limit = 3 }: { segments: Segment[]; limit?: number }) {
  const { t } = useI18n();
  const ordered = SEGMENT_ORDER.filter((segment) => segments.includes(segment)).slice(0, limit);
  return (
    <>
      {ordered.map((segment) => (
        <span key={segment} className={`badge badge-${segment}`}>
          {t(`segment.${segment}`)}
        </span>
      ))}
    </>
  );
}

export function DomainBadge({ domain }: { domain: Domain }) {
  const { t } = useI18n();
  return <span className="pill pill-domain">{t(`domain.${domain}`)}</span>;
}

export function TrendBadge({ trend }: { trend: Trend | null }) {
  const { t } = useI18n();
  if (!trend) return null;
  const arrow = trend.direction === 'up' ? '↑' : trend.direction === 'down' ? '↓' : '→';
  const label = trend.direction === 'flat' ? t('badges.trend.flat') : formatSigned(trend.delta);
  return (
    <span
      className={`trend-badge trend-${trend.direction}`}
      title={t('badges.trend.title', { prev: trend.previousPeriod, period: trend.period })}
    >
      {arrow} {label}
    </span>
  );
}

export function ForecastBadge({
  forecast,
}: {
  forecast: ForecastInfo | ForecastSummary | null | undefined;
}) {
  const { t } = useI18n();
  if (!forecast) return null;
  if (forecast.expired) {
    return (
      <span
        className="forecast-badge forecast-expired"
        title={t('badges.forecast.expiredTitle', { period: forecast.sourcePeriod })}
      >
        {t('badges.forecast.expired')}
      </span>
    );
  }
  const arrow = forecast.direction === 'rising' ? '↑' : forecast.direction === 'falling' ? '↓' : '→';
  const dir = t(`direction.${forecast.direction}`);
  const pct = forecast.changePct === null ? '' : ` ${formatSignedPercent(forecast.changePct)}`;
  const full = 'backtestMape' in forecast ? forecast : null;
  const horizon = full?.horizonMonths ?? 6;
  const mape = full
    ? full.backtestMape === null
      ? t('badges.forecast.mapeInsufficient')
      : t('badges.forecast.mape', { mape: full.backtestMape.toFixed(1) })
    : t('badges.forecast.seeReport');
  return (
    <span
      className={`forecast-badge forecast-${forecast.direction}`}
      title={t('badges.forecast.title', {
        horizon,
        direction: dir,
        pct,
        period: forecast.sourcePeriod,
        confidence: t(`confidence.${forecast.confidence}`),
        mape,
      })}
    >
      {arrow} {t('badges.forecast.badge', { pct })}
    </span>
  );
}

export function LiveStatusBadge({
  live,
  liveActivity,
}: {
  live: LiveInfo | LiveSummary | null | undefined;
  liveActivity?: LiveActivity | null;
}) {
  const { lang, t } = useI18n();
  const status = getLiveStatus(live, liveActivity);
  if (!status) return null;
  const scoreNote =
    status.activityScore !== null
      ? ` · ${t('badges.live.activityScore', { score: status.activityScore })}`
      : '';
  const detail = lang === 'en' ? status.detailEn : status.detail;
  return (
    <span
      className={`live-badge live-badge-${status.tone}`}
      title={`${detail}${scoreNote}`}
    >
      <span className="live-dot" aria-hidden="true">
        ●
      </span>{' '}
      {lang === 'en' ? status.labelEn : status.labelZh}
    </span>
  );
}

export function ReviewSourceBadge({ source }: { source: ReviewSource }) {
  const { t } = useI18n();
  return (
    <span className={`source-badge source-${source}`}>
      {source === 'llm' ? t('badges.review.llm') : t('badges.review.rule')}
    </span>
  );
}
