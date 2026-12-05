#!/usr/bin/env bash
# Wish Wall 一键安装向导（Docker 版）
#
# 用法：
# git clone https://github.com/xiaoyanblog/wishwall3.0-server.git
# cd wishwall3.0-server && bash install.sh
# 或者直接：
# bash <(curl -fsSL https://raw.githubusercontent.com/xiaoyanblog/wishwall3.0-server/main/install.sh)
#
# 非交互模式（可选）：DOMAIN=hi.example.com ADMIN_TOKEN=yourpass HTTP_PORT=80 HTTPS_PORT=443 bash install.sh
set -euo pipefail

REPO_URL="https://github.com/xiaoyanblog/wishwall3.0-server.git"
APP_DIR="wishwall3.0-server"

say() { printf '\n\033[1;36m%s\033[0m\n' "$*";}
info() { printf '%s\n' "$*";}
warn() { printf '\033[1;33m%s\033[0m\n' "$*";}
die() { printf '\033[1;31m错误：%s\033[0m\n' "$*" >&2; exit 1;}

ask() {
# ask <var> <prompt> <default>
local var="$1" prompt="$2" default="${3:-}" value=""
if [ -n "${!var:-}" ]; then
return 0
fi
if [ -n "$default" ];  then
read -r -p "$prompt（默认 $default）: " value || true
value="${value:-$default}"
else
read -r -p "$prompt: " value || true
fi
printf -v "$var" '%s' "$value"
}

ask_secret() {
# ask_secret <var> <prompt> (empty answer allowed)
local var="$1" prompt="$2" value=""
if [ -n "${!var:-}" ]; then
return 0
fi
read -r -s -p "$prompt（可留空）: " value || true
echo
printf -v "$var" '%s' "$value"
}

# ---------------------------------------------------------------- 源码
if [ ! -f docker-compose.yml ]; then
say "没有在当前目录找到项目文件，先下载源码…"
command -v git >/dev/null 2>&1 || die "需要先安装 git"
if [ ! -d "$APP_DIR" ]; then
git clone --depth 1 "$REPO_URL" "$APP_DIR"
fi
cd "$APP_DIR"
fi

# ---------------------------------------------------------------- 第一步
say "检查 Docker 环境"
if ! command -v docker >/dev/null 2>&1; then
warn "未检测到 Docker，正在自动安装（需要 sudo）…"
curl -fsSL https://get.docker.com | sudo sh
sudo usermod -aG docker "$USER" || true
warn "Docker 已安装。如果后续命令提示权限不足，请重新登录服务器后再运行本脚本。"
fi
if docker compose version >/dev/null 2>&1; then
DC="docker compose"
elif command -v docker-compose >/dev/null 2>&1; then
DC="docker-compose"
else
die "未找到 docker compose，请先安装 Docker Compose v2"
fi
info "Docker 就绪：$(docker --version)"

# ---------------------------------------------------------------- 第二步
say "域名与 HTTPS 证书"
info "如果有域名，请先把域名的 A 记录解析到这台服务器，然后在下面填域名，"
info "Caddy 会在启动后自动申请并续期 Let's Encrypt 证书，你不需要做任何事。"
info "没有域名也可以留空，用服务器 IP 直接访问（HTTP，无证书）。"
DOMAIN="${DOMAIN:-}"
ask DOMAIN "你的域名（留空 = 用 IP 访问）" ""
if [ -n "$DOMAIN" ];  then
cat > Caddyfile <<EOF
$DOMAIN {
reverse_proxy app:3000
}
EOF
info "已生成 Caddyfile（域名模式，自动 HTTPS）。"
else
cat > Caddyfile <<'EOF'
:80 {
reverse_proxy app:3000
}
EOF
info "已生成 Caddyfile（IP 模式，HTTP）。"
fi

# ---------------------------------------------------------------- 第三步
say "后台密码"
info "后台密码用于登录管理后台。现在可以直接设置；留空的话，装好后打开"
info "网页安装向导（/setup.html）再设置也可以，二选一即可。"
ADMIN_TOKEN="${ADMIN_TOKEN:-}"
ask_secret ADMIN_TOKEN "请设置后台密码"
if [ -n "$ADMIN_TOKEN" ];  then
[ ${#ADMIN_TOKEN} -ge 6 ] || die "后台密码至少 6 位"
info "后台密码已设置（保存在.env 里，请勿外传）。"
else
info "已留空：装好后请第一时间打开安装向导设置密码。"
fi

# ---------------------------------------------------------------- 第四步
say "端口"
HTTP_PORT="${HTTP_PORT:-}"
HTTPS_PORT="${HTTPS_PORT:-}"
ask HTTP_PORT "HTTP 端口" "80"
ask HTTPS_PORT "HTTPS 端口" "443"

cat >.env <<EOF
DOMAIN=$DOMAIN
ADMIN_TOKEN=$ADMIN_TOKEN
HTTP_PORT=$HTTP_PORT
HTTPS_PORT=$HTTPS_PORT
EOF
chmod 600 .env
info "配置已写入.env。"

# ---------------------------------------------------------------- 第五步
say "构建并启动"
if $DC pull app caddy >/dev/null 2>&1; then
  $DC up -d
else
  warn "prebuilt image download failed, building locally instead"
  $DC up -d --build
fi

info "等待服务启动…"
BASE=""
if [ -n "$DOMAIN" ];  then
BASE="https://$DOMAIN"
else
BASE="http://localhost:$HTTP_PORT"
fi
for i in $(seq 1 30); do
if curl -fsS -o /dev/null "http://127.0.0.1:$HTTP_PORT/" 2>/dev/null; then
break
fi
sleep 2
done

say "安装完成！"
if [ -n "$DOMAIN" ];  then
info "便签墙： https://$DOMAIN"
info "管理后台：https://$DOMAIN/admin.html"
if [ -z "$ADMIN_TOKEN" ];  then
info "安装向导：https://$DOMAIN/setup.html（先去这里设置后台密码）"
fi
else
info "便签墙： http://<服务器IP>:$HTTP_PORT"
info "管理后台：http://<服务器IP>:$HTTP_PORT/admin.html"
if [ -z "$ADMIN_TOKEN" ];  then
info "安装向导：http://<服务器IP>:$HTTP_PORT/setup.html（先去这里设置后台密码）"
fi
fi
info ""
info "常用命令（在项目目录里执行）："
info " 查看日志：$DC logs -f"
info " 重启服务：$DC restart"
info " 更新版本：git pull && $DC pull && $DC up -d"
info " 停止服务：$DC down（数据保留在 Docker 卷里，不会丢）"
