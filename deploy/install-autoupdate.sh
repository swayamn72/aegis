#!/bin/bash
# Turn on automatic releases from main. Run as root after configure.sh. Safe to repeat.
set -euo pipefail
[ -x /opt/aegis/deploy/autoupdate.sh ] || { echo "Copy autoupdate.sh to /opt/aegis/deploy first."; exit 1; }
[ -x /opt/aegis/current/aegis ] || { echo "Run configure.sh first."; exit 1; }
cat > /etc/systemd/system/aegis-autoupdate.service <<'UNIT'
[Unit]
Description=Release the newest Aegis commit that passed CI
After=network-online.target
Wants=network-online.target
[Service]
Type=oneshot
ExecStart=/opt/aegis/deploy/autoupdate.sh
TimeoutStartSec=2h
Nice=10
CPUWeight=20
OOMScoreAdjust=500
UNIT
printf '[Timer]\nOnBootSec=2min\nOnUnitInactiveSec=2min\nAccuracySec=10s\n[Install]\nWantedBy=timers.target\n' > /etc/systemd/system/aegis-autoupdate.timer
systemctl daemon-reload
systemctl enable --now aegis-autoupdate.timer
echo autoupdate-on
