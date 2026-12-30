# 功能与路由详情

[返回 README](../README.md)

整个站点 **100% 静态**：React 19 + Vite + TypeScript，构建时为 GitHub Pages `/OpenRank/` 子路径生成独立中英文静态页面（路径路由 `/repo/<owner>/<repo>/`、`/rankings/`、`/en/...`），并继续兼容旧 hash 路由，无后端、无数据库、无登录；数据由 Node 22 脚本在构建/CI 阶段离线生成到 `public/data/`，可直接部署 GitHub Pages 或任意静态托管。SEO、sitemap、验证与回滚细节见 [SEO 与静态生成](seo.md)。

## 当前功能与路由

- **可索引路径路由（静态生成）**
  - 首页 `/OpenRank/`（中文）与 `/OpenRank/en/`（英文）；项目体检报告 `/OpenRank/repo/<owner>/<repo>/` 与 `/OpenRank/en/repo/...`；排行榜 `/OpenRank/rankings/`、`/rankings/languages/`、`/rankings/topics/` 及对应 `/en/` 路径。首包 HTML 由构建期生成，含独立 H1、摘要、真实指标、数据日期、来源、相关项目与可爬 `<a href>` 内链；无需 JS 即可阅读和遍历全部项目。
  - **语言与技术栈/主题排行榜**：基于目录真实语言、Topics、健康分与 Stars 统计，页面说明排名方法、样本和更新时间，只生成有数据的榜单；不生成空榜。
  - 规范项目路径统一小写；原始大小写提供 `noindex` 跳转别名；`404.html` 为 `noindex` 兜底，不依赖服务器 rewrite。
- **旧 hash 路由兼容**
  - `#/repo/<owner>/<name>`、`#/dev`、`#/dev/<username>`、`#/compare?repos=...` 及既有分享链接继续可用；开发者用户名、临时体检、对比参数与个人状态页面不索引（客户端 `noindex`）。
- **全站中英 UI 切换**
  - 顶部导航提供 `中文 / EN` 切换按钮；在可索引路径页同步切换中英文 URL，语言路径优先于 `localStorage`（`openrank:lang`），并支持浏览器前进/后退；旧 hash 路由仍支持 `?lang=en` / `?lang=zh` 与本地存储；同步更新 `<html lang>`、`title`、canonical、hreflang 与 JSON-LD；详情页行动建议语言默认跟随全局语言。
- **首页 `/`（旧 `#/`）**
  - 标题「OpenRank · 开源项目体检与选型雷达」、大搜索框、数据更新时间/实时抓取时间与覆盖率；
  - 「本周异动雷达」：`上升最快` / `值得关注的新项目` / `风险预警` / `预测上升` 四组卡片（来自 `insights.json`，每条附数据化理由）；
  - 关注项目变化提示：自上次访问以来收藏项目健康分/结论/OpenRank 变化（保存于本机 localStorage）；
  - **本地用户数据导出 / 导入**：收藏/关注区提供紧凑按钮，可将 favorites、notes、compare 与 action-plan 导出为 JSON，并按「合并 / 覆盖」模式导入；导入会严格校验版本、字段类型、仓库名格式与对比篮上限，拒绝格式异常的 payload；
  - 主列表：健康分徽章、结论、五维迷你进度条、风险/预警计数、小号实时状态徽章（最近活跃/半年未更新/停更 >1 年/已归档）与预测方向徽章、领域/语言筛选、排序（健康分 / OpenRank / 活跃 / 增长）、加载更多；
  - **即时体检任意 GitHub 仓库**入口：输入 `owner/repo` 或 GitHub URL，提交后跳转 `#/repo/<owner>/<repo>`；未收录仓库会在浏览器内直连 GitHub + OpenDigger 实时体检；
  - 勾选最多 3 个项目加入对比篮，底部固定「对比」栏；求体检入口。
- **仓库体检报告 `#/repo/<owner>/<name>`**
  - 目录内仓库按需加载单仓库详情分片并内存缓存；未收录仓库自动触发浏览器实时体检（最多 2 次 GitHub 请求 + 10 项 OpenDigger 并发请求，6 小时 localStorage 缓存），带加载态、可选 `sessionStorage` Token、404 / 403 限流 / 网络错误明确提示；
  - OpenDigger 历史指标不可用（404 / CORS / 网络）时进入「GitHub 实时活性诊断模式」，仍展示实时信号、活跃状态与活跃分、风险标记与行动建议，并保留求体检/提交收录入口；
  - 结论 + 综合健康分 + 置信度/覆盖率 + 五维雷达图与维度条；
  - 规则生成的数据化摘要（如已存 LLM 点评也会显示）；
  - 风险信号与提示（含 evidence）；
  - **实时信号 / Live signals**：GitHub REST 抓取时间、最近推送/更新、最新 Release、未关闭 Issue、Forks、归档/禁用、License、默认分支、Homepage、Topics 与实时风险标记，明确标注与 OpenDigger 最新采样月的时间差异；实时字段不参与五维历史分计算，但作为健康模型 v1.1 的显式护栏，对已归档/禁用或长期停更仓库限制最终得分上限与结论（同时保留历史校准分）；
  - 关键指标与证据表（最新 / 近 3 月均值或合计 / 近 3 月环比）；
  - OpenRank / Activity / 月度 Stars 趋势图 + 可展开的最近 12 期完整月度表；
  - **趋势预测 / Forecast**：历史实线 + 预测虚线 + 不确定性区间图表、一句话结论、方法/回测 MAPE/置信度与口径说明；短序列/缺失时显示不可用原因而不虚构数据；
  - **行动建议 / Action plan**：中英切换（默认跟随全局语言）、适合谁提示、按优先级排序的规则建议（依据/步骤/链接），可勾选完成并保存在本机 localStorage；
  - **README 健康徽章**（仅目录内仓库）：展示 shields.io endpoint 徽章预览与可一键复制的 Markdown 片段，指向 `https://img.shields.io/endpoint?url=https://lishangye.github.io/OpenRank/badges/<slug>.json` 并跳转到 `#/repo/<owner>/<repo>`；
  - 同类项目推荐（同领域优先，其次同语言），可一键加入对比；
  - 关注按钮、个人笔记、复制 Markdown 报告、下载 `.md` 报告（含实时信号、预测、行动建议与勾选状态）、GitHub / OpenDigger 外链；
  - 每个维度的指标构成、权重与数据口径说明。
- **项目对比 `#/compare?repos=a/b,c/d[,e/f]`（不索引）**
  - 支持 2–3 个仓库；仅按需加载这 2–3 个仓库的详情分片，未收录仓库走浏览器实时体检兜底；缺失/非法仓库会提示并忽略，超过 3 个会截断提示；
  - 侧边并排对比五维、综合健康分、OpenRank、Stars、Activity、参与者、Issue 7 天响应率、新增贡献者、数据覆盖、置信度、风险/预警数、OpenRank 6 个月预测与实时信号；
  - 每行最优高亮；自动生成「怎么选」结论；可复制分享链接、移除项目。
- **开发者侧写 `#/dev` 与 `#/dev/<username>`（不索引）**
  - 首页 hero 按钮、导航「开发者侧写」、首页推荐卡片与页脚均有入口；`#/dev` 立即渲染、不等待 `index.json` 加载完成，目录索引在后台加载后再填充项目匹配；提供输入框与示例账号（antfu / torvalds / sindresorhus），`#/dev/<username>` 为可分享 hash 链接；
  - 浏览器直接调用 GitHub 公开 REST API（`GET /users/{login}` + 最多 2 页 `GET /users/{login}/repos?per_page=100&sort=pushed`，单次查询 ≤3 次请求），带加载骨架、404/403/429 限流/网络错误提示、重试、重置时间、6 小时 localStorage 缓存与限流时旧缓存回退；
  - 展示六维雷达/条形图（社区影响力、项目产出、维护活跃、技术广度、工程规范、协作开放度，悬停与折叠面板可看公式）、语言/领域/Topics 分布、Top 6 代表仓库；
  - 确定性中文「开发者侧写」：角色标签（前端 / 后端 / 全栈 / AI 应用 / 系统与基础设施 / 移动端 / 数据与工具 / 学习与布道 / 多面手等）、经验阶段（新秀/成长/资深，附谨慎说明）、优势与注意事项；「任务侧写」给出适合参与的协作任务类型、契合度与数据证据；
  - 「项目匹配」基于轻量静态目录索引 `index.json`（后台加载）输出最多 8 个带匹配分、理由、健康分/实时信号/预测徽章与体检报告链接的推荐，带多样性惩罚；「任务 / 学习建议」由主语言、主领域与 top match 规则派生；
  - 可复制分享链接、复制 Markdown、下载 `.md`（包含侧写、六维表、Top 仓库、任务侧写、项目匹配与建议）；
  - 高级选项提供可选 GitHub Token（`type=password`，仅存 `sessionStorage`，仅发送到 `api.github.com`，不写 localStorage/URL/日志）。
- **求体检 / 推荐仓库**：通过 [Issue 模板](../.github/ISSUE_TEMPLATE/repo_request.md) 提交仓库地址、关注原因与使用场景；首页、详情页、页脚和 README 均有入口。

## 本地存储键

仅保存在当前浏览器，不上传：

| Key | 用途 |
| --- | --- |
| `openrank:favorites` | 关注列表 |
| `openrank:notes` | 个人笔记 |
| `openrank:compare` | 对比篮（最多 3 个） |
| `openrank:favorites-snapshot` | 关注项目上次快照，用于展示变化 |
| `openrank:action-plan` | 详情页行动建议勾选进度（按仓库保存） |
| `openrank:dev-cache:<login>` | 开发者侧写 GitHub 公开数据缓存（TTL 6 小时，支持限流旧缓存回退） |
| `openrank:live-repo-cache:<owner>/<repo>` | 浏览器即时体检结果缓存（TTL 6 小时） |
| `openrank:lang` | 界面语言（`zh` / `en`） |

`sessionStorage`（关闭标签页即清除）：

| Key | 用途 |
| --- | --- |
| `openrank:github-token` | 开发者侧写与即时体检可选 GitHub Token（仅用于 `api.github.com` 请求，不写 localStorage/URL/日志） |

## 相关文档

- 健康分、风险信号、异动雷达与行动建议：[健康模型](health-model.md)
- 实时 GitHub 信号与 6 个月趋势预测：[实时信号与趋势预测](forecast-and-live.md)
- 开发者侧写与项目匹配：[开发者侧写与项目匹配](developer-profile.md)
- 数据来源、同步与限制：[数据来源与同步](data-pipeline.md)
