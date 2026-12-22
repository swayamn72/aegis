#!/bin/bash
# Back up, migrate and switch to a built release. Run as root: release.sh COMMIT
# A failed start returns to the previous code. Migrations are not undone.
set -euo pipefail
new=/opt/aegis/releases/$1
[ -x "$new/aegis" ] || { echo "No such release: $1"; exit 1; }
old=$(readlink /opt/aegis/current || true)
[ -z "$old" ] || systemctl start aegis-backup.service
(set -a; . /etc/aegis/release.env; cd /; "$new/aegis" migrate)
sudo -u postgres psql -Xq -v grants_only=on -d aegis < "$new/scripts/db-roles.sql"
sudo -u postgres psql -Xq -v ON_ERROR_STOP=1 -d aegis -c 'SET ROLE aegis_owner; GRANT SELECT (version, success, checksum) ON public._sqlx_migrations TO aegis_app, aegis_operator, aegis_retention;'
switch() { ln -sfn "$1" /opt/aegis/current.new && mv -T /opt/aegis/current.new /opt/aegis/current && systemctl restart aegis; }
healthy() { for _ in $(seq 1 20); do sleep 1; curl -fsS -o /dev/null -H 'content-type: application/json' -d '{"action":"games"}' http://127.0.0.1:4173/api/market 2>/dev/null && return 0; done; return 1; }
systemctl enable aegis >/dev/null 2>&1
switch "$new"
if ! healthy; then
  echo "New release did not start."; journalctl -u aegis -n 20 --no-pager
  [ -z "$old" ] || { switch "$old"; echo "Returned to $(basename "$old")."; }
  exit 1
fi
echo "running $1"
