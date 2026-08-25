# API

后端默认地址为 `http://localhost:3000`，JSON API 前缀为 `/api`。

| 方法 | 路径 | 权限 | 说明 |
|---|---|---|---|
| POST | `/api/auth/login` | 公开 | JWT 登录 |
| GET | `/api/users` | ADMIN | 用户列表 |
| POST | `/api/users` | ADMIN | 创建普通用户 |
| PATCH | `/api/users/:id/status` | ADMIN | 启用/禁用用户 |
| PATCH | `/api/users/:id/password` | ADMIN | 修改密码 |
| DELETE | `/api/users/:id` | ADMIN | 删除用户 |
| GET | `/api/subscriptions` | ADMIN | 订阅列表 |
| POST | `/api/subscriptions` | ADMIN | multipart 上传 YAML |
| PATCH | `/api/subscriptions/:id` | ADMIN | multipart 编辑名称、别名，可选 `file` 替换 YAML；保留订阅 Token 与归属用户 |
| PATCH | `/api/subscriptions/:id/status` | ADMIN | 设置订阅 `ACTIVE` / `DISABLED`；禁用后公开地址立即失效 |
| PATCH | `/api/subscriptions/:id/assign` | ADMIN | 多选分配订阅，提交 `userIds: string[]`；空数组取消全部分配 |
| DELETE | `/api/subscriptions/:id` | ADMIN | 删除订阅 |
| GET | `/api/subscriptions/mine` | USER/ADMIN | 当前用户订阅 |
| GET | `/sub/:token.yaml` | 公开 | 返回 `application/yaml`、访问日志；新 Token 为 43 字符，兼容历史 32 字符安全 Token |

## V1 机场与节点资源池

以下接口均要求管理员 JWT。机场订阅地址及节点完整配置不会在响应中返回。

| 方法 | 路径 | 说明 |
|---|---|---|
| GET / POST | `/api/airports` | 机场列表 / 添加机场并进行首次同步；`syncIntervalMinutes` 可为 `0/15/30/60/360/720/1440` |
| GET / PATCH / DELETE | `/api/airports/:id` | 机场详情 / 编辑 / 删除；删除会清理该机场节点并解除节点池订阅引用 |
| POST | `/api/airports/:id/sync` | 手动同步机场订阅 |
| GET | `/api/airports/:id/sync-logs` | 最近同步记录 |
| GET | `/api/airports/:id/nodes` | 机场节点分页查询 |
| GET / POST | `/api/proxy-nodes` | 节点池查询 / 手动添加节点 |
| GET | `/api/proxy-nodes/filter-options` | 节点池地区、协议筛选选项 |
| POST | `/api/proxy-nodes/bulk-delete` | 批量删除手动添加节点（`{ ids: string[] }`）；机场和 YAML 来源节点会被拒绝 |
| GET / PATCH / DELETE | `/api/proxy-nodes/:id` | 节点详情 / 更新状态 / 删除手动节点 |
| POST | `/api/subscriptions/node-pool` | 创建通用节点订阅；公开地址返回 Base64 节点链接列表（SS、VMess、VLESS、Trojan） |
| GET / POST | `/api/subscriptions/:id/nodes` | 获取编排节点 / 添加指定节点引用 |
| POST | `/api/subscriptions/:id/nodes/import` | 从机场按全部、地区或指定节点导入引用 |
| POST | `/api/subscriptions/:id/nodes/import-yaml` | 导入已上传 YAML 订阅的节点，提交 `{ sourceSubscriptionId }`；形成独立 YAML 来源关联 |
| DELETE | `/api/subscriptions/:id/nodes` | 批量移除订阅节点，提交 `{ proxyNodeIds: string[] }`；只解除订阅引用 |
| PATCH / DELETE | `/api/subscriptions/:id/nodes/:nodeId` | 启停、排序 / 移除节点引用 |
| DELETE | `/api/subscriptions/:id/airports/:airportId` | 解除订阅与机场关联，并移除该机场在当前订阅中的节点；不删除机场或资源池节点 |
| DELETE | `/api/subscriptions/:id/yaml-sources/:sourceSubscriptionId` | 移除 YAML 来源及其在当前订阅中的全部节点；不删除原 YAML 订阅 |
| PATCH | `/api/subscriptions/:id/render-config` | 设置 `NODE_POOL`、Clash Meta 或 Stash 输出格式 |
| GET | `/api/subscriptions/:id/rule-configuration` | 读取订阅的规则方案、可追加策略组、当前选择、冲突提示和生成预览 |
| PATCH | `/api/subscriptions/:id/rule-configuration` | 保存规则选择，提交 `{ planId?: string, policyGroupIds: string[] }`；规则方案最多一个，策略组可多选并按数组顺序优先匹配 |
| GET | `/api/subscriptions/:id/rule-sets` | 兼容接口：读取已选规则方案与可用方案 |
| PATCH | `/api/subscriptions/:id/rule-sets` | 兼容接口：仅允许提交一个 `ruleSetId`；追加策略组请使用 `rule-configuration` |
| GET / PATCH | `/api/subscriptions/:id/configuration` | 读取或保存节点编排的订阅专属规则与分组；保存后专属配置覆盖关联规则集 |
| DELETE | `/api/subscriptions/:id/configuration` | 清除订阅专属规则配置，恢复使用原有关联规则集 |
| GET | `/sub/:identifier/config` | 公开返回节点池订阅生成的 Clash YAML；`identifier` 为 Token 或自定义地址 |

### 规则管理

以下接口均要求管理员 JWT。规则管理分为“规则方案”和“策略分组库”：规则方案采用“方案 → 策略分组 → 分流规则”三级结构；策略组库中的组可被多个订阅追加复用。

| 方法 | 路径 | 说明 |
|---|---|---|
| GET / POST | `/api/rule-sets` | 规则方案与策略组库列表 / 新建；创建时可提交 `kind: PLAN | POLICY_GROUP` |
| POST | `/api/rule-sets/sync/acl4ssr` | 手动同步 ACL4SSR 的默认、全分组、精简三套 Clash 配置方案；同时把“全分组”拆分为可复用策略组库条目；同步失败时保留上一次成功的数据 |
| GET / PATCH / DELETE | `/api/rule-sets/:id` | 规则详情 / 整体保存 / 删除；删除时自动解除订阅关联 |

公开订阅地址保持 `/sub/:token.yaml` 或 `/sub/:customSlug` 不变。未选择方案且未追加策略组时，`LEGACY_FILE` 返回原上传 YAML；选择后，同一地址实时返回“原节点 + 新规则”的 Clash YAML，清空全部选择即恢复原文件。追加策略组优先于方案；相同条件、相同目标自动去重，目标不同则保留追加组并返回冲突提示。`NODE_POOL` 返回通用 Base64 节点链接列表，不要求客户端类型；其完整 Clash YAML 使用 `/sub/:identifier/config`。

上传字段：`file`、`name`（可选）、`customSlug`（可选）、`userId`（可选）。

未设置自定义订阅地址时，系统使用安全 Token：`https://SUBSCRIPTION_DOMAIN/sub/{token}.yaml`。设置 `customSlug` 后，公开地址为 `https://SUBSCRIPTION_DOMAIN/sub/{customSlug}`，不带 `.yaml` 后缀；自定义地址可猜测，应使用不易猜测的值并按凭证妥善保管。
