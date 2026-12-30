import assert from 'node:assert/strict';
import { copyFileSync, existsSync, mkdtempSync, readFileSync, rmSync, statSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { buildSkillDigest, writeSkillDigest } from '../scripts/build-skill-digest.mjs';
import { decodeIndexEntry } from '../scripts/lib/data.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const DATA = path.join(ROOT, 'public', 'data');

function readJson(...parts) {
  return JSON.parse(readFileSync(path.join(DATA, ...parts), 'utf8'));
}

const index = readJson('index.json');
const meta = readJson('meta.json');
const insights = readJson('insights.json');
const { radar, catalogIndex, domainFiles } = buildSkillDigest(index, insights, meta);

test('skill radar digest mirrors insights.json four groups with ≤6 items each', () => {
  assert.equal(radar.schemaVersion, 1);
  assert.equal(radar.kind, 'openrank-skill-radar');
  assert.equal(radar.generatedAt, meta.generatedAt);
  assert.equal(radar.latestPeriod, meta.latestPeriod);
  assert.equal(radar.site, 'https://lishangye.github.io/OpenRank/');
  assert.deepEqual(
    radar.groups.map((group) => group.key),
    ['rising', 'newEntrants', 'warnings', 'forecasts'],
  );
  for (const group of radar.groups) {
    const source = insights[group.key];
    assert.ok(Array.isArray(source) && source.length > 0, `insights.${group.key} must exist`);
    assert.ok(group.items.length > 0 && group.items.length <= 6);
    assert.equal(group.count, group.items.length);
    assert.deepEqual(
      group.items.map((item) => item.fullName),
      source.slice(0, group.items.length).map((item) => item.full_name),
      `${group.key} order must match insights.json`,
    );
    for (const item of group.items) {
      assert.ok(item.fullName.includes('/'), 'fullName is owner/repo');
      assert.equal(item.url, `https://lishangye.github.io/OpenRank/repo/${item.fullName}/`);
      assert.ok(typeof item.reason === 'string' && item.reason.length > 0);
      assert.ok(typeof item.reasonEn === 'string' && item.reasonEn.length > 0);
      assert.ok(item.reason.length <= 161, 'reason is trimmed');
      assert.ok(typeof item.domain === 'string' && item.domain.length > 0);
      assert.ok(typeof item.verdict === 'string' && item.verdict.length > 0);
    }
  }
});

test('skill catalog digest is an index of domain files that cover every catalog repo', () => {
  assert.equal(catalogIndex.schemaVersion, 1);
  assert.equal(catalogIndex.kind, 'openrank-skill-catalog-index');
  assert.equal(catalogIndex.generatedAt, meta.generatedAt);
  assert.equal(catalogIndex.site, 'https://lishangye.github.io/OpenRank/');
  assert.equal(catalogIndex.count, index.count);
  assert.equal(catalogIndex.count, index.repos.length);
  assert.equal(catalogIndex.reportUrlTemplate, 'https://lishangye.github.io/OpenRank/repo/{owner}/{repo}/');
  assert.equal(
    catalogIndex.radar.url,
    'https://lishangye.github.io/OpenRank/data/skill-radar.json',
  );
  assert.match(
    catalogIndex.radar.rawUrl,
    /^https:\/\/raw\.githubusercontent\.com\/lishangye\/OpenRank\/main\/public\/data\/skill-radar\.json$/,
  );

  const decodedNames = new Set(index.repos.map((entry) => decodeIndexEntry(entry).full_name));
  const seen = new Set();
  for (const domain of catalogIndex.domains) {
    const doc = domainFiles[`${domain.key}.json`];
    assert.ok(doc, `missing domain file ${domain.key}.json`);
    assert.equal(doc.kind, 'openrank-skill-catalog');
    assert.equal(doc.domain, domain.key);
    assert.equal(doc.generatedAt, meta.generatedAt);
    assert.equal(doc.count, doc.repos.length);
    assert.equal(domain.count, doc.repos.length, `${domain.key} index count matches file`);
    assert.equal(
      domain.url,
      `https://lishangye.github.io/OpenRank/data/skill-catalog/${domain.key}.json`,
    );
    assert.match(
      domain.rawUrl,
      new RegExp(
        `^https://raw\\.githubusercontent\\.com/lishangye/OpenRank/main/public/data/skill-catalog/${domain.key}\\.json$`,
      ),
    );
    let previousScore = Infinity;
    let sawMissing = false;
    for (const repo of doc.repos) {
      assert.ok(repo.fullName.includes('/'));
      assert.ok(!seen.has(repo.fullName), `duplicate repo ${repo.fullName}`);
      seen.add(repo.fullName);
      assert.equal(repo.domain, domain.key);
      assert.equal(repo.url, `https://lishangye.github.io/OpenRank/repo/${repo.fullName}/`);
      assert.equal(catalogIndex.lookup[repo.fullName.toLowerCase()], domain.key);
      if (repo.healthScore === null) {
        sawMissing = true;
      } else {
        assert.ok(!sawMissing, 'repos without a health score sort last');
        assert.ok(typeof repo.healthScore === 'number');
        assert.ok(repo.healthScore <= previousScore, 'sorted by healthScore desc');
        previousScore = repo.healthScore;
      }
      assert.deepEqual(Object.keys(repo.dims), [
        'activity',
        'community',
        'growth',
        'sustainability',
        'influence',
      ]);
      for (const value of Object.values(repo.dims)) {
        assert.ok(value === null || typeof value === 'number');
      }
      assert.ok(repo.desc.length <= 73, 'desc is trimmed');
    }
  }
  assert.equal(seen.size, decodedNames.size, 'every catalog repo is covered exactly once');
  for (const name of decodedNames) assert.ok(seen.has(name), `missing repo ${name}`);
  assert.equal(Object.keys(catalogIndex.lookup).length, decodedNames.size);
  assert.equal(catalogIndex.lookup['astral-sh/uv'], 'tools');
});

test('skill digests stay small enough for a single browser-agent fetch', () => {
  const bytes = (value) => Buffer.byteLength(JSON.stringify(value));
  assert.ok(bytes(radar) < 30 * 1024, `skill-radar.json is ${bytes(radar)} bytes`);
  assert.ok(bytes(catalogIndex) < 16 * 1024, `skill-catalog.json is ${bytes(catalogIndex)} bytes`);
  for (const [name, doc] of Object.entries(domainFiles)) {
    assert.ok(bytes(doc) < 40 * 1024, `skill-catalog/${name} is ${bytes(doc)} bytes`);
  }
});

test('buildSkillDigest is pure and tolerates missing insight groups', () => {
  const digest = buildSkillDigest(index, {}, meta);
  assert.deepEqual(
    digest.radar.groups.map((group) => group.count),
    [0, 0, 0, 0],
  );
  assert.equal(digest.catalogIndex.count, index.count);
  assert.deepEqual(digest, buildSkillDigest(index, {}, meta), 'deterministic output');
});

test('writeSkillDigest writes the digest files into the data directory', () => {
  const tmp = mkdtempSync(path.join(os.tmpdir(), 'openrank-digest-'));
  try {
    for (const name of ['index.json', 'meta.json', 'insights.json']) {
      copyFileSync(path.join(DATA, name), path.join(tmp, name));
    }
    // Copy the shard helper target is not needed: the writer only reads the three JSON files.
    const written = writeSkillDigest({ dataDir: tmp });
    assert.ok(existsSync(path.join(tmp, 'skill-radar.json')));
    assert.ok(existsSync(path.join(tmp, 'skill-catalog.json')));
    assert.ok(existsSync(path.join(tmp, 'skill-catalog', 'ai.json')));
    assert.ok(statSync(path.join(tmp, 'skill-radar.json')).size > 0);
    assert.deepEqual(written.radar, buildSkillDigest(index, insights, meta).radar);
    assert.equal(
      JSON.parse(readFileSync(path.join(tmp, 'skill-catalog.json'), 'utf8')).count,
      index.count,
    );
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
});
