# Wish Wall 3.0（服务器自托管版）

一个轻量、干净、带后台管理的祝福便签墙。部署在自己的服务器上，所有数据存放在服务器本地的 SQLite 数据库中，不依赖任何云数据库或 Serverless 平台。

> 本仓库是服务器自托管版：由单个 Node.js 进程提供网页和 API，数据存服务器本地文件 `data/wishwall.db`。原 Vercel + Supabase 云端版见 [xiaoyanblog/wishwall3.0](https://github.com/xiaoyanblog/wishwall3.0)。

## 3.0 更新说明

- 前台图片加载优化：页面打开后优先显示文字内容，图片延后分批加载，并带转圈加载动画，避免大量图片拖慢首屏。
- 后台移动端优化：手机访问后台时，留言管理、安全管理、通知管理改为底部固定导航，打开页面先看到内容，不再被大块菜单挤占首屏。
- 管理员登录验证码：安全设置中新增“管理员登录开启验证码”，可按需要求后台登录先完成 hCaptcha。
- 通知管理：后台新增通知管理页面，支持新留言邮件通知、测试邮件、通知收件箱/发送日志。
- 发信方式：支持传统 SMTP，也支持 Brevo API 发信。
- 数据库：本地 SQLite，包含留言、安全设置、通知设置、通知日志、提交日志共 5 张表，首次启动自动建表，无需手动执行 SQL。

### 2026-12-05 更新

- 游客账号：邮箱验证码注册/登录、个人中心（管理自己发布的留言）、保密邮箱（默认空白，个人中心可自行设置）、忘记密码重置；游客编辑/删除留言会记录到后台「修改记录」。
- 用户角色：注册用户分普通用户和管理员两种角色，在后台「用户管理 → 用户详情」里设置；管理员用自己的账号登录即可进入管理后台（个人中心有入口，后台登录页也会自动跳转），ADMIN_TOKEN 仍保留为站长备用入口。
- 后台日志与日志自动导出：管理员登录、改设置、管理留言/用户、导入导出等操作记录在后台「后台日志」；日志导出有独立开关（默认关闭）和独立收件邮箱（默认空，必须由站长填写，不借用其他邮箱配置），开启后修改记录满 200 条、后台日志满 500 条（条数可调）时，自动把最旧一批导出为 CSV（zip 附件）发送并清理，发送失败则保留重试；两个日志页也支持手动下载全部记录。触发方式为写入记录时顺带检查，没有后台轮询定时器。
- 用户管理（后台）：搜索筛选、用户详情（注册/登录信息、他的全部留言）、编辑资料、重置密码、强制下线、封禁、删除。
- 留言管理（后台）：改为紧凑列表 + 独立详情页，详情显示发布来源（游客或登录账号，可跳转账号详情）。
- 安全管理新增「留言需要登录」开关：开启后必须登录游客账号才能发布留言。
- 验证码服务商可选：hCaptcha、Google reCAPTCHA（v2 复选框 / v3 无感评分，支持 recaptcha.net 大陆优化线路）、ALTCHA（自托管）。hCaptcha / reCAPTCHA v2 / reCAPTCHA v3 三套 Key 配置分别保存，切换不丢失。
- ALTCHA 自托管验证码：工作量证明（PoW）无感验证，题目与校验全部在本机完成，不依赖任何海外服务，国内网络可直连；HMAC 密钥首次使用时自动生成。
- ALTCHA 图片码升级：同一 IP 短时间频繁发布、多次验证失败或大量刷取题目时，额外弹出图片数字码（图片由服务器生成、答案以哈希形式绑定在签名题目中、输错 5 次作废、验证通过后只能提交一次），后台可开关。
- 验证码按操作分别控制：写便签（未登录）、写便签（已登录）、用户登录、用户注册、找回密码、发送邮件验证码（注册时），每个操作可独立开关，服务端强制校验。
- 数据迁移与备份：后台一键导出/导入全量 JSON；每日自动备份数据库（保留 14 天）；可配置每日把备份 zip 邮件发到指定邮箱（经 Brevo）。

## 功能

- 前台便签墙：支持昵称、留言内容、分类、颜色、访客图片 URL 和拖拽展示。
- 心愿状态：支持进行中、已达成、达成备注、图片 URL 和 AI 回复文案。
- 图片懒加载：带图片的留言先显示文字，再加载图片。
- 后台留言管理：查看全部留言、搜索筛选、公开/隐藏、编辑、删除、查看 IP；列表 + 详情页，详情标注发布来源。
- 游客账号：注册/登录/个人中心/保密邮箱/找回密码；个人中心可开启「安全浏览」（图片经官方图床镜像或本站中转加载，不直连第三方图床）；后台用户管理与修改记录。
- 安全管理：支持 IP 记录、每 IP 每日留言次数限制、「留言需要登录」、管理员登录验证码。
- 验证码：hCaptcha / Google reCAPTCHA（v2、v3）/ ALTCHA 自托管四种模式；ALTCHA 带异常升级图片码；可按操作（留言、登录、注册、找回密码、发送邮件验证码）分别开关。
- 通知管理：配置新留言邮件通知，查看通知发送状态。
- 积分与 VIP：每日签到 +10 积分（北京时间），积分明细可查；兑换商城可用积分兑换 VIP（7/30/365 天）；VIP 特权含「安全浏览」和三种专属贴纸颜色（金色/紫罗兰/薄荷），服务端强制校验。
- 工单系统：登录后通过个人中心的「提交工单」入口（独立工单页）提交工单（删帖/注销/隐私问题等，仅本人与管理员可见，自动带账号昵称与邮箱，可追加留言）；新工单与追加留言会邮件提醒管理员，后台「工单管理」回复后自动邮件通知提交人；提交工单的人机验证可在安全管理里单独开关。未登录的反馈走便签墙的「反馈」分类留言。
- 备份加密：配置 BACKUP_ENCRYPTION_KEY 后，邮件发送的备份与日志附件会先经 AES-256-GCM 加密（文件名 .enc.zip），用 scripts/decrypt-backup.js 解密恢复。
- API 发信：当前集成 Brevo Transactional Email API。
- SMTP 发信：支持 SMTP、STARTTLS、SSL/TLS。
- 安全渲染：前台留言使用文本渲染，避免 XSS 注入。

## 更新日志

详细更新记录（开发者 / 站长向）见 [CHANGELOG.md](./CHANGELOG.md)；网站「关于」页只保留面向访客的简要摘要。

## 文件结构

```text
.
├── index.html                  # 前台展示页
├── styles.css                  # 前台样式
├── script.js                   # 前台交互
├── login.html / register.html / reset.html / account.html  # 游客登录、注册、找回密码、个人中心
├── about.html / privacy.html   # 关于页（更新日志、隐私政策）
├── captcha-ui.js               # 登录/注册/找回密码页共用的验证码组件装配
├── altcha-widget.js            # ALTCHA 官方前端组件（本地打包，不走 CDN）
├── admin.html                  # 后台登录页
├── admin-dashboard.html        # 后台管理页
├── admin.css                   # 后台样式
├── admin.js                    # 后台登录逻辑
├── admin-dashboard.js          # 后台管理逻辑
├── server.js                   # 服务入口：静态文件 + /api 路由 + 安全响应头
├── api/
│   ├── wishes.js               # 前台留言 API
│   ├── admin-wishes.js         # 后台留言管理 API
│   ├── auth.js                 # 游客账号 API（注册/登录/找回密码/个人中心）
│   ├── users.js                # 后台用户管理 API
│   ├── edit-logs.js            # 后台修改记录 API
│   ├── admin-logs.js           # 后台日志 API
│   ├── altcha.js               # ALTCHA 题目签发与图片码校验 API
│   ├── security-settings.js    # 安全设置 API
│   ├── notification-settings.js # 通知设置和通知收件箱 API
│   └── backup.js               # 数据导出/导入 API（迁移用）
├── lib/
│   ├── localdb.js              # 本地 SQLite 数据层（替代原 Supabase 数据访问）
│   ├── users.js                # 游客账号、会话与密码哈希
│   ├── altcha.js               # ALTCHA 题目签发/校验、图片码生成、异常升级判定
│   ├── altcha-lib/             # ALTCHA 官方服务端库（本地打包，MIT）
│   ├── captcha.js              # 登录/注册等操作的验证码校验（供 auth.js 共用）
│   └── mailer.js               # 邮件发送（Brevo / SMTP）
├── database/
│   └── schema.sql              # SQLite 表结构（参考用，程序首次启动自动建表）
├── scripts/
│   ├── backup.sh               # 数据库每日自动备份脚本
│   └── mirror-images.js        # 外站图片每日镜像到官方图床
└── data/                       # 运行时生成，不在仓库里
    └── wishwall.db             # 数据库文件，全部数据都在这里
```

## 部署教程

两种方式二选一，功能完全一样：

- **方式一：Docker 部署（推荐）** — 带分步安装向导，最省事，证书全自动
- **方式二：裸机部署** — 不用 Docker，手动安装 Node.js + nginx，步骤多一些

### 部署前准备（两种方式都要）

1. 一台云服务器：1 核 1G 内存起步，系统推荐 Debian 12 或 Ubuntu 22.04 以上，带公网 IP
2. 一个域名（可选，但推荐）：在域名服务商处把域名的 **A 记录**解析到服务器 IP，等几分钟生效。有域名才能自动签发 HTTPS 证书；没域名可以先用 IP 访问，以后再补
3. 用 SSH 工具登录服务器（FinalShell、Termius 或系统自带终端都可以），下面的命令都在服务器上执行

### 方式一：Docker 部署（推荐）

服务器上只需要 Docker，其他什么都不用装。

**第 1 步：下载代码并运行安装向导**

```bash
git clone https://github.com/xiaoyanblog/wishwall3.0-server.git
cd wishwall3.0-server
bash install.sh
```

没有装 git 时，也可以直接一条命令（脚本会自动下载源码）：

```bash
bash <(curl -fsSL https://raw.githubusercontent.com/xiaoyanblog/wishwall3.0-server/main/install.sh)
```

**第 2 步：跟着向导走（共五步，屏幕上都有中文提示）**

1. 检查 Docker 环境 — 没装会自动安装
2. 填域名 — 就是准备工作里解析好的那个；Caddy 会在启动后**自动申请并续期 HTTPS 证书**，你什么都不用做。留空则用 IP 访问（HTTP）
3. 设置后台密码 — 登录管理后台用；也可以留空，下一步有网页向导
4. 确认端口 — 默认 80 / 443，直接回车即可
5. 自动下载镜像并启动 — 最后会打印出访问地址和常用命令

> 镜像已经预先构建好放在 GitHub 上（ghcr.io/xiaoyanblog/wishwall3.0-server），向导会直接下载，一般一两分钟就好；下载失败时会自动改为本地构建，只是慢一点。

**第 3 步：网页安装向导（密码留空时才需要）**

打开 `https://你的域名/setup.html`（或 IP 地址版），像 WordPress 装机一样一步步来：

1. 欢迎页 — 会检查你是不是在用 HTTPS 访问
2. 设置后台密码
3. 邮件设置（可选）— 填 Brevo 的 API Key 和发件/收件邮箱，用于验证码、通知和自动备份；可以跳过，以后在后台补
4. 完成 — 向导随即永久关闭，别人再打开只会看到"已完成配置"

**第 4 步：开始使用**

- 便签墙：`https://你的域名`
- 管理后台：`https://你的域名/admin.html`（用向导里设的密码登录）
- 注册一个普通账号后，可以在后台「用户管理」里把自己设为管理员，之后用自己的账号登录就能直接进后台

**常用命令**（在项目目录里执行）

```bash
docker compose logs -f        # 查看日志
docker compose restart        # 重启
docker compose down           # 停止（数据不丢）
git pull && docker compose pull && docker compose up -d   # 更新到最新版
```

**数据在哪**：数据库存在 Docker 卷 `wishwall-data` 里，`docker compose down`、更新、重装都不会丢。建议再在后台「数据迁移」里开启每日自动邮件备份，双保险。

### 方式二：裸机部署（不用 Docker）

### 准备工作

| 需要的东西 | 说明 |
|---|---|
| 一台服务器 | Debian 12/13 或 Ubuntu 22.04/24.04，1 核 1G 内存就够。下文以 Debian 13 为例 |
| 一个域名 | 把域名的 A 记录解析到服务器公网 IP（例如 `hi.example.com → 1.2.3.4`），解析生效后再继续 |
| 服务器开放端口 | 22（SSH）、80（HTTP）、443（HTTPS）。云厂商控制台的防火墙/安全组里要放行 |
| 登录方式 | 能用 SSH 登录服务器，并且有 sudo 权限 |

下文用 `hi.example.com` 代表你的域名、`/opt/wishwall` 代表安装目录，请按自己的情况替换。

### 第 1 步：安装运行环境（Node.js、nginx、certbot）

SSH 登录服务器后执行：

```bash
# 1. 更新系统软件包列表
sudo apt-get update

# 2. 安装 Node.js 24（通过 NodeSource 官方源）
#    注意：本项目用到了 Node 内置的 SQLite 模块（node:sqlite），
#    Node 版本必须 >= 22.5，推荐直接装 24。发行版自带的旧版 Node 不能用。
curl -fsSL https://deb.nodesource.com/setup_24.x | sudo -E bash -
sudo apt-get install -y nodejs

# 3. 安装 nginx（反向代理）和 certbot（申请 HTTPS 证书）
sudo apt-get install -y nginx certbot python3-certbot-nginx

# 4. 验证版本，应看到类似输出
node -v     # v24.x.x
nginx -v    # nginx version: nginx/1.26.x
certbot --version
```

### 第 2 步：下载代码

```bash
# 在 /opt 下克隆仓库
cd /opt
sudo git clone https://github.com/xiaoyanblog/wishwall3.0-server.git wishwall

# 把目录所有权交给当前用户（后面服务就以这个用户运行，不要用 root 跑）
sudo chown -R $USER:$USER /opt/wishwall
cd /opt/wishwall
```

本项目**没有第三方依赖，不需要 `npm install`**，下完代码就能跑。

### 第 3 步：配置环境变量（.env）

后台登录口令等配置写在 `/opt/wishwall/.env`：

```bash
cd /opt/wishwall

# 生成一个随机的后台口令（记下来，后台登录要用）
openssl rand -hex 16

# 写入 .env（把下面的口令换成你刚生成的那串）
cat > .env <<'EOF'
ADMIN_TOKEN=把生成的口令填到这里
PORT=3000
WISHWALL_DB=/opt/wishwall/data/wishwall.db
EOF

# .env 里有口令，权限收紧为只有自己能读
chmod 600 .env
```

三个变量的含义：

| 变量 | 必填 | 说明 |
|---|---|---|
| `ADMIN_TOKEN` | 是 | 后台（admin.html）登录口令。没配置的话后台接口会报错 500 |
| `PORT` | 否 | Node 服务监听端口，默认 3000。只监听 127.0.0.1，外网访问不到，由 nginx 转发 |
| `WISHWALL_DB` | 否 | 数据库文件路径，默认就是 `data/wishwall.db`，一般不用改 |

### 第 4 步：先手动运行一次，确认没问题

正式做成服务之前，先前台跑一次验证：

```bash
cd /opt/wishwall
set -a; source .env; set +a   # 加载 .env 里的变量
node server.js
# 看到 "Wish Wall listening on http://127.0.0.1:3000" 就是启动成功
```

**另开一个 SSH 窗口**测试接口：

```bash
curl http://127.0.0.1:3000/api/wishes
# 应返回 {"wishes":[]}

curl -X POST http://127.0.0.1:3000/api/wishes \
  -H 'Content-Type: application/json' \
  -d '{"content":"第一条测试留言","nickname":"测试","type":"wish","color":"blue"}'
# 应返回 {"ok":true,"message":"发布成功"}

curl http://127.0.0.1:3000/api/wishes
# 这次应能看到刚发的那条留言，同时 /opt/wishwall/data/ 下会出现 wishwall.db
```

测试都通过后，回到第一个窗口按 `Ctrl+C` 停掉手动运行，继续下一步。

> 测试留言之后可以在后台删掉，也可以留着上线后再删。

### 第 5 步：做成 systemd 服务（开机自启、崩溃自动重启）

```bash
sudo tee /etc/systemd/system/wishwall.service > /dev/null <<'EOF'
[Unit]
Description=Wish Wall 3.0 (self-hosted)
After=network.target

[Service]
Type=simple
User=xiaowen
WorkingDirectory=/opt/wishwall
EnvironmentFile=/opt/wishwall/.env
ExecStart=/usr/bin/node server.js
Restart=always
RestartSec=3

[Install]
WantedBy=multi-user.target
EOF
```

> ⚠️ `User=` 要改成你自己的服务器用户名（就是你 SSH 登录用的那个，
> 也是第 2 步里 `/opt/wishwall` 的所有者）。`node` 的路径如果不是
> `/usr/bin/node`，用 `which node` 查一下再改 `ExecStart`。

启动服务并确认状态：

```bash
sudo systemctl daemon-reload
sudo systemctl enable --now wishwall   # enable = 开机自启，--now = 立刻启动
systemctl status wishwall              # 看到 active (running) 就是正常
curl http://127.0.0.1:3000/api/wishes  # 再验一次接口
```

常用服务命令：

```bash
sudo systemctl restart wishwall        # 重启（改了代码或 .env 后用）
sudo systemctl stop wishwall           # 停止
journalctl -u wishwall -f             # 实时看日志（排障用）
```

### 第 6 步：配置 nginx 反向代理

新建站点配置（文件名用你的域名即可）：

```bash
sudo tee /etc/nginx/sites-available/hi.example.com > /dev/null <<'EOF'
server {
    listen 80;
    listen [::]:80;
    server_name hi.example.com;

    location / {
        proxy_pass http://127.0.0.1:3000;
        proxy_http_version 1.1;
        proxy_set_header Host $host;
        proxy_set_header X-Real-IP $remote_addr;
        proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto $scheme;
    }
}
EOF
```

> `server_name` 改成你的域名。`X-Forwarded-For` 这一行不能省：
> 程序靠它识别访客 IP（每日留言限制、IP 记录都用它）。

启用站点并重载 nginx：

```bash
sudo ln -sf /etc/nginx/sites-available/hi.example.com /etc/nginx/sites-enabled/
sudo rm -f /etc/nginx/sites-enabled/default   # 删掉默认站点，避免冲突
sudo nginx -t                                  # 检查语法，应显示 successful
sudo systemctl reload nginx
```

这时用浏览器打开 `http://你的域名` 应该已经能看到许愿墙了（还是 HTTP，下一步上 HTTPS）。

### 第 7 步：申请 HTTPS 证书（Let's Encrypt）

```bash
sudo certbot --nginx -d hi.example.com --non-interactive --agree-tos \
  --register-unsafely-without-email --redirect
```

- `--nginx`：自动把证书写进刚才的 nginx 配置
- `--redirect`：自动把 HTTP 访问跳转到 HTTPS
- 证书有效期 90 天，certbot 安装时自带的定时器会自动续期，不用管。
  想验证续期是否正常，可以跑一次模拟：`sudo certbot renew --dry-run`

完成后打开 `https://你的域名`，能看到许愿墙、浏览器地址栏有小锁，就是成功了。

### 上线验收清单

逐项确认一遍：

- [ ] `https://你的域名` 能打开前台，发布一条留言能立刻显示
- [ ] `https://你的域名/admin.html` 用 `.env` 里设置的 `ADMIN_TOKEN` 能登录后台
- [ ] 后台能看到留言，能隐藏/编辑/删除
- [ ] 服务器重启后网站能自己恢复（`sudo reboot` 后等一分钟再打开网站；这是验证 systemd 自启）
- [ ] `/opt/wishwall/data/wishwall.db` 文件存在

## 数据库说明

数据全部存放在服务器本地的 SQLite 文件 `data/wishwall.db` 中（路径可用环境变量 `WISHWALL_DB` 修改）。**不需要执行任何 SQL 脚本**：服务首次启动时会自动建表。`database/schema.sql` 只是同一份表结构的 SQLite 版本，供查看参考。

共 6 张表：

- `wishes` — 留言
- `security_settings` — 安全设置（单行，id=1）
- `notification_settings` — 通知设置（单行，id=1）
- `notification_logs` — 通知发送日志
- `wish_submission_logs` — 提交日志（用于每日次数限制）
- `backup_settings` — 自动邮件备份设置（单行，id=1）

**备份**：全部数据就一个文件，复制走就是备份。仓库里带了自动备份脚本 `scripts/backup.sh`，配合 systemd 定时器可以每天自动备份一份、保留最近 14 份：

```bash
# 安装每日自动备份（每天凌晨 3:30 执行）
sudo tee /etc/systemd/system/wishwall-backup.service > /dev/null <<'EOF'
[Unit]
Description=Wish Wall daily database backup
[Service]
Type=oneshot
User=xiaowen
ExecStart=/bin/sh /opt/wishwall/scripts/backup.sh
EOF

sudo tee /etc/systemd/system/wishwall-backup.timer > /dev/null <<'EOF'
[Unit]
Description=Run Wish Wall backup daily
[Timer]
OnCalendar=*-*-* 03:30:00
Persistent=true
[Install]
WantedBy=timers.target
EOF

sudo systemctl daemon-reload
sudo systemctl enable --now wishwall-backup.timer
```

备份文件在 `/opt/wishwall/backups/` 下（`wishwall-2026-01-01.db` 这样的日期命名）。`User=` 同样改成你的服务器用户名。想手动备份一次：`sh /opt/wishwall/scripts/backup.sh`。

**清空重来**：停服务 → 删掉 `data/wishwall.db`（连同 `-wal`、`-shm` 两个同名后缀文件）→ 启服务，会自动生成一个全新的空数据库。**此操作会清空全部留言，先备份。**

## 数据迁移（换服务器）

数据迁移有两种方式，任选其一：

### 方式一：后台导出 / 导入（推荐，不用碰服务器文件）

1. 在**旧服务器**的后台打开「数据迁移」页，点「导出备份文件」，会下载一个 JSON 文件，里面包含全部留言、安全设置、通知设置和通知日志（包含验证码 secret、SMTP 密码等敏感配置，注意保管，不要公开传播）。
2. 在**新服务器**上按「部署教程」把程序装好、能打开后台。
3. 在新后台的「数据迁移」页选择刚才的 JSON 文件，点「导入并覆盖」。导入会替换新服务器上的现有数据，完成后刷新页面即可。
4. 注意：后台口令不在备份里，登录新后台用的是**新服务器 `.env` 里设置的 `ADMIN_TOKEN`**。

### 方式二：直接拷贝数据库文件（整机迁移时更省事）

1. 旧服务器上停服务：`sudo systemctl stop wishwall`
2. 把 `/opt/wishwall/data/wishwall.db` 拷到新服务器（scp、U盘、网盘都可以），放到新服务器的 `/opt/wishwall/data/` 下，并确认文件所有者是运行服务的用户：`sudo chown 用户名 /opt/wishwall/data/wishwall.db`
3. 新服务器上启服务：`sudo systemctl start wishwall`，打开网站检查留言是否都在。

> 两种方式效果一样。方式一适合只搬数据、或想顺便留一份人类可读的备份；方式二适合整台服务器退役替换。迁移完成后，建议在新服务器上先发一条测试留言、再进后台看一遍设置，确认无误后再把域名解析切过去（或先切解析再迁移，二选一即可，别两边同时对外服务太久，会产生两份数据）。

### 自动邮件备份（让备份自己飞到邮箱里）

后台「数据迁移」页里有「自动邮件备份」，开启后系统会自动把备份文件（zip 附件，内含 JSON）发到你的邮箱，换服务器时从邮箱里下载附件导入即可，连服务器都不用登：

1. 先在后台「通知管理」里配好 Brevo：发件邮箱、发件人名称、Brevo API Key（自动备份借用这套发信配置）。
2. 在「数据迁移」页打开「启用自动邮件备份」，填备份收件邮箱（留空则用通知管理的收件邮箱）。
3. 选择频率：
   - **每天**：每天凌晨 3:40（服务器时间）后自动发送一次；
   - **每周**：每周一发送一次；
   - **有新变动时**：留言或设置发生变化、并稳定 5 分钟后发送（连续发多条留言只会合并成一封，不会刷屏）。
4. 点「保存备份设置」生效。也可以点「立即发送一次」先验证邮箱能不能收到。
5. 每次发送的结果（成功/失败）都会记在「通知管理」的收件箱里，发失败了去那里看原因。

> 备份文件包含验证码 secret、SMTP 密码等敏感配置，收到备份邮件的邮箱要妥善保管，不要转发给他人。

## 日常维护

**更新代码**（仓库有新版本时）：

```bash
cd /opt/wishwall
git pull
sudo systemctl restart wishwall
```

更新不会动 `data/wishwall.db` 和 `.env`，数据和口令都保留。

**修改后台口令**：改 `/opt/wishwall/.env` 里的 `ADMIN_TOKEN`，然后 `sudo systemctl restart wishwall`。

**看日志**：`journalctl -u wishwall -f`

## 使用说明

- 前台页面：站点根路径或 `/index.html`。
- 前台添加照片：勾选“添加照片”后填写图片 URL / 图床地址，会写入后台同一个“达成图片 URL”字段。
- 后台入口：`/admin.html`。
- 后台管理页：登录成功后自动跳转到 `/admin-dashboard.html`。
- 留言管理：审核、隐藏、编辑、删除留言，查看留言详情与发布来源。
- 用户管理：搜索/筛选注册用户，查看详情与他的留言，编辑、重置密码、强制下线、封禁、删除。
- 修改记录：游客在个人中心编辑/删除留言的留痕（修改前后内容、时间、账号）。
- 安全管理：配置 IP 记录、每日限制、留言需要登录、验证码（服务商、触发操作、ALTCHA 图片码升级）、管理员登录验证码。
- 通知管理：配置邮件通知和查看通知收件箱。
- 游客页面：`/login.html` 登录、`/register.html` 注册、`/reset.html` 找回密码、`/account.html` 个人中心。

手机访问后台时，页面底部会显示“留言管理 / 安全管理 / 通知管理”导航，更适合移动端操作。

## 验证码配置

在后台 `安全管理` 中配置。总开关「开启验证码」打开后，再按下面的顺序设置：

### 1）选择服务商

- **ALTCHA（自托管，推荐）**：工作量证明无感验证，题目签发与校验全部在本机完成，不需要申请任何 Key、不依赖海外服务，国内网络可直连。HMAC 密钥在首次使用时自动生成并保存在数据库中（后台可查看/更换，一般不用动）。
- **hCaptcha**：填写 Site Key / Secret Key，验证 API 默认 `https://hcaptcha.com/siteverify`。
- **Google reCAPTCHA**：可选 v2（「我不是机器人」复选框）或 v3（无感评分，可设通过阈值）；国内网络可打开「大陆优化」，改走 `recaptcha.net` 线路。

hCaptcha、reCAPTCHA v2、reCAPTCHA v3 三套配置（Site Key / Secret / 验证 API）**分别保存**，切换服务商或版本时不用重新填写。

### 2）选择在哪些操作时验证

每个操作可独立开关（需总开关开启）：

- 写便签（未登录）
- 写便签（已登录）
- 用户登录
- 用户注册
- 找回密码（发送重置验证码与提交新密码都算）
- 发送邮件验证码（注册时获取邮箱验证码）

开启后，对应页面会自动出现验证码组件（v3 与 ALTCHA 为无感/自动完成），且服务端会强制校验，未完成验证的请求会被拒绝。管理员登录验证码是单独的开关（在同一页面的另一张卡片）。

### 3）ALTCHA 图片码升级

ALTCHA 模式下可开启「异常时升级为图片码」（默认开）。规则（同一 IP）：

- 10 分钟内验证失败 ≥ 2 次，或
- 10 分钟内成功发布 ≥ 5 条，或
- 5 分钟内刷取验证题目 ≥ 15 次

命中后，该 IP 后续拿到的题目会附带一张图片数字码：访客需先完成无感计算、再输入图片中的 6 位数字。图片由服务器实时生成（带旋转与噪点），正确答案以哈希形式绑定在已签名的题目数据中，无法伪造；输错累计 5 次该题目作废；校验通过的题目只能提交一次，防重放。风险计数只存在于服务器内存，窗口过期自动清除。

> 实现备注（二次开发时注意）：ALTCHA 前端组件只接受一部分 HTML 属性，校验地址必须通过 `configuration` 属性（JSON）传入 `verifyUrl`；且 `/api/altcha/verify` 成功时必须返回 `{ "payload": ..., "verified": true }`，否则组件会判失败。配置了 `verifyUrl` 后，组件会对**每一次**验证（包括普通无感验证）都调用该接口做服务端确认，本项目的接口已同时处理普通题目与图片码题目。

## 通知管理教程

后台进入 `通知管理`，先打开“开启新留言邮件通知”，再选择发信方式。

### 使用 Brevo API 发信

1. 在 Brevo 创建并验证发件邮箱或发信域名。
2. 在 Brevo 后台创建 API Key。
3. 在通知管理中选择 `Brevo API`。
4. 填写：

```text
收件邮箱
发件邮箱
发件人名称
邮件标题前缀
Brevo API Key
```

5. 保存通知设置。
6. 点击“发送测试邮件”验证配置。

Brevo Transactional Email API 使用：

```text
POST https://api.brevo.com/v3/smtp/email
Header: api-key: 你的 Brevo API Key
```

相关文档：

- https://developers.brevo.com/reference/quickstart-reference
- https://developers.brevo.com/reference/send-transac-email

### 使用传统 SMTP 发信

1. 在通知管理中选择 `传统 SMTP`。
2. 填写：

```text
收件邮箱
发件邮箱
发件人名称
邮件标题前缀
SMTP 主机
SMTP 端口
SMTP 账号
SMTP 密码 / 授权码
```

3. 如果端口是 `465`，通常需要开启 `使用 SSL/TLS`。
4. 如果端口是 `587`，通常不勾选 SSL/TLS，系统会使用 STARTTLS。
5. 保存后点击“发送测试邮件”。

如果发送失败，失败原因会写入通知收件箱。

## API

```text
GET    /api/wishes
POST   /api/wishes

GET    /api/admin-wishes
PATCH  /api/admin-wishes
DELETE /api/admin-wishes

GET    /api/security-settings
PATCH  /api/security-settings

GET    /api/notification-settings
PATCH  /api/notification-settings
POST   /api/notification-settings

POST   /api/auth/send-code          （发送注册邮箱验证码）
POST   /api/auth/register           （游客注册）
POST   /api/auth/login              （游客登录）
POST   /api/auth/logout             （退出登录）
GET    /api/auth/me                 （当前登录用户）
GET    /api/auth/my-wishes          （我的留言）
POST   /api/auth/forgot-password    （发送重置密码验证码）
POST   /api/auth/reset-password     （用验证码重置密码）

GET    /api/altcha/challenge        （签发 ALTCHA 题目；异常 IP 附带图片码）
POST   /api/altcha/verify           （ALTCHA 服务端校验：普通题目与图片码）

GET    /api/users                   （后台用户管理，需管理员口令）
GET    /api/edit-logs               （后台修改记录，需管理员口令）

GET    /api/backup                  （导出全量 JSON 备份，需管理员口令）
POST   /api/backup                  （导入备份并覆盖现有数据，需管理员口令）
GET    /api/backup-settings         （读取自动邮件备份设置，需管理员口令）
PATCH  /api/backup-settings         （保存自动邮件备份设置，需管理员口令）
POST   /api/backup-settings         （{"action":"send-now"} 立即发送一次备份邮件）
```

后台 API 需要请求头：

```text
Authorization: Bearer 你的 ADMIN_TOKEN
```

## 常见问题

| 现象 | 原因和处理 |
|---|---|
| 打开网站 502 Bad Gateway | nginx 找不到后端。先 `systemctl status wishwall` 看服务是否在跑，再 `journalctl -u wishwall -e` 看报错 |
| 后台接口报 500「后台未配置 ADMIN_TOKEN」 | `.env` 没写 `ADMIN_TOKEN`，或改完没重启服务 |
| `node server.js` 报 `No such built-in module: node:sqlite` | Node 版本太低（< 22.5）。按部署教程第 1 步装 Node 24，不要用发行版自带的老版本 |
| 发留言报 429「今天留言次数已达上限」 | 后台安全设置里开了每日限制，或同一 IP 发太多。属正常功能，不是故障 |
| 访客 IP 显示不对、每日限制对所有人生效 | nginx 配置漏了 `X-Forwarded-For`，所有访客都被当成 127.0.0.1。补上后重载 nginx |
| 后台安全设置或通知管理读取失败 | 多半是数据库文件不可写：确认 `data/` 目录属于运行服务的用户，且磁盘没满 |
| 证书续期失败 | 多半是 80 端口被防火墙拦了，或域名解析已变更。先保证 `http://域名` 能通，再 `sudo certbot renew` |
| 端口 3000 被占用 | 有别的程序在用，或手动运行的 node 没关。`ss -tlnp \| grep 3000` 查是谁，关掉再启服务 |

如果 hCaptcha 验证失败，请确认 Site Key 和 Secret Key 是同一套，并确认验证 API 是 `https://api.hcaptcha.com/siteverify`。

如果 reCAPTCHA 在国内网络加载不出来（recaptcha.net 仍属海外线路，部分网络环境下不可达），建议把验证码服务商切换为 ALTCHA（自托管）：不依赖任何外部服务，国内可直连，且带异常升级图片码。

如果 Brevo 发信失败，请确认发件邮箱或域名已经在 Brevo 中通过验证，并检查 API Key 是否有 Transactional Email 权限。

## 安全说明

- Node 服务只监听 `127.0.0.1`，外网只能经 nginx 访问；数据库文件、`.env`、`server.js` 源码都不会被当成网页文件发出去（服务里已屏蔽 `/data/`、`/lib/` 等源码路径的直接访问）
- `.env` 权限保持 600，不要把 `ADMIN_TOKEN` 提交到 git（`.gitignore` 已忽略）
- 后台登录有失败次数限流；口令建议用 `openssl rand -hex 16` 这样的随机值，不要用弱口令
- 验证码在服务端强制校验（前端展示只是第一步）；ALTCHA 的题目带 HMAC 签名与有效期、通过后单次有效，图片码答案只以哈希形式出现在签名数据中
- 游客密码使用 scrypt 哈希存储，会话令牌只存哈希，原始令牌不落库

## 致谢

项目参考了 [atangccc/Serenity-Grace](https://github.com/atangccc/Serenity-Grace) 的心愿便签插件设计思路，核心代码已获得作者授权使用。
