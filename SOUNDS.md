# 🔊 Sound system (soundboard)

Local-first soundboard. Source of truth: `sounds/` (audio) + `data/sounds.json` (registry). No runtime downloads.
Commands use the `$` prefix; every existing `.` command is untouched.

## Install
No new npm packages. Requires system **ffmpeg + ffprobe** (already needed by the bot's sticker/video commands):
`sudo apt install ffmpeg` (or your panel's equivalent). Without ffprobe the system still runs but only does header checks.

## Where sounds go
```
sounds/{funny,meme,hype,reaction,gaming,emotional,miscellaneous}/<name>.<mp3|ogg|opus|wav|m4a>
```
Easiest: reply to an audio in WhatsApp with `$addsound <name> [category]`.
Or copy files into the folders and restart / run `$soundcheck` — new files are auto-registered (name = file name).
Use only audio you created or have permission to use. None is bundled.

## Commands
| Everyone | |
|---|---|
| `$sound <name>` / `$sfx <name>` | play (aliases + spaces/case ignored) |
| `$soundlist [page\|category]` , `$soundsearch <word>` , `$randomsound [category]` | browse |
| `$sound on` / `$sound off` | admins: enable/disable in *this group only* |

| Owner / sudo only | |
|---|---|
| `$addsound <name> [category]` | reply to an audio/voice note/audio document |
| `$setsound <name>` | reply to new audio → replaces that sound's audio (old one goes to `sounds/_trash`) |
| `$editsound <name>` | details; `… rename <new>` · `… category <cat>` · `… alias add a, b` · `… alias remove a` |
| `$delsound <name>` | removes the entry; file moved to `sounds/_trash` (recoverable) |
| `$soundcheck` · `$soundcheck detailed [page]` | fresh full scan / list of missing+invalid (paths sent to your DM when used in a group) |
| `$soundstats` | top sounds + total plays (successful deliveries only) |
| `$resetsounds` → `$resetsounds confirm` | zero usage counters + full rescan (never deletes sounds) |
| `$importsound <name> <https-url> [category]` | disabled until you list trusted hosts in `importAllowedHosts` |

## Startup validation
On every start: load DB → register new files in `sounds/` → check exists/readable/supported/decodes → set `healthy | missing | invalid`.
Missing entries are **never** deleted; restore the file and the next scan marks it healthy. Failures are logged and never block startup.
Unchanged healthy files are skipped on later boots (size+mtime cache), so restarts stay fast.

## Config (`data/soundConfig.json`, optional)
`cooldownSeconds`, `maxPerMinute`, `maxFileBytes`, `maxDurationSec`, `listPageSize`, `showCard`, `categories`, `importAllowedHosts`, …
Group admins and the owner bypass the cooldown.

## Tests
`npm run test:sounds` (18 tests; needs ffmpeg).
