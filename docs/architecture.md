# 技术架构

## 当前范围

系统包含用户与权限管理、历史 YAML 文件订阅、机场资源管理、统一节点资源池、节点引用编排、可复用规则管理、通用节点订阅分发和 Clash 配置生成。

## 分层

- `apps/web`：React/Vite 管理控制台，包含机场、节点资源池、节点详情、订阅编排、规则管理和订阅规则关联界面。
- `apps/server`：NestJS API，按 `auth`、`users`、`subscriptions`、`rule-sets`、`airports`、`proxy-nodes`、`subscription-renderer`、`security` 划分职责。
- `apps/server/prisma`：SQLite 数据访问模型与迁移入口；旧 PostgreSQL 迁移保存在 `migrations-postgresql` 供历史参考。
- `packages/shared`：前后端共享类型、枚举与 API 契约的预留包。

## 分发与数据模型

- `Airport` 保存加密的第三方订阅地址并使用软删除；同步失败保留原节点。删除机场会清理该来源的资源池节点，并解除相关节点池订阅引用。
- `ProxyNode` 是统一资源实体，完整配置加密保存；`SubscriptionNode` 仅保存资源引用、排序和启用状态，不复制节点数据。
- 机场同步支持 SS、VMess、VLESS、Trojan 和 Clash YAML，使用协议核心参数 HMAC 指纹去重；可按机场配置自动同步频率，调度器每分钟检查到期任务并串行执行，失败不会删除既有节点。检测到代理软件的 Fake-IP DNS 结果时，会通过可配置 HTTPS DoH 取得真实公网地址，并继续拦截私网、保留网段与 DNS 重绑定。节点池订阅默认生成通用 Base64 节点链接列表，不要求管理员选择目标客户端。
- 订阅支持 `LEGACY_FILE` 和 `NODE_POOL` 两种模式；节点池订阅默认由 `UniversalRenderer` 输出通用 Base64 节点链接列表，不要求目标客户端。
- `RuleSet`、`PolicyGroup`、`TrafficRule` 分别保存规则容器、策略分组和小粒度分流规则。`RuleSet.kind=PLAN` 表示可被订阅单选的完整规则方案；`RuleSet.kind=POLICY_GROUP` 表示策略组库来源。订阅通过 `selectedRulePlanId` 选择至多一个方案，并通过 `SubscriptionPolicyGroup` 以有序列表追加策略组库。
- ACL4SSR 同步规则集带有来源 URL、最后同步时间与错误状态。服务读取 ACL4SSR 的 `ACL4SSR_Online.ini`（默认）、`ACL4SSR_Online_Full.ini`（全分组）与 `ACL4SSR_Online_Mini.ini`（精简），解析其中的 `custom_proxy_group` 和 `ruleset`，保留策略组引用、地区节点组和最终策略。服务启动时创建三套方案并执行一次异步同步，之后每 24 小时自动更新；管理端也可手动调用同步。同步以事务替换来源规则的分组和规则流，下载或解析失败时保留上一次成功版本。来源规则应视为只读模板，如需长期自定义应新建本地规则集。
- `ConfigurationRenderer` 在请求 `/sub/:identifier/config` 时，读取当前启用的 `SubscriptionNode`、已选规则方案与追加策略组，实时生成 Clash YAML。追加组先于方案写入；相同匹配条件且同一目标会去重，目标不同则保留高优先级规则并提示冲突，最终只输出一条 `MATCH`。策略分组可按显式节点、地区或协议选择节点，因此机场同步、节点编排或规则修改后，已分享的配置地址会自动反映最新结果。若管理员在“节点编排”保存订阅专属规则与分组，则该专属配置优先并完全覆盖方案与追加策略组；清除专属配置后才恢复新规则选择。
- 机场导入通过 `SubscriptionAirport` 保存“订阅 → 机场”关系，具体节点仍由 `SubscriptionNode` 保存，形成“订阅 → 机场 → 节点”的可追溯结构。解除机场关联只移除当前订阅下该机场节点的引用，不影响机场和节点资源池。
- YAML 导入通过 `SubscriptionYamlSource` 保存“订阅 → YAML 订阅 → 节点”关系。YAML 来源可整体移除，且不会替换或删除原始 YAML 订阅。
