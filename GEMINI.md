# GEMINI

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
