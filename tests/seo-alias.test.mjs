import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import {
  aliasConflictsWithCanonical,
  writeAliasSafely,
} from '../scripts/lib/seo-fs.mjs';

test('alias conflict guard detects same canonical path and simulated case-insensitive alias', () => {
  const canonical = '/dist/repo/freecodecamp/freecodecamp/index.html';
  const sameExact = '/dist/repo/freecodecamp/freecodecamp/index.html';
  const mixedCase = '/dist/repo/freeCodeCamp/freeCodeCamp/index.html';

  assert.equal(aliasConflictsWithCanonical(sameExact, canonical, { existsSync: () => false }), true);
  // Simulated case-insensitive filesystem: path keys collapse case even before files exist.
  assert.equal(
    aliasConflictsWithCanonical(mixedCase, canonical, {
      fileKey: (value) => path.resolve(value).toLowerCase(),
      existsSync: () => false,
    }),
    true,
  );
  // Case-sensitive filesystem: distinct paths are safe while only canonical exists.
  assert.equal(aliasConflictsWithCanonical(mixedCase, canonical, { existsSync: () => false }), false);

  // A pre-existing target (e.g. case-insensitive alias of canonical) must never be overwritten.
  assert.equal(aliasConflictsWithCanonical(mixedCase, canonical, { existsSync: () => true }), true);
  assert.equal(
    aliasConflictsWithCanonical(mixedCase, canonical, {
      existsSync: () => true,
      statSync: () => ({ dev: 1n, ino: 42n }),
    }),
    true,
  );
});

test('writeAliasSafely skips canonical-colliding targets and writes distinct aliases', () => {
  const calls = [];
  const skipped = writeAliasSafely(
    '/dist/en/repo/freeCodeCamp/freeCodeCamp/index.html',
    '/dist/en/repo/freecodecamp/freecodecamp/index.html',
    '<html>alias</html>',
    {
      ops: {
        fileKey: (value) => path.resolve(value).toLowerCase(),
        existsSync: () => false,
      },
      mkdirSyncImpl: () => calls.push('mkdir'),
      writeFileSyncImpl: () => calls.push('write'),
    },
  );
  assert.equal(skipped, 'skipped');
  assert.deepEqual(calls, []);

  const written = writeAliasSafely(
    '/dist/en/repo/freeCodeCamp/freeCodeCamp/index.html',
    '/dist/en/repo/freecodecamp/freecodecamp/index.html',
    '<html>alias</html>',
    {
      ops: { existsSync: () => false },
      mkdirSyncImpl: () => calls.push('mkdir'),
      writeFileSyncImpl: () => calls.push('write'),
    },
  );
  assert.equal(written, 'written');
  assert.deepEqual(calls, ['mkdir', 'write']);
});

test('cross-platform temp-dir regression: canonical page is never overwritten by alias write', () => {
  const dir = mkdtempSync(path.join(os.tmpdir(), 'openrank-seo-alias-'));
  try {
    const canonicalDir = path.join(dir, 'repo', 'freecodecamp', 'freecodecamp');
    const aliasDir = path.join(dir, 'repo', 'freeCodeCamp', 'freeCodeCamp');
    mkdirSync(canonicalDir, { recursive: true });
    const canonicalFile = path.join(canonicalDir, 'index.html');
    const aliasFile = path.join(aliasDir, 'index.html');
    const canonicalHtml = '<html><meta name="robots" content="index"><link rel="canonical" href="/en"></html>';
    const aliasHtml = '<html><meta name="robots" content="noindex"><meta http-equiv="refresh" content="0; url=/en"></html>';
    writeFileSync(canonicalFile, canonicalHtml);

    const status = writeAliasSafely(aliasFile, canonicalFile, aliasHtml);
    // On case-sensitive FS the alias is written; on case-insensitive FS it is skipped.
    assert.ok(status === 'written' || status === 'skipped');
    assert.equal(readFileSync(canonicalFile, 'utf8'), canonicalHtml);
    if (status === 'written' && path.resolve(aliasFile) !== path.resolve(canonicalFile)) {
      assert.equal(readFileSync(aliasFile, 'utf8'), aliasHtml);
      assert.equal(existsSync(aliasFile), true);
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

