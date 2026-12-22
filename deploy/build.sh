#!/bin/bash
# Build one commit and place it in /opt/aegis/releases. Run as root: build.sh [git ref]
set -euo pipefail
ref=${1:-main}
sudo -iu aegis-build bash -s -- "$ref" <<'BUILD'
set -euo pipefail
command -v ~/.cargo/bin/cargo >/dev/null || curl -fsSL https://sh.rustup.rs | sh -s -- -y --profile minimal
[ -d src/.git ] || git clone -q https://github.com/swayamn72/aegis.git src
cd src && git fetch -q origin && git checkout -q --detach "$(git rev-parse --verify -q "origin/$1" || git rev-parse --verify "$1")"
~/.cargo/bin/cargo build --release --locked
BUILD
src=/var/lib/aegis-build/src
sha=$(sudo -u aegis-build git -C $src rev-parse --short=12 HEAD)
to=/opt/aegis/releases/$sha
if [ ! -d "$to" ]; then
  install -d "$to.new/scripts"
  install -m 755 $src/target/release/aegis "$to.new/aegis"
  cp -r $src/web "$to.new/web"
  cp $src/scripts/db-roles.sql "$to.new/scripts/"
  chown -R root:root "$to.new" && chmod -R go-w "$to.new"
  mv "$to.new" "$to"
fi
echo "built $sha"
