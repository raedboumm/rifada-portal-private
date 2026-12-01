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
CREATE DATABASE rifada CHARACTER SET utf8mb4 COLLATE utf8mb4_0900_ai_ci;
CREATE USER 'rifada'@'localhost' IDENTIFIED BY '<password>';
GRANT ALL PRIVILEGES ON rifada.* TO 'rifada'@'localhost';
```

Searches rely on the default case-insensitive collation (`utf8mb4_0900_ai_ci`); do not change it.
Keep MySQL on `127.0.0.1` or a private network.

## 4. Environment variables

Create the production `.env` in the app folder on the server only (`chmod 600`, owned by the app
user). **Generate every secret fresh for production. Never reuse a value from a developer machine
or from `.env.example`.**

| Variable | Value |
|---|---|
| `DATABASE_URL` | `mysql://rifada:<password>@127.0.0.1:3306/rifada?allowPublicKeyRetrieval=true`. **Keep `?allowPublicKeyRetrieval=true`:** MySQL 8's default password method needs it for the app's first login after every MySQL restart (without it the app fails with `RSA public key is not available client side`). It is safe on `127.0.0.1`; for a database on another host, keep it on a private network. |
| `BETTER_AUTH_SECRET` | A long random string: `openssl rand -base64 48` |
| `BETTER_AUTH_URL` | The public URL, **must start with `https://`** (for example `https://portal.example.gov.sa`). Session cookies are marked `Secure` only when this is https. |
| `SEAL_PRIVATE_KEY` | Ed25519 key for electronic seals: after `npm ci` (step 5), run `sudo -u rifada npm run -s seal:keygen` and paste the key it prints into `.env`. **Back it up safely.** Losing or replacing it makes every sealed document fail verification. |
| `STORAGE_DIR` | An absolute path, for example `/var/lib/rifada/storage` |
| `NODE_ENV` | `production` (set in the systemd unit below) |
| `TRUSTED_PROXY_HOPS` | `0` with one Caddy in front. Add 1 for each extra proxy or load balancer in front of Caddy. |
| `SEED_ADMIN_USERNAME`, `SEED_ADMIN_PASSWORD`, `SEED_ADMIN_NAME` | Only needed once, for the first seed (step 6). Remove them from the server's `.env` afterwards. |

Do **not** set `DEV_USERS_PASSWORD` or `TEST_DATABASE_URL` in production.

## 5. Install and build

As the app user (for example `rifada`), from a fresh clone of `main`:

```bash
sudo useradd --system --create-home --shell /usr/sbin/nologin rifada
sudo mkdir -p /opt/rifada /var/lib/rifada/storage && sudo chown rifada:rifada /opt/rifada /var/lib/rifada/storage
sudo -u rifada git clone <repo-url> /opt/rifada/app
cd /opt/rifada/app
# write .env here (step 4)
sudo -u rifada npm ci                     # also generates the Prisma client
sudo -u rifada npm run -s seal:keygen     # paste the key into .env as SEAL_PRIVATE_KEY (first install only)
sudo -u rifada npx prisma migrate deploy  # creates or updates the tables
sudo -u rifada npm run build
```

## 6. First start only: reference data and the first super admin

Run the baseline seed **once**, against the production database:

```bash
sudo -u rifada npm run db:seed
```

This loads the taxonomy, statuses and attachment types, and creates the first super admin from
`SEED_ADMIN_*`. That account must choose a new password at first login. Then remove `SEED_ADMIN_*`
from the server's `.env`.

**Never run these against production:** `db:seed:dev-users`, `db:seed:dev-templates`,
`db:seed:showcase`, `db:seed:rich-demo` (demo data; each refuses `NODE_ENV=production`) and
**`db:reset`, which drops the whole database** and has no production guard of its own.
(`db:seed:descriptions` only fills empty programme descriptions and is safe.)

## 7. Run as a service (systemd)

`/etc/systemd/system/rifada.service`:

```ini
[Unit]
Description=Supervision portal
After=network.target mysql.service

[Service]
User=rifada
WorkingDirectory=/opt/rifada/app
Environment=NODE_ENV=production
ExecStart=/usr/bin/npm run start -- -H 127.0.0.1 -p 3000
Restart=on-failure
NoNewPrivileges=true
ProtectSystem=full
ReadWritePaths=/var/lib/rifada/storage

[Install]
WantedBy=multi-user.target
```

```bash
sudo systemctl daemon-reload && sudo systemctl enable --now rifada
journalctl -u rifada -f    # logs
```

`-H 127.0.0.1` keeps port 3000 off the network; only Caddy reaches it. Check with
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

The app already sends HSTS, `X-Frame-Options`, `nosniff` and `Referrer-Policy` headers. Open only
ports 80 and 443 in the firewall; Caddy obtains the TLS certificate itself once the domain's DNS points
to the server.

### Check the deployment

```bash
systemctl is-active mysql caddy rifada        # three times «active»
ss -ltnp | grep 3000                          # 127.0.0.1:3000 only
curl -sI https://portal.example.gov.sa/login | head -1   # HTTP/2 200
journalctl -u rifada --since -10min | grep -iE 'error|⨯'  # nothing
```

Then sign in as the first super admin, choose the new password, and open «المستخدمون».

## 9. Updates

Back up the database first, then:

```bash
cd /opt/rifada/app
sudo -u rifada git pull
sudo -u rifada npm ci
sudo -u rifada npx prisma migrate deploy
sudo -u rifada npm run build
sudo systemctl restart rifada
```

## 10. Backups

Back up all three together, on a schedule, and test a restore:
1. The MySQL database (`mysqldump --single-transaction --routines rifada`).
2. The `STORAGE_DIR` folder (the database only holds keys pointing into it).
3. The production `.env`, above all `SEAL_PRIVATE_KEY` and `BETTER_AUTH_SECRET`. Keep it in a
   secrets vault, not next to the database backup.

## 11. Operations

- **Health check:** `GET /` returns 200 when the app is up.
- **Logs:** `journalctl -u rifada`.
- **Locked-out user:** a super admin can reset passwords from the admin screens. As a last resort,
  run `sudo -u rifada npm run user:reset-password -- <username>` in the app folder. It prints a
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
4. **Content-Security-Policy is report-only.** It is sent as `Content-Security-Policy-Report-Only`
   and should be enforced once a nonce or hash policy has been tested.
5. **Single process only** (in-memory rate limits and notification signals; see section 1).
6. **Independent security test.** An internal code review was done on 2026-11-29 and its findings
   were fixed. An independent penetration test before go-live is still recommended.

Report security problems privately as described in [SECURITY.md](../SECURITY.md).
