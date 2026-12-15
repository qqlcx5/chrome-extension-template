# AITOP 工时看板 · 产品需求文档（可复刻版）

> 目的：读完这一份，就能从零把「AITOP 个人研发指挥舱」重新做出来，行为与现状一致。
>
> **事实源**：本文所有规则、数值、接口、布局都来自当前代码，逐条标注出处文件。
> **置信度约定**：未标注 = `[已验证]`（已读源码，附文件路径）；`[推断]` = 由代码逻辑推出但未直接写死；`[未知]` = 代码里没有答案，需产品拍板。
> **文档版本**：2026-12-15，对应 `main` 分支当前实现。

---

## 1. 一句话定位

一个浏览器扩展里的**个人研发指挥舱**：把 AITOP（安踏 Proxima 平台）上「我名下、还在办」的缺陷与事项全部拉下来，**按天排满 8 小时**（10 小时软上限），排期、工时登记、写回 AITOP、状态扭转、插单交接、复盘全部在一个界面里完成。

**它不是**团队看板，**不是**绩效系统，**不按日期追责**（没有截止日期概念）。

---

## 2. 要解决的问题（为什么做）

| 现状痛点 | 本产品怎么解 |
| --- | --- |
| 名下几十条在办单散在 AITOP 看板里，不知道「下一条做谁」 | 统一排序规则：状态 → 严重度 → 剩余工时最少；遥测条直接给「下一条：KEY」 |
| 每天不知道排多少、排没排满 | 每天固定目标 8h、软上限 10h；未排满/吃弹性/超上限三档只警告不拦 |
| 排期是「一天一条」，大活塞不下、跨天没概念 | 排期改成**区间**（开始日~结束日），按有效工作日均摊工时；周/月甘特可拖拽平移、拉伸 |
| 插单随手插，被顶掉的活回来全忘 | 插单必须**顶掉一条**并写「回来第一件事」，可选完整 SBAR 交接单；被顶条目单独分组 + 升级告警 |
| 工时忘了登、登错日期 | 本地先记（±0.5h），与 AITOP 对账出缺口，一键写回；写回前按平台规则本地校验 |
| 「待处理」状态登不了工时，要回 AITOP 页面扭 | 看板内直接读工作流、校验、扭转状态（收尾流转自动补齐前置字段） |
| 打开就转圈、登录态过期就白屏 | 本地优先：0ms 同步水合缓存，12h 内不自动重抓，失败保留快照只提示 |

### 2.1 明确不做（已从产品中删除，勿复刻）

- 逾期告警、在制交期、负荷比、缓冲 runway、缓冲燃尽、插单令牌 —— 全部删除。
- 任何「按日期追责」的叙事：目标里**没有截止日期**。
- 自动写回：看板**从不**自动写 AITOP，所有写操作都由用户点击触发。

---

## 3. 用户与场景

- **唯一用户**：一名研发/测试工程师，AITOP 工号（如 `W2025051497`），所属空间如 `application-148`「质量管理系统迭代项目」。
- **典型一天**：
  1. 早上打开看板（弹窗或全屏）→ 遥测条看「今日 0/8h、在办 N 条、下一条 KEY」。
  2. 点「平准排 2 周」一键排满未来 10 个工作日；或点「补满今日」只排今天。
  3. 边做边在中间栏 ±0.5h 记工时；状态是「待处理」的先点「扭状态」。
  4. 中途插单 → 三步分诊 → 顶掉一条 → 写交接。
  5. 晚上点「晚间 10 秒收工」：补记未登、批量写回、导出日报 / AI 核查 Prompt。
  6. 每周看「洞察复盘」：计划偏差、插单次数、超 10h 天数。

---

## 4. 运行环境与入口

| 项 | 现状 |
| --- | --- |
| 形态 | WXT 生成的 Chrome MV3 扩展 |
| 技术栈 | Vue 3 `<script setup>` + TypeScript；UnoCSS（presetWind3 + presetAttributify + presetIcons）；Reka UI v2；`@/components/ui` 组件库；dayjs；interactjs（甘特拖拽）；dompurify（富文本消毒）；@vueuse/core（`useDark` / `useEventListener` / `useToggle`） |
| 全屏入口 | `entrypoints/aitop-board/`（`index.html` + `main.ts` + `App.vue`），URL `/aitop-board.html` |
| 弹窗入口 | `entrypoints/popup/App.vue` 内嵌 `<AitopBoard popup />` |
| 打开方式 | 扩展命令 `open-aitop-board`（默认 `Ctrl+Shift+B` / mac `Command+Shift+B`）；右键菜单同名项；弹窗右上「全屏」按钮（`browser.tabs.create`） |
| 内容脚本 | `entrypoints/aitop.content.ts`，匹配 `https://aitop.anta.com/*`，`document_start`：① 把页面 `localStorage['Parse/ANTA/currentUser'].sessionToken` 存进 `browser.storage.local['aitop_session']`；② 监听 `{type:'AITOP_FETCH', url, method, body}` 消息，用当前登录态**同源代发**请求 |
| 权限 | `storage / sidePanel / contextMenus / alarms / cookies / tabs / scripting`；host：`qoder.com`、`aitop.anta.com`、`aitms.anta.com`、`127.0.0.1:8787` |
| 默认主题 | 浅色（`useDark({ initialValue: 'light' })`），可切换深色 |

---

## 5. 信息架构

### 5.1 骨架

```
┌─ SidebarRail(52px, ≥1024px) ─┬─ 主列 ──────────────────────────────────────┐
│ 品牌                          │ TopNav(h-11, <1024px 或 popup 才显示)        │
│ 工作台 / 日历排期 / 洞察复盘    │ TelemetryBar(h-9, 遥测 + 异常药丸 + ⌘K + 同步)│
│ 工时对账(带差值徽章)            │ 错误横幅(仅出错时)                          │
│ 晚间收工(sunset)               │ 视图区：WorkspaceView / CalendarView /      │
│ ─────────                     │        InsightsView                        │
│ ⌘K 命令面板                    │ 弹层：CommandPalette / ShutdownDialog /     │
│ 同步(状态点)                   │      SettingsDialog / InterruptDialog /     │
│ 深浅色 / 设置 / 打开 AITOP      │      HandoffDialog / TransitionDialog / Toast│
└───────────────────────────────┴───────────────────────────────────────────┘
```

### 5.2 响应式断点（唯一断点：`lg` = 1024px）

| 宽度 | 导航 | 工作台 | 日历 |
| --- | --- | --- | --- |
| ≥1024px | 左侧 52px 图标栏 | 三栏：`320px / minmax(0,1fr) / 330px`（`xl` 变 `360px / 1fr / 360px`） | 左画布 + 右侧 330px 当日议程栏 |
| <1024px（含弹窗） | 顶部 `TopNav` | 单栏切换器（今日执行 / 待排期 / 工时对账）+ 右侧滑出详情抽屉（宽 `min(420px, 92vw)`） | 左画布 + 滑出议程抽屉（`min(360px, 90vw)`） |

### 5.3 三个视图

**① 工作台（WorkspaceView）**
- 左栏「待排期」收件箱：标题 + 剩余工时合计；排序下拉（智能优先 / 剩余工时 ↑ / 剩余工时 ↓ / 积压最久）；「平准排 2 周」「补满今日」按钮；缺陷/任务分段器（带条数）；状态过滤药丸（全部 / 未排 / 被顶 / 待扭转 / 已排以后 / 已挂起）；分组可折叠列表（被顶待恢复-琥珀 / 缺陷待排-玫红 / 任务待排-靛蓝 / 已排其他日期-灰，默认折叠）；每组显示条数 + 剩余工时；每组最多渲染 40 条。
- 中栏「日执行」：`WeekStrip`（7 天胶囊 + 双色容量条 + 拖放目标）→ 日标题（今日专注执行 / M 月 D 日 排期、条数、休息日徽章、排 Xh · 实 Yh、「复制 Key」分裂按钮 + 下拉四项）→ 拖放区（`dragover`/`drop` 排到选中日）→ 缺陷修复 / 研发任务两段（各带条数与计划工时小计）→ 空态（可「按优先级自动补满今日 8h」）→「当天有工时记录但未排期」段 → 可折叠「已完成归档（近 14 天）」（清排期 / 原详情）。
- 右栏 `TaskInspector`（详情 / 对账双页签）。

**② 日历排期（CalendarView）**
- 工具条：前/后翻、周期标题、今天、周/月视图分段器、全部/缺陷/任务分段器、「平准排 2 周」、「清空」、（<1024px）当日 N 条按钮；右侧周期汇总（排 Xh · 实 Yh · 待写回 Yh）+ 图例（缺陷玫红 / 任务靛蓝 / 可跨日拖拽改期）。
- 周视图（`WeekView`）：7 列粘性表头（周几、日期、农历、插单徽章 ⚡N、缺口徽章 Nh、休息徽章、双色容量条 + 80% 刻度、排 X/8h、缺/任小时数）；下方两条泳道（缺陷修复区间 / 研发任务区间），每条区间横条显示 Key、标题、日期范围、总工时、（跨天时）日均 h；横条可**整条拖拽平移**、**左右边缘拖拉伸缩**；每条泳道超过 6 条折叠，可展开。
- 月视图（`MonthView`）：按周行渲染，每行 7 个日格（日期、农历、插单点、缺口点、休息徽章、溢出「+N 条」、双色容量条、排 Xh / 实 Yh）+ 覆盖在上面的跨天横条层（贪心泳道分配，最多显示 3 条泳道，其余计入溢出）；横条支持**横向跨天 + 纵向跨周**拖拽平移与左右边缘伸缩。
- 右侧「当日议程」：日期 + 周几 + 今天/休息日徽章 + 农历 + 条数；超过 6 条出现筛选框；当日容量卡（已排 X/8h、AITOP h · 本地 h、进度条）；「在工作台处理这一天」；缺陷修复 / 研发任务 / 有工时未排期 三段列表，点击跳回工作台并选中。

**③ 洞察复盘（InsightsView）** — 最多 `1360px` 宽，`lg` 两列：

| 面板 | 内容 |
| --- | --- |
| 任务 vs 缺陷 可视化对比（跨两列） | 在办结构：缺陷/任务条数占比条 + 剩余工时占比条 + 在办缺陷严重度分布（致命/严重/一般/轻微）；近 8 周实登工时堆叠柱（缺陷 vs 任务） |
| 核心容量与填报进度（跨两列） | 4 个环：今日 8h、本周、清空进度、填报率 |
| 周趋势（近 8 周） | 计划 / AITOP 实际 / 本地登记 三柱 + 基线虚线（近 4 周周工时中位数）+ 插单次数红点数字；悬浮显示当周明细 |
| 类型分布（近 4 周） | 按事项类型的工时占比环 |
| 工时热力（近 12 周） | 每日格子，颜色越深工时越多，超 10h 标红 |
| 个人复盘 | 三块卡：计划偏差（近 4 周）、插单次数（本周 vs 近 4 周均值）、超 10h 天数；下方近 8 周柱状对比均值 |

### 5.4 遥测条（TelemetryBar，全局常驻）

左：今日进度（进度条 + 80% 目标刻度 + `排/目标h` + `已登 Xh`，休息日显示「休息日」）；在办（条数 · 剩 Xh ≈ N 个工作日）；缺陷 N / 任务 N 可点击药丸（点了只看待排期里的该类，再点取消）；WIP `x/3`（任务上限 2 + 缺陷上限 1，超了变红）。
右（仅在有可处理项时出现）：`N 条待扭转`、`N 条被顶太久`、`今日 N 条未记工时`、`差 Xh 待写回`、`下一条：KEY`；桌面端还有 `搜索或命令… ⌘K` 触发器与同步新鲜度按钮。

### 5.5 弹层

| 弹层 | 触发 | 作用 |
| --- | --- | --- |
| CommandPalette | `Ctrl/Cmd+K`、`/`、侧栏/遥测条按钮 | 搜事项 + 13 条全局命令 |
| ShutdownDialog | 侧栏 sunset、中栏下拉、命令面板 | 晚间收工核对 + Git 提交辅助 |
| SettingsDialog | 侧栏/顶栏设置 | 工号 / 空间 Key / 空间名称，保存即刷新 |
| InterruptDialog | 详情页「插单」 | 三步：分诊 → 顶掉谁 → 交接 |
| HandoffDialog | 详情页交接单「填写/编辑」 | SBAR 四段 |
| TransitionDialog | 任意「扭状态」入口、快捷键 `S` | 选流转并执行 |
| Toast | 任意操作反馈 | 2.6s 自动消失，四种类型 |

---

## 6. 数据模型

### 6.1 远端事项 `AitopItem`（`types/aitop.ts`）

| 字段 | 来源（搜索接口 `values` 里的 key） |
| --- | --- |
| `objectId` / `key` / `name` | 行上基础字段 |
| `itemType` / `itemTypeId` / `itemTypeKey` | `row.itemType`（name / objectId / key） |
| `status` / `statusId` / `statusType` | `row.status`（name / objectId / type：`Start` \| `InProgress` \| `Finished`） |
| `planHours` | `PlanTime` |
| `doneHours` | `Completion_time` |
| `aiHours` | `AiEstimatedHours` |
| `workloadDays` | `Workload_estimation` |
| `planStart` / `planEnd` | `PlanStartTime` / `Planned_completion_time` ?? `PlanFinishTime` |
| `actualStart` / `actualEnd` | `Actual_start_time` / `Actual_end_time` |
| `severity` | `Orderofeverity`（取数组首项 label） |
| `defectType` / `version` | `Defect_type` / `CustomVersion` |
| `roleUsers` | `repairUser` / `Head_of_development` / `headOfAffairs` / `Countersigning_officer` / `productManagers` → 工号数组 |
| `manHours` | **另接口取**：`{workDate, hours}[]` |
| `role` | 取数块决定：`repair` / `owner` / 两者都命中为 `both` |

日期统一归一为 `YYYY-MM-DD`（数字时间戳按 `toISOString().slice(0,10)`）。映射实现见 `services/aitop/items.ts`。

### 6.2 本地状态 `BoardState`（`localStorage['aitop-board-state-v1']`）

```ts
interface BoardState {
  plan: Record<objectId, PlanEntry>;        // 排期
  logs: Record<date, Record<objectId, number>>; // 本地登记工时
  interrupts: InterruptRecord[];            // 插单流水
  restDays: string[];                        // 休息日/请假
  snoozed?: string[];                        // 本地挂起（Someday）
  capacity?: {...};                          // @deprecated，读到也不用
}

interface PlanEntry {
  date: string;          // 开始日
  endDate?: string;      // 结束日（含当天）；缺省或等于 date = 单日
  appetite: number;      // 区间总工时（h），跨天按有效工作日均摊
  lane: 'doing' | 'resume' | 'backlog';
  priority?: 'P0' | 'P1' | 'P2' | 'P3';
  nextStep?: string;     // 被顶后「回来先做」
  handoff?: { situation; background; recommendation; need }; // SBAR
  bumpedCount: number;
  bumpedAt?: string;     // ISO
  reason?: string;       // 估时理由，复盘对照用
}

interface InterruptRecord {
  date; at; incomingId; bumpedId; appetite; priority;
  triage: TriageAnswers; score: number; overrode: boolean; // overrode 现恒为 false
}
```

`setPlan` 的默认值：`{ date: 今天, appetite: 1, lane: 'backlog', bumpedCount: 0 }`，patch 覆盖在默认值与旧值之上。

### 6.3 其它存储

| Key | 位置 | 内容 |
| --- | --- | --- |
| `aitop_board_settings` | `browser.storage.local` | `{ jobNum, workspaceKey, workspaceName }`，默认 `W2025051497` / `application-148` / `质量管理系统迭代项目` |
| `aitop_session` | `browser.storage.local` | 内容脚本存的登录态 `{ token, username, userId, savedAt }` |
| `aitop_board_cache` | `browser.storage.local` | 快照 `{ at, source, items }` |
| `aitop_board_cache_sync_v1` | `localStorage` | 同一份快照的同步副本，用于 0ms 首帧 |
| `aitop-board-detail-cache-v1` | `localStorage` | 事项详情 + 评论 LRU（最多 50 条） |

---

## 7. 规则口径（复刻时必须一字不差）

### 7.1 目标与容量（`services/aitop/goal.ts`）

```
GOAL = { dailyHours: 8, dailyMax: 10 }
```

- 每天目标 **8h**；**10h 是软上限**。
- `planned ≤ 8` → 正常；`8 < planned ≤ 10` → `stretch`（吃弹性，琥珀色）；`planned > 10` → `over`（玫红）。
- **只警告，不拦**：排期、插单、写回都不会因为超 10h 被阻止。
- 休息日：目标与上限都视为 0，当天不排活（`fillToday` 直接提示「今天是休息日，不排活」）。

### 7.2 「在办」判定（两套，别混用）

- `isOpen(item)`（决定是否进活跃池）：`statusType !== 'Finished'` **且** 状态名不匹配 `/已处理|已完成|已关闭|已取消/`，且（有 `statusType` 时必须是 `Start` 或 `InProgress`）。
  ⚠️ 关键陷阱：**「已处理」「重打开」的 `status.type` 仍是 `InProgress`**，只有「已关闭」才是 `Finished`，所以必须「type + 状态名」一起看。
- `isClosed(item)`（决定是否占当天排期额度 / 是否算 WIP）：状态名匹配 `/已完成|已关闭|已处理/`。
- 本地挂起（`state.snoozed`）的事项从活跃池与自动排期中剔除，但仍在「已挂起」过滤里可见。

### 7.3 排序：先做谁（`compareForWork`）

1. **状态阶段** `workStage`：`statusType === 'Start'` 或状态名匹配 `/待处理|未开始/` → `0`（还没开工，得先扭状态），否则 `1`。0 排前。
2. **严重度**：致命 0 → 严重 1 → 一般 2 → 轻微 3（未知按 2）。
3. **剩余工时最少**（快收尾优先）；无估时的排最后。
4. 兜底 `objectId` 字典序。

`workReasons(item)` 给出可读理由：`待处理，先扭转状态` / `致命|严重` / `剩 Xh 就能收尾`（≤2h）。

### 7.4 估时与剩余

```
remainingHours = max(0, round1((planHours ?? aiHours ?? 0) - (doneHours ?? 0)))
estimate ≤ 0 → null（界面显示「无估时」）
```

### 7.5 清空预测（`clearanceForecast`）

对活跃在办池统计：`count`、`hours`（剩余估时合计）、`noEstimate`（无估时条数）、`pendingCount`（`workStage === 0`）、`workdays = ceil(hours / 8)`。

### 7.6 日负载（`dayLoad`）

- `planned` = 所有 `lane !== 'resume'` 的排期在该日的 `entryDailyHours` 之和；**今天及未来日期排除已关闭事项**（过去的日期按当时计划算，复盘不失真）。
- `entryActiveDays`：区间跨度上限 60 天；跳过周末与休息日；若区间内没有工作日则退回全区间。
- `entryDailyHours`：单日 = `appetite`；跨天 = `round1(appetite / 有效天数)`；不在区间内 = 0。
- `over = planned > 10`；`stretch = 8 < planned ≤ 10`；`plannable = 休息日 ? 0 : 8`；`buffer = 休息日 ? 0 : 2`。
- `aitopLogged` = 当天所有事项远端工时之和；`localLogged` = 当天本地登记之和。

### 7.7 WIP 与告警

- WIP 上限：任务 2、缺陷 1（`RULES.wipTask / wipDefect`）。统计口径：覆盖当天、`lane !== 'resume'`、未关闭的排期条数。
- 被顶升级（`bumpedAlerts`）：`lane === 'resume'` 且（`bumpedCount ≥ 2` **或** 距 `bumpedAt` 超过 3 天），按天数倒序。
- 未记工时（`unloggedEntries`）：`entry.date === 当天`、`lane !== 'resume'`、未关闭、远端与本地工时都为 0。

### 7.8 写回校验（`services/aitop/writable.ts`）—— 接口不校验，规则全在本地拦

**类型 → 必需状态 → 角色字段**：

| `itemTypeKey` | 必须处于 | 登记人字段 |
| --- | --- | --- |
| `quexian` | 处理中 | `repairUser` |
| `rewu` | 进行中 | `Head_of_development` |
| `Daily_affairs` / `researchExplorationDailyAaffairs` / `serviceSupportDailyAaffairs` | 进行中 | `headOfAffairs` |
| `Review_type_transaction` | 进行中 | `headOfAffairs` 或 `Countersigning_officer` |
| `Feature` / `Product_demand` | 进行中 | `productManagers` |

`checkWritable` 依次校验（任一不过即拒，给中文原因）：
1. 有 `itemTypeId`（否则「没取到事项类型 ID，无法登记」）；
2. `workDate` 不晚于今天（「不能登记未来日期」）；
3. `0 < hours ≤ 12`（`MAX_DAILY_HOURS = 12`）；
4. 最多一位小数；
5. 类型在上表内（否则「「X」不支持登记工时」）；
6. 当前状态等于必需状态（否则「状态需为「处理中」，当前是「待处理」」）；
7. 当前工号出现在对应角色字段里（否则「你不在这个事项的登记人里」）。

`checkDailyTotal`：同一天**跨事项**合计（其他事项已登 + 本次）不得超过 12h。

`isStatusBlocked(item)` = 类型支持但状态不对 → 界面给「扭状态」入口。`requiredStatus(item)` 给出目标状态名。

### 7.9 写回之外的两条硬校验

- 在线改计划工时 `PlanTime`：**0–240h**，保留一位小数，写完必须**回读**确认落库。
- 写回工时后必须重新拉该事项工时明细并回填本地缓存。

---

## 8. 功能需求（FR）

### FR-1 数据获取与缓存

1. 取数走两个 IQL 块（`buildBlocks`），**全量取，不加状态过滤**（过滤只发生在统计/展示层）：
   - 我修的缺陷：`('修复人' in ["工号"]) and (所属空间 = '空间名称')`
   - 我负责的事项：`(('开发负责人' in ["工号"]) or ('事务负责人' in ["工号"])) and (所属空间 = '空间名称')`
2. 搜索接口分页：`size = 200`，最多 `MAX_PAGES = 10`（上限 2000 条），按 `objectId` 去重，两块都命中则 `role = 'both'`。
3. 工时明细逐事项取，**并发 8**；只取「有排期 / 有本地登记 / 未关闭 / 120 天内更新过」的事项。
4. 通道优先级：① 已打开的 AITOP 标签页同源代发（`browser.tabs.sendMessage`）→ ② 用扩展里存的 session 直连 → ③ 本地代理 `http://127.0.0.1:8787/api/board`（仅在它被单独启动时）。
5. **本地优先**：有缓存直接秒开，**绝不自动重抓**；只有首次无缓存、手动点同步、按 `R`、保存设置时才拉。
6. **原子无闪烁刷新**：后台拉全量，成功后一次性替换；失败保留现有快照，只弹柔和提示。
7. 陈旧判定：距同步 > 12h **或** 跨天 → 顶栏/遥测条标琥珀色提示「快照较旧」，但不自动重抓。
8. 缓存年龄文案：`刚刚同步` / `N 分钟前` / `N 小时前` / `M/D HH:mm 快照` / `未同步`；每 60s 轻推一次刷新相对时间。
9. 写缓存前先 `JSON.parse(JSON.stringify())` 转纯 JSON（规避 Vue Reactive Proxy 在 `browser.storage.local` 的 DataCloneError）。

### FR-2 待排期收件箱（左栏）

1. 数据源 = 活跃在办池中**未覆盖选中日**的事项（含被顶 `resume`、含已排其他日期）。
2. 排序四选一：智能优先（默认，即 `compareForWork`）/ 剩余工时 ↑ / 剩余工时 ↓ / 积压最久（`itemAgeDays` 倒序）。
3. 类型分段：全部 / 缺陷 / 任务，各带条数。
4. 状态过滤药丸：`全部`、`未排`（无 entry）、`被顶`（`lane === 'resume'`）、`待扭转`（`isStatusBlocked`）、`已排以后`、`已挂起`（仅在有挂起项时出现）；有告警的项（被顶、待扭转）用琥珀底。
5. 搜索：按 `key + name + itemType + status` 不区分大小写包含匹配。
6. 分组（顺序固定）：被顶待恢复 → 缺陷待排 → 任务待排 → 已排其他日期（默认折叠，除非在搜索或非「全部」过滤下）。
7. 每行（`TaskRow` backlog 模式）：状态圆点（待扭转为琥珀空心圈，缺陷玫红，任务靛蓝）、标题、Key、状态、严重度徽章、排期备注徽章（`被顶 N 次` 警告色 / `已排 M/D` / `M/D–M/D`）、`↳ nextStep`、剩余工时（无估时显示「无估时」）、`+` 排入选中日、悬浮出现的「原详情」外链。
8. 行可拖拽（`dataTransfer` 写 `objectId`），可点选。

### FR-3 日执行区（中栏）

1. `WeekStrip`：周一起始 7 天；前/后翻周、「回今天」、「设休息/取消休息」；每天胶囊显示周几、日期（今天靛蓝实心）、排 Xh（超 10h 玫红、8–10h 琥珀）、双色容量条（缺陷玫红 + 任务靛蓝，80% 处有刻度线）、休息日置灰显示「休」；**每天都是拖放目标**（拖入即排到该日）。
2. 日标题：`今日专注执行` / `M 月 D 日 排期` + 条数徽章 + 休息日徽章 + `排 Xh · 实 Yh` + 「复制 Key」分裂按钮（下拉四项，见 FR-12）。
3. 列表分「缺陷修复」「研发任务」两段，段头显示条数与计划工时小计。
4. 每行（`TaskRow` active 模式）：待扭转时显示「扭状态」按钮；工时步进器（`-0.5` / 本地 h / `+0.5`）；本地 ≠ 远端时显示「写回」（不可写时禁用并把原因放 Tooltip）；否则悬浮显示「移出当日排期」。
5. 空态：虚线框 + 提示「从左侧「待排期」点击 + 号，或直接拖拽到这里排期」+（今天、非休息日、有待排项时）「按优先级自动补满今日 8h」。
6. 「当天有工时记录但未排期」段：选中日有远端或本地工时但没排期的事项。
7. 「已完成归档（近 14 天）」折叠抽屉：已关闭、且（有排期 / 选中日有工时 / 14 天内关闭）的事项，按关闭时间倒序，最多 30 条；行内可「清排期」与打开原详情。

### FR-4 区间排期与日历

1. 排期是**区间**：`date` ~ `endDate`（含当天），`appetite` 是区间总工时。
2. 排入（`planTo`）：
   - 结束日：已有跨度 > 1 天则保留；否则若剩余工时 > 8h 自动拉跨天——按每天 6h 有效产出算 `min(10, ceil(剩余/6))` 个工作日（跳周末与休息日）；否则单日。
   - 默认 `appetite`：沿用旧值，否则 `clamp(剩余 ?? 2, 0.5, 24)`。
   - `lane`：区间覆盖今天 → `doing`，否则 `backlog`。
3. 详情页可改：开始日 / 结束日（date input）、快捷跨度 1/2/3/5 天、区间总工时 1/2/4/8/16h、「从今天开始」「从明天开始」「移出」「挂起/恢复活跃」。
4. 周视图横条：整条拖拽 = 平移（`startDelta = endDelta = round(dx / 列宽)`）；左右边缘拖拽 = 分别改开始/结束日；拖拽后 220ms 内忽略点击，避免误触发打开详情。
5. 月视图横条：横向拖 = 跨天，纵向拖 = 跨周（`dayDelta = round(dx/列宽) + round(dy/行高) * 7`）；边缘伸缩同上；每行最多显示 3 条泳道，多余计入「+N 条」并可点开当日议程。
6. 区间在跨周边界时，横条左右显示箭头与虚线边，表示「延续到视图外」。
7. 休息日：任意一天可标记/取消；休息日不排活、容量显示为 0、胶囊置灰。

### FR-5 自动排期

**① 补满今日（`fillToday`）**
- 休息日直接提示并返回。
- 候选 = 活跃在办池中今天未排的事项，按 `compareForWork` 排序。
- 逐条：`room = 8 - 已排`；`room ≤ 0` 停；剩余为 0 跳过；`appetite = round1(max(0.5, min(room, 2, 剩余 ?? 1)))`。
- 提示：`按优先级补了 N 条，今日排到 Xh` / `今天已排满，或没有可排的事项`。

**② 平准排 2 周（`planBySchedule`，FCS + Heijunka）**
1. 窗口 = 从今天起**未来 10 个有效工作日**（跳周末与休息日）。
2. 先清空现有排期，但**保留** `handoff / nextStep / reason / bumpedCount`（避免旧堆积残留，也不丢交接信息）。
3. 产能：每天总计 ≤ 8h；**缺陷急诊轨 2h/天 + 研发主轨 6h/天**；某轨空闲时另一轨可借用，但**总计仍 ≤ 8h**。
4. 缺陷按 `compareForWork` 排；任务先按 `planStart` 升序（无计划开始日视为最晚），再按 `compareForWork`。
5. 单条分配（`allocateItem`）：`need = clamp(剩余 ?? 默认, 0.5, 32)`；若 `planStart` 落在窗口外则不排（留在待排期）；从第一个「轨容量 ≥ 0.5 且总容量 ≥ 0.5」的日子开始逐日扣减，单日最多 `maxPerDay`（缺陷 2、任务 6，默认估时缺陷 1.5h、任务 4h）；`left > 0.01` 继续，容量不足 0.5 且已分配过则截断。
6. 生成区间 `startDate ~ endDate`，`appetite = 实际分配量`，覆盖今天则 `doing` 否则 `backlog`，并回填保留字段。
7. 提示：`已按有限产能平准排期 2 周：共 N 条（缺陷 A / 任务 B），每天 ≤ 8h`。

**③ 清空（`clearAllPlans`）**：删除全部 `state.plan`（保留工时记录与交接备注），提示删除条数。

### FR-6 插单与交接

**插单三步（`InterruptDialog`）**，顶部常驻「后果账本」：顶掉谁 / 今天已排 X/8h / 顶掉之后 Yh（>10h 玫红「超 10h」，8–10h 琥珀「吃弹性」）。

1. **分诊**：5 个勾选问题 → 得分 → 建议优先级（可手动改）→ 选预计占多久（0.5/1/2/3/4/6h）。
   | 问题 | 权重 |
   | --- | --- |
   | 线上故障 / 已影响用户 | +3 |
   | 正在阻塞别人 | +2 |
   | 有硬期限 | +2 |
   | 只有我能做 | +1 |
   | 可以推到明天 | −2 |
   得分 ≥4 → P0；≥2 → P1；≥0 → P2；否则 P3。
2. **顶掉谁**：候选 = 今天已排条目（排除插单对象自身），按**延迟成本从低到高**排（成本低 = 适合被顶）：
   - 基础：P0=5 / P1=3 / P2=2 / 其它=1
   - 致命或严重缺陷 +2（理由「严重缺陷」）
   - `bumpedCount × 1.5`（理由「已被顶 N 次」）
   - `appetite ≥ 3` −0.5（理由「大块活好拆」）
   - 成本 ≤1.5 绿、≤3 琥珀、否则玫红；最便宜的一条标「建议」。必须选一条才能下一步。
3. **交接**：必填「被顶掉的那条，回来第一件事做什么」；可勾选顺手写完整 SBAR（现状 / 背景 / 建议动作 / 需要什么）。

**执行（`interrupt`）**：被顶条目 `lane = 'resume'`、写入 `nextStep`、`handoff`、`bumpedCount + 1`、`bumpedAt = now`；插单条目写入 `{ date: 今天, appetite, lane: 'doing', priority }`（保留自身 `bumpedCount`）；追加一条 `InterruptRecord`。提示「已插单：被顶事项已移入「被顶」分组并保存交接动作」。

**交接单（`HandoffDialog`）**：四段 Textarea，「建议动作」为必填（不写不能保存）；打开时若已有 `nextStep` 则预填到建议动作。

**挂起（Snooze）**：`toggleSnooze` 把 ID 加入 `state.snoozed` **并删除其排期**；恢复时移出。挂起项不进活跃池、不参与自动排期、不影响 AITOP。

### FR-7 工时登记、写回与对账

1. 本地登记：步进 0.5h（快捷键 `+`/`-`），`setLocalLog` 四舍五入到 1 位，≤0 时删除该键。
2. 写回单条（`writeHours`）：`writeCheck` 通过 → `PUT /man-hours/record` → 重新拉该事项工时 → 回填本地 → 持久化 → Toast。失败给错误原文。
3. 清远端（`clearHours`）：`hours: null` 清除该日远端记录，成功后回填并把本地登记清 0。
4. 对账表（`reconciliation`）：遍历所有本地登记 > 0 的记录，生成 `{ date, objectId, key, name, local, remote, gap = round1(local - remote), fresh = ageDays ≤ 1, ageDays }`，按日期倒序。
5. 对账页签：显示「待补登 N 条 · 合计差 Xh」；两种提示——「AITOP 工时明细暂未取到」（`hoursAvailable = false`）、「有 N 条为隔天补记（低置信）」；每行显示差值、本地/远端、不可写原因；行内「忽略」（把本地值改成远端值，抹平缺口）与「写回」；底部固定「全部写回 (可写条数)」+「复制」（复制成 `日期\tKey\t标题\t需补登 Xh（本地 Ah / AITOP Bh）`）。
6. 批量写回：逐条串行执行，结束提示 `写回 done/total`。
7. 入口汇总：侧栏徽章、顶栏「待写回 N」、遥测条「差 Xh 待写回」、日历缺口徽章。

### FR-8 状态流转（`TransitionDialog` + `transition.ts`）

1. 打开时：拉事项工作流 → 取从当前状态出发的流转（`source.key === statusId`）→ 批量 `checkTransition`。
2. 每条流转判定 `runnable`：
   - 没拿到校验结果 → 不可用（「没拿到平台校验结果」）；
   - 有 `scriptValidator` → 不可用（「这条流转要跑平台校验脚本，得在 AITOP 页面里做」）；
   - 平台 `result !== true` 且**不是收尾流转** → 不可用（显示平台 message）；
   - 平台 `result !== true` 但**是收尾流转** → 可用，提示「流转前将自动补齐前置字段」；
   - 有 `screen.key` 且非收尾 → 不可用（「要补自定义表单，得在 AITOP 页面里做」）；
   - 其余 → 可用。
3. 收尾流转判定：目标节点 `key === 'Finished'`，或流转名/目标名匹配 `/已处理|已完成|已解决|已关闭|处理完成|待验证|提交测试|修复完成/`。
4. 默认选中：能扭到「写回工时要求的状态」的可运行流转，否则第一条可运行的；目标状态等于 `requiredStatus` 时标「解锁写回」。
5. 收尾流转额外表单：缺陷解决方案（8 个枚举：已解决/重复缺陷/设计如此/无法复现/外部原因/不予解决/延期处理/转需求）+ 完成用时（默认取 `doneHours` → 已登工时合计 → `planHours`）。
6. 提交（`confirmTransition`）：
   - 先补字段：`Actual_start_time = Date.now()`（仅当缺失）+ 收尾字段（`Actual_end_time = now`、缺陷 `solution: [值]`、`Completion_time`）；
   - **回读校验** `Actual_start_time` 必须真的落库，否则中止并报错；
   - 再调 Parse 云函数 `functions/transition` 执行流转；
   - 成功后本地 patch `status / statusId / statusType` 并持久化。
7. ⚠️ 这是对共享数据的真实写入，**不可撤销**。

### FR-9 字段写回

- **计划工时 `PlanTime`**（仅非缺陷可在线改）：0–240h，1 位小数，写后回读确认；回读为空则提示「计划工时未落库：…该事项类型可能不允许修改 PlanTime」。
- **缺陷解决方案 `solution`**：详情页下拉 + 保存，写 `solution: [值]`。
- 统一走 `PUT /api/team/parse/api/v2/items/{objectId}`，body `{ values: {...}, __screen_type: 'view' }`；响应 `code !== 0` 视为失败。

### FR-10 洞察复盘指标

| 指标 | 口径（分子 / 分母 · 色调 · 提示文案） |
| --- | --- |
| 今日 8h 环 | `planned / 8`（休息日分母 0）· 色调取 `todayProgress.tone` · 提示 `已登记 {logged}h` |
| 本周环 | 本周排期合计 /（本周工作日数 × 8），工作日 = 非周末且非休息日 · 超出标 `warn` · 提示 `{N} 个工作日 × 8h` |
| 清空进度环 | 活跃在办池 `Σ min(估时, 已完成) / Σ 估时`（单位 h）· 有无估时项标 `warn` · 提示 `还剩 {X}h` |
| 填报率环 | 近 14 天（排除周末）中「AITOP 有工时」的天数 / 14（单位 天）· 占比 <60% 标 `warn` · 提示 `近 14 个工作日` |
| 周趋势 | 近 8 周每周 `{ planned, aitop, local, interrupts }`；基线 = 近 4 周周工时**中位数** |
| 类型分布 | 近 4 周按 `itemType` 的工时与占比 |
| 工时热力 | 近 12 周每日 `{ hours(远端), local }` |
| 计划偏差 | 近 4 周中「有计划的周」的 `(aitop - planned) / planned` 平均值；`< -20%` 提示「估大了，或被插单挤掉」，`> 20%` 提示「估小了」 |
| 插单次数 | 本周 vs 近 4 周均值；本周 > 均值+1 提示「被顶掉的记得恢复」 |
| 超 10h 天数 | 本周（≤今天）`dayLoad.over` 的天数；>0 标「该收口了」 |
| 在办结构 | 缺陷/任务条数占比、剩余工时占比、在办缺陷严重度分布、近 8 周缺陷 vs 任务实登工时堆叠 |

**口径底线**：所有图表只跟自己比，不做绩效排名。

### FR-11 命令面板与快捷键

**命令面板**（`CommandPalette`）：搜索框 + 「在办事项」区（匹配 `key/name/itemType/status`，最多 8 条，来源含挂起项）+「快捷命令」区（无输入时显示前 6 条）。`↑/↓` 移动、`Enter` 执行、`Esc` 关闭；事项行内可直接「排今天」「扭状态」「原详情」。

13 条命令：`copy-keys`、`copy-ai-prompt`、`open-shutdown`、`plan-fcs`、`fill-today`、`clear-plans`、`refresh`、`tab-workspace`、`tab-calendar`、`tab-insights`、`open-reconcile`、`toggle-dark`、`open-settings`（每条带 keywords 支持中文模糊搜）。

**全局快捷键**（焦点在输入框或任一弹层打开时全部失效）：

| 键 | 行为 |
| --- | --- |
| `Ctrl/Cmd + K` | 开关命令面板（任何时候） |
| `/` | 打开命令面板（仅工作台、焦点不在输入框） |
| `R` | 手动同步 |
| `↑` / `↓` | 在「选中日已排 + 待排期前 80 条」去重列表里切换选中事项（仅工作台） |
| `T` / `M` | 把选中事项排到今天 / 明天 |
| `S` | 打开扭转状态弹窗 |
| `+` `=` / `-` | 选中事项本地工时 ±0.5h |

### FR-12 导出与复制（`utils/exportText.ts`）

| 动作 | 格式 |
| --- | --- |
| 复制 Key + 标题清单 | 每行 `application-148-1890 标题` |
| 复制 AI 核查 Prompt | 抬头「请帮我核实并梳理以下 {日期} 的 AITOP 事项（共 N 条）…」，按「### 缺陷修复」「### 研发任务」分组，每行 `- Key 标题 [状态/严重度 · 剩Xh]` + 下一行 `链接：{原单 URL}` |
| 复制今日日报 | `【{日期} 工作日报】共 N 条 · 登记 Xh` + 「一、缺陷修复」「二、研发任务」编号列表，条目后带 `（Xh）` |
| 复制给 AI（单条） | Key + 标题、类型/状态/严重度/环境/阶段/解决方案、原单链接、详细描述（HTML 转纯文本） |

复制范围：工作台中栏 = 选中日「已排 + 有工时未排期」；命令面板与收工弹窗 = 今天已排。空列表时提示「{日期} 暂无可复制的事项」。

### FR-13 晚间 10 秒收工 & Git 辅助（`ShutdownDialog`）

**Tab 1 收工核对**
1. 今日已排但未记工时：每行 `+0.5h / +1h / +2h` 与「扭状态」；全记完显示「全部已记」。
2. 本地与 AITOP 差异：每行「忽略」/「写 Xh」；底部「一键写回全部 (N)」。
3. 一键导出：复制今日 Key + 标题 / AI 核查 Prompt / 今日日报。
顶部显示 `已排 Xh · 本地 Yh · AITOP Zh`。

**Tab 2 Git 提交辅助**
- 提供并可复制命令：`git log --since="YYYY-MM-DD 00:00" --oneline`。
- 粘贴 git log / MR / 群聊文本 → 用正则 `\b([a-zA-Z][a-zA-Z0-9_]*-\d+-\d+|[A-Z]{2,}-\d+)\b` 提取单号 → 匹配看板事项（匹配到的排前）。
- 每条可「排今日」「+1h」「+2h」；未匹配上标「不在当前看板」；展示前 2 条原始提交行。

### FR-14 设置

三项：工号、空间 Key、空间名称（IQL 用）。保存 → 写 `browser.storage.local` → **立即刷新数据**。底部说明文案：「排期规则：每天目标 8h，10h 为软上限（仅提醒不阻断）；规划与本地工时存在本机，写回前自动按平台规则校验。」

### FR-15 主题、反馈与错误态

- 深浅色切换（默认浅色），图表配色随主题切换（`palette.ts` 两套色板）。
- Toast：`success / info / warning / error` 四类，2.6s 自动消失。
- 错误横幅（仅 `error` 非空时）：有缓存时显示「登录态已失效（当前继续展示本地缓存快照）」，否则「取数失败：{error}」；提示「打开任一 AITOP 页面激活登录态后点右上角同步即可」，并给「缺陷看板」「负责事项」两个外链。
- 加载态：首次无数据时待排期列表显示 6 条骨架屏。

---

## 9. 接口清单（`services/aitop/source.ts`）

统一请求头：`Content-Type: application/json`、`X-Parse-Application-Id: ANTA`、`X-Parse-Session-Token`、`X-PROXIMA-IN-SETTINGS: false`、`lang: zh-CN`；Origin `https://aitop.anta.com`。

| 用途 | 方法 + 路径 | 备注 |
| --- | --- | --- |
| 搜索事项 | `POST /api/team/parse/api/search` | body `{ iql, size:200, from, extend:{}, fields, refererInfo:{workspaceKey} }`；响应 `{ code, message, payload:{ count, items } }` |
| 工时明细 | `GET /api/team/parse/api/man-hours/items/{objectId}` | `{ records:[{ workDate, hours }] }` |
| 登记/清除工时 | `PUT /api/team/parse/api/man-hours/record` | body `{ itemId, itemTypeId, workDate, hours, workspaceKey }`；`hours: null` = 清除 |
| 更新事项字段 | `PUT /api/team/parse/api/v2/items/{objectId}` | body `{ values:{...}, __screen_type:'view' }` |
| 事项详情 / 字段回读 | `GET /api/team/parse/api/items/{objectId}` | `{ item:{ values } }`；**网关对不存在的路由会回 200 + HTML，所以写完必须回读** |
| 评论 | `GET /api/team/parse/api/items/{objectId}/comments` | 数组或 `{ results }` |
| 工作流 | `GET /api/team/parse/api/workflows/item/{objectId}` | `{ objectId, name, nodes, transitions }` |
| 流转预校验 | `POST /api/team/parse/api/workflows/checkTransition` | body `{ itemWorkflowTransitionList:[{itemId,workflowId,transitionId}] }`；返回扁平 map，key = `itemId$workflowId$transitionId` |
| 执行流转 | `POST /api/team/parse/functions/transition` | Parse 云函数，body `{ itemId, workflowId, currentState, transition(流转名) }`；返回 `{ result:{ status:{objectId,name,type} } }` |
| 原单详情页 | `https://aitop.anta.com/_team/ANTA/item/{key}?workspace={ws}&hiddenHeader=true&from=one&frameless=true` | 仅拼 URL 供外链 |

详情页富文本取 `values.__editor__html.Defect_description / desc / description`，否则回退把 Slate 节点转文本；评论内容同样支持字符串或 Slate 数组。所有 HTML 渲染前经 DOMPurify 消毒。

---

## 10. 交互与视觉规范

1. **组件**：所有交互控件来自 `@/components/ui`（Button / Badge / Card / Input / Select / SegmentedControl / DropdownMenu / Tooltip / Dialog / Toast / Empty / Skeleton / Kbd / Progress / Checkbox / RadioGroup / Textarea）；禁止手写原生 `select` / `checkbox` / `range`。
2. **图标**：只用 Lucide（`i-lucide-*`），禁止用 Emoji 当功能图标（`⚡` 仅作插单徽章字符）。
3. **Reka UI v2**：Checkbox / Switch / Select / SegmentedControl / Slider 统一 `v-model`。
4. **SVG 文字**：`<text>` 的字号字重必须写内联 `style="font-size: 10px"`，不能写裸属性（会被 Attributify 当 rem）。
5. **色彩语义**（全产品一致）：玫红 = 缺陷 / 超上限 / 危险；靛蓝 = 任务 / 主色；琥珀 = 警告 / 吃弹性 / 被顶 / 待扭转 / 缺口；翠绿 = 正常 / 已对齐；灰 = 已排其他日期 / 次要。
6. **容量条**：固定双色（缺陷玫红 + 任务靛蓝），分母为 10h，80% 处一条竖线代表 8h 目标。
7. **信息密度**：行高紧凑（`text-[11px]~[13px]`），数字一律 `font-mono tabular-nums`；面板圆角 `rounded-xl/2xl`，边框 `slate-200/80`，深色底 `#0c0a1d ~ #171433`。
8. **危险操作**（状态流转、写回、清远端、改计划工时）必须用户点击触发，UI 上用主色按钮 + 明确文案，失败必须回显原因。

---

## 11. 边界与已知限制

1. **登录态**：没有 AITOP 标签页且扩展里没有 session 时取数失败，只能看缓存；需打开任一 AITOP 页面激活。
2. **状态流转**：带 `scriptValidator` 或自定义表单（`screen.key`）的流转只能在 AITOP 页面做，看板会说明原因并给「打开 AITOP」入口。
3. **写回限制**：类型不在规则表、状态不对、你不是登记人、当天跨事项超 12h、日期是未来——都会被本地拦下并给中文原因。
4. **对账「忽略」**：把本地值改成远端值，用于解决「单据已关闭/已处理导致无法写回」的死结，属于本地抹平，不改远端。
5. **补记置信度**：本地登记超过 1 天才写回的标「补记」，提示写回前核对实际耗时。
6. **区间跨度**：上限 60 天；`entryActiveDays` 超过会被截断。
7. **月视图**：每行最多显示 3 条泳道，其余折叠为「+N 条」。
8. **待排期列表**：每组最多渲染 40 条；`↑/↓` 导航只覆盖待排期前 80 条。
9. **详情缓存**：LRU 50 条，存在 `localStorage`，可能因空间不足静默降级为内存缓存。
10. **代理通道**：`127.0.0.1:8787` 仅作为兜底，默认不依赖。
11. **`state.capacity`** 为历史遗留字段，读到也不再使用。

---

## 12. 验收标准（复刻后逐条自测）

**数据与缓存**
- [ ] 首次打开无缓存会自动拉取；有缓存时秒开且**不产生任何网络请求**。
- [ ] 手动同步成功提示「已同步 N 条事项」；失败时保留旧数据并只弹警告。
- [ ] 快照超过 12h 或跨天后，同步按钮/遥测条变琥珀色，但不自动重抓。

**在办与排序**
- [ ] 「已处理」「重打开」的事项不出现在待排期与在办统计里。
- [ ] 排序严格满足：待处理 → 严重度 → 剩余工时最少；无估时排最后。
- [ ] 遥测条「下一条」与列表首条一致。

**排期**
- [ ] 排入一条剩余 20h 的任务会自动生成跨天区间（按 6h/天，最多 10 个工作日）。
- [ ] 跨天区间在周末与休息日不分摊工时。
- [ ] 今日排 9h 显示琥珀「吃弹性」，排 11h 显示玫红，但**排期动作不被阻止**。
- [ ] 「补满今日」后今日排期 ≤ 8h；休息日点击提示「今天是休息日，不排活」。
- [ ] 「平准排 2 周」后：窗口为 10 个工作日、每天 ≤ 8h、缺陷轨 ≤ 2h/天、已有交接单与理由不丢失、计划开始日在窗口外的事项留在待排期。
- [ ] 周视图横条可拖拽平移、左右边缘可伸缩；月视图可跨周拖拽；拖拽后不会误触发打开详情。

**工时与写回**
- [ ] 本地 ±0.5h 立即反映在行内与当日「本地」合计。
- [ ] 状态为「待处理」的缺陷点写回被拒，原因是「状态需为「处理中」，当前是「待处理」」，且行内出现「扭状态」按钮。
- [ ] 同一天跨事项合计超过 12h 时写回被拒并说明已登小时数。
- [ ] 写回成功后远端工时回填、缺口消失、对账徽章减少。
- [ ] 「清远端」后该日远端记录被清除，本地登记归零。
- [ ] 对账页「全部写回」只写可写行，结束提示 `写回 done/total`。

**状态流转**
- [ ] 只列出从当前状态出发的流转；不可用的流转置灰并给原因。
- [ ] 目标状态等于写回要求状态时标「解锁写回」，且默认选中。
- [ ] 缺 `Actual_start_time` 时流转前自动补齐并回读校验，回读失败则中止。
- [ ] 收尾流转自动写 `Actual_end_time`、缺陷 `solution`、可选 `Completion_time`。
- [ ] 流转成功后事项状态立刻更新并持久化。

**插单**
- [ ] 未选「顶掉谁」不能进入下一步；未写「回来第一件事」不能确认。
- [ ] 严重缺陷与被顶多次的条目延迟成本更高、排在后面并标理由。
- [ ] 插单后被顶条目进入「被顶待恢复」分组、`bumpedCount + 1`、携带 `nextStep`。
- [ ] 被顶 ≥2 次或超过 3 天未恢复时，遥测条出现「N 条被顶太久」。

**日历与洞察**
- [ ] 周/月视图的容量条、缺口徽章、插单徽章与工作台一致。
- [ ] 月视图每行超过 3 条泳道时出现「+N 条」，点击可打开当日议程。
- [ ] 洞察页四个环、八周趋势（含基线虚线与插单红点）、类型分布、12 周热力、复盘三卡数值与口径一致。

**导出与收工**
- [ ] 三种复制文本格式与本文件 FR-12 完全一致。
- [ ] 收工弹窗能列出今日未记工时项、差异项，并能一键写回全部。
- [ ] 粘贴含 `application-148-1890` 的 git log 能识别并可一键排今日 / +1h / +2h。

**响应式与主题**
- [ ] ≥1024px 为三栏 + 左侧图标栏；<1024px 为单栏切换器 + 滑出详情抽屉。
- [ ] 弹窗模式顶栏出现「全屏」按钮，点击在新标签页打开 `/aitop-board.html`。
- [ ] 深浅色切换后所有面板与图表配色同步，无横向滚动条。

---

## 13. 附录：代码结构映射（复刻时的落点）

```
services/aitop/
  goal.ts        GOAL / isOpen / workStage / compareForWork / remainingHours / clearanceForecast / todayProgress / workReasons
  plan.ts        状态持久化、区间工具、日负载、WIP、插单、对账、统计（周序列/复盘/热力/类型/基线/填报率）
  writable.ts    MAX_DAILY_HOURS、类型规则、写回校验
  triage.ts      分诊 5 问、优先级映射、延迟成本排序
  transition.ts  流转筛选与可运行判定
  source.ts      全部接口、缓存、设置、session、代发
  items.ts       搜索行 → AitopItem 归一
types/aitop.ts   全部数据类型
entrypoints/aitop-board/
  App.vue                    外壳：组装三个 composable + 快捷键 + 弹层
  composables/useAitopData.ts    取数 / 缓存 / 设置
  composables/useBoardPlan.ts    全部派生状态与排期动作
  composables/useBoardActions.ts 写回 / 流转 / 字段更新 / 对账行
  composables/useToast.ts
  views/WorkspaceView.vue | CalendarView.vue | InsightsView.vue
  components/  SidebarRail / TopNav / TelemetryBar / WeekStrip / TaskRow / TaskInspector /
               WeekView / MonthView / CommandPalette / ShutdownDialog / InterruptDialog /
               HandoffDialog / TransitionDialog / SettingsDialog / Panel /
               CapacityRings / DefectTaskChart / HoursTrendChart / HoursHeatmap / TypeDonut / ReviewCard / ReviewBars
  utils/exportText.ts   四种导出 + git 单号解析
  palette.ts            图表双主题色板
entrypoints/aitop.content.ts   登录态采集 + 同源代发
entrypoints/popup/App.vue      弹窗内嵌 <AitopBoard popup />
entrypoints/background.ts      命令 / 右键菜单打开 /aitop-board.html
```

**术语表**：在办（还需继续干）· 活跃池（在办且未挂起）· 区间排期（开始~结束 + 总工时）· 有效工作日（区间内非周末非休息日）· 被顶（插单顶掉、待恢复）· 挂起（本地 Someday）· 缺口（本地 − 远端 > 0）· 补记（本地登记超过 1 天才写回）· 吃弹性（8–10h）· 软上限（10h，只警告）· 硬上限（写回 12h，会拦）。
