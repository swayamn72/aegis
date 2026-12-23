# Beta server on AWS

One Ubuntu 24.04 ARM server runs Caddy (HTTPS), Aegis and PostgreSQL 18. Everything in AWS is
tagged `Project=aegis-beta`. This is for testing with people you know. Read
[LAUNCH.md](LAUNCH.md) before a public launch.

| Script (in `deploy/`, installed to `/opt/aegis/deploy`) | Use |
|---|---|
| `setup-packages.sh` | Once, on a new server |
| `build.sh [ref]` | Builds a pushed commit into `/opt/aegis/releases` (about 20 minutes the first time) |
| `configure.sh HOST CONTACT` | Once, after the first build. Creates the database, secrets, services and HTTPS |
| `release.sh COMMIT` | Backs up, migrates and switches. Returns to the previous code if the new one doesn't start |
| `autoupdate.sh` | Runs every two minutes and releases new commits on main |
| `install-autoupdate.sh` | Turns that on. `configure.sh` runs it. Safe to repeat |
| `backup.sh` | Runs daily at 02:00 UTC and keeps seven copies in `/var/backups/aegis` |

## Updates

Push to `main`. When the `CI` workflow passes for that commit, the server builds it and runs
`release.sh`. GitHub has no access to the server. Commits that change nothing the server ships,
such as those only in `app/`, are skipped. A failed build is tried three times and a failed release
once. After that the server waits for the next push. A commit marked `[skip ci]` is not released.

- Watch: `journalctl -u aegis-autoupdate -f`. Pause: `systemctl stop aegis-autoupdate.timer` (a
  reboot starts it again, `disable --now` does not).
- By hand: pause it, check `systemctl is-active aegis-autoupdate` says `inactive`, then run
  `build.sh main` and `release.sh` with the commit it prints, both as root.
- To go back, run `release.sh` with an older commit in `/opt/aegis/releases`. The next push,
  even one only in `app/`, releases `main` again. The newest three releases and the running one are kept.
- To try a failed commit again: `rm -f /var/lib/aegis-autoupdate/{handled,wait,builds}`.
- **Anyone who can push to `main` controls this server**, because `release.sh` runs the new program
  as root to migrate. Protect the GitHub accounts and the branch.
- The scripts in `/opt/aegis/deploy` do not update themselves. Copy changed ones there by hand.

## Notes

- Secrets are generated on the server in `/etc/aegis`, readable only by root. They are never printed.
- The admin port accepts one address. Update the security group when yours changes.
- Without a domain, `A-B-C-D.sslip.io` points to the address `A.B.C.D`. For a real domain, point it
  at the server, change the name in `/etc/caddy/Caddyfile`, reload Caddy and rebuild the phone apps
  with the new `AEGIS_API_URL`.
- Backups sit on the same server until copied elsewhere. Copy one before deleting anything.
- To close down: copy a backup, then delete the tagged instance, address, security group and key pair.
