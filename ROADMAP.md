# Roadmap — what is real today

Status words: **Built & tested** = automated tests pass in a simulated environment. **Built, not live-tested** = needs your real accounts/keys the first time. **Not built** = still to do.

## Phase 1 — Make it safe
| Item | Status |
|---|---|
| Memory watchdog no longer restarts the whole server in platform mode (`MEMORY_LIMIT_MB`) | Built & tested (logic) |
| Cloud copy of data and WhatsApp logins is encrypted (AES-256-GCM), tamper and wrong-key rejected | Built & tested |
| Local disk copy of WhatsApp logins is still plain files inside the server | **Not built** (hosting disk is the boundary) |
| Two-step sign-in (authenticator app + recovery codes), required-for-admins switch | Built & tested |
| Sign out everywhere / token revocation, password change revokes old tokens | Built & tested |
| Atomic AI settings changes (a rejected change leaves nothing half-applied) | Built & tested |

## Phase 2 — Foundation
| Item | Status |
|---|---|
| CI: tests run on every pull request (`.github/workflows/ci.yml`) | Built (runs on GitHub) |
| Two-person workflow, CODEOWNERS, PR template (`TEAM.md`) | Built (you switch on branch rules in GitHub) |
| Real database with migrations (replace JSON files) | **Not built** — decision D1 pending (Supabase stays optional sync) |
| Merge old billing store into the platform store | **Not built** |
| Trim unused legacy commands / confirm licence of the inherited bot code | **Not built** |

## Phase 3 — Billing
| Item | Status |
|---|---|
| Five plans Free / Starter / Pro / Business / Enterprise, monthly + yearly, owner-editable prices, limits and module access | Built & tested |
| Upgrade, scheduled downgrade, cancel, resume, renewal reminders, expiry → Free | Built & tested |
| Payment history, customer billing page, admin payments + revenue | Built & tested |
| Paystack and Flutterwave: start payment, server-side verification, verified webhooks, amount/currency checks | Built & tested with simulated providers; **check against each provider's current docs before going live** |
| Automatic recurring charges (card on file) | **Not built** — customers pay again each period (reminders sent) |
| Refunds, invoices/receipts | **Not built** |

## Phase 4 — AI providers
| Item | Status |
|---|---|
| OpenAI and Claude adapters, owner picks provider/model, fallback, models list, encrypted keys, test button | Built & tested (simulated) |
| Usage and cost tracking (you enter token prices; none are assumed) | Built & tested |
| More providers | Add one adapter entry in `modules/aiProviders.js` |

## Phase 5 — Owner control centre
| Item | Status |
|---|---|
| Overview, customers, sessions, plans, payments, revenue, AI providers, server registry + health checks, deployment info, audit log, maintenance mode | Built & tested |
| App reads the server list (`/api/v2/app-config`) | Built; the Android app still uses the address baked in at build time |
| Automatic failover between servers | **Deliberately not built** (needs a data-sync design first) |
| Multiple bots / team members per customer (workspaces) | **Not built** |

## Phase 6 — AI Upgrade Centre
| Item | Status |
|---|---|
| Request → analysis → plan → file selection → development on a copy → tests → review (diffs) → owner approval → deploy → rollback | Built & tested with a simulated AI |
| File manager: browse, preview, upload (into the review area), download, compare, read-only / editable / protected | Built & tested |
| Safe deployment through GitHub pull requests; optional direct apply on a server with a permanent disk | Built & tested (GitHub simulated) |
| Secrets, customer data and sessions are never visible to AI or the file manager | Built & tested |
| Tests of AI-written code run on this server in a restricted subprocess | **Residual risk:** AI-written code runs during tests. The pull request also runs the full tests on GitHub; for stronger isolation rely on that and skip local tests |

## Customer experience
| Item | Status |
|---|---|
| Automatic styled welcome card for newcomers (photo, mention, member number, links, batching), per-group on/off/auto, goodbye, live preview editor, `$welcome test` | Built & tested (simulated WhatsApp) |
| The same card for the single owner bot (`ENABLE_MAIN_BOT=true`) | **Not built** (it keeps its original welcome command) |

## Later
Split web/API and WhatsApp workers into two services · monitoring and alerts · Play Store release signing · legal review · remote app configuration used by the APK itself.
