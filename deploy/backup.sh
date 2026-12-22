#!/bin/bash
# Daily database copy, newest seven kept. Runs as postgres.
set -euo pipefail
dir=/var/backups/aegis
file=$dir/aegis-$(date -u +%Y%m%dT%H%M%SZ).dump
pg_dump --format=custom --file "$file.partial" aegis
pg_restore --list "$file.partial" >/dev/null
mv "$file.partial" "$file"
ls -1 $dir/aegis-*.dump | sort -r | tail -n +8 | xargs -r rm --
