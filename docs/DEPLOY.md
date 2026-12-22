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
| `backup.sh` | Runs daily at 02:00 UTC and keeps seven copies in `/var/backups/aegis` |

To update: push, then run `build.sh main` and `release.sh` with the commit it prints, both as root.

- Secrets are generated on the server in `/etc/aegis`, readable only by root. They are never printed.
- The admin port accepts one address. Update the security group when yours changes.
- Without a domain, `A-B-C-D.sslip.io` points to the address `A.B.C.D`. For a real domain, point it
  at the server, change the name in `/etc/caddy/Caddyfile`, reload Caddy and rebuild the phone apps
  with the new `AEGIS_API_URL`.
- Backups sit on the same server until copied elsewhere. Copy one before deleting anything.
- To close down: copy a backup, then delete the tagged instance, address, security group and key pair.
