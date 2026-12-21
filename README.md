# Server Vault Worker v2.0

基于 **Cloudflare Workers + D1 + Vue 3 + Ant Design Vue 4** 的加密服务器凭据库（Agent-First）。支持 IPv4、IPv6、域名、SSH 用户、端口、备注，以及密码或 SSH 私钥（含可选口令）的 AES-256-GCM 加密存储。

界面默认打码清单、详情和备注里的 IPv4 / IPv6，点击「显示 IP」可临时展开。支持浅色 / 深色 / 跟随系统主题、骨架屏与无阻塞异步交互、`/` 快捷搜索、乐观锁 `409` 冲突提示与一键载入最新版本。

## v2.0 主要更新

- **Vue 3 + Ant Design Vue 4 + Vite + TypeScript**：主从工作台、统计概览、编辑抽屉、凭据解密弹窗（关闭即清空内存，`AbortController` 防竞态）。
- **Agent-First 轻量 Skill（零依赖 CLI）**：内置 [skills/server-vault/](skills/server-vault/)，通过本地 `0600` 配置文件管理认证，远程 SSH 命令执行全程不将密码/私钥输出到对话上下文。
- **能力发现 API**：新增 `GET /api/meta` 与 `GET /api/skill`，增强 `POST /api/agent/prompt`（同时返回 Skill CLI 一键配置命令、脱敏令牌与单次提示词）。

## 本机启动

```sh
npm install
npm run setup
npm run db:local
npm run dev
```

打开 `http://127.0.0.1:8791`，本机回环地址可直接使用。本机数据存于 `.wrangler/state`，加密密钥存于权限为 `0600` 的 `.dev.vars`；重复执行 `npm run setup` 会沿用现有密钥。

开发前端时也可单独运行 Vite 热更新服务（自动代理 `/api` 到 `8791`）：

```sh
npm run dev:web
```

运行类型检查、CLI 语法检查、隐私打码测试与构建：

```sh
npm run check
```

## Agent-First Skill 接入（推荐）

仓库内置零依赖 Skill：`skills/server-vault/SKILL.md` 与 `skills/server-vault/scripts/sv.mjs`（仅需 Node 18+）。

```sh
# 1. 安装 Skill（软链到通用 skills 目录）
ln -sfn "$(pwd)/skills/server-vault" ~/.agents/skills/server-vault

# 2. 写入本地认证配置（~/.config/server-vault/config.json，权限 0600）
printf '%s' "$VAULT_AGENT_TOKEN" | node ~/.agents/skills/server-vault/scripts/sv.mjs auth set --url https://vault.example.com --token-stdin

# 3. 检查连通性与日常使用
node ~/.agents/skills/server-vault/scripts/sv.mjs auth status
node ~/.agents/skills/server-vault/scripts/sv.mjs list
node ~/.agents/skills/server-vault/scripts/sv.mjs get <id|名称|主机>
node ~/.agents/skills/server-vault/scripts/sv.mjs update <target> --append-notes "已完成巡检"
node ~/.agents/skills/server-vault/scripts/sv.mjs ssh <target> -- "uname -a && df -h /"
```

- 支持多 profile（`auth list` / `auth use <name>` / `auth remove`）及环境变量覆盖：`SERVER_VAULT_URL`、`SERVER_VAULT_TOKEN`、`SERVER_VAULT_PROFILE`。
- `update` 与 `delete` 自动拉取最新 `revision`，遇到 `409 Conflict` 自动重试一次。
- `sv ssh` 通过 `SSHPASS`（密码）或临时 `0600` 私钥文件（执行完立即删除）登录，避免敏感凭据进入对话或终端历史。
- 网页端 **AI 接入** 页面提供 **Skill 接入**、**单次提示词** 与 **REST API** 三个标签页，可一键复制配置命令与提示词。

## REST API 速查

部署版请求须带 `Authorization: Bearer <VAULT_AGENT_TOKEN>`；写入请求须带 `Content-Type: application/json`。

| 方法 | 路径 | 说明 |
| --- | --- | --- |
| `GET` | `/api/meta` | 服务版本与元信息 |
| `GET` | `/api/skill` | Agent Skill 能力描述 JSON |
| `GET` | `/api/servers` | 列出全部服务器（不含凭据） |
| `GET` | `/api/servers/{id}` | 读取单台元数据与最新 `revision` |
| `GET` | `/api/servers/{id}/credential` | 按需读取密码或 SSH 私钥 |
| `POST` | `/api/servers` | 新增记录（`name`、`host`、`port`、`username`、`notes`、`credential`） |
| `PATCH` | `/api/servers/{id}` | 更新记录（须携带最新 `revision`，冲突返回 `409`） |
| `DELETE` | `/api/servers/{id}?revision={n}` | 删除记录 |

`credential` 格式：`{"type":"password","password":"…"}` 或 `{"type":"ssh_key","privateKey":"完整 PEM 私钥","passphrase":"可选口令"}`。更新库中记录与修改远程主机密码/`authorized_keys` 彼此独立。

## Cloudflare 部署

登录 Cloudflare 账号并创建 D1 数据库，复制 `wrangler.jsonc` 为 `wrangler.production.jsonc`，填入 `d1_databases[0].database_id`（可选配置 `routes` 自定义域名）。前端由 Vite 构建至 `dist/public` 并通过 Worker Assets 提供。

```sh
npx wrangler login
npx wrangler d1 create server-vault
cp wrangler.jsonc wrangler.production.jsonc
```

完成配置后执行初始化、迁移与部署：

```sh
npm run setup -- --production
npx wrangler d1 migrations apply DB --remote --config wrangler.production.jsonc
npm run deploy -- --config wrangler.production.jsonc --secrets-file .env.production.json
```

查看网页登录密码：

```sh
npm run --silent login:token -- --production
```

## 安全说明

- D1 内的名称、主机地址、备注和凭据均由 **AES-256-GCM** 加密存储。Worker 使用 `VAULT_ENCRYPTION_KEY` 解密，网页登录与 Agent 分别使用 `VAULT_ADMIN_TOKEN`、`VAULT_AGENT_TOKEN`。
- `.dev.vars`、`.env.production.json`、`wrangler.production.jsonc` 均已在 `.gitignore` 中忽略；备份还原数据库时必须保留原 `VAULT_ENCRYPTION_KEY`。
- 响应头默认启用 `Cache-Control: no-store`、`Referrer-Policy: no-referrer`、`X-Frame-Options: DENY` 与严格 CSP（`script-src 'self'`；因 Ant Design Vue v4 运行时注入样式，`style-src` 使用 `'self' 'unsafe-inline'`）。

## 许可

MIT。参见 [LICENSE](LICENSE)。
