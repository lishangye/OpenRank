import { DOMAIN_LABELS, formatSignedPercent } from '../lib/health';
import { formatSigned } from '../lib/format';
import { getLiveStatus } from '../lib/live';
import { SEGMENT_LABELS } from '../lib/repos';
import type { Trend } from '../lib/trend';
import type { Domain, ForecastInfo, ForecastSummary, LiveActivity, LiveInfo, LiveSummary, ReviewSource, Segment } from '../types';

const SEGMENT_ORDER: Segment[] = ['radar', 'established', 'legacy', 'high-score'];

export function SegmentBadges({ segments, limit = 3 }: { segments: Segment[]; limit?: number }) {
  const ordered = SEGMENT_ORDER.filter((segment) => segments.includes(segment)).slice(0, limit);
  return (
    <>
      {ordered.map((segment) => (
        <span key={segment} className={`badge badge-${segment}`}>
          {SEGMENT_LABELS[segment]}
        </span>
      ))}
    </>
  );
}

export function DomainBadge({ domain }: { domain: Domain }) {
  return <span className="pill pill-domain">{DOMAIN_LABELS[domain] ?? domain}</span>;
}

export function TrendBadge({ trend }: { trend: Trend | null }) {
  if (!trend) return null;
  const arrow = trend.direction === 'up' ? '↑' : trend.direction === 'down' ? '↓' : '→';
  const label = trend.direction === 'flat' ? '持平' : formatSigned(trend.delta);
  return (
    <span
      className={`trend-badge trend-${trend.direction}`}
      title={`OpenRank ${trend.previousPeriod} → ${trend.period}`}
    >
      {arrow} {label}
    </span>
  );
}

export function ForecastBadge({ forecast }: { forecast: ForecastInfo | ForecastSummary | null | undefined }) {
  if (!forecast) return null;
  const arrow = forecast.direction === 'rising' ? '↑' : forecast.direction === 'falling' ? '↓' : '→';
  const dirZh = forecast.direction === 'rising' ? '上升' : forecast.direction === 'falling' ? '下降' : '平稳';
  const pct = forecast.changePct === null ? '' : ` ${formatSignedPercent(forecast.changePct)}`;
  const full = 'backtestMape' in forecast ? forecast : null;
  const horizon = full?.horizonMonths ?? 6;
  const mape = full ? (full.backtestMape === null ? '回测样本不足' : `回测 MAPE ${full.backtestMape.toFixed(1)}%`) : '详见体检报告';
  return (
    <span
      className={`forecast-badge forecast-${forecast.direction}`}
      title={`OpenRank 未来 ${horizon} 个月预测：${dirZh}${pct}（锚定最新采样月 ${forecast.sourcePeriod}，非相对今天；置信度 ${forecast.confidence}，${mape}）`}
    >
      {arrow} 预测{pct}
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
  const status = getLiveStatus(live, liveActivity);
  if (!status) return null;
  const scoreNote =
    status.activityScore !== null ? ` · 活跃度分 ${status.activityScore}/100` : '';
  return (
    <span
      className={`live-badge live-badge-${status.tone}`}
      title={`${status.detail}${scoreNote}`}
    >
      <span className="live-dot" aria-hidden="true">●</span> {status.labelZh}
    </span>
  );
}

export function ReviewSourceBadge({ source }: { source: ReviewSource }) {
  return (
    <span className={`source-badge source-${source}`}>
      {source === 'llm' ? 'AI 点评' : '规则点评'}
    </span>
  );
}
