# subscription-manager

用于维护代理 YAML 订阅并向用户分发独立订阅地址的开源 Monorepo。

## 当前阶段

Phase 1 基础架构已初始化：

- `apps/web`：React + TypeScript + Vite 前端
- `apps/server`：NestJS + TypeScript 后端
- `apps/server/prisma`：Prisma schema 与 PostgreSQL 数据模型
- `docker-compose.yml`：本地 PostgreSQL 环境
- `docs`：技术设计与开发文档

已实现 JWT 登录、管理员用户管理、YAML 上传解析、订阅 Token/别名 URL、多用户分配、机场管理、节点资源池、节点引用编排，以及通用节点订阅分发。管理员可在“规则管理”中维护完整规则方案（方案 → 策略分组 → 分流规则）与可复用策略组库；ACL4SSR 全分组会同步拆分为独立库条目，并标记 ACL4SSR/Tower 来源。新建方案时可从库中加入策略组及其引用依赖。每份订阅可单选一个方案，并追加多个策略组生成可分享的 Clash YAML 配置地址。追加策略组优先匹配，同条件同目标会自动去重。机场可配置每 15/30 分钟、每小时、每 6/12 小时或每天自动同步；同步会更新节点池并保留失败前的节点数据。

管理页面通过同源 `/api` 访问后端：Docker 部署由 Nginx 转发；Vite 本地开发也会代理到 `http://127.0.0.1:8081`，可用 `VITE_DEV_API_TARGET` 覆盖。

## 开始使用

```bash
cp .env.example .env
npm install
npm run db:generate
docker compose up -d postgres
npm run db:migrate
npm run prisma:seed -w @subscription-manager/server
npm run dev
```

默认端口：开发前端 `5173`，容器化前端 `8081`，后端 `3000`，PostgreSQL `5432`。

默认管理员：`admin / admin123456`。生产环境请通过 `.env` 修改密码和 JWT 密钥。

完整 API 见 [docs/api.md](docs/api.md)。

订阅域名、HTTPS 与 Nginx 部署见 [docs/subscription-deployment.md](docs/subscription-deployment.md)。Docker 部署默认从 `http://localhost:8081/sub/{token}.yaml` 分发订阅；生产环境请配置 `SUBSCRIPTION_DOMAIN` 和 `SUBSCRIPTION_SCHEME=https`。

通过 GitHub 自动部署到 Railway 的步骤见 [docs/railway-deployment.md](docs/railway-deployment.md)。

## 目录结构

```text
apps/
  web/       # React/Vite
  server/    # NestJS/Prisma
packages/
  shared/    # 跨应用类型与常量预留
docs/
```
