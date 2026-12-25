# 通用 WXT + Vue 扩展开发与架构规范

## 1. 组件库与图标规范
- **统一使用 `@/components/ui` 组件库**：交互控件（`Button`、`Switch`、`Checkbox`、`Select`、`Slider`、`SegmentedControl`、`Progress`、`Badge`、`Card`、`DropdownMenu`、`Tooltip`、`Toast`、`Skeleton`、`Empty`、`Dialog`、`DatePicker`、`DateRangePicker`、`ImageLightbox` 等）优先从 `@/components/ui` 导入，避免手写粗糙原生控件。
- **统一使用 Lucide 矢量图标（`i-lucide-*`）**：界面图标统一使用 UnoCSS `@iconify-json/lucide` 提供的 `i-lucide-*` 类名。
- **Reka UI v2 绑定约定**：`Checkbox`、`Switch`、`Select`、`SegmentedControl`、`Slider` 统一使用 `v-model` 双向绑定。
- **SVG 与 UnoCSS `presetAttributify` 兼容约定**：在 `<svg>` `<text>` 中使用内联样式设置字号/字重（如 `style="font-size: 10px; font-weight: 600"`），避免裸属性被解析为 `rem`。

## 2. 架构边界与防崩规范
- **精简 3 层分层**：`entrypoints/` → `features/<domain>/index.ts` → 共享层（`core/`、`utils/`、`lib/`、`types/`、`components/ui/`），禁止提前拆分 `widgets/`、`entities/`。
- **跨切片与单向依赖**：`features/<A>` 只能通过 `features/<B>/index.ts` 访问其他切片；共享层不得反向依赖 `entrypoints/` 或 `features/`；`components/ui/` 不得依赖 `services/` / `stores/` / `entrypoints/`；`services/` 不得依赖 `entrypoints/` / `components/`。
- **端口与适配器**：视图与业务不裸写 `browser.tabs.sendMessage`、`fetch`、`localStorage`、`browser.storage.local`，统一收口到 `@webext-core/messaging`、`wxt/storage`、`zod` 等薄 Adapter。
- **自动化校验**：每次涉及新增模块或跨目录引用改动后，执行 `pnpm check:arch`（或 `pnpm check`）确保 `.dependency-cruiser.cjs` 检查 **0 errors**；详细规则与可选模块清单见 [docs/ARCHITECTURE_SPEC.md](docs/ARCHITECTURE_SPEC.md)。

## 3. 参考文档
- 架构规范与可选扩展包清单：[docs/ARCHITECTURE_SPEC.md](docs/ARCHITECTURE_SPEC.md)
- 组件完整用法：[docs/UI_COMPONENTS.md](docs/UI_COMPONENTS.md)
- UnoCSS 设计令牌：[docs/UNOCSS_GUIDE.md](docs/UNOCSS_GUIDE.md)
- WXT 扩展 API：[docs/WXT_EXTENSION_API.md](docs/WXT_EXTENSION_API.md)
