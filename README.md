# Ruochu Mail — 个人多前缀域名邮箱与 Webmail

运行在 Cloudflare Email Workers + D1（并支持 Resend 发信）的轻量级个人域名邮箱系统，零外部运行时依赖。

## 功能特点

- **全量收信与先转发后解析**：接入 Cloudflare Email Routing Catch-All，支持通过 `FORWARD_MAP` 对指定地址优先原样转发（保留附件），再解析正文写入 D1；转发与落库只要有一方成功即视为送达，双双失败则主动拒信退回。
- **内置轻量 MIME 解析器**：`src/mime.js` 原生解析 RFC 2047 编码头（Base64 / Quoted-Printable）、`multipart/*` 嵌套正文，并支持 UTF-8 与 GBK 字符集解码。
- **多用户与多前缀邮箱**：首位注册用户自动获得 `admin` 身份，支持可选注册邀请码（`INVITE_CODE`），单账号可创建和管理多个同域邮箱前缀。
- **并发安全的试错限流**：登录与邀请码校验均采用 D1 事务内先记数再校验策略，IPv6 自动按 `/64` 网段聚合，避免并发爆破或切换接口后缀绕过限制。
- **零依赖本机预览**：自带 `local-server.mjs`，使用 Node.js 26 内置的 `node:sqlite` 模拟 D1（含 `batch` 事务与 `RETURNING`），本地即可完整体验 Webmail 与运行测试。

## 本机预览与测试

需要 Node.js 26 及以上版本：

```bash
npm test
npm run preview
```

默认监听 `http://127.0.0.1:4186/`，内存库预览会自动预置示例账号 `demo`（密码 `demo-preview-password`）及一封欢迎邮件。

## 部署到 Cloudflare Workers

1. 创建 D1 数据库并执行建表脚本 `schema.sql`：

```bash
npx wrangler d1 create ruochu-mail-db
npx wrangler d1 execute ruochu-mail-db --remote --file=./schema.sql
```

2. 修改 `wrangler.toml` 中的 `MAIL_DOMAIN` 并填入 `[[d1_databases]]` 的 `database_id`。
3. 按需写入密钥并部署：

```bash
npx wrangler secret put TOKEN_SECRET
npx wrangler secret put RESEND_API_KEY
npx wrangler secret put INVITE_CODE
npx wrangler secret put FORWARD_MAP
npx wrangler deploy
```

4. 在 Cloudflare 控制台的 Email Routing 中开启 Catch-All 并路由到当前 Worker。

## 项目结构

- `src/index.js`：Workers 入口，包含 `email()` 收信转发落库与 `fetch()` Webmail REST API。
- `src/mime.js`：零依赖 MIME 邮件与 RFC 2047 主题解析器。
- `src/limit.js`：基于 D1 原子计数与 IPv6 `/64` 分组的防爆破限流模块。
- `src/ui.js`：单文件内联 Webmail 页面，无需构建。
- `schema.sql`：D1 建表结构（`users`、`mailboxes`、`emails`、`reset_codes`、`login_attempts`）。
- `local-server.mjs`：Node.js 26 `node:sqlite` 本机预览入口。
- `test/mail.test.mjs`：覆盖收信转发兜底、注册与邀请码限流、登录防爆破、多前缀邮箱管理与 MIME 解码的单元测试。

---

本项目由作者与 AI 协作完成设计、编码与测试。
