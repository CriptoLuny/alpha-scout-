#!/usr/bin/env bash
# aSCOUT bot installer/updater - Ubuntu 24.04 (Hetzner CX22). Run as root: bash setup.sh
set -e
RAW="${1:-https://raw.githubusercontent.com/CriptoLuny/alpha-scout-/main/bot}"
APP=/opt/ascout
export PLAYWRIGHT_BROWSERS_PATH=$APP/pw-browsers

echo "== Binance reachability =="
curl -s -o /dev/null -w "fapi HTTP %{http_code}\n" https://fapi.binance.com/fapi/v1/ping

apt-get update -y && apt-get install -y curl ca-certificates
if ! command -v node >/dev/null || [ "$(node -v | cut -c2- | cut -d. -f1)" -lt 20 ]; then
  curl -fsSL https://deb.nodesource.com/setup_22.x | bash -
  apt-get install -y nodejs
fi

id ascout >/dev/null 2>&1 || useradd -r -m -d $APP -s /usr/sbin/nologin ascout
mkdir -p $APP && cd $APP
curl -fsSL "$RAW/ascout-bot.mjs" -o ascout-bot.mjs
curl -fsSL "$RAW/continuity.mjs" -o continuity.mjs   # 🧭 КОНТИНУИТЕТ (bot v1.9)
curl -fsSL "$RAW/dossier.mjs" -o dossier.mjs   # 🔎 ДОСИЕ (2026-12-21)
curl -fsSL "$RAW/guard.mjs" -o guard.mjs   # 🛡 ЧУВАР + 📏 1R (2026-12-24)
curl -fsSL "$RAW/planner.mjs" -o planner.mjs   # 📐 ПЛАНЕР (2026-12-24)
curl -fsSL "$RAW/trader.mjs" -o trader.mjs   # 📝 НАРАЧКИ СО ПОТВРДА (2026-12-24)
curl -fsSL "$RAW/auto.mjs" -o auto.mjs   # 🤖 АВТО НА ХАРТИЈА (2026-12-25)
curl -fsSL "$RAW/idea.mjs" -o idea.mjs   # 💡 ИДЕИ НА ХАРТИЈА (2026-12-30)
curl -fsSL "$RAW/igsync.js"      -o igsync.js        # 🟢 IGN SYNC engine (bot v2.0)
curl -fsSL "$RAW/package.json"   -o package.json

npm install --omit=dev --no-audit --no-fund
npx playwright install --with-deps chromium

if [ ! -f .env ]; then
  read -rp "BOT_TOKEN: " TOK
  printf 'BOT_TOKEN=%s\nCHAT_ID=\nPAGE_URL=https://criptoluny.github.io/alpha-scout-/\nPRE_MIN=7\nDELAY_SEC=15\nCOOLDOWN_MIN=60\n' "$TOK" > .env
fi
if ! grep -q '^GH_TOKEN=' .env; then   # 📒 bot v2.1: signal log -> GitHub (branch botlog), read by Claude's digest
  echo "GitHub token за дневникот (fine-grained, само repo alpha-scout-, Contents: Read and write). Enter = прескокни."
  read -rp "GH_TOKEN: " GHT
  if [ -n "$GHT" ]; then printf 'GH_TOKEN=%s\nGH_REPO=CriptoLuny/alpha-scout-\nGH_BRANCH=botlog\n' "$GHT" >> .env; fi
fi
if ! grep -q '^BINANCE_KEY=' .env; then   # 🛡 guard: READ-ONLY key, locked to this server's IP
  echo "Binance API клуч за чуварот: САМО Enable Reading, заклучен на IP $(curl -s -m 5 https://api.ipify.org || echo 'на овој сервер'). Enter = прескокни."
  read -rp "BINANCE_KEY: " BK
  if [ -n "$BK" ]; then read -rsp "BINANCE_SECRET (не се гледа додека пишуваш): " BS; echo; printf 'BINANCE_KEY=%s\nBINANCE_SECRET=%s\n' "$BK" "$BS" >> .env; fi
fi
if ! grep -q '^TRADE_KEY=' .env; then   # 📝 orders with confirmation: a SECOND key, Reading + Futures, locked to this IP. Starts in test mode.
  echo "Втор Binance клуч за нарачки: Enable Reading + Enable Futures, без повлекување, заклучен на истата IP. Enter = прескокни."
  read -rp "TRADE_KEY: " TKK
  if [ -n "$TKK" ]; then read -rsp "TRADE_SECRET (не се гледа додека пишуваш): " TKS; echo; printf 'TRADE_KEY=%s\nTRADE_SECRET=%s\nTRADE_MODE=test\n' "$TKK" "$TKS" >> .env; fi
fi
chmod 600 .env
chown -R ascout:ascout $APP

cat >/etc/systemd/system/ascout.service <<UNIT
[Unit]
Description=aSCOUT Telegram scanner
After=network-online.target
Wants=network-online.target
[Service]
User=ascout
WorkingDirectory=$APP
Environment=PLAYWRIGHT_BROWSERS_PATH=$APP/pw-browsers
ExecStart=/usr/bin/node $APP/ascout-bot.mjs
Restart=always
RestartSec=10
[Install]
WantedBy=multi-user.target
UNIT

timedatectl set-ntp true || true
systemctl daemon-reload
systemctl enable ascout
systemctl restart ascout
echo "OK. Logs: journalctl -u ascout -f"
