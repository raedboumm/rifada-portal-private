# Deployment guide (for DevOps)

This guide covers running the supervision portal in production on a bare-metal Linux server (no
containers). The app is a single Next.js 16 server process with a MySQL 8.4 database and a local
folder for uploaded files. It must sit behind a TLS reverse proxy (Caddy is assumed below).

Read this whole page before the first deployment. The section «Before go-live» lists things that are
not finished yet.

## 1. What you deploy

| Part | Notes |
|---|---|
| App | This repository, built on the server with Node.js and run with `npm run start` (Next.js, port 3000) under systemd as an unprivileged user. |
| MySQL 8.4 LTS or 8.0 | Any self-hosted or managed instance. Tested with MySQL 8.4 and with 8.0 (what `apt install mysql-server` gives on Ubuntu 24.04). MariaDB is not tested. |
| File storage | One persistent folder at `STORAGE_DIR`. It holds every uploaded attachment, template and image. **It must be writable by the app's user.** |
| Reverse proxy | Caddy (or similar) terminating TLS and forwarding to `127.0.0.1:3000`. |

Run **one** app process (no cluster mode, no second server). Rate limits and live notifications are
kept in memory, so several processes would each have their own. Move them to a shared store before
you scale out.

## 2. Server prerequisites

- Linux (Ubuntu 24.04 LTS or similar), x86-64 or arm64.
- **Node.js 24.11 or newer** (from nodejs.org or NodeSource; `node -v` to check) with npm.
- **MySQL 8.4 or 8.0** server (`sudo apt install mysql-server` on Ubuntu 24.04 is fine), or network access to one.
- **Caddy** for TLS.
- `git` to fetch the code. The repository is private: give the server a read-only deploy key (or token) for it.

## 3. Database

Create the database with the `utf8mb4` character set (Arabic text needs it) and a dedicated user.
Use a letters-and-digits password (`openssl rand -hex 24`): characters such as `@ / : #` break the URL.

```sql
CREATE DATABASE nps_portal CHARACTER SET utf8mb4 COLLATE utf8mb4_0900_ai_ci;
CREATE USER 'nps_portal'@'localhost' IDENTIFIED BY '<password>';
GRANT ALL PRIVILEGES ON nps_portal.* TO 'nps_portal'@'localhost';
```

The tables set their own case-insensitive collation (`utf8mb4_unicode_ci`, from the migrations); searches
and unique names rely on it, so do not change the tables' collation.

Keep MySQL listening on `127.0.0.1` only (Ubuntu's default; check with `ss -ltnp | grep 3306`). This
guide's tested setup is MySQL on the same server as the app. **If the database must run on another host
or as a managed service, MySQL connections then need TLS: agree the connection settings with the
developers before go-live** (do not use `allowPublicKeyRetrieval` over a network).

Optional hardening: create a second account with these privileges for `prisma migrate deploy` only,
and give the app's account just `SELECT, INSERT, UPDATE, DELETE ON nps_portal.*`; the app runs no schema
changes itself.

## 4. Environment variables

Create the production `.env` in the app folder on the server only, readable by the app user alone
(mode 600; the commands in step 5 create it that way). **Generate every secret fresh for production. Never reuse a value from a developer machine
or from `.env.example`.**

| Variable | Value |
|---|---|
| `DATABASE_URL` | `mysql://nps_portal:<password>@127.0.0.1:3306/nps_portal?allowPublicKeyRetrieval=true`. **Keep `?allowPublicKeyRetrieval=true`:** MySQL 8's default password method needs it for the app's first login after every MySQL restart (without it the app fails with `RSA public key is not available client side`). It is safe on `127.0.0.1` only; see step 3 for a database on another host. |
| `BETTER_AUTH_SECRET` | A long random string: `openssl rand -base64 48` |
| `BETTER_AUTH_URL` | The public URL, **must start with `https://`** (for example `https://portal.example.gov.sa`). Session cookies are marked `Secure` only when this is https. |
| `SEAL_PRIVATE_KEY` | Ed25519 key for electronic seals, written into `.env` by step 5 (first install only; never printed on screen). **Back it up safely.** Losing or replacing it makes every sealed document fail verification. |
| `STORAGE_DIR` | An absolute path, for example `/var/lib/nps-portal/storage` |
| `STAGING_BUDGET_MB` | Optional (default `2048`). Hard ceiling on total bytes held in upload staging — a backstop against disk exhaustion on the `STORAGE_DIR` volume (which also holds the database). Size it against the actual volume. |
| `NODE_ENV` | Not in `.env`: the systemd unit below sets `production`. |
| `TRUSTED_PROXY_HOPS` | `0`. The tested and supported setup is Caddy facing the internet directly. **If a load balancer or CDN must sit in front of Caddy, talk to the developers first:** the login rate limits and the audit log need extra configuration then. |
| `SEED_ADMIN_USERNAME`, `SEED_ADMIN_PASSWORD`, `SEED_ADMIN_NAME` | Only needed once, for the first seed (step 6). Remove them from the server's `.env` afterwards. |

Do **not** set `DEV_USERS_PASSWORD`, `TEST_DATABASE_URL` or `ENABLE_DEV_LOGIN` in production. The app
refuses to start if `ENABLE_DEV_LOGIN` is set while `BETTER_AUTH_URL` is https (it mounts a
passwordless mock sign-in, for local development only).

## 5. Install and build

As the app user (for example `nps-portal`), from a fresh clone of `main`:

```bash
sudo useradd --system --create-home --shell /usr/sbin/nologin nps-portal
sudo install -d -o nps-portal -g nps-portal -m 750 /opt/nps-portal
sudo install -d -o nps-portal -g nps-portal -m 700 /var/lib/nps-portal /var/lib/nps-portal/storage
sudo -u nps-portal git clone <repo-url> /opt/nps-portal/app
cd /opt/nps-portal/app
sudo -u nps-portal install -m 600 /dev/null .env
sudo -u nps-portal nano .env                  # fill in step 4's variables (leave SEAL_PRIVATE_KEY out)
sudo -u nps-portal npm ci                     # also generates the Prisma client
sudo -u nps-portal sh -c 'npm run -s seal:keygen >> .env'   # first install only: adds SEAL_PRIVATE_KEY
sudo -u nps-portal npx prisma migrate deploy  # creates or updates the tables
sudo -u nps-portal npm run build
```

## 6. First start only: reference data and the first super admin

Run the baseline seed **once**, against the production database:

```bash
sudo -u nps-portal npm run db:seed
```

This loads the taxonomy, statuses and attachment types, and creates the first super admin from
`SEED_ADMIN_*`. That account must choose a new password at first login. Then remove `SEED_ADMIN_*`
from the server's `.env`.

**Never run these on the production server:** `db:seed:dev-users`, `db:seed:dev-templates`,
`db:seed:showcase`, `db:seed:rich-demo`, `prisma/seed/demo-data.ts` (demo data; their production guard
only works when `NODE_ENV=production` is set in the shell, which `sudo -u nps-portal` does not do) and
**`db:reset`, which drops the whole database** and has no production guard of its own.
(`db:seed:descriptions` only fills empty programme descriptions and is safe.)

## 7. Run as a service (systemd)

`/etc/systemd/system/nps-portal.service`:

```ini
[Unit]
Description=Supervision portal
After=network.target mysql.service

[Service]
User=nps-portal
WorkingDirectory=/opt/nps-portal/app
Environment=NODE_ENV=production
ExecStart=/usr/bin/node node_modules/next/dist/bin/next start -H 127.0.0.1 -p 3000
Restart=on-failure
UMask=0077
NoNewPrivileges=true
PrivateTmp=true
ProtectHome=true
ProtectSystem=strict
ReadWritePaths=/var/lib/nps-portal/storage -/opt/nps-portal/app/.next/cache
ProtectKernelTunables=true
ProtectKernelModules=true
ProtectControlGroups=true
RestrictAddressFamilies=AF_INET AF_INET6 AF_UNIX
CapabilityBoundingSet=

[Install]
WantedBy=multi-user.target
```

```bash
sudo systemctl daemon-reload && sudo systemctl enable --now nps-portal
journalctl -u nps-portal -f    # logs
```

The running app can write only to `STORAGE_DIR` and Next's cache; its code, `.env` and the rest of the
system are read-only to it. `-H 127.0.0.1` keeps port 3000 off the network; only Caddy reaches it. Check with
`ss -ltnp | grep 3000`: it must show `127.0.0.1:3000`, not `0.0.0.0` or `*`.

## 8. Reverse proxy (Caddy)

Caddy must **replace** any `X-Forwarded-For` header the client sends with the real client address.
Login and upload rate limits and the audit log rely on it. Caddy does this by default as long as
`trusted_proxies` is **not** set. Example `/etc/caddy/Caddyfile`:

```caddy
portal.example.gov.sa {
    encode zstd gzip
    request_body {
        max_size 30MB
    }
    reverse_proxy 127.0.0.1:3000 {
        header_up X-Forwarded-For {remote_host}
        # Server-sent events (live notifications) need streaming.
        flush_interval -1
    }
}
```

**`request_body max_size` must agree with the platform's `uploads.maxFileMb` setting** (admin →
settings; its maximum is 100 MB). The example 30 MB is the real cap: a file within the setting but
above this limit is rejected by Caddy with a generic error instead of the app's Arabic message. Keep
the two in step.

The invitation link carries a single-use token in the path (`/register/<token>`). It is time-limited,
single-use, `no-referrer` and `noindex`, but exclude that path from Caddy's access log, or confirm the
access log's retention and permissions, so the token is not kept in cleartext.

The app sends HSTS, a Content-Security-Policy, `X-Frame-Options`, `nosniff`, `Referrer-Policy`,
`Permissions-Policy` and `Cross-Origin-Opener-Policy` headers. Open only ports 80 and 443 in the
firewall; Caddy obtains the TLS certificate itself once the domain's DNS points to the server.

### Check the deployment

```bash
systemctl is-active mysql caddy nps-portal        # three times «active»
ss -ltnp | grep -E ':3000|:3306'              # 127.0.0.1 only, for both
curl -sI https://portal.example.gov.sa/login | head -1   # HTTP/2 200
# The mock Nafath sign-in must NOT be mounted in production: this returns 404.
curl -s -o /dev/null -w '%{http_code}\n' -X POST https://portal.example.gov.sa/api/auth/nafath-mock/start   # 404
journalctl -u nps-portal --since -10min | grep -iE 'error|⨯'  # nothing
```

Then sign in as the first super admin, choose the new password, and open «المستخدمون».

## 9. Updates

Back up the database first, then:

```bash
cd /opt/nps-portal/app
sudo -u nps-portal git pull
sudo -u nps-portal npm ci
sudo -u nps-portal npx prisma migrate deploy
sudo -u nps-portal npm run build
sudo systemctl restart nps-portal
```

## 10. Backups

Back up all three together, on a schedule, and test a restore:
1. The MySQL database, into a folder only root can read (the dump holds personal data and password
   hashes; encrypt any copy that leaves the server):
   ```bash
   sudo install -d -m 700 /var/backups/nps-portal
   sudo sh -c 'umask 077; mysqldump --single-transaction --routines nps_portal | gzip > /var/backups/nps-portal/db-$(date +%F).sql.gz'
   ```
2. The `STORAGE_DIR` folder (the database only holds keys pointing into it), with the same care.
3. The production `.env`, above all `SEAL_PRIVATE_KEY` and `BETTER_AUTH_SECRET`. Keep it in a
   secrets vault, not next to the database backup.

## 11. Operations

- **Health check:** `GET /` returns 200 when the app is up.
- **Logs:** `journalctl -u nps-portal`.
- **Locked-out user:** a super admin can reset passwords from the admin screens. As a last resort,
  run `sudo -u nps-portal npm run user:reset-password -- <username>` in the app folder. It prints a
  one-time temporary password and ends that user's sessions. Do not run it where the terminal
  output is recorded.

## 12. Before go-live (not finished yet)

Agree these with the project owner. They are known gaps, not deployment mistakes:

1. **No email delivery.** Password-reset and other emails are not sent in production yet
   (`src/server/services/email`). Users who forget their password must ask a super admin. An SMTP
   or provider integration is needed before public launch.
2. **No virus scanning of uploads.** Files are checked for type, size and content signature only
   (`src/server/uploads/scanner.ts` is a placeholder).
3. **National Access (Nafath) sign-in is a mock.** It is switched off in production builds; the
   real integration has not been built.
4. **Content-Security-Policy is enforced**, but it does not contain inline-script injection: Next
   streams its RSC payload and the theme/text-size bootstraps as inline `<script>`, so `script-src`
   allows `'unsafe-inline'`. It does block off-origin script/style/font/frame loads, object/embed,
   `<base>` hijacking, cross-origin form posts and off-origin fetch/img exfiltration. A nonce-based
   `script-src` needs dynamic rendering (it conflicts with `cacheComponents`) and is tracked
   separately. Verify in staging with the browser console open that nothing needed is blocked.
5. **Single process only** (in-memory rate limits and notification signals; see section 1).
6. **Independent security test.** An internal code review was done on 2026-11-29 and its findings
   were fixed. An independent penetration test before go-live is still recommended.

Report security problems privately as described in [SECURITY.md](../SECURITY.md).
