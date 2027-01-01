import assert from 'node:assert/strict';
import test from 'node:test';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { ForecastChart } from '../src/components/ForecastChart';
import { TrendChart, type TrendPoint } from '../src/components/TrendChart';
import { I18nProvider } from '../src/lib/i18n';
import type { ForecastInfo } from '../src/types';

const TREND = { left: 58, right: 540, width: 482 };
const FORECAST = { left: 62, right: 696, width: 634 };

interface Point { x: number; y: number }
interface ParsedLine { points: Point[]; dashed: boolean }
interface ParsedCircle extends Point { r: number; outlined: boolean }

function points(entries: Array<[string, number | null]>): TrendPoint[] {
  return entries.map(([period, value]) => ({ period, value }));
}

function renderTrend(data: TrendPoint[]): string {
  return renderToStaticMarkup(
    createElement(
      I18nProvider,
      null,
      createElement(TrendChart, {
        title: 'OpenRank',
        color: '#2563eb',
        points: data,
        formatValue: (value: number) => String(value),
      }),
    ),
  );
}

function makeForecast(overrides: Partial<ForecastInfo> = {}): ForecastInfo {
  return {
    horizonMonths: 2,
    method: 'damped-log-linear-trend',
    sourcePeriod: '2025-03',
    sourceValue: 30,
    points: [
      { month: '2025-04', openrank: 32 },
      { month: '2025-05', openrank: 34 },
    ],
    direction: 'rising',
    changePct: 13.3,
    confidence: 'low',
    backtestMape: null,
    backtestPoints: 0,
    volatilityPct: 5,
    bandPct: 10,
    ...overrides,
  };
}

function renderForecast(historical: TrendPoint[], forecast: ForecastInfo): string {
  return renderToStaticMarkup(
    createElement(
      I18nProvider,
      null,
      createElement(ForecastChart, {
        historical,
        forecast,
        formatValue: (value: number) => String(value),
      }),
    ),
  );
}

function parseAttrs(source: string): Record<string, string> {
  const attrs: Record<string, string> = {};
  for (const match of source.matchAll(/([\w:-]+)="([^"]*)"/g)) attrs[match[1]] = match[2];
  return attrs;
}

function elements(markup: string, tag: string): Array<Record<string, string>> {
  return [...markup.matchAll(new RegExp(`<${tag}\\b([^>]*)>`, 'g'))].map((m) => parseAttrs(m[1]));
}

function allLines(markup: string): ParsedLine[] {
  return elements(markup, 'polyline').map((attrs) => ({
    points: (attrs.points ?? '').trim().split(/\s+/).filter(Boolean).map((token) => {
      const [x, y] = token.split(',').map(Number);
      return { x, y };
    }),
    dashed: 'stroke-dasharray' in attrs,
  }));
}

function allCircles(markup: string): ParsedCircle[] {
  return elements(markup, 'circle').map((attrs) => ({
    x: Number(attrs.cx),
    y: Number(attrs.cy),
    r: Number(attrs.r),
    outlined: 'stroke' in attrs,
  }));
}

function linesOf(markup: string, kind: 'history' | 'forecast'): ParsedLine[] {
  return allLines(markup).filter((line) => (kind === 'forecast') === line.dashed);
}

function circlesOf(markup: string, kind: 'history' | 'forecast'): ParsedCircle[] {
  return allCircles(markup).filter((circle) => (kind === 'forecast') === circle.outlined);
}

function assertFiniteMarkup(markup: string, label: string): void {
  assert.doesNotMatch(markup, /NaN|Infinity/, `${label} contains a non-finite coordinate`);
  const coordinates = [...allLines(markup).flatMap((line) => line.points), ...allCircles(markup)];
  for (const { x, y } of coordinates) {
    assert.ok(Number.isFinite(x) && Number.isFinite(y), `${label} finite coordinate`);
  }
  for (const circle of allCircles(markup)) {
    assert.ok(Number.isFinite(circle.r), `${label} finite radius`);
  }
}

function assertClose(actual: number, expected: number, label: string): void {
  assert.ok(Math.abs(actual - expected) <= 0.15, `${label}: expected ${expected}, got ${actual}`);
}

function assertXs(data: Point[], expected: number[], label: string): void {
  assert.equal(data.length, expected.length, `${label} point count`);
  data.forEach((point, index) => assertClose(point.x, expected[index], `${label} x[${index}]`));
}

function expectLineXs(
  markup: string,
  expected: number[][],
  label: string,
  kind: 'history' | 'forecast' = 'history',
): void {
  const lines = linesOf(markup, kind);
  assert.deepEqual(lines.map((line) => line.points.length), expected.map((run) => run.length), label);
  lines.forEach((line, index) => assertXs(line.points, expected[index], `${label}[${index}]`));
}

function expectCircleXs(
  markup: string,
  expected: number[],
  label: string,
  kind: 'history' | 'forecast' = 'history',
): void {
  const circles = circlesOf(markup, kind);
  assert.equal(circles.length, expected.length, `${label} count`);
  assertXs(circles, expected, label);
}

function forecastDividerX(markup: string): number {
  const divider = elements(markup, 'line').find((attrs) => attrs.class === 'forecast-divider');
  assert.ok(divider, 'forecast divider rendered');
  const x1 = Number(divider.x1);
  const x2 = Number(divider.x2);
  assert.ok(Number.isFinite(x1) && Number.isFinite(x2), 'forecast divider finite');
  assertClose(x1, x2, 'forecast divider vertical');
  return x1;
}

function monthPeriods(count: number): string[] {
  return Array.from({ length: count }, (_, offset) => {
    const index = 2024 * 12 + offset;
    return `${Math.floor(index / 12)}-${String((index % 12) + 1).padStart(2, '0')}`;
  });
}

test('TrendChart timeline: continuous, zero, gaps, edges, single point and cross-year', () => {
  const L = TREND.left;
  const R = TREND.right;
  const W = TREND.width;
  const mid = (L + R) / 2;
  const gapMarch = L + (2 / 3) * W;
  const cases: Array<{
    name: string;
    data: TrendPoint[];
    lines: number[][];
    circles: number[];
    aria: [string, string];
    latest: string;
  }> = [
    {
      name: 'continuous real zero',
      data: points([['2025-01', 10], ['2025-02', 0], ['2025-03', 20]]),
      lines: [[L, mid, R]],
      circles: [L, mid, R],
      aria: ['2025-01', '2025-03'],
      latest: '20<span class="chart-period"> · 2025-03</span>',
    },
    {
      name: 'explicit null gap',
      data: points([['2025-01', 10], ['2025-02', null], ['2025-03', 30], ['2025-04', 40]]),
      lines: [[L], [gapMarch, R]],
      circles: [L, gapMarch, R],
      aria: ['2025-01', '2025-04'],
      latest: '40<span class="chart-period"> · 2025-04</span>',
    },
    {
      name: 'absent row gap',
      data: points([['2025-01', 10], ['2025-03', 30], ['2025-04', 40]]),
      lines: [[L], [gapMarch, R]],
      circles: [L, gapMarch, R],
      aria: ['2025-01', '2025-04'],
      latest: '40<span class="chart-period"> · 2025-04</span>',
    },
    {
      name: 'leading and trailing missing',
      data: points([['2024-12', null], ['2025-01', 10], ['2025-02', 20], ['2025-03', null]]),
      lines: [[L + W / 3, L + (2 * W) / 3]],
      circles: [L + W / 3, L + (2 * W) / 3],
      aria: ['2024-12', '2025-03'],
      latest: '20<span class="chart-period"> · 2025-02</span>',
    },
    {
      name: 'cross-year continuous',
      data: points([['2024-12', 10], ['2025-01', 20], ['2025-02', 30]]),
      lines: [[L, mid, R]],
      circles: [L, mid, R],
      aria: ['2024-12', '2025-02'],
      latest: '30<span class="chart-period"> · 2025-02</span>',
    },
    {
      name: 'cross-year gap',
      data: points([['2024-12', 10], ['2025-01', null], ['2025-02', 30]]),
      lines: [[L], [R]],
      circles: [L, R],
      aria: ['2024-12', '2025-02'],
      latest: '30<span class="chart-period"> · 2025-02</span>',
    },
    {
      name: 'single point',
      data: points([['2025-01', 5]]),
      lines: [[mid]],
      circles: [mid],
      aria: ['2025-01', '2025-01'],
      latest: '5<span class="chart-period"> · 2025-01</span>',
    },
  ];

  for (const item of cases) {
    const markup = renderTrend(item.data);
    assertFiniteMarkup(markup, `TrendChart ${item.name}`);
    expectLineXs(markup, item.lines, `TrendChart ${item.name} lines`);
    expectCircleXs(markup, item.circles, `TrendChart ${item.name} circles`);
    assert.match(markup, new RegExp(`aria-label="[^"]*${item.aria[0]}[^"]*${item.aria[1]}"`));
    assert.ok(markup.includes(item.latest), `${item.name} latest label`);
  }
  assert.equal(renderTrend(points([['2025-01', null], ['2025-02', null]])), '');
});

test('Long series keep isolated observations visible without changing dense runs', () => {
  const longWithIsolated: TrendPoint[] = monthPeriods(27).map((period, index) => {
    if (index === 12 || index === 14) return { period, value: null };
    if (index === 13) return { period, value: 0 };
    return { period, value: index < 12 ? 10 + index : 20 + (index - 15) };
  });
  const isolatedX = TREND.left + (13 / 26) * TREND.width;
  const trend = renderTrend(longWithIsolated);
  assertFiniteMarkup(trend, 'TrendChart long isolated');
  expectLineXs(trend, [
    Array.from({ length: 12 }, (_, i) => TREND.left + (i / 26) * TREND.width),
    [isolatedX],
    Array.from({ length: 12 }, (_, i) => TREND.left + ((15 + i) / 26) * TREND.width),
  ], 'TrendChart long isolated lines');
  const trendDots = allCircles(trend);
  assert.equal(trendDots.length, 2, 'only isolated and final points get markers');
  const isolatedDot = trendDots.find((dot) => Math.abs(dot.x - isolatedX) < 0.15);
  assert.ok(isolatedDot, 'isolated real-zero observation has a visible marker');
  assertClose(isolatedDot.r, 2.4, 'isolated marker radius');
  const finalDots = trendDots.filter((dot) => Math.abs(dot.x - TREND.right) < 0.15);
  assert.equal(finalDots.length, 1, 'final point is not duplicated');
  assertClose(finalDots[0].r, 4, 'final marker radius');

  const dense = renderTrend(monthPeriods(25).map((period, index) => ({ period, value: 10 + index })));
  assertFiniteMarkup(dense, 'TrendChart dense long');
  expectLineXs(dense, [monthPeriods(25).map((_, i) => TREND.left + (i / 24) * TREND.width)], 'dense');
  assert.equal(allCircles(dense).length, 1, 'dense continuous runs keep final-only marker');
  assertClose(allCircles(dense)[0].x, TREND.right, 'dense final marker');

  const isolatedLast = renderTrend(
    monthPeriods(26).map((period, index) => {
      if (index === 24) return { period, value: null };
      if (index === 25) return { period, value: 5 };
      return { period, value: 10 + index };
    }),
  );
  assertFiniteMarkup(isolatedLast, 'TrendChart isolated last');
  expectLineXs(isolatedLast, [
    Array.from({ length: 24 }, (_, i) => TREND.left + (i / 25) * TREND.width),
    [TREND.right],
  ], 'isolated last lines');
  assert.equal(allCircles(isolatedLast).length, 1, 'isolated final point is not duplicated');
  assertClose(allCircles(isolatedLast)[0].r, 4, 'isolated final marker radius');

  const forecast = renderForecast(
    longWithIsolated,
    makeForecast({
      sourcePeriod: '2026-03',
      sourceValue: 31,
      points: [
        { month: '2026-04', openrank: 32 },
        { month: '2026-05', openrank: 33 },
      ],
    }),
  );
  assertFiniteMarkup(forecast, 'ForecastChart long isolated');
  expectLineXs(forecast, [
    Array.from({ length: 12 }, (_, i) => FORECAST.left + (i / 28) * FORECAST.width),
    [FORECAST.left + (13 / 28) * FORECAST.width],
    Array.from({ length: 12 }, (_, i) => FORECAST.left + ((15 + i) / 28) * FORECAST.width),
  ], 'ForecastChart long isolated history lines');
  const historyDots = circlesOf(forecast, 'history');
  assert.equal(historyDots.length, 25, 'ForecastChart keeps markers for every history sample');
  const forecastIsolated = historyDots.find(
    (dot) => Math.abs(dot.x - (FORECAST.left + (13 / 28) * FORECAST.width)) < 0.15,
  );
  assert.ok(forecastIsolated, 'isolated real-zero history point is visible');
  assertClose(forecastIsolated.r, 2.3, 'forecast history marker radius');
  expectLineXs(forecast, [[
    FORECAST.left + (26 / 28) * FORECAST.width,
    FORECAST.left + (27 / 28) * FORECAST.width,
    FORECAST.right,
  ]], 'ForecastChart long forecast link', 'forecast');
});

test('ForecastChart timeline: continuous, zero, gaps, edges, single point and cross-year link', () => {
  const L = FORECAST.left;
  const R = FORECAST.right;
  const W = FORECAST.width;
  const mid = (L + R) / 2;
  const q1 = L + W / 4;
  const q2 = L + W / 2;
  const q3 = L + (3 * W) / 4;
  const base = {
    historyLines: [[L, q1, q2]],
    historyCircles: [L, q1, q2],
    divider: q2,
    forecastLine: [q2, q3, R],
    forecastCircles: [q3, R],
    aria: ['2025-03', '2025-05'] as [string, string],
    latest: '34<span class="chart-period"> · 2025-05</span>',
  };
  const cases: Array<{
    name: string;
    historical: TrendPoint[];
    forecast: ForecastInfo;
    historyLines: number[][];
    historyCircles: number[];
    divider: number;
    forecastLine: number[];
    forecastCircles: number[];
    aria: [string, string];
    latest: string;
  }> = [
    {
      name: 'continuous',
      historical: points([['2025-01', 10], ['2025-02', 20], ['2025-03', 30]]),
      forecast: makeForecast(),
      ...base,
    },
    {
      name: 'explicit null gap',
      historical: points([['2025-01', 10], ['2025-02', null], ['2025-03', 30]]),
      forecast: makeForecast(),
      ...base,
      historyLines: [[L], [q2]],
      historyCircles: [L, q2],
    },
    {
      name: 'absent row gap',
      historical: points([['2025-01', 10], ['2025-03', 30]]),
      forecast: makeForecast(),
      ...base,
      historyLines: [[L], [q2]],
      historyCircles: [L, q2],
    },
    {
      name: 'real zero',
      historical: points([['2025-01', 10], ['2025-02', 0], ['2025-03', 30]]),
      forecast: makeForecast(),
      ...base,
    },
    {
      name: 'leading and trailing missing',
      historical: points([['2024-12', null], ['2025-01', 10], ['2025-02', 20], ['2025-03', null]]),
      forecast: makeForecast({
        sourcePeriod: '2025-02',
        sourceValue: 20,
        points: [{ month: '2025-03', openrank: 22 }, { month: '2025-04', openrank: 24 }],
      }),
      historyLines: [[q1, q2]],
      historyCircles: [q1, q2],
      divider: q2,
      forecastLine: [q2, q3, R],
      forecastCircles: [q3, R],
      aria: ['2025-02', '2025-04'],
      latest: '24<span class="chart-period"> · 2025-04</span>',
    },
    {
      name: 'single history point',
      historical: points([['2025-01', 10]]),
      forecast: makeForecast({
        sourcePeriod: '2025-01',
        sourceValue: 10,
        points: [{ month: '2025-02', openrank: 12 }, { month: '2025-03', openrank: 14 }],
      }),
      historyLines: [[L]],
      historyCircles: [L],
      divider: L,
      forecastLine: [L, mid, R],
      forecastCircles: [mid, R],
      aria: ['2025-01', '2025-03'],
      latest: '14<span class="chart-period"> · 2025-03</span>',
    },
    {
      name: 'cross-year link',
      historical: points([['2024-12', 10]]),
      forecast: makeForecast({
        sourcePeriod: '2024-12',
        sourceValue: 10,
        points: [{ month: '2025-01', openrank: 12 }, { month: '2025-02', openrank: 14 }],
      }),
      historyLines: [[L]],
      historyCircles: [L],
      divider: L,
      forecastLine: [L, mid, R],
      forecastCircles: [mid, R],
      aria: ['2024-12', '2025-02'],
      latest: '14<span class="chart-period"> · 2025-02</span>',
    },
  ];

  for (const item of cases) {
    const snapshot = structuredClone(item.forecast);
    const markup = renderForecast(item.historical, item.forecast);
    assertFiniteMarkup(markup, `ForecastChart ${item.name}`);
    assert.deepEqual(item.forecast, snapshot, `${item.name} forecast input not mutated`);
    expectLineXs(markup, item.historyLines, `ForecastChart ${item.name} history`);
    expectLineXs(markup, [item.forecastLine], `ForecastChart ${item.name} forecast`, 'forecast');
    expectCircleXs(markup, item.historyCircles, `ForecastChart ${item.name} history markers`);
    expectCircleXs(markup, item.forecastCircles, `ForecastChart ${item.name} forecast markers`, 'forecast');
    assertClose(forecastDividerX(markup), item.divider, `${item.name} divider`);
    assert.match(markup, new RegExp(`aria-label="[^"]*${item.aria[0]}[^"]*${item.aria[1]}"`));
    assert.ok(markup.includes(item.latest), `${item.name} latest label`);
  }
  assert.equal(
    renderForecast(points([['2025-01', null], ['2025-02', null]]), makeForecast({ sourcePeriod: '2025-02' })),
    '',
  );
});
