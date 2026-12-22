#!/bin/bash
# Fresh Ubuntu 24.04 server: swap, PostgreSQL 18, Caddy and build tools. Run as root. Safe to repeat.
set -euo pipefail
export DEBIAN_FRONTEND=noninteractive
if [ ! -f /swapfile ]; then
  fallocate -l 4G /swapfile && chmod 600 /swapfile && mkswap /swapfile && swapon /swapfile
  echo '/swapfile none swap sw 0 0' >> /etc/fstab
fi
apt-get update -q
apt-get install -yq curl ca-certificates gnupg git build-essential pkg-config unattended-upgrades debian-keyring debian-archive-keyring apt-transport-https
install -d /usr/share/postgresql-common/pgdg
curl -fsSo /usr/share/postgresql-common/pgdg/apt.postgresql.org.asc https://www.postgresql.org/media/keys/ACCC4CF8.asc
. /etc/os-release
echo "deb [signed-by=/usr/share/postgresql-common/pgdg/apt.postgresql.org.asc] https://apt.postgresql.org/pub/repos/apt $VERSION_CODENAME-pgdg main" > /etc/apt/sources.list.d/pgdg.list
curl -fsSL https://dl.cloudsmith.io/public/caddy/stable/gpg.key | gpg --dearmor --yes -o /usr/share/keyrings/caddy-stable-archive-keyring.gpg
curl -fsSL https://dl.cloudsmith.io/public/caddy/stable/debian.deb.txt > /etc/apt/sources.list.d/caddy-stable.list
chmod a+r /usr/share/keyrings/caddy-stable-archive-keyring.gpg /etc/apt/sources.list.d/caddy-stable.list
apt-get update -q
apt-get install -yq postgresql-18 caddy
id aegis >/dev/null 2>&1 || useradd --system --home /var/lib/aegis --create-home --shell /usr/sbin/nologin aegis
id aegis-build >/dev/null 2>&1 || useradd --system --home /var/lib/aegis-build --create-home --shell /bin/bash aegis-build
echo packages-done
