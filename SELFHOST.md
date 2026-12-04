# 自托管版本说明（服务器本地数据库）

本版本已从 Supabase / Vercel 改为自托管：

- `server.js`：单个 Node.js 进程同时提供静态页面和 `/api/*` 接口（替代 Vercel 函数）。
- `lib/localdb.js`：本地 SQLite 数据层，替代 Supabase PostgREST。
  api/*.js 的业务逻辑未改，只是把 `supabaseRequest` 换成本地实现。
- 数据库文件：`data/wishwall.db`（可用环境变量 `WISHWALL_DB` 指定路径），
  表结构与原 `database/schema.sql` 一一对应（wishes / security_settings /
  notification_settings / notification_logs / wish_submission_logs）。
- 运行要求：Node.js >= 22.5（使用内置 `node:sqlite`，无第三方依赖）。
- 环境变量：`ADMIN_TOKEN`（后台口令，必填）、`PORT`（默认 3000）。

启动：`ADMIN_TOKEN=你的口令 node server.js`，生产环境用 systemd + nginx 反代。
