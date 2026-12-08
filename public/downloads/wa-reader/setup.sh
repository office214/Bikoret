#!/bin/bash
# התקנת "קורא וואטסאפ" על שרת אובונטו (Oracle Always Free). מריצים: curl -fsSL <כתובת>/setup.sh | sudo bash
set -e
SRC="https://bikoret-gray.vercel.app/downloads/wa-reader"
DIR=/opt/wa-reader
echo "== Node 20"
if ! node -v 2>/dev/null | grep -q '^v2[0-9]'; then
  curl -fsSL https://deb.nodesource.com/setup_20.x | bash - >/dev/null
  apt-get install -y nodejs >/dev/null
fi
# זיכרון: במכונה הקטנה (1GB) מוסיפים swap
if [ ! -f /swapfile ]; then fallocate -l 1G /swapfile && chmod 600 /swapfile && mkswap /swapfile >/dev/null && swapon /swapfile && echo '/swapfile none swap sw 0 0' >> /etc/fstab; fi
echo "== הקוד"
id -u wareader >/dev/null 2>&1 || useradd -r -m -d $DIR -s /usr/sbin/nologin wareader
mkdir -p $DIR && cd $DIR
curl -fsSL "$SRC/wa-reader.mjs" -o wa-reader.mjs
[ -f package.json ] || echo '{"name":"wa-reader","private":true,"type":"module"}' > package.json
npm install --silent --no-audit --no-fund baileys@6.7.24 pino@9 >/dev/null
# וואטסאפ דוחה חיבור שמציג את עצמו כ-WEB; כמו במזכירות — מציג את עצמו כמחשב
sed -i 's/platform: proto.ClientPayload.UserAgent.Platform.WEB,/platform: proto.ClientPayload.UserAgent.Platform.MACOS,/' node_modules/baileys/lib/Utils/validate-connection.js
chown -R wareader:wareader $DIR && chmod 700 $DIR
echo "== הכתובת מ\"ביקורת\" (ניהול ← הודעות SMS ← העתק כתובת) — הדבק ולחץ Enter:"
if [ ! -s /etc/wa-reader.env ]; then
  read -r URL < /dev/tty
  umask 077; echo "BIKORET_INBOUND_URL=$URL" > /etc/wa-reader.env
fi
cat > /etc/systemd/system/wa-reader.service <<UNIT
[Unit]
Description=WhatsApp read-only reader for Bikoret
After=network-online.target
Wants=network-online.target
[Service]
User=wareader
WorkingDirectory=$DIR
EnvironmentFile=/etc/wa-reader.env
ExecStart=/usr/bin/node $DIR/wa-reader.mjs
Restart=on-failure
RestartSec=30
RestartPreventExitStatus=3
MemoryMax=600M
[Install]
WantedBy=multi-user.target
UNIT
systemctl daemon-reload
if [ ! -f $DIR/auth/creds.json ] || ! grep -q '"registered":true' $DIR/auth/creds.json; then
  echo "== קישור למספר של המזכירות — כתוב את המספר (05...) ולחץ Enter:"
  read -r PHONE < /dev/tty
  sudo -u wareader node $DIR/wa-reader.mjs pair "$PHONE" || true
fi
systemctl enable --now wa-reader
sleep 5; systemctl --no-pager status wa-reader | head -5
echo "== מוכן. יומן: sudo journalctl -u wa-reader -f"
