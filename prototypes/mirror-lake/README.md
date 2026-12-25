# 镜湖回廊 · C-02 独立纯逻辑原型

> 对应工作包 **C-02**（第二阶段 · **评审附条件通过，2026-12-25；可进入试玩准备，不是 G-01 通过**）。完整规则规格、谜题说明、验证记录与试玩问题清单见 [docs/product/chapter-02-mirror-lake-prototype.md](../../docs/product/chapter-02-mirror-lake-prototype.md)；评审决定与条件见 [C-02 设计评审记录](../../docs/decisions/c02-mirror-lake-review.md)。
>
> **独立原型，不接入正式游戏：** 本目录不导入 `src/`，不被 `index.html`、Vite 或正式 `pnpm test` 引用，也不修改 `package.json`、正式测试或发布产物。评审附条件通过后按简化口径进入试玩准备（一页提示/反馈卡 → [独立灰盒](greybox/README.md) → 一轮 3–5 人信号试玩）；是否接入、如何接入由 E-08 等正式工作包另行排期。

## 能验证什么

- 四关逐级谜题在固定规则下**均可解**：最短操作数为 **1 / 2 / 4 / 5**；所有镜向配置（1 / 2 / 2 / 4 种）被穷举核对。
- 规则内核：回响沿花链传播、日晷镜反射、月牙灯→满月灯顺序、倒影预演、失败不污染进度、回站重置当前小节、完成后不回退。
- **不能验证**：3D 场景可读性、倒影实际渲染、镜头与互动距离、手感、音效、音画性能、6–7 分钟时长；也没有真实玩家试玩数据。

## 运行测试

在仓库根执行（仅用 Node 内置模块，无需安装依赖）：

```bash
node --test prototypes/mirror-lake/test/mirror-lake.test.mjs
```

Node 要求与仓库根一致：`^20.19.0 || >=22.12.0`。最近一次记录：**2026-12-25，Node v24.22.3 / Windows，14 / 14 通过**（约 70 ms）。若 `node` 不在 PATH，使用你的 Node 可执行文件完整路径即可。

## 试玩灰盒（2026-12-25 已交付）

按评审记录 D4 的简化口径，一页提示/反馈卡 + 独立单文件灰盒已交付，可直接双击 [greybox/index.html](greybox/index.html) 试玩（不联网、不保存、不接入正式游戏）：

- 四关、点击/键盘转镜与共鸣、R 重来本关、实时水面倒影、三类反馈与“未应”徽标、三档提示、“遮住水面倒影（先预测）”、只在内存的观察计数与总结页主持人记录文本；
- 使用说明与范围见 [greybox/README.md](greybox/README.md)，一页主持卡见 [greybox/TRIAL_KIT.md](greybox/TRIAL_KIT.md)；
- 构建：`node prototypes/mirror-lake/greybox/build.mjs`；冒烟：`node prototypes/mirror-lake/greybox/smoke.mjs`（Playwright-core + Edge；2026-12-25 四关通关，0 页面错误、0 外部请求）。
- 仍未做真人试玩；灰盒是 2D，不验证 3D 镜头/行走/美术与正式时长。

## 四关一览

| 关 | 标题 | 本关新增玩法变量 | 谜题数据要点 | 最短操作 |
|---|---|---|---|---:|
| m1 | 初响 | 回响传导（`echo`） | 直链、无镜；一次共鸣按 A→B 点亮双灯 | 1（共鸣） |
| m2 | 折光 | 日晷镜转向（`mirror`） | 一镜初始 `/`；转成 `\` 后一次共鸣点亮双灯 | 2（转镜 + 共鸣） |
| m3 | 先后 | 双灯顺序（`order`） | 一镜初始 `\`；先左转点亮月牙 A，再右转点亮满月 B | 4（转→共鸣→转→共鸣） |
| m4 | 镜湖回廊 | 双镜协同（第二面镜，`two-mirror`） | 两镜初始 `\` `/`；先点亮月牙，再让两镜把回响送到满月 | 5（3 次转镜 + 2 次共鸣） |

图例（初始地图）：`.` 空、`~` 回响花链、`S` 源灯、`A` 月牙灯（先）、`B` 满月灯（后）、`/` 与 `\` 为日晷镜初始朝向。地图由 `renderPuzzleMap(puzzle)` 生成，测试核对与数据一致。

> **关于“每次只加一个新变量”（2026-12-25 评审口径）：** 四关每关新增一个**玩法变量**：m1 回响传导（`echo`）→ m2 日晷镜转向（`mirror`）→ m3 双灯顺序（`order`）→ m4 双镜协同/第二面镜（`two-mirror`）。规则**类型**的新增依次为 `echo / mirror / order / 无`：m4 不新增规则类型，但把日晷镜由 1 面增至 2 面（配置空间 2→4）、最短操作 5 步，属于同一规则的第二实例与组合迁移，**不是“无新变量/无新难度”**。测试核对 `newVariable` 与 `mechanics` / `newMechanic` 两套标注，只证标签与解的结构，不证玩家认知负荷（H2/H4 待试玩）。

## 模块地图

| 文件 | 职责 |
|---|---|
| `src/rules.js` | 方向与反射表、`validatePuzzle`、`tracePulse`（纯几何光路）、`resolveStrike`（双灯结算）、`previewReflection`（倒影镜像） |
| `src/puzzles.js` | 四关数据 `PUZZLES`、顺序 `PUZZLE_ORDER`、`getPuzzle(id)`；规则类型与玩法变量标签字段 `mechanics` / `newMechanic` / `newVariable` |
| `src/session.js` | `MirrorLakeSession`：镜向、已亮灯、当前小节完成、`resetSection()`、`nextPuzzle()`、`snapshot()` |
| `src/solver.js` | `enumerateMirrorConfigurations(puzzle)`、`solvePuzzle(puzzle)`：穷举镜向配置并用 BFS 求最短操作序列 |
| `src/render.js` | `renderPuzzleMap(puzzle, mirrorStates?)`：评审阅读与测试对账用 ASCII 地图 |
| `src/index.js` | 原型统一导出（只导出本目录模块） |
| `test/mirror-lake.test.mjs` | 14 项 Node 内置测试 |

## API 速览与最小示例

在 `prototypes/mirror-lake/` 目录下可运行：

```js
import { PUZZLES, MirrorLakeSession, solvePuzzle, renderPuzzleMap } from './src/index.js';

const session = new MirrorLakeSession(PUZZLES, { startIndex: 1 }); // 直接从 m2「折光」开始
console.log(renderPuzzleMap(session.currentPuzzle).join('\n'));
console.log(session.preview());       // 当前镜向的倒影预演（镜像坐标；纯函数，不点亮灯）
console.log(session.strike().type);   // 初始 /：'incomplete'
session.rotateMirror('m1');
console.log(session.strike().type);   // 'solved'

const analysis = solvePuzzle(PUZZLES[3]);
console.log(analysis.minimalActions);                // 5
console.log(analysis.shortestPlans[0].actions);      // 一条最短操作序列
```

### 关键返回语义

- `strike()` 的 `type`：`solved`（全部亮、立起光桥）、`progress`（有新亮灯但未全亮，已亮灯保留在当前会话）、`wrong-order`（提前遇到尚未轮到的灯被拒绝，无新增）、`incomplete`（落空/只经过已亮灯）、`already-solved`（已完成小节再次共鸣）。
- `rotateMirror(id)`：`rotated`（翻转朝向）、`unknown-mirror`、`already-solved`（完成后不改状态）。
- `resetSection()`：未完成时回到初始镜向与零亮灯（`reset` / `changed=true`）；若本就在初始态则返回 `unchanged` / `changed=false`；已完成时 `already-completed` 且不回退光桥。
- `nextPuzzle()`：`advanced` / `locked`（当前未完成）/ `finished`（最后一关完成）。
- `solvePuzzle(puzzle)` 返回 `solvable`、`minimalActions`、`shortestPlans`、`singlePulseSolutions`、`configurations`；其中 `shortestPlans` 是同层同状态去重后 BFS 找到的最短解，不宣称穷举所有等价动作顺序。
- `session.snapshot()` 只是原型内存快照，**不是**正式存档格式，也不应写入 `localStorage`。

## 关键约定速记

- 坐标：`x` 向右、`y` 向下。一次脉冲从源灯按 `source.direction` 出发，逐格进入回响花链；离开花链/越界/成环即停。
- 日晷镜仅两种朝向，每次旋转翻向；`/` 与 `\` 的反射表见 [规则规格 3.2](../../docs/product/chapter-02-mirror-lake-prototype.md)。
- 双灯固定顺序 `requiredOrder = ['moon', 'tide']`。未轮到的灯不接应、不点亮；已亮的灯不熄灭。只有双灯全亮才升起光桥。
- 倒影预演 = 当前各镜朝向下的几何光路的上下镜像：`y' = 2 * reflectionAxisY - y`。纯函数，不改变任何状态。**到达 ≠ 接应**：倒影只显示几何光路，不代表未轮到的灯会点亮（如 m3 初始映到满月灯但不接应）。
- 四关规则类型 `mechanics` 累计集合的相邻差集为 `echo / mirror / order / 无`；玩法变量 `newVariable` 每关恰好一个：`echo / mirror / order / two-mirror`。m4 不新增规则类型，但新增第二面镜变量（配置空间 2→4）；测试仅核对标签，不证明玩家认知负荷。

## 已知边界与后续

- 原型是 2D 单方向格子模型：不涵盖 3D 场景布局、滑翔、平台跳跃、镜头、互动距离与真实倒影渲染。
- 未实现 UI、音频、正式输入绑定、正式存档和 `R`/读档 E2E；会话重置只演示纯逻辑不变量。
- 待验证假设（H1–H8）与试玩问题清单见 [规则规格 7](../../docs/product/chapter-02-mirror-lake-prototype.md)；属 C-02 交付，供 C-04 / C-05 使用，不是试玩结论，也不代表 G-01 通过。
- 评审结论为**附条件通过、可进入试玩准备**（2026-12-25，见 [设计评审记录](../../docs/decisions/c02-mirror-lake-review.md) D4）：按确认的简化口径，一页提示/反馈卡随 [独立灰盒](greybox/README.md)（四关通关冒烟通过、0 页面错误、0 外部请求）内置，下一步是一轮 3–5 人信号试玩；2D 灰盒不能验证 3D 镜头/行走/美术与正式时长。试玩载体不接入正式游戏。
- 正式接入前还需 R-01 余项、C-04、C-05、G-01 以及 E-07/E-08/E-09 等前置按正式排期推进；本目录不参与构建，不进入 `release/index.html`。
