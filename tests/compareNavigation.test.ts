import assert from 'node:assert/strict';
import test from 'node:test';
import { compareHash, compareShareUrl, parseHashRoute } from '../src/lib/routes';

test('compare share URL keeps the active language and legacy compare links stay compatible', () => {
  const en = compareShareUrl(
    ['astral-sh/uv', 'rails/rails'],
    'en',
    'https://lishangye.github.io',
    '/OpenRank/',
  );
  assert.equal(
    en,
    'https://lishangye.github.io/OpenRank/#/compare?repos=astral-sh/uv,rails/rails&lang=en',
  );
  const parsedEn = new URL(en);
  assert.equal(new URLSearchParams(parsedEn.hash.split('?')[1]).get('lang'), 'en');
  assert.deepEqual(parseHashRoute(parsedEn.hash), {
    name: 'compare',
    repos: ['astral-sh/uv', 'rails/rails'],
  });

  const zhOnLocalizedPath = compareShareUrl(
    ['astral-sh/uv', 'rails/rails'],
    'zh',
    'https://lishangye.github.io',
    '/OpenRank/en/repo/astral-sh/uv/',
  );
  assert.equal(
    zhOnLocalizedPath,
    'https://lishangye.github.io/OpenRank/en/repo/astral-sh/uv/#/compare?repos=astral-sh/uv,rails/rails&lang=zh',
  );
  assert.deepEqual(parseHashRoute(new URL(zhOnLocalizedPath).hash), {
    name: 'compare',
    repos: ['astral-sh/uv', 'rails/rails'],
  });

  const legacy = compareHash(['astral-sh/uv', 'rails/rails']);
  assert.equal(legacy, '#/compare?repos=astral-sh/uv,rails/rails');
  assert.deepEqual(parseHashRoute(legacy), {
    name: 'compare',
    repos: ['astral-sh/uv', 'rails/rails'],
  });
});
