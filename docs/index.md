# 文档索引

《星烬：长夜回响》的文档总目录。本文说明**有哪些文档、各管什么、去哪里找、如何更新**。

最后更新：2026-12-25。项目当前版本：**v0.2.0 · M2 第一章「眠风原」垂直切片**（M3 未开始；C-02 第二章规则原型评审附条件通过、可进入试玩准备；简化试玩口径已确认，独立灰盒与一页主持卡已交付，待一轮 3–5 人信号试玩；未接入正式游戏）。

---

## 1. 按目的找文档

| 我想…… | 先看 | 然后可以看 |
|---|---|---|
| 了解这是什么游戏、怎么运行、怎么玩 | 根目录 [README.md](../README.md) | [design-baseline.md](product/design-baseline.md) |
| 了解完整版的世界观、三章谜题、规则与完整版验收清单 | [design-baseline.md](product/design-baseline.md) | [roadmap.md](planning/roadmap.md) |
| 了解**现在**的代码怎么跑、有哪些模块、参数、数据格式、调试钩子 | [code-overview.md](engineering/code-overview.md) | 归档 [m2-slumberwind.md](archive/m2-slumberwind.md) |
| 做工程维护、技术选型，判断要不要换框架 | [maintainability-roadmap.md](engineering/maintainability-roadmap.md) | [backlog.md](planning/backlog.md) 的 E 系列 |
| 做产品设计，加入正能量、益智、挑战与寓教于乐的内容 | [vision-and-learning.md](product/vision-and-learning.md) | [backlog.md](planning/backlog.md) 的 C 系列 |
| 了解第二章「镜湖回廊」的益智规则原型、可解性验证与试玩问题 | [chapter-02-mirror-lake-prototype.md](product/chapter-02-mirror-lake-prototype.md) | [backlog.md](planning/backlog.md) 的 C-02；[设计评审记录](decisions/c02-mirror-lake-review.md)；[试玩灰盒](../prototypes/mirror-lake/greybox/README.md)；[prototypes/mirror-lake/README.md](../prototypes/mirror-lake/README.md) |
| 知道未来往哪走、下一步做什么、怎么验收 | [roadmap.md](planning/roadmap.md) 与 [backlog.md](planning/backlog.md) | [maintainability-roadmap.md](engineering/maintainability-roadmap.md) |
| 查看历史实施记录、旧版验证数据与旧文档原文 | [归档文档](#4-归档文档只读) | `docs/media/` 精选截图 |

---

## 2. 现行文档目录

| 文档 | 位置 | 职责 | 状态与更新时机 |
|---|---|---|---|
| [项目入口 README](../README.md) | 仓库根 | 是什么、立即游玩、操作、常用命令、文档导航 | 精简后的项目门面；每次发版或入口信息变化时更新 |
| [设计基线](product/design-baseline.md) | `docs/product/` | 完整版世界观、三章叙事、玩法规则、视听与技术边界、M0–M5 原始定义、M5 验收清单（长期目标） | 现行设计基线 v0.1（由旧《开发文档》第 1–10 节拆出）；设计规则变化时更新 |
| [产品愿景与益智教育设计框架](product/vision-and-learning.md) | `docs/product/` | 正能量、益智、挑战、趣味、寓教于乐的定位、设计原则、机制工具箱、章节设想、学习目标矩阵、试玩验证方法 | v0.1.1 草案（2026-12-19 新写；同日确认教育侧重与目标人群）；**设想不等于已立项**；R-01 其余项评审后更新 |
| [第二章「镜湖回廊」益智规则原型（C-02）](product/chapter-02-mirror-lake-prototype.md) | `docs/product/` | C-02 的规则规格、四关递进谜题、倒影预演、可解性验证与待验证假设/试玩问题 | v0.3 试玩简化（2026-12-25；**评审附条件通过、可进入试玩准备**）；不修改正式设计基线或代码；独立原型在 `prototypes/mirror-lake/`，未接入正式游戏 |
| [C-02 镜湖回廊规则原型设计评审记录](decisions/c02-mirror-lake-review.md) | `docs/decisions/` | C-02 设计评审：D1–D4 决定、附条件、行动项、未覆盖项与复审条件 | v1.1（2026-12-25；D4 已按简化口径修订）；**附条件通过，可进入试玩准备；不是 G-01 通过** |
| [C-02 试玩灰盒与一页主持卡](../prototypes/mirror-lake/greybox/README.md) | `prototypes/mirror-lake/greybox/` | 独立单文件灰盒（[index.html](../prototypes/mirror-lake/greybox/index.html)：四关、转镜、共鸣、实时倒影、三类反馈、三档提示、遮罩对比、内存统计）与 [一页主持卡](../prototypes/mirror-lake/greybox/TRIAL_KIT.md) | v0.1 试玩灰盒（2026-12-25；四关通关冒烟通过，0 页面错误、0 外部请求）；不联网、不保存、不接入正式游戏；**待一轮 3–5 人信号试玩** |
| [当前代码结构说明](engineering/code-overview.md) | `docs/engineering/` | 仓库文件地图、启动/构建、主循环与状态、控制器/相机/碰撞、关卡与章节规则、画面与音频、界面、存档设置格式、测试与调试钩子、现状维护观察 | 描述**当前代码**；修改模块职责、参数、数据格式或测试入口时同步更新 |
| [工程可维护性与技术路线计划](engineering/maintainability-roadmap.md) | `docs/engineering/` | 工程现状评估、不变量、三阶段计划与验收、明确不做的事、网页上限与 Three.js 选型判断、引擎切换触发条件、风险与度量 | v0.1 计划（2026-12-19 新写）；阶段完成后更新进展 |
| [未来计划（长期路线图）](planning/roadmap.md) | `docs/planning/` | 当前坐标、阶段路线、各阶段出口、关键决策门、产品框架如何融入、版本与范围假设 | v0.1（2026-12-19 新写）；阶段完成或决策门有结论时更新 |
| [未来工作（工作包清单）](planning/backlog.md) | `docs/planning/` | 可执行待办：E 工程、C 产品内容、R/G 评审与试玩门；编号、优先级、依赖、完成定义、状态 | v0.1.4（2026-12-19 新写；2026-12-25 记录 C-02 交付、设计评审与试玩简化/灰盒落地）；C-02 评审附条件通过、灰盒与主持卡已交付待 3–5 人信号试玩；C-04/C-05 前序已简化；其余工作包待办/待评审 |
| 文档索引（本文） | `docs/index.md` | 导航、归档说明、职责边界、维护约定 | 新增/移动文档时更新 |

---

## 3. 现行文档的职责边界（避免重复与冲突）

| 内容类型 | 唯一权威来源 | 其他文档怎么做 |
|---|---|---|
| 完整版要做什么、世界观、规则目标、M5 完整版验收清单 | [design-baseline.md](product/design-baseline.md) | 引用，不重复抄写 |
| **当前**代码事实、参数、类/接口、存档格式、命令、已验证/未验证边界 | [code-overview.md](engineering/code-overview.md) | 计划文档引用它；若与设计基线不一致，**现状以代码说明为准，目标以设计基线为准** |
| 产品价值主张、益智与教育原则、章节玩法设想、学习目标与评估方法 | [vision-and-learning.md](product/vision-and-learning.md) | 计划与工作包引用；明确标注哪些是已实现、基线条目、设想 |
| 工程“为什么这样做、分几步、如何验收、技术选型” | [maintainability-roadmap.md](engineering/maintainability-roadmap.md) | 路线图引用阶段，backlog 引用工作包编号 |
| 长期方向、阶段顺序、出口标准、决策门 | [roadmap.md](planning/roadmap.md) | backlog 的工作包服务这些阶段；不把待办写成已承诺的交付日期 |
| 下一步具体工作包、依赖、状态、完成定义 | [backlog.md](planning/backlog.md) | 其他文档如需任务细节，链接到编号 |
| 历史事实：M1/M2 验证记录、旧版设计原文、旧变更记录、旧 README | `docs/archive/` | 只读；新结论写入现行文档，不改归档 |

---

## 4. 归档文档（只读）

归档文件保持历史原样，**不再更新**。文中“本版/本轮/当前/下一步”等措辞均指当时阶段，不代表现在。归档内部的相对链接按当时所在位置（仓库根或 `docs/`）解释。

| 归档文件 | 内容 | 说明 |
|---|---|---|
| [dev-doc-v0.3.md](archive/dev-doc-v0.3.md) | 旧《开发文档》v0.3 完整原文（463 行）：设计基线 v0.1 + M1 记录 v0.2 + M2 记录 v0.3 + 变更记录 | 2026-12-18 的上一版单一开发文档；**逐字节原样归档**。原第 360 行标题前有一处残留符号 `+`，作为历史原稿保留不改 |
| [readme-v0.2.0.md](archive/readme-v0.2.0.md) | 旧根目录 README 原文（v0.2.0 时期，含图片、详细画面/音频说明与验证摘要） | 原文正文保留；顶部仅加了归档说明头 |
| [m1-whitebox.md](archive/m1-whitebox.md) | M1 记录：第 12 节（12.1–12.5）出口对照、关键参数、验证（24 单测 / 22 E2E）、范围差异、下一阶段建议 | 摘自旧开发文档，正文保持原文；仅把 `../release/index.html` 链接改写为 `../../release/index.html` 以在归档目录可点 |
| [m2-slumberwind.md](archive/m2-slumberwind.md) | M2 记录：第 13 节（13.1–13.8）出口对照、第一章关卡/状态机、画面音频、界面、验证（55 单测 / 24 E2E）、验证局限、差异与下一阶段建议 | 摘自旧开发文档，正文保持原文；仅去掉标题前残留符号 `+`（已在文件头注明） |
| `docs/media/`（6 张图） | 主菜单、滑翔光翼、风纹碑解读、风车台光站、风车唤醒、灯塔完成 | 精选自 E2E 实机截图，供门面与归档展示 |

### 旧路径迁移对照

| 旧位置 | 现在去哪里 |
|---|---|
| `docs/开发文档.md` | **不再存在此路径**（`git mv` 重命名）。完整原文：[dev-doc-v0.3.md](archive/dev-doc-v0.3.md)；仍有效的设计规则：[design-baseline.md](product/design-baseline.md)；历史实施记录：[m1-whitebox.md](archive/m1-whitebox.md)、[m2-slumberwind.md](archive/m2-slumberwind.md) |
| 旧版根 `README.md`（v0.2.0 时期） | 原文归档为 [readme-v0.2.0.md](archive/readme-v0.2.0.md)；现行 [README.md](../README.md) 已精简为门面与导航 |
| 旧《开发文档》第 11 节变更记录（v0.1–v0.3） | 保留在 [dev-doc-v0.3.md](archive/dev-doc-v0.3.md) 原文中；新的文档体系变更记录见本文第 6 节 |

---

## 5. 文档维护约定

1. **语言与命名**：正文用简体中文；目录与文件名用英文小写短横线（如 `maintainability-roadmap.md`）；代码标识符、命令与专有名词（如 Three.js、WebGL2、E2E）保留原文。
2. **登记**：新增、移动或废弃文档时，同步更新本索引；现役文档之间使用相对路径链接，移动目录后须检查全部链接。
3. **事实与计划的区分**：描述现状必须有依据（代码、命令、实测记录）；计划与设想必须标注“建议 / 待办 / 待评审 / 未实现”；禁止把计划写成已完成。
4. **数字带口径**：验证结果写明日期、环境与局限；历史数字不冒充当前结果；代码规模写明统计口径与日期。
5. **何时改哪份**：
   - 玩法规则、世界观、验收标准变化 → 更新 `product/design-baseline.md`（并记录变更）。
   - 代码结构、参数、接口、存档/设置字段、测试入口变化 → 更新 `engineering/code-overview.md`。
   - 完成阶段里程碑、范围调整、决策门结论 → 更新 `planning/roadmap.md` 与 `planning/backlog.md`。
   - 产品方向、益智/教育原则或学习目标变化 → 更新 `product/vision-and-learning.md`，保持与设计基线一致。
   - 工程现状、技术选型或阶段计划变化 → 更新 `engineering/maintainability-roadmap.md`。
6. **归档只读**：归档原文不改写；发现归档中的笔误或需要澄清，在当前文档或本索引说明。历史实施记录里的验证数字、参数快照与局限不再回写。
7. **文档工作不等于实施批准**：[backlog.md](planning/backlog.md) 中的待办需单独认领与排期；文档改动不得顺带修改代码、测试或构建产物。

---

## 6. 本次文档体系变更记录

| 日期 | 变更 |
|---|---|
| 2026-12-19 | **文档体系拆分（只改文档，未动代码、测试、构建产物或版本号）。** 建立 `docs/product/`、`docs/engineering/`、`docs/planning/`、`docs/archive/` 四类目录：将旧《开发文档》v0.3 原文完整归档为 `archive/dev-doc-v0.3.md`（`git mv` 自 `docs/开发文档.md`），并抽取 `archive/m1-whitebox.md`、`archive/m2-slumberwind.md`；将旧根 README 原文归档为 `archive/readme-v0.2.0.md`（加归档说明头）；新写现行 `product/design-baseline.md`（旧文档第 1–10 节设计基线，去除历史实现注记并加现状阅读提示）与 `engineering/code-overview.md`（核对 2026-12-19 源码现状）；新写 `product/vision-and-learning.md`、`engineering/maintainability-roadmap.md`、`planning/roadmap.md`、`planning/backlog.md`；重写根 `README.md` 为精简门面与导航；创建本文档索引。旧 `docs/开发文档.md` 路径不再保留重复内容。 |
| 2026-12-19 | **产品框架部分结论（R-01，只改文档）：** 项目负责人确认教育侧重为“思维方法为主、科学原理为辅、温暖的正向情感价值贯穿”，目标人群为“青少年及以上、喜欢治愈系与解谜独立游戏的普通玩家”。已同步更新 `product/vision-and-learning.md`（v0.1.1 草案，第 2、11 节及版本记录）、`planning/backlog.md`（R-01 状态改为“进行中（部分确认）”）与根 `README.md` 的文档导航；其余开放问题仍待设计方拟默认方案后评审。未动代码。 |
| 2026-12-25 | **C-02 第二章「镜湖回廊」规则原型交付（只改文档与独立原型，不改正式游戏）。** 新增 [第二章规则原型](product/chapter-02-mirror-lake-prototype.md) 与独立目录 [prototypes/mirror-lake/](../prototypes/mirror-lake/README.md)：规则规格、四关递进谜题（交付时口径：新增规则类型 1/1/1/0、m4 综合两面镜；同日评审修订为每关新增一个玩法变量，见下条）、14 项纯逻辑可解性/边界测试、待验证假设与试玩问题清单。`planning/backlog.md` 的 C-02 状态改为“待评审（原型已交付 2026-12-25）”，并在根 `README.md` 文档导航中登记；未修改 `src/`、正式测试、构建产物或版本号。 |
| 2026-12-25 | **C-02 规则原型设计评审（只改文档、原型元数据与测试；不改正式游戏）。** 新增 [设计评审记录](decisions/c02-mirror-lake-review.md)：**附条件通过、可进入试玩准备**（不是 G-01）。D1 倒影采用当前镜向几何光路的实时预演；D2 错序时未轮到灯不接应、已亮灯保持；D3 四关每关新增一个玩法变量（m4 记为 two-mirror 双镜协同/第二面镜，规则类型不新增）；D4 试玩载体为纸面测试页→独立灰盒两阶段。规则规格升 v0.2，新增 `newVariable` 元数据并同步测试；`planning/backlog.md` 的 C-02 状态改为“附条件通过（可进入试玩准备）”；未修改 `src/`、正式测试、构建产物或版本号。 |
| 2026-12-25 | **C-02 试玩流程简化与独立灰盒交付（只改文档与 prototypes/mirror-lake/greybox；不改正式游戏）。** 项目负责人确认将试玩前序简化为“**一页提示/反馈卡 → 独立灰盒 → 一轮 3–5 人信号试玩**”：评审记录 D4 修订（纸面测试页不再必经、C-05 只需最小切片、完整 C-04/C-05 可后补或并入试玩报告）；规则规格升 v0.3；backlog 升 v0.1.4 并调整 C-04/C-05 前序；新增独立单文件灰盒 [index.html](../prototypes/mirror-lake/greybox/index.html)（四关通关、错序反馈、重置、倒影遮罩、三档提示、内存记录与总结）与 [一页主持卡](../prototypes/mirror-lake/greybox/TRIAL_KIT.md)、[灰盒说明](../prototypes/mirror-lake/greybox/README.md)；Playwright/Edge 无头冒烟通过（0 页面错误、0 外部请求）；未改 `src/`、正式测试、构建产物或版本号。 |
