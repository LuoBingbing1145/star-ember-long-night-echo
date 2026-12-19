# 当前代码结构说明

> **对应版本：** v0.2.0 · M2 第一章「眠风原」垂直切片（最后核对：2026-12-19）。
> **用途：** 说明仓库**现在**由哪些文件组成、运行时如何协作、有哪些规则与数据格式、如何测试和调试。本文只描述已存在的代码，不描述未来实现；规划见 [maintainability-roadmap.md](maintainability-roadmap.md)、[roadmap.md](../planning/roadmap.md) 与 [backlog.md](../planning/backlog.md)。
> **同源材料：** 旧版《开发文档》的 M1/M2 实现记录已归档为 [m1-whitebox.md](../archive/m1-whitebox.md) 与 [m2-slumberwind.md](../archive/m2-slumberwind.md)；设计目标见 [design-baseline.md](../product/design-baseline.md)。

---

## 1. 项目概览

| 项目 | 现状 |
|---|---|
| 类型 | 第三人称 3D 平台跳跃 + 光影解谜，原生 JavaScript（ES 模块） |
| 渲染 | Three.js（`package.json` 声明 `^0.187.0`） |
| 构建 | Vite `8.x` + `vite-plugin-singlefile`，输出单文件 `dist/index.html`，再由脚本复制为 `release/index.html` |
| 版本 | `0.2.0`（见 [package.json](../../package.json) 与 [config.js](../../src/core/config.js) 的 `VERSION`） |
| 运行环境 | Node.js `^20.19.0 \|\| >=22.12.0`、pnpm；桌面版 Chrome / Edge，需要 WebGL2，1280×720 及以上 |
| 资源策略 | 场景、模型、角色、音频全部程序化生成；不加载外部图片、模型、字体或音频文件；无网络请求 |
| 交付物 | [release/index.html](../../release/index.html)（约 930 KiB，脚本/样式全部内联，可直接双击离线运行） |
| 代码规模（2026-12-19 统计） | `src/` 约 1.54 万物理行（含注释与空行），其中 `overlay.css` 约 3,615 行；`index.html` 560 行 |

> 代码规模为按文件行数统计的口径，仅用于识别体量与维护风险，不是质量指标。

---

## 2. 仓库目录与模块地图

```text
index.html                     语义化 UI 覆盖层 DOM + #scene-canvas 画布（560 行）
src/
  main.js                      入口：WebGL2 探测、全局错误收集、装配 OverlayUI 与 Game、暴露调试钩子
  core/                        与渲染解耦的核心：配置、主循环、角色规则、章节状态、存档、设置、后处理
  player/                      PlayerController（纯逻辑控制器）与 StarEmberAvatar（程序化角色与动画）
  camera/rig.js                第三人称轨道相机、防穿模与近距可见度
  world/                       第一章关卡数据、场景 MoorWorld、道具工厂 props、视觉小工具
  audio/audio.js               程序化 Web Audio 音频导演
  ui/overlay.js, overlay.css   覆盖层控制器与样式
tests/
  unit/*.test.mjs              6 个单元测试文件（Node 内置 test runner）
  e2e.mjs                      Edge 无头端到端验收（playwright-core 驱动）
  run-all.mjs                  先单元测试、再端到端验收的一键入口
scripts/package-release.mjs    单文件发布检查与复制到 release/
docs/                          文档体系（索引见 docs/index.md）与 docs/media 截图
release/index.html             已构建的离线单文件（提交在仓库内）
vite.config.js                 Vite 单文件配置
package.json / pnpm-lock.yaml  脚本与依赖锁定
```

### 2.1 逐文件清单

| 文件 | 行数 | 关键导出 / 职责 |
|---|---:|---|
| [src/main.js](../../src/main.js) | 66 | 启动入口；`probeWebGL2()`；构造 `Game`；暴露 `window.__STAR_EMBER__` |
| [src/core/config.js](../../src/core/config.js) | 59 | `PLAYER`、`CAMERA`、`WORLD`、`RESPAWN`、`SAVE_KEY`、`SAVE_VERSION`、`VERSION` |
| [src/core/game.js](../../src/core/game.js) | 1,227 | `Game`：主状态机、主循环、输入到控制器的桥接、互动、检查点、存档、完成镜头、音频/界面/世界装配 |
| [src/core/chapter.js](../../src/core/chapter.js) | 160 | `ChapterState`：第一章风铃/风车/雾障/灯塔的纯逻辑状态机 |
| [src/core/collision.js](../../src/core/collision.js) | 94 | `aabbFromBox`、`overlapsAABB`、`pointInsideAABB`、`raycastAABBs`（扩张 AABB 射线） |
| [src/core/input.js](../../src/core/input.js) | 174 | `InputController`：键盘、鼠标增量、指针锁定、右键拖动后备 |
| [src/core/save.js](../../src/core/save.js) | 115 | `SaveStore`、`validateSave`、`normalizeSave`、`sanitizeLoadedSave` |
| [src/core/settings.js](../../src/core/settings.js) | 103 | `SETTINGS_KEY`、`QUALITY_OPTIONS`、`SETTINGS_RANGES`、`DEFAULT_SETTINGS`、`normalizeSettings`、`settingsEqual`、`scaledSensitivity`、`SettingsStore` |
| [src/core/postfx.js](../../src/core/postfx.js) | 71 | `PostPipeline`：HDR 合成、泛光、ACES 输出与画质切换 |
| [src/player/controller.js](../../src/player/controller.js) | 224 | `PlayerController`：`reset(spawn)`、`step(dt, input, world)`，不依赖 Three.js |
| [src/player/avatar.js](../../src/player/avatar.js) | 1,515 | `StarEmberAvatar`：分层外观、光翼、围巾光尾、胸火；`notify`、`setCameraVisibility`、`setFeathers`、`snap`、`update` 等 |
| [src/camera/rig.js](../../src/camera/rig.js) | 147 | `CameraRig`：`setAngles`、`handleMouse`、`snap`、`getForward`、`getRight`、`update`、`getVisibilityFactor`、`isCameraInsideSolid` |
| [src/world/course.js](../../src/world/course.js) | 214 | `COURSE`、`BELL_SEQUENCE`、`buildSolidSpecs`、`buildBarrierSpec`、`buildCourseAABBs`、`getStation`、`getPlatform`、`getBell`、`getExpectedOrder`、`getOrderLabels`、`serializeCourse` |
| [src/world/moorworld.js](../../src/world/moorworld.js) | 1,153 | `MoorWorld`：天空、光照、平台、草丛野花、光站、建筑道具装配、引导光点、云与远景、光尘及状态更新 |
| [src/world/props.js](../../src/world/props.js) | 3,493 | 道具工厂：`createWindmill`、`createWindStele`、`createWindChime`、`createLighthouse`、`createWardenEcho`、`createFogCurtain`、`createAmbientMotes` |
| [src/world/visual-utils.js](../../src/world/visual-utils.js) | 102 | `getGlowTexture`、`makeGlowSprite`、`makeLabelSprite` |
| [src/audio/audio.js](../../src/audio/audio.js) | 1,455 | `AudioDirector` 及音频常量、混音与声音构建器（默认导出 `AudioDirector`） |
| [src/ui/overlay.js](../../src/ui/overlay.js) | 1,414 | `OverlayUI`：所有 DOM 覆盖层、回调与状态展示 |
| [src/ui/overlay.css](../../src/ui/overlay.css) | 3,615 | 深靛/暖金视觉、布局、动效、键盘焦点、reduced-motion 与 forced-colors |

---

## 3. 启动、构建与发布流程

### 3.1 启动流程

1. [index.html](../../index.html) 提供全屏 `canvas#scene-canvas`、界面覆盖层 DOM，以及指向 `src/main.js` 的模块脚本。
2. `main.js` 的 `boot()`（DOM 就绪后执行）：
   - 创建 `window.__STAR_EMBER_ERRORS__ = []`，监听 `error` 与 `unhandledrejection` 并收集错误文本。
   - `new OverlayUI(document)` 并 `showBoot()` 显示启动层。
   - `probeWebGL2()`：试创建一个 `webgl2` 上下文后立即释放，确认浏览器支持。
   - 不支持：`ui.showFallback(detail)` 显示中文降级说明，并暴露 `{ version, ready: false, reason: 'webgl2-unavailable' }`，不进入游戏。
   - 支持：构造 `new Game({ canvas, ui })`；把版本、`game`、`snapshot`、`getWorldInfo`、`teleport`、`setCameraAngles`、`debugInteract`、`startNew`、`continueGame`、`pause`、`resume` 暴露到 `window.__STAR_EMBER__`；`ui.hideBoot()`。
   - 初始化异常：`console.error`，`ui.showBootError(...)` 显示中文提示，并暴露 `{ ready: false, reason: 'init-failed', error }`。
3. 单帧运行异常由 `Game` 处理：停表并把错误写入 `window.__STAR_EMBER_LAST_ERROR__`（见 `src/core/game.js` 的循环捕获）。

### 3.2 构建与发布

- [vite.config.js](../../vite.config.js)：`base: './'`、`viteSingleFile({ removeViteModuleLoader: true })`、`target: 'es2022'`、`cssCodeSplit: false`、`assetsInlineLimit` 极大值，产出单个 `dist/index.html`。
- `pnpm build` = `vite build && node scripts/package-release.mjs`。
- [scripts/package-release.mjs](../../scripts/package-release.mjs)：读取 `dist/index.html`，若发现外部 `<script src=...>` 或 `href="http..."` 则报错退出；否则复制为 `release/index.html` 并打印体积。
- 开发服务 `pnpm dev`（`vite --host 127.0.0.1`，默认 `http://127.0.0.1:5173`）；预览服务 `pnpm preview`。
- 发布产物 `release/index.html` 提交在仓库中，可脱离构建环境直接运行。

---

## 4. 主循环与游戏状态（`src/core/game.js`）

### 4.1 状态

`Game.state` 的取值为：`menu`（主菜单，实时 3D 场景作背景）、`playing`（游玩）、`paused`（暂停/设置）、`respawning`（回站淡入淡出）、`complete`（第一章完成演出与完成面板）。

对应更新路径：`_updateMenu(dt)`、`_updatePlaying(dt)`、`_updateComplete(dt)`、`_updateRespawning(dt)`，由 `_update(dt)` 统一调度。界面切换与查询由 `OverlayUI` 的 `showMenu / showPlaying / showPause / showComplete` 等承担，`getVisibleScreen()` 供测试读取当前屏幕。

### 4.2 时间步长与循环

- 物理固定步长 `WORLD.fixedStep = 1/120 s`，单帧最多追赶 `WORLD.maxSubSteps = 8` 步；角色运动由 `PlayerController.step(dt, input, world)` 按固定步推进，相机、世界动画、UI 使用帧时间。
- `_startLoop()` / `_stopLoop()` 管理 `requestAnimationFrame`；失焦自动暂停并停表，恢复后继续；`_updateFps(dt)` 采样帧率用于调试快照。
- 暂停/转场/完成态会清空输入与互动提示；关键帧渲染在暂停时停止（E2E 验证 frames 冻结）。

### 4.3 状态切换与流程

| 触发 | 入口 | 结果 |
|---|---|---|
| 开始新旅程 / 继续旅程 | `startNew()` / `continueGame()` | 读档或重置到对应检查点，设置 `playing`，写入初始/继续存档 |
| 到达光站 | `_checkStations()` → `_onStationEntered(station)` | 记录访问、自动存档、更新 HUD/世界光站状态；`gale` 只在三铃齐鸣后触发，`tidewatch` 只在灯塔点亮后触发 |
| 点亮灯塔 | `_interactLighthouse()` → `_completeChapter()` | 约 2.1 秒灯光演出后 `_enterComplete()`；写入完成态 v2 存档 |
| 继续漫步 | `dismissComplete()` | 回到望海台重生点继续 `playing`，HUD 目标变为灯火已亮 |
| 返回主菜单 | `_returnToMenu()` | 回 `menu`，按存档显示继续或从头开始 |
| `R`、坠落 `y < -11.5`、暂停面板回站 | `_beginRespawn(reason)` | 进入 `respawning`，按检查点规则重置谜题小节；淡出 0.30s、停留 0.06s、淡入 0.42s |
| `Esc` / 失焦 / 指针锁定被释放 | `pause(reason)`、`_onFocusLost()`、`_onPointerLockChange(false)` | `paused`，音频 suspend、渲染停表；`resume()` 恢复 |
| 窗口尺寸变化 | `resize()` | 更新相机与渲染尺寸 |

### 4.4 检查点恢复规则

- `dawn`（初火台）：重置全部谜题（风铃 0、风车未醒、雾障有效、灯塔未亮）；已访问光站与完成标记按存档保留。
- `gale`（风车台）：只有三铃已鸣后才触发并存档；从该检查点回站/读档时保留三铃（`hintRead=true`），重置风车/雾障，避免玩家落在滑翔缺口之后却回不去风铃而软锁。
- `tidewatch`（望海台）：只在灯塔点亮后成为检查点；完成态整体恢复为三铃已鸣、风车已醒、雾已散、灯塔长明，`completed = lighthouseLit = true`。
- 同一套规则由 `ChapterState.restoreForCheckpoint(checkpointId, { completed })` 实现，`R`、坠落、暂停回站、刷新继续共用；不保存半完成谜题。

### 4.5 互动系统

- `_findInteraction()` / `_interactionCandidate()` 每帧按与角色脚底距离最近的可互动对象生成候选；`E` 通过输入边沿读取（`consumePressed('KeyE')`），长按不会重复触发。
- `_interact(interaction)` 分发给处理函数：`_interactWarden()`（守夜人残响，多行字幕）、`_interactHint()`（解读/重温风纹碑）、`_interactBell(id)`（风铃共鸣）、`_interactWindmill()`（唤醒风车）、`_interactLighthouse()`（点亮灯塔）。
- 风车与灯塔在前置条件未满足时仍可互动，但以中文提示说明为何尚未解锁，不是静默失败。
- `debugInteract(type, id)` 供测试与调试直接触发同一套互动处理；`_applyStationVisuals()`、`_syncChapterUi()` 把状态同步到场景与 HUD。

---

## 5. 角色控制、碰撞与相机

### 5.1 `PlayerController` 与 `config.js` 参数

`PlayerController` 是纯逻辑类（不依赖 Three.js/DOM）：`reset(spawn)` 放置角色，`step(dt, input, world)` 推进一个物理子步。输入字段为世界空间 `moveX` / `moveZ` / `jumpDown` / `jumpPressed`，由 `Game` 根据相对镜头的按键方向生成；互动键 `E` 在 `Game` 中独立边沿消费。

| 分组 | 参数（`src/core/config.js`） |
|---|---|
| 角色尺寸 | `halfWidth: 0.30`、`height: 1.55` |
| 移动 | `runSpeed: 6.0`、`groundAccel: 62`、`groundDecel: 48`、`airAccel: 22`、`airDecel: 3.2`、`glideAccel: 34`、`glideDecel: 3.0` |
| 重力 | `gravity: 24`、`maxFallSpeed: 32` |
| 跳跃 | `jumpVelocity: 8.6`、`jumpBufferTime: 0.14`、`coyoteTime: 0.12`、`jumpCutMultiplier: 0.42`、`edgeForgiveness: 0.10`、`edgeBoost: 0.55`、`landingTolerance: 0.015` |
| 滑翔 | 到达顶点附近后按住空格展开光翼：`glideFallSpeed: 2.6`、`glideSpeed: 6.8`、`glideGravityScale: 0.45`、`glideMinTriggerVy: 0.05` |
| 世界 | `fixedStep: 1/120`、`maxSubSteps: 8`、`voidY: -11.5` |
| 回站过场 | `fadeOut: 0.30`、`hold: 0.06`、`fadeIn: 0.42` |
| 版本 | `SAVE_KEY: 'star-ember-save-v2'`、`SAVE_VERSION: 2`、`VERSION: '0.2.0'` |

> 这些数值是 M1 已确认手感并在 M2 保持不变的基线；调参会影响全部谜题间距与 E2E，改动前应先加回归测试。

### 5.2 碰撞（`src/core/collision.js` 与关卡 AABB）

- 自写 AABB 工具：`aabbFromBox` 把关卡盒规格转为 `{min,max}`；`overlapsAABB` 判断重叠；`pointInsideAABB` 含容差；`raycastAABBs` 对扩张 AABB 做射线检测（用于相机防穿模）。
- 不引入物理引擎。平台、残柱/建筑均为 AABB，玩家解算按轴分离（X→Z→Y）与平台表面支承判定，支持土狼时间、边缘宽容、着陆容差与薄平台防穿透。
- 碰撞盒与渲染来自同一份 `COURSE` 数据：`buildCourseAABBs(course, { includeBarrier })` 生成平台与建筑实体；雾障由 `buildBarrierSpec` 生成，只在未驱散时加入有效碰撞，驱散后立即移除；原始实体规格保留以便回站重置。
- `Game._collisionBoxes()` 汇总当前有效碰撞；`getWorldInfo()` 返回 `boxes`（含雾障）、`activeBoxes`（当前有效）、`solidBoxes`（静态实体规格）供测试与调试。

### 5.3 相机（`src/camera/rig.js`）

`CameraRig(camera, options)` 负责第三人称轨道相机：鼠标环视、`pitch` 在 `[-0.16, 1.08]` 间钳制、`handleMouse(dx, dy)` 按灵敏度累计角度、`setAngles` 直接设置、`snap` 吸附到角色、`getForward()`/`getRight()` 提供移动参考方向。`update(dt, playerPosition, boxes)` 从目标点向期望机位做扩张 AABB 射线近似球扫：遇到障碍立即收近、离开后以 `recoverSpeed` 平滑拉远；`getVisibilityFactor()` 供角色在贴近时淡出，`isCameraInsideSolid(boxes, tolerance)` 用于断言相机不在实体内。

相机常量（`CAMERA`）：`fov: 55`、`near: 0.05`、`far: 320`、`distance: 6.0`、`targetHeight: 1.32`、`pitchStart: 0.30`、`pitchMin: -0.16`、`pitchMax: 1.08`、`collisionRadius: 0.24`、`collisionPadding: 0.06`、`minDistance: 0.45`、`recoverSpeed: 4.5`、`fadeStart: 1.9`、`fadeEnd: 0.75`。设置中的鼠标灵敏度通过 `scaledSensitivity` 对基础灵敏度乘 0.5×–1.8×。

### 5.4 输入（`src/core/input.js`）

`InputController(canvas)`：`bind()` 绑定键盘、鼠标、指针锁定事件；`isDown(code)` 查询持续按下；`consumePressed(code)` 读取并清除一次按下沿（配合 `KeyE`）；`consumeMouseDelta()` 取走并清零累计鼠标位移；`clear()` 清空全部状态（暂停/失焦时）；`requestPointerLock()` / `exitPointerLock()` 控制指针锁定；指针锁定不可用时支持按住鼠标右键拖动环视；`destroy()` 解绑。

---

## 6. 第一章关卡数据与章节规则

### 6.1 `COURSE` 数据（`src/world/course.js`）

`COURSE` 是第一章「眠风原」的唯一关卡数据源（单位：米，`top` 为脚底站立平面高度）：

| 字段 | 内容 |
|---|---|
| 元信息 | `id: 'slumberwind-plains'`、`chapter: 1`、`title: '眠风原'`、`subtitle`、`tagline`、`start`、`finishStationId: 'tidewatch'` |
| `platforms`（10） | 初火台 `dawn`（top 0）、风起草坡 `step`（0.8）、双叶台 `bellDouble`（1.7）、单叶台 `bellSingle`（1.4）、踏风石 `stone`（2.4）、三叶高台 `bellTriple`（3.4）、风车台 `mill`（2.9）、雾散桥 `mistbridge`（3.35）、望海阶 `seawatch`（3.95）、望海台 `lighthouseIsle`（4.5） |
| `pillars`（3） | 风纹碑 `wind-stele`、眠风风车塔身 `windmill-tower`、望海灯塔塔身 `lighthouse-tower`——都是真实碰撞体并参与相机遮挡 |
| `stations`（3） | `dawn` 初火台（order 1）、`gale` 风车台（order 2）、`tidewatch` 望海台（order 3，`requiresLighthouse: true`）；各含触发半径与 `respawn` |
| `bells`（3） | `double` 双叶铃（2 叶，y 1.7）、`single` 单叶铃（1 叶，y 1.4）、`triple` 三叶铃（3 叶，y 3.4）；`sequence`/`BELL_SEQUENCE = ['double','single','triple']` |
| `hint` | 风纹碑 `wind-stele` 的位置、触发半径、提示文本「双叶 → 单叶 → 三叶」与 `sequence` 条目 |
| `windmill` | 眠风风车位置、触发半径、`interactionPoint` |
| `warden` | 守夜人残响位置与三行对白（`speaker`、`text`、`duration`） |
| `fogBarrier` | 眠风雾障的碰撞规格（位置、宽高深）与视觉尺寸 |
| `lighthouse` | 望海灯塔位置、触发半径、`interactionPoint`、`height: 16` |
| `goals` | 按光站 id 的静态目标文案兜底；游玩时实际目标由 `ChapterState.objectiveText()` 生成 |
| `guidePaths` | 10 段引导光点（世界渲染，不参与碰撞） |
| `labels` | 兼容调试数据的空列表（世界标签由美术层生成） |
| `debugAnchors` | 仅用于文档、调试与 E2E 的参考脚底坐标（如 `glideTakeoff`、`galeStation`、`millLanding` 等） |

查询/构建辅助：`getStation`、`getPlatform`、`getBell`、`getExpectedOrder(course)`、`getOrderLabels(course)`、`serializeCourse(course)`。滑翔缺口：三叶高台 → 风车台水平约 7.5 m、落点低 0.5 m，普通满速跳无法到达，必须滑翔；间距由 `course` 单测核对并由 E2E 实地验证。

### 6.2 `ChapterState` 纯逻辑状态机（`src/core/chapter.js`）

`new ChapterState(course = COURSE)`；内部字段 `sequence`、`total`、`awakened`、`windmillAwake`、`fogCleared`、`lighthouseLit`、`hintRead`。不依赖 DOM/Three.js，可在 Node 中直接单测。

| 成员 | 行为 / 返回值 |
|---|---|
| `progress`、`nextBellId`、`bellsSolved`、`isAwake(id)` | 只读进度查询 |
| `readHint()` | 记录已解读并返回 `{ first, text }`；只改 `hintRead`，不改变风铃进度 |
| `ringBell(id)` | 返回 `type` 为 `unknown` / `finished` / `already` / `wrong` / `correct` / `complete`；错序时清空 `awakened` 并返回 `resetIds`、下一声 `expectedId`；重复敲已鸣的铃不改变进度；三铃齐鸣后返回 `complete` |
| `awakenWindmill()` | 需 `bellsSolved`；成功返回 `awake` 并同时置 `windmillAwake = fogCleared = true`；否则 `locked` / `already` / `finished` |
| `lightLighthouse()` | 需 `windmillAwake`；成功返回 `lit`；否则 `locked` / `already` |
| `resetAll()` | 清空全部谜题状态（灯塔已亮时不清） |
| `restoreForCheckpoint(checkpointId, { completed })` | 按第 4.4 节规则恢复确定性状态 |
| `objectiveText()` | 根据当前进度生成 HUD 目标文案 |
| `snapshot()` | 轻量快照：`progress`、`total`、`awakened`、`nextBellId`、`nextBellName`、`bellsSolved`、`hintRead`、`windmillAwake`、`fogCleared`、`lighthouseLit` |

### 6.3 风铃与界面联动要点

- 叶序「双叶 → 单叶 → 三叶」；解读风纹碑前 HUD 为未解状态、不显示顺序；解读后才显示三枚带叶数图形、已鸣/未鸣文字与勾形状态。风纹碑本体始终在 3D 浮雕与中文名牌上给出可观察线索。
- 风铃错序会清空已鸣进度与 HUD 标记，但不会抹去 `hintRead`；重复敲已鸣的铃不改变进度。
- 雾障未散时同时阻挡角色与相机；风车唤醒后播放消散动画（约 1.8 秒）并移除碰撞，光桥与通往灯塔的路线显现。

---

## 7. 画面：世界、道具、角色与后处理

### 7.1 `MoorWorld`（`src/world/moorworld.js`）

`new MoorWorld(scene, course = COURSE)` 依据 `COURSE` 构建第一章全部场景。私有构建步骤：`_buildSky`（暮色渐变天空、落日光晕、柔云带、残星）、`_buildLights`（暖色落日前侧主光 + 冷色补光 + 半球环境光、阴影）、`_buildPlatforms`（10 个平台、`_addPlaza`、`_getGroundMaterial` 按地形底纹）、`_buildGrassAndFlowers`（InstancedMesh 草叶与约 5% 概率暖色野花，`_collectExclusions`/`_isExcluded` 避让）、`_buildStations`（光站）、`_buildStructures`（风纹碑/风车/灯塔/残响/雾障）、`_buildGuides`（引导光点）、`_buildMotes`（暖冷光尘）、`_buildCloudsAndFarland`（云海、远景浮岛与浮石）。

状态接口：`applyChapterState(state, { instant })`、`setBellState(id, { awake, hinted })`、`pulseBell(id, kind)`、`pulseStele()`、`setWardenPresence(value)`、`setStationState(id, { activated, current })`、`pulseStation(id)`、`setQuality(quality)`、`update(dt, elapsed, focus, camera)`。

### 7.2 道具工厂（`src/world/props.js`）

全部为纯代码生成的 Three.js 对象，不依赖外部模型或贴图：

| 工厂函数 | 对应对象 | 说明（尺寸/行为来自 M2 记录） |
|---|---|---|
| `createWindmill(options)` | 眠风风车 | 塔高约 12.3 m、帆叶半径约 5.04 m；四帆叶、符环、窗光与气流线；唤醒后加速旋转并增强风感 |
| `createWindStele(options)` | 风纹碑 | 高约 3.64 m；叶数 2→1→3 实体浮雕与中文名牌 |
| `createWindChime(options)` | 风铃 | 高约 3.78 m 的神龛枝架、五根晶管、叶坠、铃芯；按 `correct` / `wrong` / `harmony` 等状态脉冲 |
| `createLighthouse(options)` | 望海灯塔 | 高 16 m；分层塔身、拱窗、环廊、玻璃灯室、双旋转体积光束；点亮后展开 |
| `createWardenEcho(options)` | 守夜人残响 | 约 2.1 m 半透明披袍人影与光尘，玩家靠近时显现 |
| `createFogCurtain(options)` | 眠风雾障 | 多层云纹雾面、流雾 Sprite 与金纹；消散约 1.8 s，`setCleared(false)` 可立即恢复 |
| `createAmbientMotes(options)` | 环境光尘 | 可选的氛围粒子 |

`visual-utils.js` 提供发光贴图、柔光 Sprite 与中文标签 Sprite；风铃/风纹碑世界名牌在相机贴近时自动隐藏，避免大字贴镜。

### 7.3 角色（`src/player/avatar.js`）

`StarEmberAvatar` 用程序化几何搭建「星烬」：分层渐染披肩与外披风、金边兜帽与星徽、金袖口与靴环、三层围巾光尾、金环胸火，以及每侧 9 片分层光羽（外层/中层/内层依次展开）；约 5,882 三角面、57 Mesh、6 Sprite、19 材质、1 点光（M2 记录中的实测值）。保留的公开契约：`notify(type)` 触发动作反馈、`setCameraVisibility(factor)` 在相机贴近遮挡时淡出并隐藏大件、`setFeathers(count, max)` 预留光羽数量接口（当前固定满额）、`snap(position, yaw)` 对齐出生、`update(dt, elapsed, state)` 更新光翼/围巾/胸火与姿态。

### 7.4 后处理（`src/core/postfx.js`）

`PostPipeline(renderer, scene, camera, { width, height, quality })` 使用 Three.js 的 `EffectComposer`：`RenderPass` → `UnrealBloomPass`（阈值 0.86、半径 0.38）→ `OutputPass`（ACES 输出）。

- 高画质：泛光强度 0.22；中画质：泛光强度 0.13、半径 0.26；低画质：关闭泛光（仍保留 ACES 输出链路）。
- `setSize(width, height, pixelRatio)` 按像素比设置合成器；泛光缓冲使用半分辨率（`w * pr * 0.5`）以减轻填充负担。
- `render(dt)`；`dispose()`；`enabled=false` 时 `Game` 可回退到 `renderer.render`。

### 7.5 画质档位

| 档位 | 后处理 | 阴影 | 草叶实例 | 像素比上限 |
|---|---|---|---|---|
| 高（默认） | HDR 合成 + 泛光 0.22，半分辨率泛光缓冲 | 开（2048 阴影图） | 100%（约 3,548 簇） | 2.0 |
| 中 | 泛光 0.13（半径 0.26） | 开 | 约 72% | 1.5 |
| 低 | 关闭泛光 | 关 | 约 48%（约 1,703 簇） | 1.0 |

设置切换即时生效并持久化。自动降分辨率与持续低帧自动降档**尚未实现**（M4）。

---

## 8. 程序化音频（`src/audio/audio.js`）

`AudioDirector`（默认导出）设计为可注入 `AudioContext` 构造器以便单测：

- **延迟启动**：构造时不创建 `AudioContext`；`start()` 幂等，由玩家首次手势（点击开始 / 继续 / 恢复）触发创建与恢复，浏览器未允许时静默降级。
- **节点结构**：D 调五度/九度氛围垫底（持续振荡器与低速 LFO）、预生成粉噪风声、程序化指数衰减卷积混响；`master → DynamicsCompressor → destination`，`musicBus` / `sfxBus` 分压；静音压总线增益而不销毁节点；带并发上限与节点预算（`AUDIO_LIMITS`）。
- **17 个声音事件**（`SOUND_NAMES`）：`ui`、`hint`、`echo`、`bell-1`、`bell-2`、`bell-3`、`bell-wrong`、`bell-all`、`windmill`、`fog-clear`、`lighthouse`、`jump`、`land`、`glide-open`、`respawn`、`chapter-open`、`complete`。三铃为 A4 / B4 / D5 上行（`BELL_FREQUENCIES`）。
- **公开接口**：`start()`、`isRunning()`、`setSettings(patch)` / `setVolumes(patch)`、`play(name, options)`、`update(dt, state)`、`suspend()` / `resume()`、`debugState()`、`dispose()`。
- 暂停/失焦时 `suspend`，恢复时 `resume`；`debugState()` 暴露在 `Game.snapshot()` 的音频调试信息中。
- **验证局限**：无头 E2E 以静音运行，只验证启动、事件、状态与节点/参数结构；未做真实听感验收。

---

## 9. 界面与输入（`index.html`、`src/ui/`）

`index.html`（560 行）包含 `canvas#scene-canvas` 与全部语义化覆盖层（启动、主菜单、HUD、暂停、设置、完成面板、字幕与提示、降级页等）；`overlay.css`（3,615 行）负责深靛/暖金视觉、响应式布局、动效、键盘焦点与无障碍。`OverlayUI(root = document)` 只操作 DOM，不直接依赖 Three.js，通过以下方法与 `Game` 交互：

| 分组 | 方法 |
|---|---|
| 启动与降级 | `showBoot()`、`hideBoot()`、`showBootError(message)`、`showFallback(detail)` |
| 屏幕切换 | `showMenu({ hasSave, checkpointName, completed })`、`showPlaying()`、`showPause(reason, options)`、`hidePause()`、`showComplete(options)`、`hideComplete()`、`getVisibleScreen()` |
| HUD | `setStation(name)`、`setGoal(text)`、`setFeathers(count, max)`、`setPuzzle(state)`、`setPrompt(prompt)`、`hidePrompt()` |
| 叙事与提示 | `showChapterCard(options)`、`hideChapterCard()`、`showSubtitle(speaker, text, options)`、`showSubtitleQueue(lines)`、`hideSubtitle()`、`showToast(text, { duration, tone })` |
| 转场与指针 | `setFade(alpha)`、`setPointerLocked(locked)`、`hideAllTransient()` |
| 设置 | `setSettings(settings)`、`getSettings()`、`onSettingsChanged(handler)` |
| 交互回调 | `onStartNew`、`onContinue`、`onResume`、`onReturn`、`onPauseMenu`、`onCompleteContinue`、`onCompleteMenu` |
| 清理 | `destroy()` |

界面要点：主菜单以实时 3D 场景为背景并显示版本与存档状态；HUD 含 3 枚光羽（当前固定满 3）、最近光站、当前目标、风铃进度牌、按键提示；章节标题卡约 4.5 秒非阻塞；守夜人对白以带说话者名的多行字幕在底部轮播、自动淡出；设置面板含音乐/音效音量、静音、鼠标灵敏度（0.5×–1.8×）与三档画质，支持键盘焦点、Tab 收束、`Esc` 仅关闭设置并返回暂停/主菜单、reduced-motion 与 forced-colors；完成面板显示用时、风铃 3/3、归处望海台，宽屏（≥1050px）让出右侧给灯塔收束镜头。

---

## 10. 存档与设置数据格式

### 10.1 存档 `star-ember-save-v2`（`src/core/save.js`）

```json
{
  "version": 2,
  "chapterId": "slumberwind-plains",
  "checkpointId": "tidewatch",
  "visited": ["dawn", "gale", "tidewatch"],
  "completed": true,
  "lighthouseLit": true,
  "savedAt": 1797585765761
}
```

- `SaveStore(storage = null, key = SAVE_KEY)`：`load()`、`save(data)`、`remove()`。`storage` 默认取 `localStorage`（先探测可用性）；存储被禁用或配额满时 `load()` 返回 `null`、`save()` 返回 `false`，不抛错。
- `validateSave(data)`：必须是普通对象；`version === SAVE_VERSION (2)`；`checkpointId` 为非空字符串；`visited` 为字符串数组；`completed`、`lighthouseLit` 为布尔；`chapterId` 若存在须为非空字符串。
- `normalizeSave(data)`：`lit = completed || lighthouseLit`；`visited` 去重并补入 `checkpointId`；补齐 `savedAt`；输出统一字段。
- `sanitizeLoadedSave(data, course)`：`chapterId` 若存在必须等于 `course.id`；`checkpointId` 必须是课程中的光站；完成态强制检查点为 `tidewatch` 并把 `tidewatch` 加入 `visited`；未完成却停在 `tidewatch` 的存档视为非法返回 `null`；过滤 `visited` 中未知 id。
- 读取流程：损坏 JSON、旧版本（包括 M1 的 v1 白盒存档）、非法结构、未知光站、错误章节都会被安全忽略，回退为无存档菜单且可正常新开；新游戏覆盖旧存档为 v2 初始态。
- 不保存半完成谜题；`savedAt` 由 `save()` 写入当前时间戳。

### 10.2 设置 `star-ember-settings-v1`（`src/core/settings.js`）

| 字段 | 默认值 | 规整规则 |
|---|---|---|
| `musicVolume` | 0.62 | 数值夹取到 [0, 1]，四舍五入两位小数 |
| `sfxVolume` | 0.78 | 数值夹取到 [0, 1]，四舍五入两位小数 |
| `muted` | `false` | 仅接受布尔值，否则默认 |
| `sensitivity` | 1.0 | 夹取到 [0.5, 1.8]，四舍五入两位小数；对基础镜头灵敏度做倍率 |
| `quality` | `'high'` | 仅接受 `'high' | 'medium' | 'low'` |

`normalizeSettings(input)` 对缺失/非法字段逐个回退默认；`settingsEqual(a, b)` 比较规整后的五个字段以跳过重复持久化/应用；`SettingsStore` 用独立键存储，`save` 失败不影响游玩；新游戏或清空旅程**不会**重置用户设置。`Game.applySettings(next)` 把变化即时应用到音频总线、镜头灵敏度、渲染器画质与草丛密度。

---

## 11. 测试、验收与当前验证记录

### 11.1 常用命令（`package.json`）

| 命令 | 作用 |
|---|---|
| `pnpm install` | 安装依赖（当前工作区默认未包含 `node_modules`） |
| `pnpm dev` | 开发服务 `http://127.0.0.1:5173` |
| `pnpm build` | Vite 构建单文件并复制到 `release/index.html` |
| `pnpm preview` | Vite 预览服务（默认端口 4173） |
| `pnpm test:unit` | `node --test` 运行 6 个指定单元测试文件（55 项） |
| `pnpm test:e2e` | `node tests/e2e.mjs`，默认对 `release/index.html` 做 Edge 无头验收（24 项） |
| `pnpm test` | `node tests/run-all.mjs`：先目录内全部 `tests/unit/*.test.mjs`，再 E2E（E2E 依赖已构建的 `release/index.html`） |

> 维护提示：`package.json` 的 `test:unit` 显式列出 6 个文件，而 `tests/run-all.mjs` 会读取目录中全部 `*.test.mjs`；新增测试文件时需同步 `test:unit` 列表。

### 11.2 测试结构

| 文件 | 项数 | 覆盖重点 |
|---|---:|---|
| [tests/unit/controller.test.mjs](../../tests/unit/controller.test.mjs) | 14 | 站立/加速/斜向归一化、跳跃与可变跳高、长按不连跳、土狼窗口、跳跃缓冲、边缘支撑、滑翔/取消/重新展开、墙与天花板、薄平台防穿透、侧撞、raycast |
| [tests/unit/course.test.mjs](../../tests/unit/course.test.mjs) | 5 | 三光站/三风铃数据、路线间距与高差、滑翔必要性、AABB 与动态雾障、风车塔相机遮挡、序列化 |
| [tests/unit/chapter.test.mjs](../../tests/unit/chapter.test.mjs) | 5 | 顺序/错序/重复、风车与灯塔锁定、三检查点恢复与完成态、目标文案、快照字段 |
| [tests/unit/settings.test.mjs](../../tests/unit/settings.test.mjs) | 4 | 规整/夹取、独立持久化、损坏与存储异常降级 |
| [tests/unit/save.test.mjs](../../tests/unit/save.test.mjs) | 5 | v2 存档键/写入/版本、归一化、坏档与 v1 忽略、存储异常、检查点不变量 |
| [tests/unit/audio.test.mjs](../../tests/unit/audio.test.mjs) | 22 | 假 AudioContext 覆盖延迟构造、并发幂等、总线增益、静音、17 事件、音色结构、预算、update、suspend/resume/dispose 与缺失能力降级 |
| [tests/e2e.mjs](../../tests/e2e.mjs) | 24 项 | 真实 Edge 无头验收（见下） |

`tests/e2e.mjs` 通过 `playwright-core` 驱动本机安装的 Edge（默认位置不可用时设置 `EDGE_PATH`），以 `file://` 打开 `release/index.html`，或 `--url=http://127.0.0.1:5173/` 对开发服验收；以 `--mute-audio`、`--enable-unsafe-swiftshader` 等参数启动无头 Edge。覆盖：离线单文件加载与无外部请求、真实键鼠与指针锁定、守夜人字幕、风纹碑解读、风铃错序/正确、真实滑翔与跨桥、光站检查点、`R` 回站、风车唤醒驱雾、灯塔点亮与完成面板、设置即时生效与持久化、刷新继续与从头开始、完成态回站、损坏/旧版存档回退、WebGL2 降级、性能采样。截图与摘要输出到已忽略的 `test-results/`；`docs/media/` 保存 6 张精选截图供 README/归档文档展示。

### 11.3 最近一次记录的验证结果（2026-12-18，并非本轮文档工作重新运行）

| 验证 | 结果 |
|---|---|
| 环境 | Windows，Edge 159.0.4402.55 无头 / 本机 WebGL，1280×720，`locale=zh-CN`；记录时 Node 24.22.3 / pnpm 11.28.5 |
| 单元测试 | 55 / 55 通过（`pnpm test:unit`，约 0.6 秒） |
| 端到端验收 | 24 / 24 通过（`pnpm test:e2e`，约 54 秒） |
| 控制台错误 / 页面异常 / 外部 http(s) 请求 | 主流程全程 0 / 0 / 0 |
| 真实键鼠 | 指针锁定实际取得；W 前进并停稳；短跳峰值约 1.18 m（多轮 1.15–1.26 m）；鼠标移动后 yaw 变化约 −1.071 rad，俯仰钳制有效 |
| 真实滑翔 | 从三叶高台前缘按住 W + 空格：最大光翼展开 1.00，飞越 7.5 m 缺口，落到风车台；落地收翼 |
| 真实跨桥 | 驱雾后从风车台前缘按住 W + 空格跨到雾散桥，落点约 `(-0.8, 3.35, −31.70)` |
| 检查点与重置 | `gale` 自动存档；`R` 保留三铃并重置风车/雾障；完成后 `R`/坠落回望海台且完成态不回退 |
| 设置 | 音乐音量 0.4、音效 0.55、静音开、灵敏度 1.3×、低画质即时生效（草叶 1,703 / 高画质 3,548，低画质关阴影与泛光）；刷新后独立设置保留 |
| 性能基线 | 高画质 1280×720 无头多轮约 54–60 fps（最终干净回归 54.0 fps）；整帧 drawCalls≈581、triangles≈110,044、grass 3,548 |

**验证局限（必须随结论一并保留）：**

- E2E 用真实键盘与鼠标完成了移动、短跳、滑翔、跨桥、从落点步行到 `gale` 光站与逐点 `E` 互动；但为隔离每个互动点与节省无头运行时间，脚本通过调试锚点 `teleport` 前往后续风铃/风车/灯塔位置，**并非单个机器人从出生连续跑完整条路线**。整条路线的人工试玩体验仍建议在真实桌面浏览器确认。
- 只实测 Edge 无头（Chromium 内核）；Chrome 未单独验证；真实桌面窗口下的指针锁定、`Esc`、切窗手感未人工确认。
- E2E 全程静音，音频启动/事件/状态/节点预算由单测与调试状态验证，未做真实听感验收。
- 未做 1080p 高画质 60 FPS 验收、Chrome/Edge 双浏览器完整验收、长时运行内存/稳定性测试；M4 自动降档未实现。
- 性能数字为本机 1280×720 高画质采样，不等同于 1080p / 完整版性能验收；无头环境帧率随机器负载浮动。

更细的逐项验证叙述见归档 [m2-slumberwind.md](../archive/m2-slumberwind.md) 与 [readme-v0.2.0.md](../archive/readme-v0.2.0.md)。

---

## 12. 调试与验收钩子

页面加载成功后暴露 `window.__STAR_EMBER__`（仅开发与测试使用）：

| 成员 | 说明 |
|---|---|
| `version`、`ready`、`game` | 版本、是否成功初始化、`Game` 实例；降级或初始化失败时 `ready: false` 并带 `reason` |
| `snapshot()` | 当前状态、检查点/访问记录、`puzzle` / `bells`（进度、已鸣、下一声、风车/雾障/灯塔状态）、玩家/相机/角色状态、渲染统计（质量、后处理、帧率、drawCalls/triangles）、`glide` 遥测（是否展开光翼、最大展开量、落点）、当前提示、设置、音频调试状态 |
| `getWorldInfo()` | `course` 静态关卡数据；`boxes`（含雾障）、`activeBoxes`（当前有效碰撞，雾散后不含雾障）、`solidBoxes` |
| `teleport(x, y, z, { yaw, pitch, grounded })` | 把角色放到指定脚底坐标（默认沿用当前相机角），供测试/调试 |
| `setCameraAngles(yaw, pitch)` | 直接设置相机角度 |
| `debugInteract(type, id)` | 以与真实互动相同的处理函数触发风铃/风车/灯塔等互动 |
| `startNew()`、`continueGame()`、`pause(reason)`、`resume()` | 驱动游戏流程状态 |

错误收集：`window.__STAR_EMBER_ERRORS__` 收集启动期未捕获错误与未处理 Promise 拒绝；`window.__STAR_EMBER_LAST_ERROR__` 保存单帧运行异常。

---

## 13. 已知边界与维护提示（现状观察）

- **大文件与职责集中**：`props.js`（3,493 行）、`overlay.css`（3,615 行）、`avatar.js`（1,515 行）、`audio.js`（1,455 行）、`overlay.js`（1,414 行）、`game.js`（1,227 行）、`moorworld.js`（1,153 行）体量偏大，新增系统时容易形成耦合点。
- **纯逻辑与渲染的分离是现有最大优势**：`controller.js`、`collision.js`、`course.js`、`chapter.js`、`save.js`、`settings.js`、`audio.js` 可脱离浏览器在 Node 单测；新增规则优先放入纯逻辑层。
- **章节状态机专用于第一章**：`ChapterState` 直接依赖 `COURSE` 的 `sequence`、`hint` 等结构；第二章「回响传导」与第三章「留光/光锚」需要抽象出章节规则接口或按章拆分状态机。
- **无类型系统、无 ESLint/Prettier、无持续集成（CI）**；文档与本机命令是当前主要约束。
- **内容尚未数据化到独立 schema**：`COURSE` 是硬编码在 JS 中的数据对象，对白/文案/知识内容没有结构校验；新增章节与知识回响内容前应补 schema 与校验。
- **测试主要靠 Node 单测 + E2E**：E2E 依赖本机 Edge 与调试锚点；尚无“从出生连续通关”的机器人、视觉回归和长时稳定性测试。
- **版本与存档迁移**：v1→v2 直接忽略旧档；未来新增章节/残片/能力字段需要正式的版本迁移框架与旧档回归。
- 改动的边界、优先级与验收标准见 [maintainability-roadmap.md](maintainability-roadmap.md)，具体工作包见 [backlog.md](../planning/backlog.md)。

---

## 14. 相关文档

- [文档索引](../index.md) — 全部文档与更新约定。
- [design-baseline.md](../product/design-baseline.md) — 完整版设计基线（长期目标）。
- [vision-and-learning.md](../product/vision-and-learning.md) — 正向价值、益智与寓教于乐设计框架。
- [maintainability-roadmap.md](maintainability-roadmap.md) — 工程可维护性与技术路线计划。
- [roadmap.md](../planning/roadmap.md) — 长期路线图；[backlog.md](../planning/backlog.md) — 近期工作包。
- 归档：[m1-whitebox.md](../archive/m1-whitebox.md)、[m2-slumberwind.md](../archive/m2-slumberwind.md)、[dev-doc-v0.3.md](../archive/dev-doc-v0.3.md)、[readme-v0.2.0.md](../archive/readme-v0.2.0.md)。

---

> **维护约定：** 修改模块职责、关键参数、存档/设置字段或测试入口时同步更新本文，并在提交说明或 CHANGELOG 中注明。本文的“相对路径链接”均从本文件所在目录解析。
