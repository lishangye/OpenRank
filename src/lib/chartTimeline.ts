export interface MonthDomain {
  start: number;
  end: number;
  firstPeriod: string;
  lastPeriod: string;
}

export interface DatedMonthPoint {
  period: string;
  month: number;
  value: number | null;
}

const PERIOD_RE = /^(\d{4})-(0[1-9]|1[0-2])$/;

/** Parse a YYYY-MM period into a continuous month index, or null when invalid. */
export function parseMonthIndex(period: string): number | null {
  const match = PERIOD_RE.exec(period);
  if (!match) return null;
  const year = Number(match[1]);
  const month = Number(match[2]);
  if (!Number.isInteger(year) || !Number.isInteger(month)) return null;
  return year * 12 + (month - 1);
}

function formatMonthIndex(index: number): string {
  const year = Math.floor(index / 12);
  const month = (index % 12) + 1;
  return `${String(year).padStart(4, '0')}-${String(month).padStart(2, '0')}`;
}

/** Full calendar span covered by the supplied periods, including missing-value slots. */
export function buildMonthDomain(periods: readonly string[]): MonthDomain | null {
  let start = Number.POSITIVE_INFINITY;
  let end = Number.NEGATIVE_INFINITY;
  for (const period of periods) {
    const month = parseMonthIndex(period);
    if (month === null) continue;
    if (month < start) start = month;
    if (month > end) end = month;
  }
  if (!Number.isFinite(start) || !Number.isFinite(end)) return null;
  return {
    start,
    end,
    firstPeriod: formatMonthIndex(start),
    lastPeriod: formatMonthIndex(end),
  };
}

/** Position a calendar month on the plot while preserving real month spacing. */
export function xForMonthIndex(
  month: number,
  domain: MonthDomain,
  left: number,
  width: number,
): number {
  if (domain.start === domain.end) return left + width / 2;
  return left + ((month - domain.start) / (domain.end - domain.start)) * width;
}

/** Split observations into runs that are adjacent calendar months (no hidden gaps). */
export function splitContiguousMonths<T extends { month: number }>(
  points: readonly T[],
): T[][] {
  const sorted = [...points].sort((a, b) => a.month - b.month);
  const runs: T[][] = [];
  let current: T[] = [];
  let previous: number | null = null;
  for (const point of sorted) {
    if (previous !== null && point.month !== previous + 1) {
      if (current.length > 0) runs.push(current);
      current = [];
    }
    current.push(point);
    previous = point.month;
  }
  if (current.length > 0) runs.push(current);
  return runs;
}

/** Parse a period point for plotting; invalid periods are dropped rather than plotted at 0. */
export function toDatedMonthPoint(point: {
  period: string;
  value: number | null;
}): DatedMonthPoint | null {
  const month = parseMonthIndex(point.period);
  if (month === null) return null;
  return {
    period: point.period,
    month,
    value: typeof point.value === 'number' && Number.isFinite(point.value) ? point.value : null,
  };
}
