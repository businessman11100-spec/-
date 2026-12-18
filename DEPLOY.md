# 🚀 ALPHA ORGANIZATION — deploy guide (GitHub → Render + Supabase → APK)

One service runs everything: the web app/API, and a separate WhatsApp worker for **every user** who connects.
Cost: free to start (OpenAI is only needed for AI features; users can add their own OpenAI key).

```
User phone / browser ──https──▶ Render (free) ── isolated WhatsApp worker per user
                                      │
                                      ▼
                           Supabase (free Postgres): accounts, settings, plans, payments, users' WhatsApp logins
```

## Who can do what
* **Anyone** can register (e-mail + password, e-mail verified with a 6-digit code) on the **Free** plan and connect their own WhatsApp.
* **Pro / Premium** unlock more modules, AI, groups and custom commands. Prices and limits are set by you in **Admin → Plans**.
* **kingomarix58@gmail.com** is the **owner**: full access, never sees plans or payments, and is the only one who can promote admins or change platform limits.
* Admins can manage users, sessions and payments but never see message content or login credentials.

## What you need (all free to create)
GitHub · Render · Supabase · Gmail (app password for sign-in e-mails) · UptimeRobot (keeps Render awake) · OpenAI key (optional, for AI).

## 1. Put the code on GitHub
> **Already uploaded an older version?** Just overwrite: open your repo → **Add file → Upload files**, drag the new files in (same folder names) → **Commit**. Render redeploys by itself. Files changed in this update are listed in `UPDATE-FILES.txt`.

1. github.com → **New repository** → name `alpha-organization` → **Private** → Create.
2. Unzip `alpha-organization.zip` on your phone/PC. In the repo click **Add file → Upload files** and drag everything **inside** the folder (keep the `.github` folder — if your phone hides it, use a PC or the GitHub app/Codespaces).
3. Never upload a `.env` file or your OpenAI key. Secrets go only in Render's dashboard.

## 2. Supabase database (free)
1. supabase.com → **New project** (any name, strong DB password, nearest region).
2. **SQL Editor → New query** → paste the content of `supabase/schema.sql` → **Run**.
3. **Project Settings → API**: copy the **Project URL** (`https://xxxx.supabase.co`) and the **secret / service_role key**.
   ⚠️ That key is a master key: only put it in Render's environment variables. Never in GitHub, never in the app.
4. That's all: the bot creates/updates rows by itself (`public.kv`). You can look at them in **Table Editor → kv**.
   What is stored: users, coins, XP, subscriptions, payments, settings **and the WhatsApp login** (so redeploys don't need re-pairing).

## 3. Gmail sign-in codes
1. Google Account → **Security** → turn on **2-Step Verification**.
2. Search **App passwords** → create one named `youngceo` → copy the 16 letters.
3. You will use: `SMTP_USER` = that Gmail address, `SMTP_PASS` = the 16-letter app password.
   (Your owner e-mail also receives its login code **on WhatsApp** once the bot is linked, so you are never locked out.)

## 4. Render (hosting)
1. render.com → sign up with GitHub → **New + → Blueprint** → pick your `alpha-organization` repo → **Apply**. (`render.yaml` and the `Dockerfile` do the rest; Docker is needed because the sound system uses ffmpeg.)
2. When asked, fill the environment variables:
   | Key | Value |
   |---|---|
   | `OPENAI_API_KEY` | your OpenAI key |
   | `SMTP_USER` / `SMTP_PASS` | from step 3 |
   | `SUPABASE_URL` / `SUPABASE_SERVICE_KEY` | from step 2 |
   | `PAY_ACCOUNT_NAME` | the name on your OPay account (shown to payers) |
   | `OWNER_EMAIL`, `OWNER_NUMBER`, `PAIRING_NUMBER`, `PAY_*` | already filled (07034777523 → `2347034777523`, OPay 9013045904). Change them in the Render dashboard any time. |
3. Wait for the first deploy (5–10 min). Your URL looks like `https://alpha-organization-xxxx.onrender.com`.
4. **No owner pairing is needed** (`ENABLE_MAIN_BOT=false`). Every user links their own WhatsApp from the app: **Connect → pairing code**. (Set `ENABLE_MAIN_BOT=true` only if you also want the single owner bot; then use a *different* number than any user session — the code appears in Render Logs as `Your Pairing Code`.)
5. **Keep it awake (free tier sleeps after 15 min idle)**: uptimerobot.com → **Add monitor** → HTTP(s) → URL `https://YOUR-URL/health` → every 5 minutes.
   Render's free plan gives ~750 h/month — enough for one always-on service.

## 5. Sign in as the owner (no subscription, ever)
With `ENABLE_MAIN_BOT=false` the owner login code is e-mailed (if Gmail is set up) or printed in the Render **Logs** as `OWNER LOGIN CODE`.
Then: **Create account** with your owner e-mail → code → you are the OWNER. Open **Admin → Plans** to set prices/limits, **Admin → System** to set `MAX_SESSIONS`, maintenance mode and the AI budget.
Users do the same with their own e-mail, then **Connect → pairing code** to link their own WhatsApp.
Open your Render URL (or the APK) → enter **kingomarix58@gmail.com** → the 6-digit code arrives on your WhatsApp (and e-mail) → you get the **OWNER** badge:
no plans, no payment screen, full Dashboard / Settings / Admin tabs. Every other e-mail is a normal user and sees the Subscription tab.
The server decides this from the verified e-mail, so nobody can fake it from the app.

## 6. Build the Android app (APK) with GitHub
1. GitHub repo → **Settings → Secrets and variables → Actions → Variables → New repository variable**
   `API_URL` = `https://alpha-organization-xxxx.onrender.com` (your Render URL, no trailing slash).
2. **Actions** tab → **Build Android APK** → **Run workflow** (≈5–8 min).
3. Open the finished run → **Artifacts → alpha-organization-apk** → download, unzip → `app-debug.apk`.
4. On your phone: open the APK → allow "Install unknown apps" → install. Done: your own working app.
5. Any change in `public/` re-builds the APK automatically.
**Later, for Google Play:** you need a signed *release* build (AAB), your own keystore, an app icon/screenshots and Google's one-time developer fee. Tell me when you are ready and I will add the release workflow.

## 7. Payments (money goes to YOUR OPay)
Default = **bank transfer to your OPay account** (`9013045904`). It is free and the money goes straight to you — the app never touches money.
1. User opens **Subscription** → picks a plan → enters their WhatsApp number + name on the transfer → app shows *OPay 9013045904* and a reference like `YC-3F9A1C`.
2. User transfers the exact amount (reference in the narration) from any bank app.
3. Check your OPay app for the transfer, then approve it in the app (**Admin → Payments → Approve**; with the owner bot enabled you also get a WhatsApp alert and can reply: `$approve YC-3F9A1C` (`$reject YC-3F9A1C` if it didn't arrive; `$payments` lists the pending ones).
4. Approval activates the purchased plan (Pro or Premium) for that user's account instantly, adds a notification in their app, and falls back to Free automatically when it expires.
Change prices, limits and which modules each plan gets in the app: **Admin → Plans** (no redeploy needed).
**Optional automatic payments (Paystack):** create a Paystack business account, set your **OPay** (or any bank) as the *settlement account* in the Paystack dashboard, put the secret key in `PAYSTACK_SECRET_KEY` and set the webhook URL to `https://YOUR-URL/api/webhooks/paystack`. Payments are then approved automatically (signature + amount are checked). Paystack keeps a fee and pays out to the account you registered there — I cannot set that account from code.

## 8. Katabump (or any bot panel) instead of / besides Render
The same zip works on a panel host: upload it, **Node 20**, startup command `npm start`, add the same environment variables, and install `ffmpeg` if the panel allows (without it only the sound-effects feature is affected).
I could not verify Katabump's panel screens, so follow its own "Node.js bot" instructions. A panel with a **persistent disk** keeps the WhatsApp login by itself; then Supabase is a bonus backup.
For the APK the `API_URL` must be a public https address of whichever host runs the bot. Run the bot in only ONE place at a time (two hosts with the same WhatsApp login will fight each other).

## 9. Using it
* Each user's bot uses the prefix they choose in **Settings** (default `$`): `$menu`, `$ask`, `$kick`… Users switch commands and modules on/off in the app; the bot obeys immediately.
* The bot owner (the connected WhatsApp number) can send `$bot off` / `$bot on` from WhatsApp too.
* First-time users get a 7-step setup wizard (account → plan → connect → modules → commands → customise → activate); every step can be skipped.

## 10. Safety checklist
* Keep the repo **Private** (it contains your OPay number and owner e-mail by design — they are shown to payers anyway).
* `SUPABASE_SERVICE_KEY`, `OPENAI_API_KEY`, `SMTP_PASS`, `APP_SECRET`, `PAYSTACK_SECRET_KEY` only in Render → Environment. If one leaks, regenerate it.
* `APP_SECRET` is auto-generated by `render.yaml`; don't change it unless you want everyone logged out.
* Sound files: copy your own audio into `sounds/<category>/` in the repo (Render's disk is wiped on every deploy, git is not).

## 11. Troubleshooting
| Problem | Fix |
|---|---|
| App says "Cannot reach the server" | Free Render is waking up (up to ~1 min). Retry. Check the `API_URL` variable. |
| No sign-in code | Owner: look on WhatsApp / Render logs (`OWNER LOGIN CODE`). Others: check `SMTP_USER`/`SMTP_PASS` (App password, not your normal password). |
| Pairing code never appears | Logs → make sure `PAIRING_NUMBER` is digits only with country code; redeploy. |
| Bot asks to re-pair after deploys | Check `SUPABASE_URL`/`SUPABASE_SERVICE_KEY` and that the SQL in step 2 ran (logs show `[sync] restored … file(s)`). |
| `$sound` says unavailable | Add audio files (see SOUNDS.md); run `$soundcheck`. |
| AI replies "not set up" | `OPENAI_API_KEY` missing/invalid or out of credit. |

## 12. What is NOT included (be aware)
Chess, checkers, tournaments/team games, SQLite/ESM rewrite (Supabase + JSON mirror is used instead), Play-Store release signing, iOS app, automatic bank-transfer detection without a gateway.
Some inherited media downloaders (YouTube/TikTok/etc.) use third-party APIs from the original project and may stop working; the AI, games, economy, moderation, sounds and app do not depend on them.


## 13. First hour as the owner (control centre)
1. Sign in with the owner e-mail → **Settings → Two-step security → Turn on**. Save the recovery codes. Then in Render set `REQUIRE_ADMIN_2FA=true`.
2. **Admin → AI**: pick the provider (OpenAI or Claude), paste its API key (it is stored encrypted and never shown again), press **Load models** and choose a model, enter the token prices from your provider's price page if you want cost estimates, press **Test connection**. Optional: set a fallback provider.
3. **Admin → Plans**: set the price, limits and module access of Starter, Pro, Business and Enterprise (monthly and yearly). Free stays free.
4. **Admin → System**: set `Max live sessions` for your server size, the daily AI budget, and the **online payment provider** (manual transfer is always available).
5. **Admin → Servers**: register your official server (and any backups) so the app and you can see their health.

## 14. Online payments (optional, instead of manual approval)
Do this only after you have a verified account with the provider and have read its **current** documentation.
* **Paystack:** put the secret key in `PAYSTACK_SECRET_KEY`; in the Paystack dashboard set the webhook URL to `https://YOUR-URL/api/webhooks/paystack`.
* **Flutterwave:** put the secret key in `FLW_SECRET_KEY`; in its dashboard set the webhook URL to `https://YOUR-URL/api/webhooks/flutterwave` and a *secret hash*; put the same text in `FLW_WEBHOOK_HASH`.
* Then choose the provider in **Admin → System**. Customers press "Continue to secure checkout"; the server asks the provider whether the payment really succeeded (right amount, ₦) before activating anything.
* Money is paid out by the provider to the bank account **you** register in their dashboard (for example your OPay account). Recurring automatic charges are not built: customers get a reminder and pay again.

## 15. AI Upgrade Centre (owner only)
1. Create a **fine-grained GitHub token** limited to this one repository (Contents: read/write, Pull requests: read/write). Put it in `GITHUB_TOKEN` and the repo name (`owner/name`) in `GITHUB_REPO`.
2. Admin → **Upgrade** → *New upgrade request* → describe what you want in plain words.
3. **Analyse** → choose which files AI may change → mark them **editable** (the file manager shows read-only / editable / protected; secrets and customer data are hidden and can never be unlocked) → **Develop** (AI works on a *copy*) → **Run tests** → read the **review** (every changed line) → **Approve** → **Open a GitHub pull request**.
4. GitHub runs the tests again. The second person reviews the pull request, merges it, and Render deploys. Nothing reaches production without a human merge.
5. Problem later? Admin → Upgrade → **Version history → Roll back** (opens a revert pull request, or restores the changed files if you enabled direct deploy). Customer data is never part of a rollback.
Security notes: the AI only receives the files you selected; its answer is treated as untrusted data and validated; tests run in a restricted process without your keys. Because test runs execute AI-written code, prefer to rely on the GitHub test run for large or risky changes.

## 16. Settings cheat-sheet
| Variable | What it does |
|---|---|
| `REQUIRE_ADMIN_2FA` | `true` = owner/admin tools need two-step sign-in |
| `SYNC_ENCRYPTION_KEY` | key for the encrypted cloud copy (falls back to `APP_SECRET`). **Back it up** — without it the cloud copy cannot be restored |
| `SYNC_ALLOW_PLAINTEXT` | set `false` after your first sync so unencrypted rows are refused |
| `MEMORY_LIMIT_MB` | self-restart limit; `0`/empty = off in platform mode |
| `MAX_HEAP_MB` | Node memory ceiling (default 384; raise on bigger servers) |
| `ALLOW_LOCAL_DEPLOY` | `true` only on a server with a permanent disk |
| `MAX_SESSIONS` | starting value for live WhatsApp sessions (then edit in Admin → System) |


## 17. Automatic welcome messages
* Every new member of every group your bot is in is greeted automatically (bot ON, **Welcome & Goodbye** module on — it is installed by default).
* The card shows the newcomer's mention, group name, member number, bot name and your links, with the newcomer's profile photo (or your own image, or none). Several people joining at once get one message.
* Edit everything in **Settings → Welcome & goodbye** (with a live preview): text, picture, up to 3 links (put `{links}` where they should appear), goodbye on/off.
* In a group, admins can use: `$welcome on|off|auto`, `$welcome set <text>`, `$welcome reset`, `$welcome test`, and the same for `$goodbye`.
* Words you can use in the text: `{name} {group} {count} {bot} {prefix} {links} {time}`.
* The bot must be a normal member of the group; it does not need to be an admin to welcome people.
