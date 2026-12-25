# 通用 WXT + Vue 扩展架构与防崩规范

> **定位**：不包含任何特定业务耦合的通用浏览器扩展脚手架规范——用「精简 3 层分层 + 端口与适配器 + 自动化架构护栏 + 内核/可选包分离」守住 0→1 演进边界。
>
> **自动化护栏**：[.dependency-cruiser.cjs](../.dependency-cruiser.cjs) + [sgconfig.yml](../sgconfig.yml)（`rules/arch/*.yml`），通过 `pnpm check:arch` / `pnpm check` 执行。

---

## 1. 精简 3 层目录分层（禁止过早拆分 `widgets` / `entities`）

依赖方向严格自上而下单向流动：

```text
entrypoints/                                       ← 启动与薄壳层（挂载、路由、调用下层公开入口）
   ↓
features/<domain>/                                 ← 业务垂直切片层（唯一对外出口 index.ts）
   ↓
core/ · utils/ · lib/ · types/ · components/ui/    ← 共享基础层（无业务逻辑）
```

1. **单一出口**：`features/<A>` 访问 `features/<B>` 只能走 `features/<B>/index.ts`，禁止偷引内部文件。
2. **底层禁逆向**：`core/`、`lib/`、`utils/`、`types/`、`components/ui/` 不得反向依赖 `entrypoints/` 或 `features/`。
3. **UI 与领域隔离**：`components/ui/` 不得依赖 `services/` / `stores/` / `entrypoints/`；`services/` 不得依赖 `entrypoints/` / `components/`。

---

## 2. 内核默认依赖 vs 可选扩展包清单（保持脚手架轻量）

### 默认内核（Core，已在 `package.json`）
- **扩展底座**：`wxt` + `wxt/storage` + `createShadowRootUi`
- **跨上下文通信**：`@webext-core/messaging`
- **后台定时调度**：`@webext-core/job-scheduler`（封装 `chrome.alarms`，防 MV3 Service Worker 休眠丢任务）
- **边界校验**：`zod`（*Parse, Don't Validate*）
- **UI 与状态**：`vue` + `pinia` + `reka-ui` + `@vueuse/core` + `unocss` + `dayjs` + `@internationalized/date`（供 `DatePicker` / `DateRangePicker` 使用）
- **测试与护栏（devDependencies）**：`@webext-core/fake-browser` + `dependency-cruiser`

### 可选模块目录（按业务需要自行 `pnpm add`，不默认塞进模板）

| 模块方向 | 推荐轻量库 | 说明 |
| :--- | :--- | :--- |
| `features/ai-chat` | `@ai-sdk/vue` | 统一多模型流式对话与 Tool Calling |
| `features/ai-clipper` | `defuddle` + `turndown` | 网页正文提取与 HTML → Markdown 转换 |
| `features/local-search` | `fuse.js` / `minisearch` / `orama` | 模糊搜索 / 全文检索 / 本地混合向量 RAG |
| `features/sync` | JSON + ETag（默认）或 `tinybase` | 单人单机用快照；多端离线自动合并再引 `tinybase` |
| `features/page-enhancer` | `createShadowRootUi` + `MutationObserver` + `@webext-core/match-patterns` | SPA 站点微增强与样式隔离 |
| 复杂后台 RPC | `@webext-core/proxy-service` | 后台服务透明 RPC 代理 |

---

## 3. 端口与适配器（Ports & Adapters）

业务与视图不直接绑定底层 API 或第三方库，统一通过薄 Adapter 收口：

| 能力 | 视图/业务禁止裸写 | 推荐收口 |
| :--- | :--- | :--- |
| 跨上下文消息 | `browser.tabs.sendMessage(...)` | `@webext-core/messaging` 协议层 |
| 存储 / 持久化 | `localStorage.*` / `browser.storage.local.*` | `core/storage/` 或 `wxt/storage` `defineItem` |
| 网络请求 | 组件内裸 `fetch(...)` | `features/<domain>/api.ts` 或 `services/<domain>/` |
| 外部数据解析 | 信任 `JSON.parse(...) as T` | 在边界处统一用 `zod` 解析 |

---

## 4. 自动化护栏（Fitness Functions）

```bash
pnpm check:arch   # 运行 dependency-cruiser 依赖图检查
pnpm check        # 运行 vue-tsc 类型检查 + check:arch
```

- 依赖图规则：[.dependency-cruiser.cjs](../.dependency-cruiser.cjs)（基于 `.wxt/tsconfig.json` 真实解析 `@/*` 别名）
- AST 规则（可选安装 `@ast-grep/cli` 后运行 `ast-grep scan`）：[sgconfig.yml](../sgconfig.yml) + `rules/arch/*.yml`
