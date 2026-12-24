import { DOMAIN_LABELS } from '../lib/health';
import { formatSigned } from '../lib/format';
import { SEGMENT_LABELS } from '../lib/repos';
import type { Trend } from '../lib/trend';
import type { Domain, ReviewSource, Segment } from '../types';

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

export function ReviewSourceBadge({ source }: { source: ReviewSource }) {
  return (
    <span className={`source-badge source-${source}`}>
      {source === 'llm' ? 'AI 点评' : '规则点评'}
    </span>
  );
}
