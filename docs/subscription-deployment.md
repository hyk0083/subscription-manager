# 订阅地址部署

订阅 URL 是访问凭证，正式环境应配置独立 HTTPS 域名：

```env
SUBSCRIPTION_DOMAIN=sub.example.com
SUBSCRIPTION_SCHEME=https
TRUST_PROXY=true
```

系统生成的地址格式为 `https://sub.example.com/sub/{43 字符随机 Token}.yaml`。Token 由 `crypto.randomBytes(32)` 生成，使用 Base64URL 编码，提供 256 位随机性；数据库唯一索引和三次碰撞重试保证唯一性。系统同时兼容历史 32 字符、192 位安全随机 Token，保证已有订阅地址在替换 YAML 后仍可用。

Docker 里的前端 Nginx 已将 `/sub/` 与 `/api/` 反向代理至后端。生产环境请在入口代理或负载均衡器终止 TLS，并仅公开 80/443；不要向公网直接暴露后端 3000 端口。

默认地址使用随机 Token。管理员也可以设置自定义订阅地址，此时地址为 `/sub/{custom-address}`，不带 `.yaml` 后缀。自定义地址同样是访问凭证，建议使用不易猜测的字符串；如需最高抗枚举能力，请留空并使用系统生成的 Token 地址。

节点池订阅的通用地址继续返回 Base64 节点链接。若管理员在配置编辑器中维护了分组和规则，系统会额外提供 `/sub/{token-or-custom-address}/config`，该地址返回实时生成的 Clash YAML。两种地址使用相同订阅凭证和启停状态，均应按敏感访问凭证保护。

可直接挂载的 Nginx HTTPS 模板见 [`deploy/nginx/subscription-https.conf.example`](../deploy/nginx/subscription-https.conf.example)。其中的 `sub.example.com` 与证书路径替换为真实值后，入口 Nginx 与 Compose 服务处于同一网络即可使用。

Nginx HTTPS 示例：

```nginx
server {
  listen 443 ssl http2;
  server_name sub.example.com;
  ssl_certificate /etc/letsencrypt/live/sub.example.com/fullchain.pem;
  ssl_certificate_key /etc/letsencrypt/live/sub.example.com/privkey.pem;

  location /sub/ {
    # 入口 Nginx 与 Docker Compose 服务位于同一网络时使用 web:80。
    proxy_pass http://web:80;
    proxy_set_header Host $host;
    proxy_set_header X-Real-IP $remote_addr;
    proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
    proxy_set_header X-Forwarded-Proto https;
  }
}
```

验证：

```bash
curl -i https://sub.example.com/sub/{token}.yaml
curl -i https://sub.example.com/sub/{token}/config
```

预期为 `200 OK`、`Content-Type: application/yaml; charset=utf-8`。历史 YAML 地址返回原文件；配置地址返回生成的 Clash YAML。禁用或删除订阅后，同一 URL 应返回 `404`。
