# Tabbit 妙招发布说明

本目录是 OpenRank 在 [Tabbit](https://www.tabbit.com/) 妙招市场（Skills Market）发布技能所需的原始文件，按妙招类型分成两份，内容等价、可任选其一或都发布：

| 妙招类型 | 文件 | 说明 |
| --- | --- | --- |
| 任务妙招（Agent Skill，推荐） | [openrank-repo-checkup/SKILL.md](./openrank-repo-checkup/SKILL.md) | 由模型调用，会实际打开 OpenRank 报告页读取数据，支持单仓库体检、多项目对比、本周雷达三种用法 |
| 提示词妙招 | [openrank-repo-checkup/prompt.md](./openrank-repo-checkup/prompt.md) | 含变量 `{{仓库}}`，在对话中直接粘贴或经妙招调用 |

## 发布时填写的内容

- **名称**：开源项目体检官
- **简介**（≥15 字，建议直接使用）：

  > 想判断一个 GitHub 开源项目靠不靠谱？给出仓库链接，立刻生成基于真实指标的五维健康体检报告：健康分与结论、风险信号、实时活跃度和 6 个月趋势预测，还能对比 2–3 个候选项目该怎么选。

- **类型**：任务妙招（推荐）或提示词妙招
- **指令内容**：粘贴对应文件全文（`SKILL.md` 含 frontmatter；提示词妙招粘贴 `prompt.md`）
- **封面**：选一张能体现「开源项目体检」主题的图（例如站点首页五维雷达图 / 体检报告截图，或自制的雷达图 + 听诊器插画），不要用无关风景图
- **公开范围**：公开（广场可见），不要选「仅链接可见」——否则活动不计入使用量

## 使用示例

- `/开源项目体检官` → `astral-sh/uv 这个项目健康吗，适合引进生产吗？`
- `/开源项目体检官` → `https://github.com/facebook/react 和 https://github.com/vuejs/core 怎么选`
- `/开源项目体检官` → `最近有哪些值得关注的新开源项目？`

## 说明

- 妙招的数据全部来自线上站点 `https://lishangye.github.io/OpenRank/`（报告页 `/repo/<owner>/<repo>/`，未收录仓库走 `#/repo/<owner>/<repo>` 客户端即时体检，对比页 `#/compare?repos=...`）。
- 站点保持纯静态、无登录，妙招不依赖任何密钥；数据随 GitHub Pages 每日刷新。
- 更新 `SKILL.md` 或 `prompt.md` 后，需要同步更新妙招内容（版本更新不会重置已有使用量）。
