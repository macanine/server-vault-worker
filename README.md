# Server Vault Worker

使用 Cloudflare Worker、D1 和 Bootstrap 的服务器凭据库。支持 IPv4、IPv6、域名、SSH 用户、端口和备注。每台服务器可保存密码，或 SSH 私钥及可选口令。

界面默认打码清单、详情和备注里的 IPv4、IPv6。点击「显示 IP」可以临时展开，重新打开页面会恢复打码。搜索、复制 SSH 命令和 Agent API 仍使用原始地址。

![Server Vault 管理界面，使用虚构的演示服务器](docs/screenshot.png)

## 本机启动

```sh
npm install
npm run setup
npm run db:local
npm run dev
```

打开 `http://127.0.0.1:8791`，本机可直接使用。本机的数据存于 `.wrangler/state`，加密密钥在权限为 `0600` 的 `.dev.vars`。重复执行 `setup` 会沿用现有密钥。

## 让 AI 更新凭据

打开 **AI 接入**，点击 **复制 AI 提示词**，粘贴给本机 Agent。也可以在单台服务器详情中复制，提示词会让 Agent 从这条记录开始。Agent 可以新增、读取、更新和删除库中的记录。

部署版提示词自带固定的 `Authorization: Bearer <Agent 令牌>` 请求头。本机回环地址直接调用。写入发送 `Content-Type: application/json`。`GET /api/servers` 获取清单，`GET /api/servers/{id}` 读取 `revision`，`GET /api/servers/{id}/credential` 读取凭据。更新用 `PATCH /api/servers/{id}`，正文带最新的 `revision` 和要修改的字段。服务返回 `409` 时重新读取，确认最新内容再提交。例如更新为密码登录的请求正文如下。

```json
{
  "revision": 1,
  "credential": { "type": "password", "password": "<新密码>" },
  "notes": "已轮换登录密码"
}
```

SSH 私钥的类型为 `ssh_key`，字段是 `privateKey` 和可选的 `passphrase`。创建时向 `/api/servers` 发 `POST`，提交 `name`、`host`、`port`、`username`、`notes` 和 `credential`。删除用 `DELETE /api/servers/{id}?revision=<最新版本号>`。以上操作修改的是库中的记录。改远程主机的密码或 `authorized_keys` 由获得该任务的操作者另行执行和验证。

## Cloudflare 部署

登录自己的 Cloudflare 账号并创建 D1 数据库。复制一份部署配置，在 `d1_databases[0].database_id` 填入实际数据库 ID。可选地用 `routes` 绑定你的自定义域名，例如 `[{ "pattern": "vault.example.com", "custom_domain": true }]`。

```sh
npx wrangler login
npx wrangler d1 create server-vault
cp wrangler.jsonc wrangler.production.jsonc
```

填好部署配置后，执行迁移和部署：

```sh
npm run setup -- --production
npx wrangler d1 migrations apply DB --remote --config wrangler.production.jsonc
npm run deploy -- --config wrangler.production.jsonc --secrets-file .env.production.json
```

打开 Wrangler 输出的 HTTPS 地址，用 `npm run --silent login:token -- --production` 查看网页登录密码。部署配置和密钥文件由 `.gitignore` 忽略。

D1 里的名称、主机地址、备注和凭据由 AES-256-GCM 加密。Worker 使用 `VAULT_ENCRYPTION_KEY` 解密，网页登录和 Agent 分别使用 `VAULT_ADMIN_TOKEN`、`VAULT_AGENT_TOKEN`。生产密钥文件权限为 `0600`。数据库备份还原时需要原加密密钥。部署版的 AI 提示词包含可管理整个凭据库的 Agent 令牌，密码和私钥在 Agent 主动读取对应记录时通过 HTTPS 返回。

## 许可

MIT。参见 [LICENSE](LICENSE)。
