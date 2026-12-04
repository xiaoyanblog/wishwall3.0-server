# Wish Wall 3.0 服务器自托管版 — 详细部署教程

本版本不需要 Supabase、不需要 Vercel。只需要一台自己的服务器：

- 一个 Node.js 进程同时提供网页和 `/api/*` 接口（`server.js`）
- 所有数据（留言、安全设置、通知设置、日志）存放在服务器本地的一个
  SQLite 数据库文件里（`data/wishwall.db`）
- nginx 做反向代理，对外提供 80/443 访问；Let's Encrypt 提供 HTTPS 证书

```
浏览器 ──HTTPS──> nginx（服务器 443 端口）
                     │ 反向代理
                     ▼
              Node.js 服务（127.0.0.1:3000，只监听本机）
                     │ 读写
                     ▼
              data/wishwall.db（SQLite 数据库文件）
```

---

## 一、准备工作

| 需要的东西 | 说明 |
|---|---|
| 一台服务器 | Debian 12/13 或 Ubuntu 22.04/24.04，1 核 1G 内存就够。本文以 Debian 13 为例 |
| 一个域名 | 把域名的 A 记录解析到服务器公网 IP（例如 `hi.example.com → 1.2.3.4`），解析生效后再继续 |
| 服务器开放端口 | 22（SSH）、80（HTTP）、443（HTTPS）。云厂商控制台的防火墙/安全组里要放行 |
| 登录方式 | 能用 SSH 登录服务器，并且有 sudo 权限 |

下文用 `hi.example.com` 代表你的域名、`/opt/wishwall` 代表安装目录，请按自己的情况替换。

---

## 二、安装运行环境（Node.js、nginx、certbot）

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

---

## 三、下载代码

```bash
# 在 /opt 下克隆仓库
cd /opt
sudo git clone https://github.com/xiaoyanblog/wishwall3.0-server.git wishwall

# 把目录所有权交给当前用户（后面服务就以这个用户运行，不要用 root 跑）
sudo chown -R $USER:$USER /opt/wishwall
cd /opt/wishwall
```

本项目**没有第三方依赖，不需要 `npm install`**，下完代码就能跑。

目录结构：

```
/opt/wishwall/
├── index.html / admin.html / admin-dashboard.html   前台和后台页面
├── script.js / admin.js / admin-dashboard.js        前端逻辑
├── styles.css / admin.css                           样式
├── server.js                                        服务入口（静态文件 + API）
├── api/                                             接口逻辑（原 Vercel 函数，未改业务）
├── lib/localdb.js                                   本地 SQLite 数据层
├── data/                                            数据库目录（首次启动自动创建）
│   └── wishwall.db                                  数据库文件（你的全部数据都在这里）
└── .env                                             配置文件（下一步创建，不进 git）
```

---

## 四、配置环境变量（.env）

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

---

## 五、先手动运行一次，确认没问题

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

---

## 六、做成 systemd 服务（开机自启、崩溃自动重启）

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
> 也是第三步里 `/opt/wishwall` 的所有者）。`node` 的路径如果不是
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

---

## 七、配置 nginx 反向代理

新建站点配置 `/etc/nginx/sites-available/hi.zyw.best`（文件名用你的域名即可）：

```bash
sudo tee /etc/nginx/sites-available/hi.zyw.best > /dev/null <<'EOF'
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
sudo ln -sf /etc/nginx/sites-available/hi.zyw.best /etc/nginx/sites-enabled/
sudo rm -f /etc/nginx/sites-enabled/default   # 删掉默认站点，避免冲突
sudo nginx -t                                  # 检查语法，应显示 successful
sudo systemctl reload nginx
```

这时用浏览器打开 `http://你的域名` 应该已经能看到许愿墙了（还是 HTTP，下一步上 HTTPS）。

---

## 八、申请 HTTPS 证书（Let's Encrypt）

```bash
sudo certbot --nginx -d hi.example.com --non-interactive --agree-tos \
  --register-unsafely-without-email --redirect
```

- `--nginx`：自动把证书写进刚才的 nginx 配置
- `--redirect`：自动把 HTTP 访问跳转到 HTTPS
- 证书有效期 90 天，certbot 安装时自带的定时器会自动续期，不用管。
  想验证续期是否正常，可以跑一次模拟：`sudo certbot renew --dry-run`

完成后打开 `https://你的域名`，能看到许愿墙、浏览器地址栏有小锁，就是成功了。

---

## 九、上线验收清单

逐项确认一遍：

- [ ] `https://你的域名` 能打开前台，发布一条留言能立刻显示
- [ ] `https://你的域名/admin.html` 用 `.env` 里设置的 `ADMIN_TOKEN` 能登录后台
- [ ] 后台能看到留言，能隐藏/编辑/删除
- [ ] 服务器重启后网站能自己恢复（`sudo reboot` 后等一分钟再打开网站；这是验证 systemd 自启）
- [ ] `/opt/wishwall/data/wishwall.db` 文件存在且大小在增长

---

## 十、日常维护

**更新代码**（仓库有新版本时）：

```bash
cd /opt/wishwall
git pull
sudo systemctl restart wishwall
```

更新不会动 `data/wishwall.db` 和 `.env`，数据和口令都保留。

**备份数据**：全部数据就一个文件，复制走就是备份：

```bash
# 停一下服务再复制最稳妥（不停也可以，但可能漏掉刚写入的几条）
sudo systemctl stop wishwall
cp /opt/wishwall/data/wishwall.db ~/wishwall-backup-$(date +%F).db
sudo systemctl start wishwall
```

**修改后台口令**：改 `/opt/wishwall/.env` 里的 `ADMIN_TOKEN`，然后
`sudo systemctl restart wishwall`。

**清空重新开始**：停服务 → 删掉 `data/wishwall.db`（连同 `-wal`、`-shm`
两个同名后缀文件）→ 启服务，会自动生成一个全新的空数据库。**此操作会清空全部留言，先备份。**

---

## 十一、常见问题

| 现象 | 原因和处理 |
|---|---|
| 打开网站 502 Bad Gateway | nginx 找不到后端。先 `systemctl status wishwall` 看服务是否在跑，再 `journalctl -u wishwall -e` 看报错 |
| 后台接口报 500「后台未配置 ADMIN_TOKEN」 | `.env` 没写 `ADMIN_TOKEN`，或改完没重启服务 |
| `node server.js` 报 `No such built-in module: node:sqlite` | Node 版本太低（< 22.5）。按第二步装 Node 24，不要用发行版自带的老版本 |
| 发留言报 429「今天留言次数已达上限」 | 后台安全设置里开了每日限制，或同一 IP 发太多。属正常功能，不是故障 |
| 访客 IP 显示不对、每日限制对所有人生效 | nginx 配置漏了 `X-Forwarded-For`，所有访客都被当成 127.0.0.1。按第七步补上后重载 nginx |
| 证书续期失败 | 多半是 80 端口被防火墙拦了，或域名解析已变更。先保证 `http://域名` 能通，再 `sudo certbot renew` |
| 端口 3000 被占用 | 有别的程序在用，或手动运行的 node 没关。`ss -tlnp \| grep 3000` 查是谁，关掉再启服务 |
| 数据库文件损坏/打不开 | 先停服务，把 `wishwall.db-wal`、`wishwall.db-shm` 删掉再启动试试；还不行就用备份文件还原 |

---

## 十二、安全说明

- Node 服务只监听 `127.0.0.1`，外网只能经 nginx 访问，数据库文件、
  `.env`、`server.js` 源码都不会被当成网页文件发出去（服务里已屏蔽
  `/data/`、`/lib/` 等源码路径的直接访问）
- `.env` 权限保持 600，不要把 `ADMIN_TOKEN` 提交到 git（`.gitignore` 已忽略）
- 后台登录有失败次数限流；口令建议用 `openssl rand -hex 16` 这样的随机值，不要用弱口令
