#!/bin/bash
# Release the newest commit on main once its CI run has passed. Run as root by aegis-autoupdate.timer.
# Nothing here updates /opt/aegis/deploy itself. Copy changed deploy scripts there by hand.
set -euo pipefail
repo=swayamn72/aegis
workflow=ci.yml
src=/var/lib/aegis-build/src
releases=/opt/aegis/releases
deploy=/opt/aegis/deploy
state=/var/lib/aegis-autoupdate
# Everything that ends up in, or controls, a server release. app/ is deliberately absent.
inputs=(src web migrations scripts/db-roles.sql Cargo.toml Cargo.lock build.rs .cargo rust-toolchain rust-toolchain.toml deploy)

exec 9>/run/aegis-autoupdate.lock
flock -n 9 || exit 0
install -d -m 700 "$state"

as_build() { sudo -Hu aegis-build env GIT_TERMINAL_PROMPT=0 timeout 120 "$@"; }
running() { basename "$(readlink /opt/aegis/current)"; }
save() { echo "$2" > "$state/$1.new" && mv "$state/$1.new" "$state/$1"; }
load() { cat "$state/$1" 2>/dev/null || true; }
# Leave a commit (or, with "any", GitHub's API) alone for some seconds.
wait_for() { save wait "$1 $(($(date +%s) + $2)) $3"; }

prune() {
  local current dir name kept=0
  current=$(running)
  [[ $current =~ ^[0-9a-f]{12}$ ]] || return 0
  while read -r dir; do
    name=${dir#"$releases"/}
    [[ $name =~ ^[0-9a-f]{12}$ && -d $releases/$name && ! -L $releases/$name ]] || continue
    kept=$((kept + 1))
    if [ "$kept" -gt 3 ] && [ "$name" != "$current" ]; then
      rm -rf -- "${releases:?}/$name"
      echo "removed old release $name"
    fi
  done < <(ls -1td "$releases"/*)
}

sha=$(as_build git ls-remote "https://github.com/$repo.git" refs/heads/main | cut -f1) || sha=
[[ $sha =~ ^[0-9a-f]{40}$ ]] || { echo "Could not read main from GitHub. Trying again later."; exit 0; }
short=${sha:0:12}
current=$(running)
[[ $current =~ ^[0-9a-f]{12}$ ]] || { echo "No running release. Run configure.sh first."; exit 1; }

# "handled" is the last commit released, skipped or given up on. Recording the running one too
# means a manual return to an older release lasts until the next push.
[ "$(load handled)" != "$sha" ] || exit 0
if [ "$current" = "$short" ]; then save handled "$sha"; exit 0; fi

read -r who until polls <<< "$(load wait)" || true
if [ "${who:-}" = "$sha" ] || [ "${who:-}" = any ]; then
  [ "$(date +%s)" -ge "${until:-0}" ] || exit 0
fi
[ "${who:-}" = "$sha" ] || polls=0

as_build git -C $src fetch -q origin && as_build git -C $src cat-file -e "$sha^{commit}" ||
  { echo "Could not fetch $short. Trying again later."; exit 0; }
changed=0
as_build git -C $src diff --quiet --no-ext-diff "$current" "$sha" -- "${inputs[@]}" || changed=$?
if [ "$changed" = 0 ]; then
  save handled "$sha"
  echo "$short changes nothing on the server. Still running $current."
  exit 0
elif [ "$changed" != 1 ]; then
  echo "Could not compare $short with $current. Treating it as changed."
fi

# GitHub allows 60 requests an hour without a login: ask every two minutes, then every 30.
url="https://api.github.com/repos/$repo/actions/workflows/$workflow/runs?head_sha=$sha&branch=main&event=push&per_page=1"
if ! ci=$(curl -fsS --max-time 20 -H 'Accept: application/vnd.github+json' "$url" | python3 -Ic '
import json, sys
run = next((r for r in json.load(sys.stdin)["workflow_runs"] if r["head_sha"] == sys.argv[1]
            and r["head_branch"] == "main" and r["event"] == "push"), None)
print("missing" if run is None else run["conclusion"] if run["status"] == "completed" else "pending")
' "$sha"); then
  wait_for any 1800 0
  echo "Could not read CI for $short. Trying again in 30 minutes."
  exit 0
fi
case $ci in
  success) ;;
  pending|missing)
    polls=$((${polls:-0} + 1))
    if [ "$polls" -le 15 ]; then wait_for "$sha" 100 "$polls"; else wait_for "$sha" 1800 "$polls"; fi
    echo "CI for $short is $ci."
    exit 0 ;;
  *) # Ask again now and then, because a run can be repeated on GitHub.
    wait_for "$sha" 1800 99
    echo "CI for $short ended as $ci. Not releasing it."
    exit 0 ;;
esac

# A build can fail on a download, so it gets three attempts. A release gets one.
read -r who tries <<< "$(load builds)" || true
[ "${who:-}" = "$sha" ] || tries=0
tries=$((tries + 1))
if [ "$tries" -gt 3 ]; then
  save handled "$sha"
  echo "Giving up on $short after three builds."
  exit 1
fi
save builds "$sha $tries"
echo "Building $short (attempt $tries)."
rm -rf -- "${releases:?}/$short.new"
if ! "$deploy/build.sh" "$sha"; then
  wait_for "$sha" 600 0
  echo "Build of $short failed."
  exit 1
fi
save handled "$sha"
result=0
"$deploy/release.sh" "$short" || result=1
[ "$result" = 0 ] || echo "Release of $short failed. It will not be tried again. Running $(running)."
if ! as_build git -C $src diff --quiet --no-ext-diff "$current" "$sha" -- deploy; then
  echo "deploy/ changed. Copy the scripts to $deploy by hand if the server needs them."
fi
prune
exit $result
