# 架构与边界防崩规范（精简版 FSD + Ports & Adapters + 适应度函数）

> **定位**：用**最小的心智负担 + 自动化校验工具**守住项目边界，避免「靠自律守目录、手搓基础设施、越改越崩」。
>
> **机器护栏**：[.dependency-cruiser.cjs](../.dependency-cruiser.cjs)，通过 `pnpm check:arch` / `pnpm check` 强制执行。

---

## 1. 三层精简目录分层（禁止过早拆分 `widgets` / `entities`）

依赖方向严格 **自上而下单向流动**，禁止逆向引用：

```text
entrypoints/              ← 启动与薄壳层（挂载、路由、调用下层公开入口）
   ↓
features/<domain>/        ← 业务垂直切片层（新模块默认放这里；唯一对外出口 index.ts）
   （存量 services/<domain>/ 按同样规则视为领域层，逐步收拢）
   ↓
core/ · utils/ · lib/ · types/ · components/ui/   ← 共享基础层（无业务逻辑）
```

### 硬规则
1. **不设 `widgets/` 与 `entities/` 层**：个人/小团队规模下强行拆 6 层只会制造空文件夹与传话筒文件。
2. **垂直切片只暴露 `index.ts`**：`features/<A>` 禁止直接 import `features/<B>/internal.ts`，只能走 `features/<B>/index.ts`。
3. **底层禁止反向依赖上层**：`core/`、`lib/`、`utils/`、`types/`、`components/ui/` 不得 import `entrypoints/` 或 `features/`。
4. **纯领域层禁止依赖 UI**：`services/` 禁止 import `entrypoints/` 或 `components/`。
5. **通用 UI 组件禁止沾业务**：`components/ui/` 只放无业务组件，禁止直接 import `services/`、`stores/` 或 `entrypoints/`。

---

## 2. 端口与适配器（Ports & Adapters）

业务代码与视图组件 **不直接绑定** 具体第三方库或浏览器底层 API，而是通过薄 Adapter 调用，确保「随时可以把手写实现换成轻量库，只改一个文件」。

| 能力（Port） | 禁止在业务/视图里直接写 | 统一收口 Adapter 位置 / 目标库 |
| :--- | :--- | :--- |
| 跨上下文消息 / 同源代理 | 裸 `browser.tabs.sendMessage({ type: 'AITOP_FETCH' })` | `services/aitop/bridge.ts`（目标：`@webext-core/messaging`） |
| 扩展存储 / 持久化 | 散落的 `localStorage.getItem/setItem` / `browser.storage.local` | `core/storage/` 或 `wxt/storage` `defineItem` |
| 远程网络请求与 `401` 提示 | 组件内裸 `fetch(...)` | 对应领域 API 模块（统一处理 `401` 登录态提示，不得吞错） |
| 多端备份 / 同步 | `.vue` 直接 import `services/aitop/webdav.ts` | composable / feature API 薄封装（底层按需接 ETag 快照或 `tinybase`） |
| HTML → Markdown / 清洗 | 手写大段正则 `stripHtml` | `services/` / `features/` Adapter（优先 `turndown` / `dompurify` / `defuddle`） |
| 外部数据校验 | 信任 `JSON.parse(...) as T` | 在边界处统一解析一次（*Parse, Don't Validate*，优先 `valibot` / `zod`） |

> **选库原则（Choose Boring Technology / 创新令牌）**：每个项目最多只自研 1~2 处核心业务算法（如本项目工时排期与对账规则）；其余通用能力（消息、校验、检索、同步、MD 转换）优先用成熟轻量库包一层薄 Adapter。

---

## 3. 架构适应度函数（Fitness Functions）

规则已固化到 [.dependency-cruiser.cjs](../.dependency-cruiser.cjs)，改完代码直接跑：

```bash
pnpm check:arch   # 仅跑依赖边界与循环依赖检查
pnpm check        # 完整校验：vue-tsc 类型检查 + depcruise 架构检查
```

### 当前已启用规则

| 规则名 | 级别 | 作用 |
| :--- | :--- | :--- |
| `no-circular` | `error` | 禁止任何循环依赖 |
| `no-cross-feature-internals` | `error` | 禁止跨 `features/` 偷引非 `index.ts` 内部文件 |
| `no-shared-to-app` | `error` | 禁止共享层（`core`/`lib`/`utils`/`types`/`components/ui`）反向依赖 `entrypoints`/`features` |
| `no-ui-primitives-to-domain` | `error` | 禁止 `components/ui` 依赖 `services`/`stores`/`entrypoints` |
| `no-domain-to-ui` | `error` | 禁止 `services/` 依赖 `entrypoints`/`components` |
| `warn-raw-db-or-webdav-in-view` | `warn` | 提醒 `.vue` 视图避免绕过 composable/adapter 直接依赖 `db.ts` 或 `webdav.ts` |

### 基线扫描快照（2026-12-25）
- 扫描范围：`entrypoints`、`features`、`services`、`components`、`core`、`stores`、`types`、`utils`、`lib`（基于 `.wxt/tsconfig.json` 解析 `@/*` 别名）
- 结果：**170 modules, 444 dependencies cruised — 0 errors, 2 warnings**
- 存量 warning（后续顺手收拢到 composable）：
  - `entrypoints/aitop-board/App.vue` → `services/aitop/webdav.ts`
  - `entrypoints/aitop-board/components/SettingsDialog.vue` → `services/aitop/webdav.ts`

---

## 4. 新增模块自检清单（给人和 AI 共用）

1. 这个逻辑是「跨项目通用基础」还是「某块业务」？业务放 `features/<domain>/`，基础放 `core/`/`utils/`/`components/ui/`。
2. 新写的 `features/<domain>/` 是否有唯一的 `index.ts` 出口？
3. 是否在 `.vue` 里绕过了 Adapter 直接写了裸 `sendMessage` / `fetch` / `localStorage` / `webdav`？
4. 是否先查过有没有轻量库能替代手写基础设施？
5. 改完后跑一次 `pnpm check:arch` 确认 **0 errors**。
