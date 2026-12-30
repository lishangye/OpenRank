# Tabbit 妙招发布说明（OpenRank）

本目录是 OpenRank 在 [Tabbit](https://www.tabbit.com/) 妙招市场（Skills Market）发布技能所需的源文件。共 **2 个选题、每个选题 2 种形态**（任务妙招 + 提示词妙招），内容等价，任选其一或都发布。同一选题的两个文件只需发成 1 个妙招（任务妙招优先，提示词妙招作为备用/低门槛版本）。

| 妙招 | 任务妙招（Agent Skill，推荐） | 提示词妙招 | 一句话定位 |
| --- | --- | --- | --- |
| 开源项目体检官 | [openrank-repo-checkup/SKILL.md](./openrank-repo-checkup/SKILL.md) | [openrank-repo-checkup/prompt.md](./openrank-repo-checkup/prompt.md) | 给出仓库，立刻拿到结论先行的五维健康体检与选型建议，还能对比 2–3 个候选 |
| 本周开源雷达 | [openrank-weekly-radar/SKILL.md](./openrank-weekly-radar/SKILL.md) | [openrank-weekly-radar/prompt.md](./openrank-weekly-radar/prompt.md) | 零输入也能用：一键看本周上升最快、新项目、风险预警与预测上升四组榜单 |

配套文件：

- [examples.md](./examples.md)：每个妙招 3 条开箱即用的测试 Prompt（正常 / 空结果 / 边界）+ 回归检查清单
- [`../ITERATION_LOG.md`](../ITERATION_LOG.md)：每次「构建 → 实测 → 修复 → 优化」的记录

## 数据来源（零配置）

- 体检：预渲染报告页 `https://lishangye.github.io/OpenRank/repo/<owner>/<repo>/`（无需 JS）；兜底用精简 JSON `…/data/skill-catalog.json` + `…/data/skill-catalog/<domain>.json`（匿名、CORS 开放、合计约 150 KB，单领域 3–27 KB）；未收录仓库走 `#/repo/<owner>/<repo>` 即时体检。
- 雷达：`https://lishangye.github.io/OpenRank/data/skill-radar.json`（约 17 KB，一次请求拿四组榜单）；回退首页「本周异动雷达」。
- 精简 JSON 是构建产物（不提交入库）：`npm run build` 会先运行 `scripts/build-skill-digest.mjs` 自动重新生成，随 GitHub Pages 每日数据同步一起刷新，无需手工维护。
- 不需要任何 API Key、登录或本地依赖。

## 发布时填写的内容

### 妙招 C：开源项目体检官

- **名称**：开源项目体检官
- **简介**（≥15 字）：

  > 想判断一个 GitHub 开源项目靠不靠谱？给出仓库链接或名称，立刻生成基于真实指标的五维健康体检报告：健康分与结论、风险信号、实时活跃度和 6 个月趋势预测，还能对比 2–3 个候选项目该怎么选。

- **类型**：任务妙招（推荐）或提示词妙招
- **指令内容**：粘贴对应文件全文（`SKILL.md` 含 frontmatter；提示词妙招粘贴 `prompt.md`）
- **封面**：五维雷达图 / 体检报告主题（可用 `tabbit-参赛包/01-OpenRank-开源项目体检官/cover.png`）
- **公开范围**：公开（广场可见），不要选「仅链接可见」

### 妙招 D：本周开源雷达

- **名称**：本周开源雷达
- **简介**（≥15 字）：

  > 不用输入任何仓库，一键查看本周最值得关注的 GitHub 开源项目：上升最快、新项目雷达、风险预警、未来 6 个月预测上升四组榜单，每条都有数据化理由和体检报告链接，支持按领域和语言筛选。

- **类型**：任务妙招（推荐）或提示词妙招
- **指令内容**：粘贴对应文件全文
- **封面**：雷达 / 趋势主题（可沿用体检封面或单独制作）
- **公开范围**：公开（广场可见）

## 使用示例

- `/开源项目体检官` → `astral-sh/uv 这个项目健康吗，适合在生产里用吗？`
- `/开源项目体检官` → `react、vue、svelte、angular 四个项目帮我选一个用来学习`
- `/本周开源雷达` → 直接发送（空输入）
- `/本周开源雷达` → `只看 Rust 语言的区块链风险项目`

## 说明

- 妙招的数据全部来自线上站点 `https://lishangye.github.io/OpenRank/`，无需登录，不依赖任何密钥。
- `skill-radar.json` / `skill-catalog*.json` 是站点数据的精简投影，与页面口径一致；`generatedAt` 超过 7 天时妙招会主动提示「可能不是最新」。
- 更新 `SKILL.md` 或 `prompt.md` 后，需要同步更新妙招内容（版本更新不会重置已有使用量）。
