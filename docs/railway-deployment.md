# Railway 部署（GitHub 自动发布）

本项目在 Railway 中以三个服务运行：`postgres`（数据库）、`server`（NestJS API）和 `web`（React/Nginx）。对外只公开 `web`；管理后台、API 和订阅地址均使用同一个 HTTPS 域名。

## 1. 推送代码到 GitHub

将当前工程提交并推送到一个私有 GitHub 仓库。不要提交 `.env`、`uploads` 或生产密钥。

## 2. 创建 Railway 项目与数据库

1. 在 Railway 新建 Project，选择 **Deploy PostgreSQL**，将服务命名为 `postgres`。
2. 在项目中创建两个 **Empty Service**，分别命名为 `server` 与 `web`。
3. 对两个服务都选择同一个 GitHub 仓库作为源。不要设置 Root Directory；这是共享依赖的 npm workspace，构建上下文必须保持仓库根目录。

## 3. 配置 server 服务

在 `server` 的 **Settings** 中将 **Config as Code** 设置为：

```text
/apps/server/railway.json
```

添加一个 Volume，挂载路径：

```text
/app/uploads
```

在 **Variables → RAW Editor** 中粘贴以下内容。`postgres`、`server`、`web` 必须和服务名称一致；所有 `CHANGE_ME` 值请替换为随机长密钥。

```dotenv
DATABASE_URL=${{postgres.DATABASE_URL}}
PORT=3000
JWT_SECRET=CHANGE_ME_LONG_RANDOM_JWT_SECRET
ADMIN_USERNAME=admin
ADMIN_PASSWORD=CHANGE_ME_STRONG_ADMIN_PASSWORD
SUBSCRIPTION_DOMAIN=${{web.RAILWAY_PUBLIC_DOMAIN}}
SUBSCRIPTION_SCHEME=https
TRUST_PROXY=true
AIRPORT_ENCRYPTION_KEY=CHANGE_ME_LONG_RANDOM_ENCRYPTION_KEY
NODE_FINGERPRINT_SECRET=CHANGE_ME_LONG_RANDOM_FINGERPRINT_KEY
AIRPORT_SYNC_TIMEOUT_MS=15000
AIRPORT_SYNC_MAX_BYTES=5242880
AIRPORT_SYNC_MAX_REDIRECTS=3
AIRPORT_DOH_ENDPOINT=https://cloudflare-dns.com/dns-query
```

`railway.json` 会在每次后端部署前执行 Prisma 迁移，并用你设置的管理员帐号初始化管理员（已存在的管理员不会被覆盖）。

## 4. 配置 web 服务并公开域名

在 `web` 的 **Settings** 中将 **Config as Code** 设置为：

```text
/apps/web/railway.json
```

在 **Variables → RAW Editor** 中设置：

```dotenv
PORT=80
BACKEND_URL=http://${{server.RAILWAY_PRIVATE_DOMAIN}}:3000
```

然后进入 **Settings → Networking → Generate Domain**，为 `web` 生成 Railway 域名（或绑定自有域名）。Railway 会自动提供 HTTPS。生成域名后重新部署一次 `server`，使 `SUBSCRIPTION_DOMAIN` 解析为 Web 域名。

## 5. 首次发布与验证

按 `postgres → server → web` 的顺序部署。访问 Web 域名后用 `ADMIN_USERNAME` / `ADMIN_PASSWORD` 登录。以下地址应返回 JSON：

```text
https://你的-web-域名/api/health
```

创建并分配订阅后，订阅地址应是：

```text
https://你的-web-域名/sub/你的-token.yaml
```

## 自动部署与回滚

GitHub 默认分支每次推送都会触发 `server` 和 `web` 自动构建。只有匹配各自 `railway.json` 中 `watchPatterns` 的改动会触发服务重建。生产更新前先确认后端迁移可向前兼容；Railway 数据库应启用备份。

## 重要说明

- 服务器端 Volume 保存已上传 YAML，删除或重建该 Volume 会丢失原始 YAML 文件。
- 所有环境变量应只保存于 Railway，不要写入 Git 仓库。
- 应公开 `web`，不要公开 `server` 或 `postgres`；它们通过 Railway 私有网络通信。
