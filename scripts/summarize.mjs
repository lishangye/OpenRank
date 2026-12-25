#!/usr/bin/env node
/**
 * Optional offline review generation for the static dataset.
 *
 * - With LLM env vars (LLM_BASE_URL, LLM_API_KEY, LLM_MODEL): asks an OpenAI-compatible
 *   /chat/completions endpoint for a 1-2 sentence Chinese review of repos that do not yet
 *   have an LLM review (rule-based or missing), up to --limit N (default 20).
 * - Without LLM env vars, or when a call fails: falls back to deterministic rule-based
 *   commentary generated from real fields only (never invents facts or dates).
 *
 * Updates per-repo shards public/data/repos/<owner>__<repo>.json, rebuilds
 * public/data/index.json, and updates review counts in meta.json. No server, no DB.
 */
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  MAX_REVIEW_LENGTH,
  SHARD_DIR,
  buildIndex,
  buildRuleReview,
  computeTrend,
  formatDateOnly,
  formatOpenrankValue,
  repoShardFilename,
  validateDataset,
  validateIndex,
} from './lib/data.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const DATA_DIR = path.join(ROOT, 'public', 'data');
const INDEX_PATH = path.join(DATA_DIR, 'index.json');
const SHARD_DIR_PATH = path.join(DATA_DIR, SHARD_DIR);
const LEGACY_REPOS_PATH = path.join(DATA_DIR, 'repos.json');
const META_PATH = path.join(DATA_DIR, 'meta.json');

function parseLimit(argv) {
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--limit' && argv[i + 1]) {
      const n = Number.parseInt(argv[i + 1], 10);
      if (Number.isFinite(n) && n > 0) return Math.min(n, 200);
    }
    if (arg.startsWith('--limit=')) {
      const n = Number.parseInt(arg.slice('--limit='.length), 10);
      if (Number.isFinite(n) && n > 0) return Math.min(n, 200);
    }
  }
  return 20;
}

function chatCompletionsUrl(baseUrl) {
  const base = baseUrl.replace(/\/+$/, '');
  return base.endsWith('/chat/completions') ? base : `${base}/chat/completions`;
}

function buildPrompt(repo) {
  const lines = [`仓库：${repo.full_name}`];
  if (repo.description) lines.push(`描述：${repo.description}`);
  if (repo.language) lines.push(`主要语言：${repo.language}`);
  if (typeof repo.stars === 'number') lines.push(`GitHub Stars：${repo.stars}`);
  if (typeof repo.openrank === 'number') {
    lines.push(`OpenRank：${formatOpenrankValue(repo.openrank)}${repo.period ? `（${repo.period}）` : ''}`);
  } else {
    lines.push('OpenRank：暂无数据');
  }
  const metricPoints = Array.isArray(repo.metrics)
    ? repo.metrics.filter((metric) => typeof metric?.openrank === 'number').slice(-6)
    : [];
  if (metricPoints.length > 0) {
    lines.push(
      `OpenRank 月度数据：${metricPoints
        .map((metric) => `${metric.period}=${formatOpenrankValue(metric.openrank)}`)
        .join('，')}`,
    );
    const trend = computeTrend(repo.metrics);
    if (trend) {
      const direction = trend.direction === 'up' ? '上升' : trend.direction === 'down' ? '下降' : '持平';
      lines.push(`最新 OpenRank 较上一周期${direction} ${formatOpenrankValue(Math.abs(trend.delta))}`);
    }
  }
  if (Array.isArray(repo.segments) && repo.segments.length > 0) {
    lines.push(`分类：${repo.segments.join('、')}`);
  }
  if (Array.isArray(repo.tags) && repo.tags.length > 0) lines.push(`Topics：${repo.tags.join('，')}`);
  if (formatDateOnly(repo.createdAt)) lines.push(`GitHub 创建日期：${formatDateOnly(repo.createdAt)}`);
  if (formatDateOnly(repo.pushedAt)) lines.push(`GitHub 最近推送日期：${formatDateOnly(repo.pushedAt)}`);
  return lines.join('\n');
}

async function callLlm(repo, config) {
  const res = await fetch(config.url, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${config.apiKey}`,
    },
    signal: AbortSignal.timeout(45_000),
    body: JSON.stringify({
      model: config.model,
      temperature: 0.3,
      max_tokens: 200,
      messages: [
        {
          role: 'system',
          content:
            '你是一个开源项目观察助手。请根据提供的仓库真实字段，用 1-2 句简洁中文点评该仓库的看点与适合关注的人群。只能使用已给出的事实，绝对不要编造日期、功能、热度或数据；不要使用 Markdown 或列表。',
        },
        { role: 'user', content: buildPrompt(repo) },
      ],
    }),
  });
  if (!res.ok) {
    const text = await res.text().catch(() => '');
    throw new Error(`HTTP ${res.status}${text ? `: ${text.slice(0, 160)}` : ''}`);
  }
  const data = await res.json();
  const content = data?.choices?.[0]?.message?.content;
  if (typeof content !== 'string') throw new Error('empty completion');
  const cleaned = content.replace(/\s+/g, ' ').trim();
  if (!cleaned) throw new Error('empty completion');
  return cleaned.slice(0, MAX_REVIEW_LENGTH);
}

function loadRepos() {
  if (existsSync(LEGACY_REPOS_PATH)) {
    const legacy = JSON.parse(readFileSync(LEGACY_REPOS_PATH, 'utf8'));
    if (Array.isArray(legacy)) return legacy;
  }
  if (!existsSync(SHARD_DIR_PATH)) {
    throw new Error('public/data/repos shards not found; run "npm run sync" first');
  }
  const files = readdirSync(SHARD_DIR_PATH).filter((name) => name.endsWith('.json')).sort();
  if (files.length === 0) throw new Error('public/data/repos has no shard files; run "npm run sync" first');
  return files.map((name) => JSON.parse(readFileSync(path.join(SHARD_DIR_PATH, name), 'utf8')));
}

function writeRepos(repos, metaGeneratedAt) {
  const index = buildIndex(repos, {
    generatedAt:
      typeof metaGeneratedAt === 'string' && Number.isFinite(Date.parse(metaGeneratedAt))
        ? metaGeneratedAt
        : new Date().toISOString(),
  });
  const indexValidation = validateIndex(index, repos);
  if (!indexValidation.ok) {
    throw new Error(`Invalid index after summarize: ${indexValidation.errors[0]}`);
  }
  mkdirSync(SHARD_DIR_PATH, { recursive: true });
  rmSync(SHARD_DIR_PATH, { recursive: true, force: true });
  mkdirSync(SHARD_DIR_PATH, { recursive: true });
  for (const repo of repos) {
    writeFileSync(path.join(SHARD_DIR_PATH, repoShardFilename(repo.full_name)), `${JSON.stringify(repo)}\n`);
  }
  writeFileSync(INDEX_PATH, `${JSON.stringify(index)}\n`);
  if (existsSync(LEGACY_REPOS_PATH)) rmSync(LEGACY_REPOS_PATH, { force: true });
}

function updateMetaReviews(repos) {
  if (!existsSync(META_PATH)) return;
  try {
    const meta = JSON.parse(readFileSync(META_PATH, 'utf8'));
    if (!meta || typeof meta !== 'object') return;
    meta.reviewsUpdatedAt = new Date().toISOString();
    meta.counts = meta.counts ?? {};
    meta.counts.reviews = {
      total: repos.filter((repo) => typeof repo.review === 'string' && repo.review.trim()).length,
      llm: repos.filter((repo) => repo.reviewSource === 'llm').length,
      rule: repos.filter((repo) => repo.reviewSource === 'rule').length,
    };
    writeFileSync(META_PATH, `${JSON.stringify(meta, null, 2)}\n`);
  } catch (error) {
    console.warn(`[warn] Could not update meta.json: ${error.message}`);
  }
}

async function main() {
  const repos = loadRepos();
  if (!Array.isArray(repos)) throw new Error('repository dataset must be an array');
  let metaGeneratedAt = null;
  try {
    if (existsSync(META_PATH)) metaGeneratedAt = JSON.parse(readFileSync(META_PATH, 'utf8')).generatedAt ?? null;
  } catch {
    metaGeneratedAt = null;
  }

  const limit = parseLimit(process.argv.slice(2));
  const baseUrl = process.env.LLM_BASE_URL?.trim();
  const apiKey = process.env.LLM_API_KEY?.trim();
  const model = process.env.LLM_MODEL?.trim();
  const llmConfigured = Boolean(baseUrl && apiKey && model);

  let written = false;

  if (!llmConfigured) {
    let fixed = 0;
    for (const repo of repos) {
      if (typeof repo.review !== 'string' || !repo.review.trim()) {
        repo.review = buildRuleReview(repo);
        repo.reviewSource = 'rule';
        fixed += 1;
      }
    }
    console.log(
      fixed > 0
        ? `LLM not configured; filled ${fixed} missing review(s) with rule-based commentary.`
        : 'LLM not configured; all repos already have fallback rule-based or AI reviews.',
    );
    if (fixed > 0) {
      const validation = validateDataset(repos);
      if (!validation.ok) throw new Error(`Invalid dataset after fallback: ${validation.errors[0]}`);
      writeRepos(repos, metaGeneratedAt);
      updateMetaReviews(repos);
      written = true;
    }
    if (!written) console.log('No changes written.');
    return;
  }

  const candidates = repos
    .map((repo, index) => ({ repo, index }))
    .filter(({ repo }) => typeof repo.review !== 'string' || !repo.review.trim() || repo.reviewSource !== 'llm')
    .sort((a, b) => {
      const ar = a.repo.segments?.includes('radar') ? 1 : 0;
      const br = b.repo.segments?.includes('radar') ? 1 : 0;
      if (ar !== br) return br - ar;
      const ao = typeof a.repo.openrank === 'number' ? a.repo.openrank : -Infinity;
      const bo = typeof b.repo.openrank === 'number' ? b.repo.openrank : -Infinity;
      if (ao !== bo) return bo - ao;
      return String(a.repo.full_name).localeCompare(String(b.repo.full_name));
    })
    .slice(0, limit);

  if (candidates.length === 0) {
    console.log('All repos already have LLM reviews; nothing to update.');
    return;
  }

  const config = { url: chatCompletionsUrl(baseUrl), apiKey, model };
  let ok = 0;
  let failed = 0;
  console.log(`Summarizing ${candidates.length} repo(s) with model ${model} (limit=${limit})`);
  for (const { repo } of candidates) {
    try {
      const review = await callLlm(repo, config);
      repo.review = review;
      repo.reviewSource = 'llm';
      ok += 1;
      console.log(`  ✓ ${repo.full_name}`);
    } catch (error) {
      failed += 1;
      if (typeof repo.review !== 'string' || !repo.review.trim()) {
        repo.review = buildRuleReview(repo);
        repo.reviewSource = 'rule';
      }
      console.warn(`  ✗ ${repo.full_name}: ${error.message} (kept rule-based fallback)`);
    }
  }

  const validation = validateDataset(repos);
  if (!validation.ok) {
    console.error('Dataset invalid after summarize; keeping previous files untouched.');
    for (const error of validation.errors.slice(0, 10)) console.error(`  - ${error}`);
    process.exitCode = 1;
    return;
  }
  writeRepos(repos, metaGeneratedAt);
  updateMetaReviews(repos);
  console.log(`Summarize done: llm=${ok}, failed=${failed} (failures kept rule-based reviews).`);
}

main().catch((error) => {
  console.error(`Summarize failed: ${error.message}`);
  process.exitCode = 1;
});
