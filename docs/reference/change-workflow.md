# Change Workflow

> **Applies to:** RM520N-GL (SDX65) · verified 2026-10
> **RG501Q-EU (SDX55):** unverified — see [`platform-matrix.md`](./platform-matrix.md)

How a change here is checked before it is called done. The tiers, the plan stop and who checks
finished work come from the repository root's `AGENTS.md` and the runbooks it names; the areas that
raise a task to large are under "Risky here" in this edition's `AGENTS.md`.

### Checking a page without a CGI

On the CGI-less dev server, feed a page device data with a `window.fetch` shim injected at runtime, then click Retry. Never add the shim to a layout.

## Validation

**Run the real thing.** No test harnesses — write a test only if the owner asks.

- **Backend / shell** — send the file up with the `qm-device` `push` tool and run it with `exec`;
  prove which device answered. Never look for SSH credentials.
  A run from a scratch copy still appends to the real `/tmp/qmanager.log` unless `QLOG_FILE` points elsewhere,
  so set it, or don't read new log lines as proof the live service ran.
- **CGI** — through lighttpd (the `qm-device` `cgi` tool) or `sudo -n -u www-data` run with `exec`,
  never a root shell with `_SKIP_AUTH=1`.
  To authenticate such a run, write a 64-character lowercase hex file holding the current epoch to
  `/tmp/qmanager_sessions/` (the store `cgi_auth.sh` reads; a session lasts one hour), and delete it afterwards.
- **Portability** — run on both devices and diff.
- **Frontend** — load the route in a browser on the launch entry (never port 3000); read the page,
  console and network tab.
- **Disruptive actions** (reboot, `AT+CFUN=1,1`, service restart, live config write) need the owner's
  yes first.

**Deterministic gates** — all of them, never a weaker proxy:

| Surface | Gates |
|---|---|
| Backend | `bash .claude/check-crlf.sh <files>`, on-device `sh -n` / `bash -n` |
| Frontend | `bunx tsc --noEmit`, `bun run lint`, `bun run i18n:check`, `bun run build` (read its CSS warnings; it exits 0 on them), `bun run icons:check` when an icon changed |

A green gate proves nothing about rendering — the page load is still required.

Traps that make a gate lie:

- `react-hooks` lint is compiler-backed and bails out per component. It stops at the first violation, so one `eslint-disable` hides every later finding in that component. Fix the first one for real.
- Deleting an `app/` route strands `.next/types/validator.ts`, and `tsc` then fails on a file that is gone. Run `rm -rf .next && bunx next typegen` before the gates.
- A fresh worktree has no `next-env.d.ts`, so `tsc` reports missing SVG modules in files you did not touch. Run `bun install` and `bunx next typegen` first.
- A NUL byte in a source file makes git treat it as binary, with no text diff (`git diff --numstat` shows `-  -`), and `grep` prints only "Binary file matches", so a review by diff or grep skips it.

**Check of finished work** — for a change with logic content, one check against the request and its
"Done when", by whoever the tier's runbook names. Give the checker the request verbatim, the diff, the
acceptance criteria and the proof step, not the builder's narrative.

**Close-out** — `git status --short` over the whole tree; when the device was touched, md5 of the
deployed copy, `HEAD` and the working copy (a mismatch means a write landed mid-flight), and remove
your `/tmp` staging from the device; `git add -f` anything under `.claude/`.
The owner's own tarball run is authoritative.
