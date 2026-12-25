# 通用 WXT + Vue 扩展开发与架构规范

## 1. 组件库与图标规范
- **统一使用 `@/components/ui` 组件库**：交互控件（`Button`、`Switch`、`Checkbox`、`Select`、`Slider`、`SegmentedControl`、`Progress`、`Badge`、`Card`、`DropdownMenu`、`Tooltip`、`Toast`、`Skeleton`、`Empty`、`Dialog`、`DatePicker`、`DateRangePicker`、`DecimalInput`、`ImageLightbox` 等）优先从 `@/components/ui` 导入，避免手写粗糙原生控件。
- **统一使用 Lucide 矢量图标（`i-lucide-*`）**：界面图标统一使用 UnoCSS `@iconify-json/lucide` 提供的 `i-lucide-*` 类名。
- **Reka UI v2 绑定约定**：`Checkbox`、`Switch`、`Select`、`SegmentedControl`、`Slider` 统一使用 `v-model` 双向绑定。
- **SVG 与 UnoCSS `presetAttributify` 兼容约定**：在 `<svg>` `<text>` 中使用内联样式设置字号/字重（如 `style="font-size: 10px; font-weight: 600"`），避免裸属性被解析为 `rem`。

## 2. 架构边界与防崩规范
- **精简 3 层分层**：`entrypoints/` → `features/<domain>/index.ts` → 共享层（`core/`、`utils/`、`lib/`、`types/`、`components/ui/`），禁止提前拆分 `widgets/`、`entities/`。
- **跨切片与单向依赖**：`features/<A>` 只能通过 `features/<B>/index.ts` 访问其他切片；共享层不得反向依赖 `entrypoints/` 或 `features/`；`components/ui/` 不得依赖 `services/` / `stores/` / `entrypoints/`；`services/` 不得依赖 `entrypoints/` / `components/`。
- **端口与适配器**：视图与业务不裸写 `browser.tabs.sendMessage`、`fetch`、`localStorage`、`browser.storage.local`，统一收口到 `@webext-core/messaging`、`wxt/storage`、`zod` 等薄 Adapter。
- **自动化校验**：每次涉及新增模块或跨目录引用改动后，执行 `pnpm check:arch`（或 `pnpm check`）确保 `.dependency-cruiser.cjs` 检查 **0 errors**；详细规则与可选模块清单见 [docs/ARCHITECTURE_SPEC.md](docs/ARCHITECTURE_SPEC.md)。

## 3. 真机调试与防回归规范（随项目走）
涉及第三方接口、鉴权、DOM 注入、表单写回、弹窗/滚动/拖拽、响应式断点时，严格遵守 [docs/LIVE_DEBUG_CHECKLIST.md](docs/LIVE_DEBUG_CHECKLIST.md)：
1. **最小真机闭环**：改完 ≠ 修好，必须在真实浏览器走完 1 次端到端主路径并刷新验证持久化。
2. **双端对照**：写操作必须核对真实 Network 响应/回读值，关键样本脱敏落盘。
3. **显式失败**：`401`/`403`/校验拦截/部分成功严禁静默吞错，必须提示原因与恢复路径。
4. **异常 4 件套**：刷新持久性、冷启动/空态/脏缓存、竞态连点、窄宽视口与深浅色。
5. **控制台零噪声**：无未捕获报错、Vue warn、CSP 阻断，扩展 SW 休眠唤醒后通信正常。
6. **同轮沉淀**：反直觉坑必须在同一轮回写本项目 `AGENTS.md` 或 `docs/adr/`（模板：[docs/adr/0000-template.md](docs/adr/0000-template.md)）。

## 4. 参考文档
- 架构规范与可选扩展包清单：[docs/ARCHITECTURE_SPEC.md](docs/ARCHITECTURE_SPEC.md)
- 真机调试与防回归清单：[docs/LIVE_DEBUG_CHECKLIST.md](docs/LIVE_DEBUG_CHECKLIST.md)
- 架构决策记录模板：[docs/adr/0000-template.md](docs/adr/0000-template.md)
- 组件完整用法：[docs/UI_COMPONENTS.md](docs/UI_COMPONENTS.md)
- UnoCSS 设计令牌：[docs/UNOCSS_GUIDE.md](docs/UNOCSS_GUIDE.md)
- WXT 扩展 API：[docs/WXT_EXTENSION_API.md](docs/WXT_EXTENSION_API.md)

<!-- UI_SYSTEM:START -->
## Agent-Ready UI System（由 `pnpm ui init` 托管，勿手动破坏标记）
- **真实技术栈**：WXT (MV3) + Vue 3 + TypeScript + Reka UI v2 + UnoCSS (`@iconify-json/lucide`)。所有基础原语位于 `components/ui/`，统一从 `@/components/ui` 导入。
- **写 UI 前必查**（禁止凭记忆编造 props）：
  - 查组件：`pnpm ui list` / `pnpm ui component <Name>` / `pnpm ui search <关键词>`
  - 查令牌与主题：`pnpm ui tokens` / `pnpm ui theme css <id>` / `pnpm ui docs <topic>`
  - 脚手架模板：`pnpm ui template` / `pnpm ui template <id> --out <path>`（含 `popup-quick-panel`、`options-settings`、`sidepanel-workspace`、`ai-chat-panel`、`data-table-view`）
- **语义令牌红线**：`components/ui/` 内禁止硬编码 `#hex`（统一使用 `assets/ui-tokens.css` 的 `--ui-*` 与 UnoCSS `ui-*` 色板）；禁止对 `var(--ui-*)` 使用 `/10` 透明度修饰符（改用 `ui-accent-soft` / `ui-danger-soft` 等显式 `color-mix()` 变量）；层级遵守 `sticky(20) < header(30) < dock(40) < drawer(50) < cmd(60) < modal(70) < popover(80) < toast(90) < lightbox(100)`。
- **门禁与 MCP**：改动 UI 或组件 API 后执行 `pnpm ui build && bash scripts/harness-check.sh`；MCP 服务已注册为 `chrome-vue-ui`（`scripts/ui-mcp.mjs`，配置文件 `.pi/mcp.json`）。
<!-- UI_SYSTEM:END -->
