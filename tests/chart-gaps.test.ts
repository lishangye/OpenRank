import assert from 'node:assert/strict';
import test from 'node:test';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { ForecastChart } from '../src/components/ForecastChart';
import { TrendChart, type TrendPoint } from '../src/components/TrendChart';
import { I18nProvider } from '../src/lib/i18n';
import type { ForecastInfo } from '../src/types';

const TREND_LEFT = 58;
const TREND_RIGHT = 540;
const TREND_WIDTH = TREND_RIGHT - TREND_LEFT;
const FORECAST_LEFT = 62;
const FORECAST_RIGHT = 696;
const FORECAST_WIDTH = FORECAST_RIGHT - FORECAST_LEFT;

interface ParsedPoint {
  x: number;
  y: number;
}

interface ParsedPolyline {
  attrs: string;
  points: ParsedPoint[];
}

interface ParsedCircle {
  attrs: string;
  cx: number;
  cy: number;
  r: number;
}

function renderTrend(points: TrendPoint[]): string {
  return renderToStaticMarkup(
    createElement(
      I18nProvider,
      null,
      createElement(TrendChart, {
        title: 'OpenRank',
        color: '#2563eb',
        points,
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

function parsePolylines(markup: string): ParsedPolyline[] {
  return [...markup.matchAll(/<polyline\b([^>]*?)\bpoints="([^"]*)"([^>]*)>/g)].map(
    (match) => ({
      attrs: `${match[1]} ${match[3]}`,
      points: match[2]
        .trim()
        .split(/\s+/)
        .filter(Boolean)
        .map((token) => {
          const [x, y] = token.split(',').map(Number);
          return { x, y };
        }),
    }),
  );
}

function parseCircles(markup: string): ParsedCircle[] {
  return [
    ...markup.matchAll(
      /<circle\b([^>]*?)\bcx="([^"]+)"[^>]*?\bcy="([^"]+)"[^>]*?\br="([^"]+)"([^>]*)>/g,
    ),
  ].map((match) => ({
    attrs: `${match[1]} ${match[5]}`,
    cx: Number(match[2]),
    cy: Number(match[3]),
    r: Number(match[4]),
  }));
}

function historyPolylines(markup: string): ParsedPolyline[] {
  return parsePolylines(markup).filter((line) => !line.attrs.includes('#7c3aed'));
}

function forecastPolylines(markup: string): ParsedPolyline[] {
  return parsePolylines(markup).filter((line) => line.attrs.includes('#7c3aed'));
}

function historyCircles(markup: string): ParsedCircle[] {
  return parseCircles(markup).filter((circle) => !circle.attrs.includes('#7c3aed'));
}

function forecastCircles(markup: string): ParsedCircle[] {
  return parseCircles(markup).filter((circle) => circle.attrs.includes('#7c3aed'));
}

function assertFiniteMarkup(markup: string, label: string): void {
  assert.doesNotMatch(markup, /NaN|Infinity/, `${label} contains a non-finite coordinate`);
  for (const line of parsePolylines(markup)) {
    for (const point of line.points) {
      assert.ok(Number.isFinite(point.x) && Number.isFinite(point.y), `${label} polyline finite`);
    }
  }
  for (const circle of parseCircles(markup)) {
    assert.ok(
      Number.isFinite(circle.cx) && Number.isFinite(circle.cy) && Number.isFinite(circle.r),
      `${label} circle finite`,
    );
  }
}

function assertClose(actual: number, expected: number, label: string): void {
  assert.ok(
    Math.abs(actual - expected) <= 0.15,
    `${label}: expected ${expected}, got ${actual}`,
  );
}

function assertXs(points: ParsedPoint[], expected: number[], label: string): void {
  assert.equal(points.length, expected.length, `${label} point count`);
  points.forEach((point, index) => assertClose(point.x, expected[index], `${label} x[${index}]`));
}

function forecastDividerX(markup: string): number {
  const match = /<line\b([^>]*class="forecast-divider"[^>]*)>/.exec(markup);
  assert.ok(match, 'forecast divider rendered');
  const x1 = /\bx1="([^"]+)"/.exec(match[1]);
  const x2 = /\bx2="([^"]+)"/.exec(match[1]);
  assert.ok(x1 && x2, 'forecast divider has x1/x2');
  assertClose(Number(x1[1]), Number(x2[1]), 'forecast divider vertical');
  return Number(x1[1]);
}

test('TrendChart keeps calendar spacing and breaks the line across a missing month', () => {
  const withNull: TrendPoint[] = [
    { period: '2025-01', value: 10 },
    { period: '2025-02', value: null },
    { period: '2025-03', value: 30 },
    { period: '2025-04', value: 40 },
  ];
  const withAbsentRow: TrendPoint[] = [
    { period: '2025-01', value: 10 },
    { period: '2025-03', value: 30 },
    { period: '2025-04', value: 40 },
  ];
  const expectedMarchX = TREND_LEFT + (2 / 3) * TREND_WIDTH;

  for (const [label, points] of [
    ['explicit null', withNull],
    ['absent row', withAbsentRow],
  ] as const) {
    const markup = renderTrend(points);
    assertFiniteMarkup(markup, `TrendChart ${label}`);
    const lines = parsePolylines(markup);
    assert.equal(lines.length, 2, `${label}: line must break at missing February`);
    assertXs(lines[0].points, [TREND_LEFT], `${label} January run`);
    assertXs(lines[1].points, [expectedMarchX, TREND_RIGHT], `${label} March-April run`);

    const circles = parseCircles(markup);
    assert.equal(circles.length, 3, `${label}: only real observations get markers`);
    assertXs(
      circles.map((circle) => ({ x: circle.cx, y: circle.cy })),
      [TREND_LEFT, expectedMarchX, TREND_RIGHT],
      `${label} observation positions`,
    );
    assert.match(markup, /aria-label="[^"]*2025-01[^"]*2025-04"/);
    assert.match(markup, /chart-latest[^>]*>40<span class="chart-period"> · 2025-04<\/span>/);
  }
});

test('TrendChart keeps real zero observations and continuous monthly spacing', () => {
  const markup = renderTrend([
    { period: '2025-01', value: 10 },
    { period: '2025-02', value: 0 },
    { period: '2025-03', value: 20 },
  ]);
  assertFiniteMarkup(markup, 'TrendChart zero');
  const lines = parsePolylines(markup);
  assert.equal(lines.length, 1);
  assertXs(lines[0].points, [TREND_LEFT, (TREND_LEFT + TREND_RIGHT) / 2, TREND_RIGHT], 'trend line');
  const circles = parseCircles(markup);
  assert.equal(circles.length, 3);
  assertXs(
    circles.map((circle) => ({ x: circle.cx, y: circle.cy })),
    [TREND_LEFT, (TREND_LEFT + TREND_RIGHT) / 2, TREND_RIGHT],
    'zero observation',
  );
  assert.ok(Number.isFinite(circles[1].cy), 'zero has a finite y coordinate');
});

test('TrendChart preserves leading/trailing gaps, all-missing and single-point cases', () => {
  const edges = renderTrend([
    { period: '2024-12', value: null },
    { period: '2025-01', value: 10 },
    { period: '2025-02', value: 20 },
    { period: '2025-03', value: null },
  ]);
  assertFiniteMarkup(edges, 'TrendChart edges');
  assert.match(edges, /aria-label="[^"]*2024-12[^"]*2025-03"/);
  assert.match(edges, /chart-latest[^>]*>20<span class="chart-period"> · 2025-02<\/span>/);
  const edgeLines = parsePolylines(edges);
  assert.equal(edgeLines.length, 1);
  assertXs(
    edgeLines[0].points,
    [TREND_LEFT + TREND_WIDTH / 3, TREND_LEFT + (2 * TREND_WIDTH) / 3],
    'edge-trimmed run',
  );
  const edgeCircles = parseCircles(edges);
  assert.equal(edgeCircles.length, 2, 'leading/trailing nulls are not plotted as zero');
  assert.ok(edgeCircles.every((circle) => circle.cx > TREND_LEFT && circle.cx < TREND_RIGHT));

  assert.equal(
    renderTrend([
      { period: '2025-01', value: null },
      { period: '2025-02', value: null },
    ]),
    '',
  );

  const single = renderTrend([{ period: '2025-01', value: 5 }]);
  assertFiniteMarkup(single, 'TrendChart single');
  assertXs(parsePolylines(single)[0].points, [(TREND_LEFT + TREND_RIGHT) / 2], 'single point');
  assertXs(
    parseCircles(single).map((circle) => ({ x: circle.cx, y: circle.cy })),
    [(TREND_LEFT + TREND_RIGHT) / 2],
    'single marker',
  );
  assert.match(single, /aria-label="[^"]*2025-01[^"]*2025-01"/);
});

test('TrendChart handles cross-year months as adjacent and breaks cross-year gaps', () => {
  const continuous = renderTrend([
    { period: '2024-12', value: 10 },
    { period: '2025-01', value: 20 },
    { period: '2025-02', value: 30 },
  ]);
  assertFiniteMarkup(continuous, 'TrendChart cross-year continuous');
  const continuousLines = parsePolylines(continuous);
  assert.equal(continuousLines.length, 1);
  assertXs(
    continuousLines[0].points,
    [TREND_LEFT, (TREND_LEFT + TREND_RIGHT) / 2, TREND_RIGHT],
    'cross-year continuous',
  );
  assert.match(continuous, /aria-label="[^"]*2024-12[^"]*2025-02"/);

  const gapped = renderTrend([
    { period: '2024-12', value: 10 },
    { period: '2025-01', value: null },
    { period: '2025-02', value: 30 },
  ]);
  assertFiniteMarkup(gapped, 'TrendChart cross-year gap');
  const gappedLines = parsePolylines(gapped);
  assert.equal(gappedLines.length, 2);
  assertXs(gappedLines[0].points, [TREND_LEFT], 'December point');
  assertXs(gappedLines[1].points, [TREND_RIGHT], 'February point');
});

test('ForecastChart preserves missing historical months and links forecasts by calendar month', () => {
  const forecast = makeForecast();
  const variants: Array<[string, TrendPoint[]]> = [
    [
      'explicit null',
      [
        { period: '2025-01', value: 10 },
        { period: '2025-02', value: null },
        { period: '2025-03', value: 30 },
      ],
    ],
    [
      'absent row',
      [
        { period: '2025-01', value: 10 },
        { period: '2025-03', value: 30 },
      ],
    ],
  ];
  const expectedMarchX = FORECAST_LEFT + (2 / 4) * FORECAST_WIDTH;
  const expectedAprilX = FORECAST_LEFT + (3 / 4) * FORECAST_WIDTH;

  for (const [label, historical] of variants) {
    const markup = renderForecast(historical, forecast);
    assertFiniteMarkup(markup, `ForecastChart ${label}`);
    const historyLines = historyPolylines(markup);
    assert.equal(historyLines.length, 2, `${label}: history must break at missing February`);
    assertXs(historyLines[0].points, [FORECAST_LEFT], `${label} January run`);
    assertXs(historyLines[1].points, [expectedMarchX], `${label} March run`);

    const historyDots = historyCircles(markup);
    assert.equal(historyDots.length, 2);
    assertXs(
      historyDots.map((circle) => ({ x: circle.cx, y: circle.cy })),
      [FORECAST_LEFT, expectedMarchX],
      `${label} history markers`,
    );
    assertClose(forecastDividerX(markup), expectedMarchX, `${label} divider`);
    const forecastLine = forecastPolylines(markup);
    assert.equal(forecastLine.length, 1);
    assertXs(
      forecastLine[0].points,
      [expectedMarchX, expectedAprilX, FORECAST_RIGHT],
      `${label} forecast link`,
    );
    assertXs(
      forecastCircles(markup).map((circle) => ({ x: circle.cx, y: circle.cy })),
      [expectedAprilX, FORECAST_RIGHT],
      `${label} forecast markers`,
    );
    assert.match(markup, /aria-label="[^"]*2025-03[^"]*2025-05"/);
  }
});

test('ForecastChart keeps continuous history coordinates and forecast values unchanged', () => {
  const forecast = makeForecast();
  const snapshot = structuredClone(forecast);
  const markup = renderForecast(
    [
      { period: '2025-01', value: 10 },
      { period: '2025-02', value: 20 },
      { period: '2025-03', value: 30 },
    ],
    forecast,
  );
  assertFiniteMarkup(markup, 'ForecastChart continuous');
  assert.deepEqual(forecast, snapshot, 'forecast input is not mutated');
  const historyLines = historyPolylines(markup);
  assert.equal(historyLines.length, 1);
  assertXs(
    historyLines[0].points,
    [
      FORECAST_LEFT,
      FORECAST_LEFT + FORECAST_WIDTH / 4,
      FORECAST_LEFT + (2 * FORECAST_WIDTH) / 4,
    ],
    'continuous history',
  );
  const forecastLine = forecastPolylines(markup);
  assert.equal(forecastLine.length, 1);
  assertXs(
    forecastLine[0].points,
    [
      FORECAST_LEFT + (2 * FORECAST_WIDTH) / 4,
      FORECAST_LEFT + (3 * FORECAST_WIDTH) / 4,
      FORECAST_RIGHT,
    ],
    'continuous forecast',
  );
  assert.match(markup, /chart-latest[^>]*>.*34<span class="chart-period"> · 2025-05<\/span>/);
  assert.match(markup, /aria-label="[^"]*2025-03[^"]*2025-05"/);
});

test('ForecastChart handles real zero, edge gaps, single history point and all-missing history', () => {
  const zeroMarkup = renderForecast(
    [
      { period: '2025-01', value: 10 },
      { period: '2025-02', value: 0 },
      { period: '2025-03', value: 30 },
    ],
    makeForecast(),
  );
  assertFiniteMarkup(zeroMarkup, 'ForecastChart zero');
  const zeroLines = historyPolylines(zeroMarkup);
  assert.equal(zeroLines.length, 1);
  assertXs(
    zeroLines[0].points,
    [
      FORECAST_LEFT,
      FORECAST_LEFT + FORECAST_WIDTH / 4,
      FORECAST_LEFT + (2 * FORECAST_WIDTH) / 4,
    ],
    'zero history run',
  );
  assert.equal(historyCircles(zeroMarkup).length, 3, 'real zero keeps its marker');

  const edgeForecast = makeForecast({
    sourcePeriod: '2025-02',
    sourceValue: 20,
    points: [
      { month: '2025-03', openrank: 22 },
      { month: '2025-04', openrank: 24 },
    ],
  });
  const edgeMarkup = renderForecast(
    [
      { period: '2024-12', value: null },
      { period: '2025-01', value: 10 },
      { period: '2025-02', value: 20 },
      { period: '2025-03', value: null },
    ],
    edgeForecast,
  );
  assertFiniteMarkup(edgeMarkup, 'ForecastChart edges');
  assert.match(edgeMarkup, /aria-label="[^"]*2025-02[^"]*2025-04"/);
  const edgeHistory = historyPolylines(edgeMarkup);
  assert.equal(edgeHistory.length, 1);
  assertXs(
    edgeHistory[0].points,
    [FORECAST_LEFT + FORECAST_WIDTH / 4, FORECAST_LEFT + (2 * FORECAST_WIDTH) / 4],
    'edge history run',
  );
  assert.equal(historyCircles(edgeMarkup).length, 2, 'edge nulls are not plotted as zero');
  assertClose(
    forecastDividerX(edgeMarkup),
    FORECAST_LEFT + (2 * FORECAST_WIDTH) / 4,
    'edge divider',
  );
  assertXs(
    forecastPolylines(edgeMarkup)[0].points,
    [
      FORECAST_LEFT + (2 * FORECAST_WIDTH) / 4,
      FORECAST_LEFT + (3 * FORECAST_WIDTH) / 4,
      FORECAST_RIGHT,
    ],
    'edge forecast link',
  );

  const singleMarkup = renderForecast(
    [{ period: '2025-01', value: 10 }],
    makeForecast({
      sourcePeriod: '2025-01',
      sourceValue: 10,
      points: [
        { month: '2025-02', openrank: 12 },
        { month: '2025-03', openrank: 14 },
      ],
    }),
  );
  assertFiniteMarkup(singleMarkup, 'ForecastChart single history');
  assertXs(historyPolylines(singleMarkup)[0].points, [FORECAST_LEFT], 'single history point');
  assertXs(
    forecastPolylines(singleMarkup)[0].points,
    [FORECAST_LEFT, (FORECAST_LEFT + FORECAST_RIGHT) / 2, FORECAST_RIGHT],
    'single history forecast link',
  );
  assertClose(forecastDividerX(singleMarkup), FORECAST_LEFT, 'single history divider');

  assert.equal(
    renderForecast(
      [
        { period: '2025-01', value: null },
        { period: '2025-02', value: null },
      ],
      makeForecast({ sourcePeriod: '2025-02' }),
    ),
    '',
  );
});
