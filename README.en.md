# OpenRank · Open Source Health Check & Selection Radar

[中文 README](README.md) · **Live site**: <https://lishangye.github.io/OpenRank/>

> 🏆 Third Prize (三等奖) at the **2025 "OpenRank Cup" Open Source Digital Ecosystem Analysis and Application Innovation Competition (OpenSODA 2025)**, team **神秘的变色土豆** (official [competition page](https://competition.openatom.tech/competitionInfo?id=0a5e298718189f3e889e18507064323d) · [team repository](https://atomgit.com/opensoda2025/00423bd8ce6a89996955a6fbd5d0d5f9)).

OpenRank is a 100% static frontend that turns OpenDigger metrics and GitHub metadata into an **open source project health check, selection comparison, and change radar**, answering: *Is this project healthy? Is it suitable for learning, adoption, or production? How do a few candidates compare?*

![OpenRank home](docs/screenshots/home.png)

## Features

- **Health reports** `#/repo/<owner>/<name>`: five-dimension score (Activity, Community & Responsiveness, Growth, Sustainability & Risk, Influence), data-backed risk signals, key metrics, monthly trends, and Markdown export.
- **Project comparison** `#/compare?repos=a/b,c/d`: side-by-side comparison for 2–3 repositories with best-value highlights and a data-driven recommendation.
- **Weekly change radar**: rising fastest, promising new projects, risk warnings, and forecast risers.
- **Live GitHub signals**: latest push, release, archived/disabled state, open issues, license, topics, and live risk flags, shown separately from OpenDigger monthly metrics and excluded from the five-dimension historical score, but acting in Health Model v1.1 as explicit guardrails that cap the final score and verdict for archived/disabled or long-inactive repositories (while preserving the historical calibrated score).
- **6-month forecast**: damped log-linear trend over up to 12 months of OpenRank, with direction, backtest MAPE, confidence, and uncertainty band; anchored to the latest sampled month, not today, and never fabricated when data is missing.
- **Action plans**: bilingual Evidence → Prescription → Track suggestions with evidence, steps, links, local checklist tracking, and Markdown export.
- **Independent localized static pages & SEO**: the build generates directly openable/refreshable/shareable pages under `/OpenRank/` — home (`/OpenRank/`, `/OpenRank/en/`), repository reports (`/OpenRank/repo/<owner>/<repo>/` and `/OpenRank/en/repo/...`), and rankings (`/OpenRank/rankings/`, languages and tech-stack/topics). First-packet HTML contains a unique H1, summary, real metrics, data date, source, related projects and crawlable `<a href>` links, so all projects can be traversed without JavaScript. Each indexable page has localized title/description, full HTTPS self-canonical, reciprocal hreflang + x-default, OG/Twitter tags and SoftwareSourceCode / BreadcrumbList / ItemList JSON-LD; legacy `#/repo`, `#/dev`, `#/compare` links remain compatible. See [SEO, static generation & indexing](docs/seo.md) (Chinese).
- **ZH / EN UI toggle**: switch languages from the top navigation (`中文 / EN`); language path URLs take precedence over `localStorage` (`openrank:lang`), while legacy hash routes still honor `?lang=en` / `?lang=zh` and stored preference. Navigation, search/filters, radar cards, guardrail notices, and forecast notices are localized.
- **README health badge**: catalog repository detail pages show a shields.io health badge preview and a copyable Markdown snippet backed by `public/badges/<slug>.json`.
- **Local data export / import**: export favorites, notes, compare basket, and action-plan progress as JSON from the home favorites area, then import with strict validation in merge or overwrite mode.
- **Developer profile** `#/dev`: public GitHub profile → six-dimension profile, role/task narrative, and project matching entirely in the browser, with `#/dev/<username>` sharing and Markdown export.
- **Request a checkup**: recommend a repository via the [issue template](.github/ISSUE_TEMPLATE/repo_request.md); this is a static site with no backend.

## Tabbit Skill

A ready-to-publish skill pack for the [Tabbit](https://www.tabbit.com/) Skills Market ships in this repository: invoke 「开源项目体检官」 from Tabbit to turn any GitHub repository URL or `owner/repo` into a health report backed by the live OpenRank site, compare 2–3 repositories, or read the weekly change radar.

- Task skill (Agent Skill): [skills/openrank-repo-checkup/SKILL.md](skills/openrank-repo-checkup/SKILL.md)
- Prompt skill (variable `{{仓库}}`): [skills/openrank-repo-checkup/prompt.md](skills/openrank-repo-checkup/prompt.md)
- Publishing notes (title, intro, cover tips and examples): [skills/README.md](skills/README.md)

## Quick Start

```bash
npm ci
npm run dev     # http://localhost:5173
npm run build   # outputs the static site to dist/ (includes prerender + SEO regression checks)
npm run seo:verify  # re-run SEO regression checks on dist/
npm run test:e2e    # Playwright browser regression (requires Chromium)
```

Requires Node.js 22+. `npm run typecheck`, `npm run lint`, `npm test`, and `npm run preview` are available; `npm run sync` refreshes GitHub/OpenDigger data into `public/data/`, and `npm run summarize -- --limit 10` optionally generates LLM reviews (falls back to rule-based text without secrets).

## Documentation

Detailed documentation is currently in Chinese: [Features & routes](docs/features.md) · [SEO, static generation & indexing](docs/seo.md) · [Health model, risk signals & action plans](docs/health-model.md) · [Live signals & forecast](docs/forecast-and-live.md) · [Developer profile & matching](docs/developer-profile.md) · [Data pipeline & limitations](docs/data-pipeline.md) · [Development & deployment](docs/deployment.md) · [Background, award & legacy notes](docs/background-award.md).

## Data & Limitations

Data comes from GitHub metadata/live REST signals, public OpenDigger monthly metrics, and a 105-repository legacy baseline. Pages are build-time static snapshots refreshed daily on GitHub Pages; The latest available OpenDigger period is recorded in `meta.json` (`latestPeriod`); stale or expired monthly samples are downgraded and labelled, and expired forecasts are never presented as future projections. Health scores, forecasts, and developer profiles are proxy signals from public metadata and **do not measure code quality, security, license compliance, documentation quality, or real experience**; forecasts are not guarantees. Percentile normalization makes scores relative to the current catalog and unsuitable for cross-snapshot comparison.

## Community & License

[Contributing](CONTRIBUTING.md) · [Code of Conduct](CODE_OF_CONDUCT.md) · [Security](SECURITY.md) · [Issues](https://github.com/lishangye/OpenRank/issues) · [Discussions](https://github.com/lishangye/OpenRank/discussions)

Background and legacy security notes: [docs/background-award.md](docs/background-award.md). Old Java versions remain in the `legacy-java-v1` tag and git history; old plaintext credentials from `application.yml` should be rotated if you have access to them.

[MIT](LICENSE) © 2026 lishangye
