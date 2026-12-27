# subscription-manager

面向订阅的聚合与编排平台。它将多个订阅流汇聚为统一、可维护的节点资源池，并将节点、分流规则和订阅地址组合为可直接使用的客户端订阅。

使用说明见[统一规则与客户端订阅](docs/routing-plans.md)。本分支使用 SQLite，升级前请先查看迁移说明。

## 核心能力

- **多订阅流聚合**：导入并管理多个订阅源，将订阅信息拆分为最小颗粒度的节点资源便于组装，自动同步节点快照；同步失败时保留原有节点，避免订阅被意外清空。
- **节点整理与排序**：按订阅来源、地区等维度组织节点，支持节点资源池、引用编排和排序，便于维护与复用。
- **规则编排**：可自定义规则方案、策略分组和分流规则；方案可复用策略组及其依赖，并支持对订阅追加分组、处理优先级与冲突去重。
- **更节能的测速配置**：按需配置测速 URL、间隔与容差，避免不必要的高频测速，降低代理客户端的网络与电量消耗。
- **自有订阅 URL**：每份订阅可使用安全随机 Token 或自定义地址，通过自己域名向客户端分发节点订阅或实时生成的 YAML 文件。

## 核心流程

从外部订阅源同步节点、将节点与规则方案组合为订阅，并通过自有 URL 向用户分发。

![系统架构与订阅分发流程](docs/images/拓扑图.PNG)

[查看架构原图](docs/images/拓扑图.PNG)

## 界面预览

### 仪表盘

概览用户、订阅与服务状态，并按地区查看节点分布。

![仪表盘与节点地区分布](docs/images/首页.PNG)

### 机场管理

集中维护外部订阅源，查看节点地区、协议、用量、到期时间与最近同步状态。

![机场订阅源管理界面](docs/images/机场管理.PNG)

### 订阅编辑与规则配置

为每份订阅选择规则方案、追加策略分组，并在保存前提示规则冲突及其处理优先级。

![订阅编辑器中的规则配置界面](docs/images/订阅管理.jpg)

## 技术栈

- `apps/web`：React + TypeScript + Vite 前端
- `apps/server`：NestJS + TypeScript 后端
- `apps/server/prisma`：Prisma schema 与 SQLite 数据模型
- `docker-compose.yml`：应用容器与持久化 SQLite 数据卷
- `docs`：技术设计与开发文档

系统提供 JWT 登录、管理员用户管理、多用户订阅分配、机场与节点资源池管理，以及通用节点订阅分发能力。规则库可同步 ACL4SSR 分组并标记来源，便于在不同订阅之间复用。

管理页面通过同源 `/api` 访问后端：Docker 部署由 Nginx 转发；Vite 本地开发也会代理到 `http://127.0.0.1:8081`，可用 `VITE_DEV_API_TARGET` 覆盖。

## 开始使用

```bash
cp .env.example .env
npm install
npm run db:generate
npm run db:migrate
npm run prisma:seed -w @subscription-manager/server
npm run dev
```

默认端口：开发前端 `5173`，容器化前端 `8081`，后端 `3000`。本地 SQLite 文件位于 `apps/server/prisma/dev.db`；Docker 部署使用持久化数据卷。

生产容器会在启动后端前自动应用 SQLite 迁移并初始化管理员：

```bash
docker compose up -d --build
```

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
