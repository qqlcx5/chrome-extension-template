# 项目前端开发与 UI 规范

## 1. 组件库与图标强制规范
- **统一使用 Apple HIG 组件库（`@/components/ui`）**：所有交互控件（`Button`、`Switch`、`Checkbox`、`Select`、`Slider`、`SegmentedControl`、`Progress`、`Badge`、`Card`、`DropdownMenu`、`Tooltip`、`Toast`、`Skeleton`、`Empty`、`Dialog` 等）必须优先从 `@/components/ui` 导入使用，**禁止**手写原生 `<select>`、`<input type="checkbox">`、`<input type="range">` 等粗糙控件。
- **统一使用 Lucide 矢量图标（`i-lucide-*`）**：所有界面状态、按钮、导航、徽章图标均使用 UnoCSS `@iconify-json/lucide` 提供的 `i-lucide-*` 类名，**禁止**在 UI 界面中使用原生 Emoji 充当功能图标。
- **Reka UI v2 绑定约定**：`Checkbox`、`Switch`、`Select`、`SegmentedControl`、`Slider` 统一使用 `v-model` 进行双向绑定（不要使用 `v-model:checked`）。
- **SVG 与 UnoCSS `presetAttributify` 兼容约定**：在 `<svg>` `<text>` 中设置字号或字重时，必须使用内联样式（如 `style="font-size: 10px; font-weight: 600"`），禁止使用裸属性 `font-size="10"`（会被 Attributify 解析为 `rem` 单位导致字号异常放大）。

## 2. AITOP 接口与工时防坑硬规范（基于实抓样本）
修改任何 AITOP 写接口、工时、日期或流转逻辑前，**必须**遵守以下已实测规则（禁止重复踩坑）：
- **工时写回必须双请求同步**：
  1. `PUT /api/team/parse/api/man-hours/record`（写按日工时明细，支持 `0.1` 一位小数，`hours: null` 清除）。
  2. 紧接着 `PUT /api/team/parse/api/v2/items/{objectId}`，body **必须**带 `parseContext: { skipValidateOptionsFields: ['Affiliated_project'] }` 和 `values: { __screen_type: 'view', Completion_time: totalHours }`（样本：[09-man-hours-2051-live.json](docs/aitop-api/samples/09-man-hours-2051-live.json)）。
- **工时输入统一用全局组件 `HoursInput`（`@/components/ui`）**：底层为 `text + inputmode="decimal"`，默认步长 **`0.1`**（禁止手写 `type="number" step="0.5"`）；严格拦截超过今天的工时登记（`workDate > todayStr`）。
- **工时计算统一走 `services/aitop/hours.ts`**：`roundHours`、`sumManHours`、`effectiveDayHours`、`effectiveTotalHours` 是全站唯一真值入口；`TransitionDialog` 等弹窗必须传入外部合并后的 `externalHours`，禁止只读 `item.doneHours`。
- **任务 vs 缺陷时间字段名不同（关键坑）**（样本：[11-task-date-fields-489-live.json](docs/aitop-api/samples/11-task-date-fields-489-live.json)）：
  - **任务（`rewu`）**：计划完成时间用 **`Planned_completion_time`**，实际完成时间用 **`Actual_completion_time`**（只写 `Actual_end_time` 不会同步更新它，导致服务端校验继续拿旧值报 `code:142`）。
  - **缺陷（`quexian`）**：计划完成时间用 **`PlanFinishTime`**，实际完成时间用 **`Actual_end_time`**。
  - 读取时统一优先 `Planned_completion_time ?? PlanFinishTime`、`Actual_completion_time ?? Actual_end_time`。
- **实际起止时间（`Actual_start_time` / `Actual_completion_time` / `Actual_end_time`）已知服务端坑**（样本：[10-actual-dates-489-live.json](docs/aitop-api/samples/10-actual-dates-489-live.json)）：
  - AITOP 服务端校验脚本会用内部旧的 `Actual_end_time` 校验新 `Actual_start_time`，即使同时传了更大的 `Actual_end_time` 也可能返回 `HTTP 400 code:142 实际完成时间应该大于实际开始时间`。
  - 前端写回需使用 `DateRangePicker`、支持分两步独立写入并在部分成功时先同步本地、明确提示被拦截字段。
- **计划时间/计划用时（`PlanStartTime` / `PlanFinishTime` / `PlanTime`）**：在 `ScheduleHoursPanel` 中保持**只读展示**，不随实际时间一并提交。
- **登录态失效（HTTP 401）**：必须在 `services/aitop/source.ts` 明确提示打开/刷新 AITOP 页面恢复登录态，不得吞错。

## 3. 实测防回归与规范沉淀准则（强制）
为避免「第一次修好、后续改动又踩回同一个坑」，涉及第三方接口、校验规则、状态联动或通用交互修复时，必须同步完成以下闭环：
- **抓包样本落盘**：实测/抓包验证过的请求与响应 JSON 必须保存到 `docs/aitop-api/samples/`（脱敏后提交），并在 `docs/AITOP_API.md` 索引中登记。
- **规则回写规范**：新发现的服务端坑、字段约束、双请求顺序或只读限制，必须在同一轮任务中写入本文件（`AGENTS.md`）或 `docs/` 对应文档。
- **逻辑收拢单点**：跨组件复用的计算（如工时汇总）与交互（如 `HoursInput`、`ImageLightbox`）必须抽离为全局组件或纯函数入口，禁止在多个视图各自复制一份实现。

## 4. 架构边界与防崩规范（强制）
- **三层精简分层**：`entrypoints/` → `features/<domain>/index.ts` → 共享层（`core/`、`utils/`、`lib/`、`types/`、`components/ui/`），禁止提前拆分 `widgets/`、`entities/`。
- **跨切片与单向依赖**：`features/<A>` 只能通过 `features/<B>/index.ts` 访问其他切片；共享层不得反向依赖 `entrypoints/` 或 `features/`；`components/ui/` 不得依赖 `services/`/`stores/`/`entrypoints/`；`services/` 不得依赖 `entrypoints/`/`components/`。
- **端口与适配器**：业务/视图禁止裸写 `browser.tabs.sendMessage`、`fetch`、`localStorage` 或直接耦合第三方实现，统一收口到薄 Adapter / composable，便于按需替换轻量库（如 `@webext-core/messaging`、`tinybase`、`turndown`、`valibot`/`zod`）。
- **自动化校验（双引擎 Harness）**：每次涉及新增模块、跨目录引用或视图层 I/O 改动后，执行 `pnpm check:arch`（或 `pnpm check`）确保依赖图检查（[.dependency-cruiser.cjs](.dependency-cruiser.cjs)）与 AST 规则检查（[sgconfig.yml](sgconfig.yml) + `rules/arch/*.yml`）均为 **0 errors**；详细规则见 [docs/ARCHITECTURE_SPEC.md](docs/ARCHITECTURE_SPEC.md)。

## 5. 参考文档
- 架构与边界防崩规范：[docs/ARCHITECTURE_SPEC.md](docs/ARCHITECTURE_SPEC.md)
- AITOP 接口文档与实抓样本：[docs/AITOP_API.md](docs/AITOP_API.md)
- 组件完整用法：[docs/UI_COMPONENTS.md](docs/UI_COMPONENTS.md)
- UnoCSS 设计令牌：[docs/UNOCSS_GUIDE.md](docs/UNOCSS_GUIDE.md)
- WXT 扩展 API：[docs/WXT_EXTENSION_API.md](docs/WXT_EXTENSION_API.md)
