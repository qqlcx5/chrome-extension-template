# AITOP / Proxima 接口文档（实测版）

> 采集时间：2026-12-10。采集方式：在已登录的 AITOP 页面内用 `fetch` / `XMLHttpRequest` 直连接口，**请求体与响应体都是真实跑出来的**，不是猜的。
> 采集账号：工号 `W2025051497`（userId 1505），空间 `application-148`「质量管理系统迭代项目」。
> 样本目录：[`docs/aitop-api/samples/`](./aitop-api/samples/)（已脱敏：姓名 / 工号 / 邮箱 / 事项标题 / objectId 全部替换成占位符；字段 key、枚举值、事项类型 objectId、看板 key 保留原值，因为开发必须用）。
> 采集脚本留在本地（未入库）：`C:\Users\t-liaochunxin\ego\aitop-api-docs-20261210\`。

**置信度约定**：`[已验证]` = 本次实测有请求有响应；`[推断]` = 有证据但没直接证明；`[未知]` = 没验证，用之前要自己再确认。

---

## 0. 一句话结论

AITOP 有两类接口：**REST 封装接口**（`/api/team/parse/api/...`，绝大多数功能都在这）和 **Parse 原始类查询**（`/api/team/parse/classes/{Class}`，能直接查底层表）。工时只有「按事项」维度，**没有按人 / 按日期区间的批量接口**，所以每日工时只能逐事项取明细，或者用事项上的 `Completion_time`（完成用时）字段做事项级汇总。

---

## 1. 鉴权与请求头

### 1.1 REST 封装接口（搜索、详情、工时、报表、元数据）

```http
Content-Type: application/json
X-Parse-Application-Id: ANTA
X-Parse-Session-Token: <sessionToken>
X-PROXIMA-IN-SETTINGS: false
lang: zh-CN
```

- `sessionToken` 取自页面 `localStorage['Parse/ANTA/currentUser'].sessionToken`（本次长度 440，是一段 base64 的 JSON，内含 `displayName`（工号）、`email`、`id`、`username`、`status` 等）。`[已验证]`
- **`[已验证]` token 不可靠**：search 接口不传 token、甚至传一个明显错误的 token，仍然返回 200 和完整数据（浏览器 Cookie 兜底）。所以**不能靠 401 判断登录过期**，只能靠「响应不是 JSON / 结构不对」判断。
- 扩展里如果走同源标签页代发（内容脚本 `fetch`），Cookie 天然带上；直连时必须自己带 token。

### 1.2 Parse 原始类查询（`/api/team/parse/classes/{Class}`）

必须换一套头，否则被拒 `[已验证]`：

```http
Content-Type: text/plain
x-parse-session-token: <sessionToken>
```

body 里还要带：

```json
{ "where": {}, "limit": 1, "_method": "GET", "_ApplicationId": "ANTA", "_SessionToken": "<sessionToken>" }
```

用 `application/json` 会失败（实测 400 / 请求被拒）。

---

## 2. 端点总览

| 方法 | 路径 | 用途 | 样本 | 状态 |
| --- | --- | --- | --- | --- |
| POST | `/api/team/parse/api/search` | 事项搜索（IQL），看板数据主来源 | [01](./aitop-api/samples/01-search.json) [02](./aitop-api/samples/02-search-all-fields.json) | 已验证 |
| GET | `/api/team/parse/api/items/{objectId}` | 事项详情 + 字段定义 | [03](./aitop-api/samples/03-item-detail.json) [04](./aitop-api/samples/04-item-detail-fields.json) | 已验证 |
| GET | `/api/team/parse/api/items/{objectId}/comments` | 评论列表（样本为空数组） | — | 已验证 |
| GET | `/api/team/parse/api/items/{objectId}/watchers` | 关注人（样本为空数组） | — | 已验证 |
| GET | `/api/team/parse/api/man-hours/items/{objectId}` | 工时明细（按事项） | [05](./aitop-api/samples/05-man-hours.json) | 已验证 |
| PUT | `/api/team/parse/api/man-hours/record` | 登记 / 清除某天工时 | [05](./aitop-api/samples/05-man-hours.json) | 已验证 |
| GET | `/api/team/parse/api/itemTypes/filter?workspaceKey=` | 事项类型字典（15 个） | [06](./aitop-api/samples/06-item-types.json) | 已验证 |
| GET | `/api/team/parse/api/search/fields?workspaceKey=&boardKey=` | 字段字典（126 个） | [07](./aitop-api/samples/07-field-dictionary.json) | 已验证 |
| GET | `/api/team/parse/api/workflows?workspaceKey=` | 工作流 / 状态流转（23 条） | [09](./aitop-api/samples/09-workflow.json) | 已验证 |
| GET | `/api/team/parse/api/workflows/item/{objectId}` | 某个事项绑定的工作流（节点 + 可用流转） | — | 已验证 |
| POST | `/api/team/parse/api/workflows/checkTransition` | 批量校验「这些流转现在能不能点」 | — | 已验证 |
| POST | `/api/team/parse/functions/transition` | **执行**状态流转（Parse 云函数） | — | 已验证 |
| PUT | `/api/team/parse/api/v2/items/{objectId}` | 部分更新事项业务字段（body 是 `values`） | — | 已验证 |
| GET | `/api/team/parse/api/permissions/current/{workspaceKey}` | 当前用户权限 | [10](./aitop-api/samples/10-permissions.json) | 已验证 |
| GET | `/api/team/parse/api/workspaces/{workspaceKey}` | 空间详情（含类型层级） | [16](./aitop-api/samples/16-workspace.json) | 已验证 |
| GET | `/api/team/parse/api/workspaces/{ws}/boards/{boardKey}` | 看板配置 + 视图 | [12](./aitop-api/samples/12-board.json) | 已验证 |
| GET | `/api/project/parse/api/menu/{workspaceKey}/workspacePage` | 空间菜单（13 项） | [13](./aitop-api/samples/13-menu.json) | 已验证 |
| POST | `/api/team/parse/api/report/basic-bar-chart/search` | 报表聚合（柱状） | [08](./aitop-api/samples/08-report.json) | 已验证 |
| POST | `/api/team/parse/api/report/basic-pie-chart/search` | 报表聚合（饼图） | [08](./aitop-api/samples/08-report.json) | 已验证 |
| POST | `/api/team/parse/api/report/basic-table-chart/search` | 报表聚合（表格 / 交叉表） | [08](./aitop-api/samples/08-report.json) | 已验证 |
| POST | `/api/team/parse/classes/{Class}` | Parse 原始类查询 | [14](./aitop-api/samples/14-parse-classes.json) | 已验证 |
| GET | `/api/one/ANTA/rest/v1/companies/ANTA/users/current/center?supportTourist=true` | 当前用户（工号在这里） | [11](./aitop-api/samples/11-user-center.json) | 已验证 |
| GET | `/api/one/ANTA/rest/v1/companies/ANTA/projects/{workspaceKey}` | 项目信息 | — | 已验证 |
| GET | `/api/team/parse/api/chartGroups?workspaceId={workspaceObjectId}` | 报表分组（仪表盘） | — | 已验证 |
| GET | `/apps/api/v1/ANTA/application-148/apps/modules/chart?useCache=true&include=customFieldType` | 图表组件清单 | — | 已验证 |

**确认不存在的路径**（都返回 200 + SPA 的 `index.html`，不是 404）`[已验证]`：
`/api/team/parse/api/item/{id}`、`/items/{id}/activities`、`/items/{id}/transitions`、`/items/{id}/relations`、`/items/{id}/man-hours`、`/itemTypes/{id}/workflow`、`/sprints`、`/versions`、`/workspaces/{ws}/users`、`/workspaces/{ws}/statuses`、`/statuses`、`/workspaces/{ws}/boards/{board}/views`、`/fieldTypes`、`/man-hours`、`/man-hours/search`、`/man-hours/items`（列表）、`/man-hours/items/batch`、`/man-hours/summary`、`/man-hours/users/{工号|objectId}`、`/man-hours/records`、`/man-hours/record`（GET）、`/man-hours/workspace/{ws}`、`/man-hours/workspaces/{ws}`。

---

## 3. 搜索接口（核心）

`POST /api/team/parse/api/search`

### 3.1 请求体

```json
{
  "iql": "('修复人' in [\"W2025051497\"]) and (所属空间 = '质量管理系统迭代项目')",
  "size": 200,
  "from": 0,
  "extend": {},
  "fields": ["id", "key", "name", "itemType", "status", "createdAt", "updatedAt", "assignee", "priority", "workspace", "PlanTime", "Completion_time"],
  "refererInfo": { "workspaceKey": "application-148" }
}
```

| 字段 | 说明 |
| --- | --- |
| `iql` | 查询语句，见 3.4 |
| `size` | 每页条数。实测 500、1000 都正常返回（未见上限）`[已验证]` |
| `from` | 偏移量，翻页可用 `[已验证]` |
| `searchAfter` | 传上一页的 `nextSearchAfter` 数组，也能翻页 `[已验证]` |
| `fields` | 要返回的字段；**未知字段静默忽略**（仍返回 code 0）`[已验证]` |
| `refererInfo.workspaceKey` | 空间 key |

### 3.2 响应结构

```json
{
  "code": 0,
  "payload": {
    "count": 299,
    "items": [ { ... } ],
    "nextSearchAfter": ["0cQysgbMWA"]
  }
}
```

- `count` 是**总数**（不是本页条数）。
- `nextSearchAfter`：带 `order by` 时是 `[排序值, objectId]`（如 `[1796813255169, "Ags7FY4bmg"]`），不带排序时是 `[objectId]`。
- 行顶层字段：`dataQuotes, workspace, itemType, createdAt, id, key, updatedAt, name, status, objectId, values, rowId`；其中 `id === objectId === rowId`。
- `workspace`：`{ objectId, key, name, isArchived }`
- `itemType`：`{ objectId, key, name, icon }`
- `status`：`{ objectId, name, type }`，`type ∈ Start | InProgress | Finished`
- `values`：**只包含 `fields` 里请求过、且该事项有值的字段**；没值就是没这个 key（不是 `null`）。

### 3.3 values 里各类字段的形态

| 形态 | 示例 | 说明 |
| --- | --- | --- |
| 用户 | `[{ objectId, value, username, nickname, enabled, deleted, label }]` | `label` 形如 `姓名(工号)`；详情接口里还会带 `oneUserId` 和 HR 扩展 `values` |
| 日期 | `1796745600000` | epoch 毫秒（13 位） |
| 数字 | `PlanTime: 1`、`Completion_time: 0.5` | 可以是小数 |
| 枚举 | `Defect_type: ["数据问题"]` | 字符串数组 |
| 优先级 | `priority: "ca8c3e43-3e7b-444d-8940-d0967d944921"` | uuid，映射见 5.3 |
| 版本 | 搜索：`[{ objectId, name, archived, workspace }]`；详情：`[{ label, value, delay }]` | **两个接口形态不同** |
| 附件 | `[{ uid, url, ... }]` | url 指向 `/parse/files/ANTA/...` |
| 富文本 | `Defect_description: [{ type:'p', children:[{text}] }]`，另有 `__editor__html` | 详情接口才有 `__editor__html` |
| 内部字段 | `earlyWarning: {}`、`r_scrum_rank: "0\|hzzzzy:zzzzxx1d"`、`inProgressAt: 1796896607112`、`ItemHandler: { users, groups, workspaceRoles }` | 不传 `fields` 时才全量返回 |

### 3.4 IQL 语法（全部实测）

| 写法 | 结果 |
| --- | --- |
| `('修复人' in ["W2025051497"]) and (所属空间 = '质量管理系统迭代项目')` | 299 条 `[已验证]` |
| `('负责人' in ["W2025051497"]) and (所属空间 = '...')` | 144 条 `[已验证]` |
| `(('修复人' in [...]) or ('负责人' in [...])) and (所属空间 = '...')` | 432 条（299+144-重叠 11）`[已验证]` |
| `('类型' in ["缺陷"])` | 299 条 `[已验证]` |
| `(itemType in ["quexian"])` | **0 条** —— 类型必须用中文名，不能用 key `[已验证]` |
| `(状态 in ["已处理"])` / `(状态 not in ["已关闭"])` | 91 / 91 条 `[已验证]` |
| `(创建时间 >= '2026-12-01')` | 34 条 `[已验证]` |
| `(创建时间 >= 2026-12-01)`（裸日期） | **400**：`Please check field of IQL named 创建时间 formatted correctly` `[已验证]` |
| `(修改时间 >= '2026-12-01' and 修改时间 <= '2026-12-10')` | 41 条 `[已验证]` |
| `(实际结束时间 >= '2026-12-01')` | 36 条 `[已验证]` |
| `(完成用时 > 0)` / `(计划用时 > 0)` | 各 100 条 `[已验证]` |
| 末尾追加 `order by 修改时间 desc` | 生效 `[已验证]` |
| 空字符串 `""` | **200，但跨空间返回全部 2206 条** —— 千万别用空 IQL `[已验证]` |
| 未知字段 | **400**：`IQL error: CustomField 不存在的字段 not found` `[已验证]` |
| 括号不匹配 | **400**：`IQL语法有误，查询失败，请检查IQL` `[已验证]` |

规则总结：字段名用**中文名**；字符串值用双引号；日期必须用**单引号**；条件之间用 `and` / `or` + 括号。

### 3.5 `fields` 的三个坑 `[已验证]`

1. 未知字段**静默忽略**，不会报错 —— 拼错字段名不会有任何提示。
2. `fields: ["*"]` **不是通配**，只返回 `name` 和 `values.earlyWarning`。
3. 完全不传 `fields` 会返回全字段，行上多出 `createdBy / updatedBy / ancestors / parentId`，`values` 里多出 `*-SortedUserField`（只含昵称的数组）、`comments`、`earlyWarning`、`root`、`root_leaf_field`、`primaryPartOfKey`、`secondaryPartOfKey`、`sequence`、`ItemHandler`。数据量大，但字段最全。

---

## 4. 工时（核心）

### 4.1 读：按事项取明细

`GET /api/team/parse/api/man-hours/items/{objectId}`

```json
{ "records": [ { "workDate": "2026-12-10", "hours": 1 } ] }
```

- 没有记录时返回 `{ "records": [] }`。
- 可以带 `?startDate=2026-11-01&endDate=2026-12-10`，返回结构相同；**是否真的按区间过滤没证实** `[未知]`，建议按全量取、本地过滤。
- `records` 里**没有用户字段**，无法区分是谁填的 `[已验证]`。

### 4.2 写：登记 / 清除

`PUT /api/team/parse/api/man-hours/record`

```json
{ "itemId": "{objectId}", "itemTypeId": "{itemType.objectId}", "workDate": "2026-12-10", "hours": 1, "workspaceKey": "application-148" }
```

响应：`{ "workDate": "2026-12-10", "hours": 1 }`

- `hours: null` 表示清掉这一天的记录。
- `itemTypeId` 用搜索行里的 `itemType.objectId`（如缺陷 = `Sfuhy6Y4lT`）。
- **`[已验证]` 服务端不校验**：不拦未来日期、不拦工时上限、不校验权限。所有规则（工作日、每日上限、只允许改自己的）必须客户端自己拦。

### 4.3 没有批量接口 `[已验证]`

按人、按日期区间、按空间取工时的路径全部不存在（见第 2 节清单）；Parse 类 `ManHour / ManHours / WorkHour / WorkHours / EmployeeDailyWorkHour / DailyWorkHour / ItemWorkHour / WorkloadRecord / ManHourRecord` 全部 400 `code 119 non-existent class`。

### 4.4 `Completion_time`（完成用时）与明细的关系

抽 12 个事项对比 `[已验证]`：

| 情况 | 数量 | 说明 |
| --- | --- | --- |
| 明细求和 == `Completion_time` | 5 | 常态 |
| 明细为空、`Completion_time` 也为空 | 6 | 没填过工时 |
| 明细为空但 `Completion_time = 1` | 1 | 明细拿不到 `[推断]` 可能只覆盖部分记录或他人填报 |

结论：**事项级汇总用 `Completion_time`（一次搜索就拿到），按天分布只能逐事项取明细**。两者不一致时以 `Completion_time` 为准，明细当补充。

⚠️ 登记工时**不会**由服务端自动回填 `Completion_time` `[已验证]`：通过 `ego-browser` 实抓 `application-148-2051`（样本见 [09-man-hours-2051-live.json](./aitop-api/samples/09-man-hours-2051-live.json)）确认，AITOP 原生前端修改工时会连续发 2 个 `PUT` 请求：
1. `PUT /api/team/parse/api/man-hours/record`（写按日工时明细，`0.1 / 0.2` 一位小数原样接受）
2. `PUT /api/team/parse/api/v2/items/{objectId}`，body 为 `{ "parseContext": { "skipValidateOptionsFields": ["Affiliated_project"] }, "values": { "__screen_type": "view", "Completion_time": 0.2 } }`（同步更新总完成用时）

### 4.5 报表接口算不出每日工时 `[已验证]`

`basic-bar-chart` 用日期维度分组 + `Completion_time` 求和，返回**全是 0**。不要用它做每日工时图。

---

## 5. 事项详情与字段定义

`GET /api/team/parse/api/items/{objectId}` → `{ fields, customFieldKeys, item, approvalInfo, checkInInfo, watchers, hasComment, screen, revoke }`

- `item`：`createdAt, updatedAt, key, name, status, values, itemType, ancestors, workspace, version, createdBy, updatedBy, ACL, isWatching, objectId`
- `customFieldKeys`：该事项类型的自定义字段 key 列表（缺陷 40 个，含 `name / itemType / workspace / workflow / status / board / assignee / priority` 等系统字段）。
- `fields`：字段定义数组，**这里的 `fieldType` 是完整对象**（`search/fields` 接口里只是 Pointer）；缺陷返回 38 个。

### 5.1 `fieldType` 组合（缺陷类型，38 个字段）

| type / dataType / component | 数量 | 字段 |
| --- | --- | --- |
| `Custom / array / User` | 3 | verifierUser、repairUser、defectHandlers |
| `Custom / array / Dropdown` | 10 | Test_phase、Orderofeverity、Defect_type、environment、belongSystem、solution、Defect_source、Probability_of_occurrence、Discovery_mode、Affiliated_project |
| `Custom / number / Date` | 4 | PlanStartTime、PlanFinishTime、Actual_start_time、Actual_end_time |
| `Custom / array / Tag` | 3 | Tag、CupidTestCaseIds、CupidTestPlanIds |
| `Custom / array / Version` | 2 | CustomVersion、xiufubanben |
| `Custom / number / Number` | 2 | PlanTime、ReopenNumber |
| `Custom / boolean / FieldPresence` | 2 | HasCupidTestCase、HasCupidTestPlan |
| `Custom / number / EmployeeDailyWorkHour` | 1 | **Completion_time（完成用时）** |
| `Custom / object / Editor` | 1 | Defect_description |
| `Custom / array / File` | 1 | Upload_attachment |
| `Custom / array / Sprint` | 1 | sprint |
| `System / string / Name` | 1 | name |
| `System / object / Status` | 1 | status |
| `System / array / Assignee` | 1 | assignee |
| `System / string / Priority` | 1 | priority |
| `System / string / ItemType` | 1 | itemType |
| `System / string / Workspace` | 1 | workspace |
| `System / object / Link` | 1 | Relations |
| `System / object / SecurityLevel` | 1 | SecurityLevel |

### 5.2 关键字段语义

| key | 中文名 | 形态 | 备注 |
| --- | --- | --- | --- |
| `PlanTime` | 计划用时 | number（小时） | `property: { max:24, min:0, step:1, precision:1, addonAfter:'小时' }`；缺陷上 `readonly: true` |
| `Completion_time` | 完成用时 | number（小时） | component 是 `EmployeeDailyWorkHour`；`readonly: false` |
| `Workload_estimation` | 开发工作量 | number（天） | `float, precision 1, addonAfter '天'` |
| `AiEstimatedHours` | AI 预估工时 | number | property 为空 |
| `AiRequirementEquivalent` | AI 需求当量 | number | — |
| `PlanStartTime` / `PlanFinishTime` | 计划开始 / 结束时间 | epoch ms | `format: YYYY-MM-DD`，缺陷上 `readonly: true` |
| `Planned_completion_time` | 计划完成时间 | epoch ms | — |
| `Actual_start_time` / `Actual_end_time` | 实际开始 / 结束时间 | epoch ms | — |
| `Actual_completion_time` | 实际完成时间 | epoch ms | — |
| `Orderofeverity` | 严重程度 | string[] | 致命 / 严重 / 一般 / 轻微（`required`） |
| `Defect_type` | 缺陷类型 | string[] | 功能 / 性能 / 安全 / 数据 / 部署 / 需求 / UI界面 / 兼容性 … |
| `Defect_source` | 缺陷来源 | string[] | 新需求 Bug / 新引入 / 历史遗留 / 线上反馈 / IT运维平台推送 |
| `environment` | 环境 | string[] | DEV / SIT / UAT / PRE-PROD / PROD / PERF / TEST |
| `Test_phase` | 测试阶段 | string[] | 开发自测 / 冒烟测试 / 系统测试 / 回归测试 / UAT 测试 / 线上验证 |
| `solution` | 解决方案 | string[] | 已解决 / 重复缺陷 / 设计如此 / 无法复现 / 外部原因 / 不予解决 / 延期处理 / 转需求 … |
| `Probability_of_occurrence` | 发生概率 | string[] | 必现 / 经常 / 偶尔 / 只出现一次 |
| `Discovery_mode` | 发现方式 | string[] | 用例发现 / 探索式测试 / 自动化测试 |
| `belongSystem` | 所属系统 | string[] | `SYSIDxxxx`，枚举很长且走 `dataSource` 指针 |
| `priority` | 优先级 | uuid | 映射见 5.3 |
| `repairUser` | 修复人 | user[] | `mode: multiple`，`required` |
| `assignee` | 负责人 | user[] | 缺陷上 `hidden: true` |
| `verifierUser` | 验收人 | user[] | `required` |
| `Head_of_development` | 开发负责人 | user[] | 默认当前用户 |
| `headOfAffairs` | 事务负责人 | user | `mode: single`，默认当前用户 |
| `Countersigning_officer` | 会签人员 | user[] | — |
| `productManagers` | 产品经理 | user[] | 默认当前用户 |
| `CustomVersion` | 所属版本 | version[] | `required` |
| `xiufubanben` | 修复版本 | version[] | `readonly: true` |
| `sprint` | 迭代 | sprint[] | `readonly: true` |
| `ReopenNumber` | 重开次数 | number | `readonly: true` |
| `statusType` / `team` / `Tag` / `watchers` | 状态类型 / 团队 / 标签 / 关注人 | — | — |

### 5.3 优先级 uuid 映射 `[已验证]`

| 名称 | key | color | order |
| --- | --- | --- | --- |
| 最高 | `8f7912a5-9176-4a79-a269-2269ac42b5a2` | `#BF2600` | 5 |
| 较高 | `af12151d-af82-407f-b0de-0b9985525cef` | `#FF8B00` | 4 |
| 普通（默认） | `ca8c3e43-3e7b-444d-8940-d0967d944921` | `#77A7FF` | 3 |
| 较低 | `1a3e1092-7d70-42ee-ad38-0e8d953c4c23` | `#878C96` | 2 |
| 最低 | `fef17446-412d-43c9-8cd6-b73deb999010` | `#D4D6D9` | 1 |

---

## 6. 元数据接口

### 6.1 事项类型（15 个）`[已验证]`

`GET /api/team/parse/api/itemTypes/filter?workspaceKey=application-148` → `[{ createdAt, updatedAt, key, icon, name, createdBy, objectId, creatable }]`

| key | 名称 | objectId |
| --- | --- | --- |
| `rewu` | 任务 | `GLJUMrW7OW` |
| `quexian` | 缺陷 | `Sfuhy6Y4lT` |
| `project_risk` | 项目风险 | `5cd5IXjuir` |
| `Daily_affairs` | 日常事务 | `32tPb9lpFL` |
| `Security_risk` | 安全风险 | `wR0fRyZQHJ` |
| `Safety_test_sheet` | 安全提测单 | `y7FDtsSZWK` |
| `loophole` | 漏洞 | `hvLCkSe2zf` |
| `Safety_test` | 安全测试 | `T5ABqcZjIF` |
| `Review_type_transaction` | 评审类事务 | `Gr5ipt7jQB` |
| `Survey_request` | 提测单 | `kbWvxLGJ2R` |
| `Business_requirement` | 业务需求 | `6aGPZG22SE` |
| `Product_demand` | 产品需求 | `sIbiAYFbBk` |
| `Feature` | 功能需求 | `3jrlAALbsq` |
| `Online_application_form` | 部署工单申请 | `ov4B6i3aqB` |
| `project_issue` | 项目问题 | `qUt2HBGD5j` |

### 6.2 字段字典（126 个）

`GET /api/team/parse/api/search/fields?workspaceKey=application-148&boardKey={boardKey}` → `[{ key, name, fieldType, property, validation, objectId }]`

- `boardKey` 可省略，结果相同 `[已验证]`。
- 这里的 `fieldType` 只是 `Pointer`，**要完整定义必须走事项详情接口**。
- `property` 里有约束（`max/min/step/precision/addonAfter`、`mode`、`defaultValue`、`fieldDesc`、`format`、`pickerType`）；`data.customData` 是枚举项（`{label, value}` 或 `{key, name, color, order}`）。
- 完整 key|name 列表见 [07-field-dictionary.json](./aitop-api/samples/07-field-dictionary.json)。

### 6.3 工作流与状态

`GET /api/team/parse/api/workflows?workspaceKey=application-148` → `{ count: 23, results: [{ name, step, nodes, initial, isDefault, transitions, releaseStatus, usageScheme, objectId }] }`

缺陷工作流（6 节点 / 7 条流转）`[已验证]`：

| 状态 | `status.type` |
| --- | --- |
| 待处理 | `Start` |
| 处理中 | `InProgress` |
| 已处理 | `InProgress` |
| 重打开 | `InProgress` |
| 已关闭 | `Finished` |

**判断「已关闭」用 `status.type === 'Finished'`**，不要靠状态名硬编码。`transitions` 里是允许的流转（`sourceId → targetId`）。

⚠️ 反过来不成立：**「已处理」「重打开」的 `type` 仍然是 `InProgress`**，只有「已关闭」才是 `Finished`。所以判断「这条还在办」必须 `type` + 状态名一起看（`type !== 'Finished'` 且状态名不在 已处理/已完成/已关闭/已取消 里），只看 `type` 会把已处理的事项当成在办。`[已验证]`

### 6.4 权限

`GET /api/team/parse/api/permissions/current/application-148` → `{ permissions, boards, pluginBoards, isLead, workspaceAuth }`

- `permissions`：21 个权限码（`ADD_ATTACHMENT, ADD_COMMENT, ADD_ITEMS, ADD_PUBLIC_VIEW, ADD_VERSION, ADMINISTER_WATCHER, BATCH_EDIT_ITEMS_VISIBILITY, BATCH_STATUS_FLOW_ITEMS_VISIBILITY, BROWSER_ITEMS, BROWSER_WORKSPACES, DELETE_COMMENT, EDIT_ALL_COMMENT, EDIT_COMMENT, EMPTY, EXPORT_ITEMS, ITEMS_RELATION, MODIFY_ITEMS, REMOVE_ITEMS_RELATION, VERSION_DELETE, VERSION_EDIT, VERSION_MANAGER`）
- `boards` / `pluginBoards`：`boardKey -> [权限码]` 的对象
- 本账号：`isLead: false`，`workspaceAuth: { hasMemberAuth: true, hasManageAuth: false }`

### 6.5 菜单（13 项）

`GET /api/project/parse/api/menu/application-148/workspacePage` → `[{ title, key, boardkey, icon, url, type, openWindow, rule, iframeUrl, children }]`

含 9 个看板页 + 版本页 + 3 个插件页（报表统计 `team_insight_charts_base_...`、迭代规划 `scrum_sprintPage`、迭代任务板 `scrum_board`）。`type: INSYSTEM` 时 `url` 是站内相对路径。

### 6.6 看板

`GET /api/team/parse/api/workspaces/application-148/boards/{boardKey}` → `{ id, board, data }`

- `board`：`{ iql, key, name, sort, workspace, filterSource, icon, itemTypes, itemTypeLimit, objectId }`（缺陷看板的 `iql` 是 `'类型' in ["缺陷"]`）
- `data`：视图数组，视图里有 `viewConfiguration.config.columns`（列配置，含 `fieldType`）
- ⚠️ `GET /api/team/parse/api/workspaces/{ws}/boards`（不带 boardKey）**只返回 1 个看板**（安全管理），不要用它枚举看板 `[已验证]`，枚举用菜单接口。

### 6.7 空间

`GET /api/team/parse/api/workspaces/application-148` → `{ workspace: { key, name, icon, lead, itemTypeScheme: { name, hierarchy } } }`，`hierarchy` 是 **JSON 字符串**，描述类型层级（业务需求 → 产品需求 → 功能需求 → 任务）。

### 6.8 当前用户（工号来源）

`GET /api/one/ANTA/rest/v1/companies/ANTA/users/current/center?supportTourist=true` → `{ code, message, payload }`

`payload`：`userId`（**字符串**，本次 "1505"）、`enterpriseCard`（姓名）、`displayName`（**工号**）、`email`、`gitEmail`、`realmType: "IAM"`、`userType: "IAM"`、`companyIdentity: "COMPANY_MEMBER"`、`roles[]`、`language: "zh-CN"` 等。

### 6.9 项目

`GET /api/one/ANTA/rest/v1/companies/ANTA/projects/application-148` → `{ id, name, uuid, status: "PRIVATE", applyStatus: "SUCCESS", logoColor, collect, tags, role, template, creatorName, xlyProjectComponentBeans, projectUserBeans, xlyCompanyUserBeans, securityBeans }`

### 6.10 状态流转（事项级，读校验 + 写执行）`[已验证]`

头与 1.1 相同。三步：先拿事项的工作流 → 再问平台哪些流转现在能点 → 最后执行。

**① 读：`GET /api/team/parse/api/workflows/item/{objectId}`**

```json
{
  "objectId": "wf-1",
  "name": "缺陷-工作流",
  "nodes": [{ "id": "n1", "statusId": "st-待处理", "key": "Start", "name": "待处理" }],
  "transitions": [
    {
      "id": "t1",
      "name": "进入处理",
      "source": { "key": "st-待处理" },
      "target": { "key": "st-处理中" },
      "parameters": { "ruleCombination": {}, "properties": [] }
    }
  ]
}
```

- `transitions[].source.key / target.key` 是**状态 objectId**，对应 `nodes[].statusId`；`nodes[].id` 只是节点自己的 id，别拿它当状态 id。
- `nodes[].key` 才是 `status.type`（`Start / InProgress / Finished`）。
- `parameters.screen.key` 或 `parameters.scriptValidator` 非空 = 这条流转要补表单或跑脚本，**只能在 AITOP 页面里做**。

**② 校验：`POST /api/team/parse/api/workflows/checkTransition`**

```json
{ "itemWorkflowTransitionList": [{ "itemId": "Ags7FY4bmg", "workflowId": "wf-1", "transitionId": "t1" }] }
```

响应是**扁平对象**，key 是三个 id 用 `$` 拼起来：

```json
{ "Ags7FY4bmg$wf-1$t1": { "result": true } }
```

- `result !== true` 时 `message` 是平台给的拦截原因（如必填项没填、权限不够）。
- 一次可以批量塞多条。

**③ 执行：`POST /api/team/parse/functions/transition`**

这是 **Parse 云函数**，不是 REST 封装接口。

```json
{ "itemId": "Ags7FY4bmg", "workflowId": "wf-1", "currentState": "st-待处理", "transition": "进入处理" }
```

响应：

```json
{ "result": { "status": { "objectId": "st-处理中", "name": "处理中", "type": "InProgress" } } }
```

- `transition` 传的是**流转名**（`transitions[].name`），不是 id；`currentState` 传当前状态 objectId。
- 成功后用 `result.status` 直接覆盖本地事项的 `status / statusId / statusType`，不用再查一次。
- ⚠️ 这是**真实修改共享数据**的写操作，没有撤销；`checkTransition` 只是提示，最终仍以执行结果为准。
- 事项处于「待处理」时登记工时会被平台规则拦，所以「把状态扭到处理中」是登工时的前置步骤。

### 6.11 事项字段更新（写）`[已验证]`

`PUT /api/team/parse/api/v2/items/{objectId}`

```json
{ "values": { "Actual_start_time": 1796981853189, "__screen_type": "view" } }
```

- body 的键是 **`values`**（不是 `fields`），字段用 schema key；`__screen_type` 必带，前端用 `"view"`（也见过 `edit`）。
- 日期字段（`fieldType.dataType === "number"`）传**毫秒时间戳**；只传要改的字段即可，部分更新。
- 成功返回 200 + 更新后的 `item`；写完建议再 `GET /api/team/parse/api/items/{objectId}` 回读 `item.values[key]` 确认落库。
- ⚠️ 传 `{ itemType, fields }` 会被后端回 `未查询到事项`——MCP `update_item` 的文档与真实接口不一致，以这条为准。
- ⚠️ 流转规则会要求「实际开始时间」等字段必填（`checkTransition` 预检却给 `enable: true`），所以执行流转前要先用这条把字段补上。

### 6.12 流转的必填字段规则（缺陷工作流实测）`[已验证]`

`checkTransition` 只校验**权限**（`ruleCombination`），不校验必填字段；必填是在**执行**时才拦的，报错形状固定：

```json
{ "code": 142, "error": "当前事项字段「解决方案」应该非空", "trace": "..." }
```

HTTP 400，一次只报一个字段，补完再试会报下一个。缺陷工作流（`7lIqQyVWc1`）两条流转的实测要求：

| 流转 | 前置必填（都要非空） | 备注 |
| --- | --- | --- |
| 进入处理（待处理 → 处理中） | `Actual_start_time` | 缺了就用 6.11 补当前毫秒时间戳 |
| 处理完成（处理中 → 已处理） | `solution`、`Actual_end_time`、`Completion_time` | 三个都是业务值，看板不该替用户编 |

- `solution` 是下拉（`dataType: array`），值直接传选项文案，如 `["已解决"]`。
- `Completion_time`（完成用时）是数字，字段本身 `required: false`，只有这条流转的规则要求它非空。
- 流转成功后事项的 `status` 直接变，字段不会被平台自动补（`Actual_end_time` 不会自动写）。

---

## 7. 报表聚合接口

三个接口请求体结构类似，**都是 `iql` + 维度 + 度量**。

### 7.1 柱状 `basic-bar-chart/search`

```json
{
  "iqlContext": { "uid": "", "displayContext": "" },
  "group": [{ "key": "status", "name": "状态", "fieldType": "Status" }],
  "value": [
    { "key": "count", "name": "事项数", "compute": "count", "fieldType": "count" },
    { "key": "PlanTime", "name": "计划用时", "compute": "sum", "fieldType": "Number" },
    { "key": "Completion_time", "name": "完成用时", "compute": "sum", "fieldType": "EmployeeDailyWorkHour" }
  ],
  "iql": "('修复人' in [\"W2025051497\"]) and (所属空间 = '质量管理系统迭代项目')",
  "options": { "endAt": "", "sprint": "", "startAt": "" },
  "timezone": "+0800",
  "snapshotId": "",
  "chartId": "",
  "refererInfo": { "workspaceKey": "application-148" },
  "orderBy": { "key": "count", "type": "desc" }
}
```

响应：

```json
{ "payload": { "xAxis": ["已关闭", "已处理"], "value": [ { "name": "事项数", "type": "bar", "data": [208, 91] } ], "xAxisKeys": ["O1nDNY01Km", "RweGo03tMA"] } }
```

- `xAxis` 是**展示名**（人维度是 `姓名(工号)`，空值会出现「空值」），`xAxisKeys` 是对应 objectId。
- `value` 可传多个度量 → 返回多条 series。`compute` 支持 `count`、`sum`（`sum` 支持 `Number` 与 `EmployeeDailyWorkHour`）`[已验证]`。

### 7.2 饼图 `basic-pie-chart/search`

响应：`{ payload: { type: ["缺陷","任务",...], value: [ { name, value, key } ] } }`，`key` 是 objectId。

### 7.3 表格 / 交叉表 `basic-table-chart/search`

用 `cluster`（列维度）+ `group`（行维度），响应：`{ payload: { cluster: ["已关闭","已处理",...], data: [ [ { name: "缺陷", "已关闭": { count: 350 }, "已处理": { count: 222 } } ] ] } }`。请求体还要带 `total: {}`、`formulas: []`、`iqlContext: {}`、`sortFields: {}`。

### 7.4 报表的坑 `[已验证]`

| 坑 | 现象 |
| --- | --- |
| `orderBy` 只能排 **value** 的 key | 排 group 的 key → 400 `code 142 无效的排序字段` |
| `options.startAt / endAt` **不生效** | 传了日期范围，返回的还是全区间；范围只能写进 `iql` |
| 日期维度分组返回**稠密日序列** | 从最小日期到最大日期逐日补 0，响应很大，自己裁剪 |
| 日期维度 + `Completion_time` 求和 | **全 0**，不能用来算每日工时 |

---

## 8. Parse 原始类查询

`POST /api/team/parse/classes/{Class}`（头见 1.2）

```json
{ "where": { "username": "W2025051497" }, "keys": "username,nickname,email,objectId", "limit": 1, "_method": "GET", "_ApplicationId": "ANTA", "_SessionToken": "<token>" }
```

响应：`{ "results": [ ... ] }`

已验证可用的类 `[已验证]`：`_User`、`Item`、`Status`、`Version`、`Sprint`、`Workspace`、`Chart`、`ChartGroup`。

- `Item` 支持按值字段查：`where: { "values.Completion_time": { "$gt": 0 }, "workspace": "<workspaceObjectId>" }` `[已验证]`
- `Item` 的 `values` 里 `CustomVersion` 是 **objectId 字符串**（和搜索接口的展开对象不同）。
- `Sprint`：`where: { activated: true, completed: false, workspace: "<workspaceObjectId>" }` —— 本空间当前无进行中迭代，返回 `{"results":[]}`。
- `Status`：`{ name, type, isDefault, description, objectId }`，可拿全量状态字典。
- 不存在的类 → 400 `{ "code": 119, "error": "This user is not allowed to access non-existent class: XXX" }`

---

## 9. 错误与坑速查

| 现象 | 原因 / 处理 |
| --- | --- |
| 响应是 `<!doctype html>...`（HTTP 200） | 路由不存在，网关回 SPA 首页。**判断必须看能不能 `JSON.parse`** |
| `{ code: -1, error: "Please check field of IQL named XXX formatted correctly" }` | 日期没加单引号 |
| `{ code: -1, error: "IQL error: CustomField XXX not found" }` | 字段名写错（要用中文名） |
| `{ code: -1, error: "IQL语法有误，查询失败，请检查IQL" }` | 括号 / 引号不匹配 |
| `{ code: 142, error: "无效的排序字段" }` | 报表 `orderBy` 引用了 group 的 key |
| `{ code: 119, error: "... non-existent class: XXX" }` | Parse 类名不存在 |
| 空 IQL 返回跨空间 2206 条 | 一定要带 `所属空间 = '...'` |
| `fields: ["*"]` 只回 name | 不是通配符 |
| token 错了也 200 | 不能靠 401 判断登录态 |
| 工时写入无任何校验 | 未来日期 / 超上限 / 越权都要客户端拦 |

---

## 10. 与现有实现对照（`services/aitop/source.ts`）

| 现状 | 可优化点 |
| --- | --- |
| `PAGE_SIZE = 200`、`MAX_PAGES = 10` | 实测 `size` 可到 1000，请求数能少 5 倍 |
| 每个事项都取工时明细（N+1） | 先用 `Completion_time > 0` 过滤，只对有工时的事项取明细 |
| 类型 / 状态分布在本地聚合 | 可直接用 `report/basic-pie-chart`、`basic-bar-chart`，一次请求搞定 |
| 用 `from` 翻页 | 可用 `nextSearchAfter` + `searchAfter`，深翻页更稳 |
| 靠 HTTP 状态判断登录态 | 改成「响应能否 JSON.parse + `code === 0`」 |

---

## 11. 没验证、要用先自己确认 `[未知]`

- 工时明细是否只含当前用户、是否包含他人填报。
- `man-hours/items/{id}` 的 `startDate / endDate` 是否真的过滤。
- **写接口已验证工时、状态流转、事项字段更新**（见 4.2、6.10、6.11）：评论、附件上传的写接口本次没探测。
- 迭代（scrum）接口：抓到 `POST /api/team/app/ANTA/scrum/webhooks/webtrigger-scrum-item-search`，请求体 `{ workspaceKey, iql, agileBoardId, sprintLimit, fields, sessionToken }`，响应没验证。
- 报表统计插件的图表配置：`GET /api/team/parse/api/chartGroups?workspaceId=` + `POST classes/Chart`（`where: { chartGroup }`）+ `GET /apps/api/v1/ANTA/application-148/apps/modules/chart`。
- 其他空间 / 其他事项类型的字段定义可能不同（本次只覆盖 `application-148` 的缺陷与任务）。

---

## 12. 样本文件索引

| 文件 | 内容 |
| --- | --- |
| `01-search.json` | 搜索请求体 + 响应（指定 fields，2 行） |
| `02-search-all-fields.json` | 不传 fields 的全字段响应（1 行） |
| `03-item-detail.json` | 事项详情（不含 fields） |
| `04-item-detail-fields.json` | 事项详情里的 38 个字段定义（含完整 `fieldType`） |
| `05-man-hours.json` | 工时读 / 读（带区间）/ 写 的请求与响应 |
| `06-item-types.json` | 15 个事项类型 |
| `07-field-dictionary.json` | 126 个字段字典（key / name / property / data 枚举） |
| `08-report.json` | 柱状 / 饼图 / 表格 / 日期分组的请求与响应，含坑说明 |
| `09-workflow.json` | 工作流列表 + 缺陷工作流节点与流转 |
| `10-permissions.json` | 权限 |
| `11-user-center.json` | 当前用户（工号来源） |
| `12-board.json` | 看板配置 + 视图列配置 |
| `13-menu.json` | 空间菜单 |
| `14-parse-classes.json` | Parse 类查询（_User / Item / Status / Sprint / 不存在的类） |
| `15-errors.json` | 各类错误响应体 |
| `16-workspace.json` | 空间详情 + 类型层级 |
| `09-man-hours-2051-live.json` | `application-148-2051` 实抓：`0.1 → 0.2 → 0.1` 双请求（`man-hours/record` + `v2/items` 含 `parseContext` 与 `Completion_time`） |
| `10-actual-dates-489-live.json` | `application-148-489` 实抓：`Actual_start_time` / `Actual_end_time` 服务端 `code:142` 校验行为与恢复记录 |
| `11-task-date-fields-489-live.json` | `application-148-489` 实抓：任务(`rewu`)时间字段对照（`Planned_completion_time` / `Actual_completion_time` 与缺陷字段差异） |
