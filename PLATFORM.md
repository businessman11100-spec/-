# ALPHA ORGANIZATION — how it works

## Architecture
```
Browser / Android app ──https──▶ server/ (HTTP + API, no framework)
                                   ├─ modules/platform.js        accounts, passwords (scrypt), plans, entitlements, notifications, audit
                                   ├─ modules/sessionManager.js  ONE isolated WhatsApp worker per user (Baileys), unique pairing attempts, capacity cap
                                   ├─ modules/tenantRuntime.js   each user's bot: own data folder, gate = bot ON/OFF → module → command → plan
                                   └─ modules/youngCeo.js        the command engine (AI, games, economy, moderation, sounds…) used per user
Per-user files:  tenants/<id>/session (WhatsApp login)   tenants/<id>/data (economy, XP, group settings)
Platform data:   data/platform.json   → mirrored to Supabase (modules/remoteSync.js)
```
* Every API route takes the user from the signed token; ids sent by the browser are ignored (tested).
* Plans (Free/Pro/Premium), prices, limits and module access are editable by admins; checks run on the server for every message and API call.
* Expired subscriptions fall back to Free automatically; accounts, sessions and settings are kept.
* Payments: OPay bank transfer + admin approval (or optional Paystack with verified webhooks). Nothing is activated by the browser alone.

## What is real vs. what needs your setup
| Item | Status |
|---|---|
| Accounts, e-mail codes, passwords, reset, roles, suspension, audit log | Built, tested |
| Per-user WhatsApp sessions, pairing codes/QR, rate limits, expiry, reconnect, capacity cap, restart recovery | Built; tested with a simulated WhatsApp. **The real Baileys connection code could not be run here** — first live connection is your test |
| Per-user commands/modules/settings/plan enforcement | Built, tested with two accounts |
| Orange mobile-first web app, setup wizard, admin console | Built; **not rendered in a real browser here** (JS is syntax-checked and every API call it makes is checked against the server) |
| Supabase sync of users, tenants and sessions | Built, tested against a simulated Supabase; run `supabase/schema.sql` first |
| E-mail sending (Gmail app password), Paystack | Built; need your credentials; untested live |
| APK build | GitHub workflow included; untested here |

## Honest limits
* **Database:** JSON documents mirrored to Supabase (Postgres key-value table), not relational tables or SQLite. Ownership is enforced in code. Fine for hundreds of users; a full relational migration would be a separate project.
* **Capacity:** each live session needs memory (roughly 60–120 MB each — measure it in Admin → System). Free Render (512 MB) ≈ 2–3 sessions. Set `MAX_SESSIONS` to what your server can really hold. The app shows "platform at capacity" instead of failing.
* **Modules with no per-user backend** (stickers, media downloaders, some legacy commands) are not offered to users. They still exist in the single owner bot (`ENABLE_MAIN_BOT=true`).
* **WhatsApp rules:** this uses an unofficial connection. Numbers can be banned, especially with spam. Users are told not to abuse; the platform has no bulk-messaging feature.
* **Never use the same WhatsApp number** both for the owner bot (`ENABLE_MAIN_BOT=true`) and as a user session at the same time.


## Security model (summary)
* Customers: separate session folder and data folder per customer; the server takes the customer from the signed token, never from the request.
* Sign-in: scrypt passwords, e-mail codes, optional authenticator-app two-step sign-in (required for admins with `REQUIRE_ADMIN_2FA`), tokens revoked by "sign out everywhere" or a password change.
* Secrets: customers' own AI keys and AI-provider keys are encrypted at rest; the cloud copy of all data and WhatsApp logins is encrypted with a key that is not in the database.
* Payments: activation only after the provider confirms amount and currency to the server (or an administrator approves a bank transfer).
* Upgrade Centre: owner-only; AI sees only selected editable files; secrets, data and sessions are always hidden; results are validated; a human approves and merges; rollback restores files only.
* Known gaps: see `ROADMAP.md` (local disk copy of WhatsApp logins is not encrypted; JSON storage; legacy inherited code; unofficial WhatsApp connection).
