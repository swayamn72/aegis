#!/bin/bash
# First-time setup after build.sh: database, secrets, services and HTTPS.
# Run as root: configure.sh HOSTNAME PUSH_CONTACT
# Secrets are generated here, stay in /etc/aegis (root only) and are never printed.
set -euo pipefail
host=$1 contact=$2
umask 077
install -d -m 700 /etc/aegis
db=aegis
if [ ! -f /etc/aegis/db.env ]; then
  for name in APP RELEASE CLI PURGE; do echo "${name}_PASSWORD=$(openssl rand -hex 32)"; done > /etc/aegis/db.env.new
  mv /etc/aegis/db.env.new /etc/aegis/db.env
fi
. /etc/aegis/db.env
url() { echo "postgres://$1:$2@127.0.0.1:5432/$db?sslmode=disable${3:+&options=-crole%3D$3}"; }
release=$(ls -td /opt/aegis/releases/*/ | grep -v '\.new/$' | head -1); release=${release%/}
if [ "$(sudo -u postgres psql -XtAc "SELECT count(*) FROM pg_database WHERE datname='$db'")" = 0 ]; then
  sudo -u postgres createdb "$db"
fi
if [ "$(sudo -u postgres psql -XtAc "SELECT count(*) FROM pg_roles WHERE rolname='aegis_app'")" = 0 ]; then
  export AEGIS_APP_PASSWORD=$APP_PASSWORD
  sudo --preserve-env=AEGIS_APP_PASSWORD -u postgres psql -Xq -d "$db" < "$release/scripts/db-roles.sql"
  sudo -u postgres psql -Xq -v ON_ERROR_STOP=1 -d "$db" <<SQL
CREATE ROLE aegis_release LOGIN PASSWORD '$RELEASE_PASSWORD' IN ROLE aegis_owner;
CREATE ROLE aegis_cli LOGIN PASSWORD '$CLI_PASSWORD' IN ROLE aegis_operator;
CREATE ROLE aegis_purge LOGIN PASSWORD '$PURGE_PASSWORD' IN ROLE aegis_retention;
GRANT CONNECT ON DATABASE $db TO aegis_release, aegis_cli, aegis_purge;
SQL
fi
echo "DATABASE_URL='$(url aegis_release "$RELEASE_PASSWORD" aegis_owner)'" > /etc/aegis/release.env
printf 'DATABASE_URL="%s"\nAEGIS_AUTO_MIGRATE=0\nAEGIS_DB_POOL=1\n' "$(url aegis_cli "$CLI_PASSWORD" aegis_operator)" > /etc/aegis/cli.env
printf 'DATABASE_URL="%s"\nAEGIS_AUTO_MIGRATE=0\nAEGIS_DB_POOL=1\n' "$(url aegis_purge "$PURGE_PASSWORD" aegis_retention)" > /etc/aegis/purge.env

install -d -o aegis -g aegis -m 700 /var/lib/aegis/.aegis
ln -sfn /opt/aegis/current/web /var/lib/aegis/web
[ -f /etc/aegis/push.pem ] || "$release/aegis" push-key /etc/aegis/push.pem >/dev/null
if [ ! -f /etc/aegis/app.env ]; then
  cat > /etc/aegis/app.env <<ENV
DATABASE_URL=$(url aegis_app "$APP_PASSWORD")
AEGIS_AUTO_MIGRATE=0
AEGIS_PORT=4173
AEGIS_TRUST_PROXY=1
AEGIS_DB_POOL=4
AEGIS_DAILY_CALLS=0
AEGIS_TICKET_SECRET=$(openssl rand -hex 32)
AEGIS_REGISTER_PER_HOUR=30
AEGIS_LOGIN_PER_15_MIN=30
AEGIS_PUSH=on
AEGIS_PUSH_VAPID_FILE=/run/credentials/aegis.service/push.pem
AEGIS_PUSH_CONTACT=mailto:$contact
ENV
fi
umask 022
cat > /etc/systemd/system/aegis.service <<'UNIT'
[Unit]
Description=Aegis
After=network-online.target postgresql.service
Wants=network-online.target
[Service]
User=aegis
WorkingDirectory=/var/lib/aegis
EnvironmentFile=/etc/aegis/app.env
LoadCredential=push.pem:/etc/aegis/push.pem
ExecStart=/opt/aegis/current/aegis
Restart=always
RestartSec=2
NoNewPrivileges=yes
ProtectSystem=strict
ReadWritePaths=/var/lib/aegis/.aegis
ProtectHome=yes
PrivateTmp=yes
PrivateDevices=yes
CapabilityBoundingSet=
MemoryMax=900M
[Install]
WantedBy=multi-user.target
UNIT
cat > /etc/systemd/system/aegis-purge.service <<'UNIT'
[Service]
Type=oneshot
User=aegis
WorkingDirectory=/var/lib/aegis
EnvironmentFile=/etc/aegis/purge.env
ExecStart=/opt/aegis/current/aegis purge
UNIT
cat > /etc/systemd/system/aegis-backup.service <<'UNIT'
[Service]
Type=oneshot
User=postgres
UMask=0077
ExecStart=/opt/aegis/deploy/backup.sh
UNIT
for t in "purge 03:20" "backup 02:00"; do set -- $t
  printf '[Timer]\nOnCalendar=*-*-* %s:00 UTC\nPersistent=true\n[Install]\nWantedBy=timers.target\n' "$2" > "/etc/systemd/system/aegis-$1.timer"
done
install -d -o postgres -g postgres -m 700 /var/backups/aegis
cat > /etc/caddy/Caddyfile <<CADDY
$host {
	encode zstd gzip
	header Strict-Transport-Security "max-age=31536000"
	header X-Robots-Tag "noindex, nofollow"
	reverse_proxy 127.0.0.1:4173
}
CADDY
systemctl daemon-reload
/opt/aegis/deploy/release.sh "$(basename "$release")"
systemctl enable --now aegis-purge.timer aegis-backup.timer
systemctl reload-or-restart caddy
/opt/aegis/deploy/install-autoupdate.sh
echo configured
