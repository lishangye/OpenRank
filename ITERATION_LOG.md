# 迭代日志（OpenRank · Tabbit 妙招）

> 适用仓库：`lishangye/OpenRank`　｜　参赛截止：2027-01-15 23:59:59（UTC+8）
> 记录规则：**每次改动妙招或精简数据，都必须留下一条记录**。没有记录 = 没有改动。

## 1. 闭环规范：构建 → 实测 → 修复 → 优化

每次变更（改 SKILL.md / prompt.md / `scripts/build-skill-digest.mjs` / 妙招数据）按以下顺序做，不允许跳步：

1. **构建**：本地 `npm run typecheck`、`npm run lint`、`npm test`、`npm run build`（build 会先运行 `node scripts/build-skill-digest.mjs` 再构建，最后 `verify-seo.mjs` 必须 OK）。
2. **实测**：按 [`skills/examples.md`](skills/examples.md) 的 6 条测试 Prompt 实际跑一遍（任务妙招 + 提示词妙招），同时验证数据直连：`curl -sI "https://lishangye.github.io/OpenRank/data/skill-radar.json"` 与 `…/data/skill-catalog.json`。
3. **修复**：任何一条用例失败 → 先修，再重跑**全部** 6 条（不只跑失败那条）。
4. **优化**：记录本次的请求次数、输出 Token（约）、耗时（秒），对比上一条记录；有退化就回退或写明原因。
5. **记账**：在下方「迭代记录」追加一行，并写明版本号与是否已同步到 Tabbit 妙招内容。

### 每次必须检查的指标

| 指标 | 目标 | 怎么测 |
| --- | --- | --- |
| 测试用例通过 | 6/6（C1–C3、D1–D3） | 按 `skills/examples.md` 逐条实跑 |
| `skill-radar.json` 体积 | < 30 KB，四组各 ≤6 条 | `curl -s -o /dev/null -w "%{size_download}"` |
| `skill-catalog.json` 体积 | < 16 KB，`lookup` 数量 = 仓库总数 | 同上，并对照 `count` |
| 单个领域文件体积 | < 40 KB | 同上 |
| 单次问答请求数 | 体检：每个数据源 ≤1 次；雷达：接口 ≤2 次 | 观察 Agent 调用记录 |
| 单次问答耗时 | < 30 s（P95） | 实跑计时 |
| 输出稳定性 | 同样输入两次，段落结构、字段口径一致 | 连续跑 2 次对比 |
| 数据鲜度 | `generatedAt` 与 GitHub Pages 最近一次部署日期一致 | 对比 `meta.json` 的 `generatedAt` |

## 2. 三个持续优化方向（直到 2027-01-15）

### a) 数据鲜度
- **现状**：GitHub Pages 工作流每日 22:00 UTC（北京时间次日 06:00）运行 `npm run sync` 重新抓取 GitHub 与 OpenDigger；随后 `npm run build` 先执行 `scripts/build-skill-digest.mjs`，所以 `skill-radar.json` / `skill-catalog*.json` 与站点数据在同一次部署中自动刷新，`generatedAt`、`latestPeriod` 同步更新。
- **巡检（每天 1 次，约 3 分钟）**：
  1. 打开 https://lishangye.github.io/OpenRank/data/skill-catalog.json 看 `generatedAt` 是否为近 1–2 天；若超过 2 天未变，去 GitHub Actions 看 Pages 工作流是否失败（`sync` 步骤限流 / 超时最常见）。
  2. 抽查 `skill-radar.json` 四组 `count` 是否均 >0（若某组为空说明 sync 数据异常）。
  3. 若工作流连续失败 → 手动 `workflow_dispatch` 触发；仍失败则查 `sync.mjs` 日志。
- **触发条件**：每日自动；手动更新数据后必须重跑 6 条用例。

### b) 容错与成功率
- **已内置的降级链**：
  - 体检：预渲染报告页 → `skill-catalog.json` + 领域文件（精简体检）→ `#/repo/<owner>/<repo>` 即时体检（等 ≤15 秒）→ 固定话术「暂时无法获取」；`lookup` 查不到的一律不编造。
  - 雷达：`skill-radar.json` → `raw.githubusercontent.com` 同路径 → 首页 HTML「本周异动雷达」→ 固定话术；四组全空且用户给了领域时回退领域榜单并明确说明不是雷达上榜。
- **要持续做的**：
  - 站点改版（报告页字段改名、首页模块调整）→ 同步更新 SKILL.md 的字段清单与「回退页面」段落。
  - 若新增/改名领域 key 或仓库字段 → 同步改 `scripts/build-skill-digest.mjs`、`tests/skill-digest.test.mjs`、SKILL.md 的字段说明。
  - 测试时主动模拟失败：拦截 `skill-radar.json` / 用不存在的仓库名，确认走回退而不是卡住或瞎编。
  - 保持 `verify-seo.mjs` 全绿（本次构建 532 个页面、1182 个文件、24.21 MiB，远低于 Pages 1 GiB 上限）。

### c) 体验与转化
- 看「用户最常见的 3 种输入」（Tabbit 后台 / 试跑记录），把它们补成默认示例（例如最常见的仓库名或领域）。
- 每次只改一个变量（表格列、每组条数、话术），用 A/B 两天数据对比有效运行人数与二次使用。
- 输出规范：结论先行、表格 ≤ 6 列、链接直达报告页；不输出寒暄和长免责声明。
- 标题/简介/封面每 3 天复盘一次，保留数据最好的版本，改动前截图留档。

## 3. 回归检查清单（每次发布前 5 分钟）

- [ ] `npm run typecheck` 通过
- [ ] `npm run lint` 通过
- [ ] `npm test` 通过（当前基线：ts 91 项 + mjs 46 项，含 `tests/skill-digest.test.mjs` 5 项；全部通过）
- [ ] `npm run build` 通过，日志里出现 `[skill-digest] radar groups=... catalog=262 repos across 9 domains` 且 `[verify-seo] OK`
- [ ] `public/data/skill-radar.json`、`skill-catalog.json`、`skill-catalog/*.json` 为构建产物（已加入 `.gitignore`，不提交），`npm run build` 后在 `dist/data/` 中存在
- [ ] `tests/skill-digest.test.mjs` 通过（校验生成器输出结构、体积、覆盖全部 262 仓、写入临时目录）
- [ ] 6 条测试 Prompt 全部重跑通过，请求数与耗时无退化
- [ ] `skills/examples.md`、`skills/README.md` 与 SKILL/prompt 内容一致（名称、简介、默认参数）
- [ ] 修改已同步到 Tabbit 妙招内容页（保存后截图），确认仍为「公开」

## 4. 版本节奏

| 版本 | 时间 | 内容 | 状态 |
| --- | --- | --- | --- |
| **V1.0** | 2026-12-31 上午 | 妙招「开源项目体检官」上线（读报告页 HTML 版），可被搜索并成功运行 | 已完成（上一轮） |
| **V1.1** | 2026-12-31 ~ 2027-01-03 | `scripts/build-skill-digest.mjs` 构建时生成 `skill-radar.json` + `skill-catalog*.json` 并接入 `npm run build`；体检妙招升级（默认 `astral-sh/uv` + 报告页→目录摘要→即时体检降级链 + 对比走目录）；新增「本周开源雷达」妙招；6 条用例；本日志 | **本次已完成并本地验证，待推送 / 待部署 / 待上线** |
| （冻结期） | 2027-01-04 ~ 01-06 | 只修致命问题（数据文件 404、报告页全挂），不改结构、不改默认参数 | — |
| **V1.2** | 2027-01-07 ~ 01-12 | 传播与体验打磨：标题/简介 A/B、首句示例、表格列微调、常见仓库/领域补进 SKILL.md | — |
| **V1.3** | 2027-01-13 ~ 01-14 | 冻结回归：6 条全过 + 新设备实测 + 后台确认公开与已参赛 | — |
| **封板** | 2027-01-15 12:00 前 | 确认两个妙招均「公开 + 已提交参赛」，不再改任何内容 | — |

## 5. 迭代记录

| 日期 | 版本 | 变更内容 | 测试结果 | 体积 / 耗时 | 备注 |
| --- | --- | --- | --- | --- | --- |
| 2026-12-31 | V1.0 | 首版妙招「开源项目体检官」`skills/openrank-repo-checkup/{SKILL.md,prompt.md}` + README 入口 | 人工试跑通过 | 报告页 HTML ~48 KB/个 | 仅读页面，多仓对比需打开多个页面 |
| 2026-12-31 | V1.1 | 新增 `scripts/build-skill-digest.mjs`（纯函数 `buildSkillDigest` + CLI），构建时生成 `public/data/skill-radar.json`（17.6 KB，四组各 6 条）、`public/data/skill-catalog.json`（11.3 KB，含 262 仓 `lookup`）、`public/data/skill-catalog/<9 个领域>.json`（2.8–26.8 KB，合计 143.9 KB），产物不入库（写入 `.gitignore`）；`package.json`：`build` 前置 `node scripts/build-skill-digest.mjs`，新增 `skill:digest`；新增 `tests/skill-digest.test.mjs`（5 项）；升级体检 SKILL/prompt（默认 `astral-sh/uv`、目录摘要兜底、对比走目录）；新增「本周开源雷达」`skills/openrank-weekly-radar/{SKILL.md,prompt.md}`；新增 `skills/examples.md`；重写 `skills/README.md`；新增本日志 | `npm run typecheck` 0 错误；`npm run lint` 0 错误；`npm test` 全部通过（ts 91/91 + mjs 46/46，含新增 5 项）；`npm run build` 通过，`[verify-seo] OK canonicalPages=532 files=1182 dist=24.21 MiB` | radar 17.6 KB / catalog 11.3 KB / 单领域 2.8–26.8 KB，均为单次请求；构建耗时未明显变化（vite 4.4 s） | 向后兼容：只新增构建期生成的 `dist/data/skill-*.json` 与脚本，未改动任何既有页面、既有 JSON 与路由；`index.json < 250 KB` 等既有测试全部仍通过 |

> 后续每次记录一行；推送并等 GitHub Pages 部署完成后，请把「本地验证」更新为线上 `https://lishangye.github.io/OpenRank/data/skill-radar.json` 的实测结果（状态码 / 体积 / `generatedAt`）。
