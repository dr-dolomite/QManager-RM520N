# sdxlemur-linux edition

Rules for agents working in this edition, on top of the repository root's `AGENTS.md`. How
work is sized, planned, delegated and committed is in the root file and the runbooks it
names; this file holds only what is true of this edition.

**Find the subsystem doc first.** Before editing `scripts/`, `components/`, `hooks/`, `app/`,
`lib/`, `types/` or `public/locales/`, open the router `docs/reference/README.md` and read
only the doc for the subsystem you touch: it holds the invariants the code does not show.
Before any save, apply, toggle, delete or install handler or a `toast.*` call, read
`docs/reference/toast-confirmation.md`. A new feature with non-obvious invariants gets its
own `docs/reference/<feature>.md` and one router row.

## Risky here

These raise a task to large at intake, because a mistake can leave a modem unreachable or
out of step with its installer:

- the installer, systemd units, sudoers, the `/usrdata` layout, rootfs remount, iptables,
  OTA and the AT path (`qcmd`, `qmanager_atd`, lock files);
- anything that can reboot the modem or cut the connection;
- any change that crosses layers (backend, hook, component).

Rules that hold on every task here:

- **Look at the live device first.** For a bug fix or a large change, read the device's
  state before settling on a cause, because past root causes often differed from the
  first theory.
- **Disruptive actions need the owner's OK:** a reboot, `AT+CFUN=1,1`, a factory reset, a
  service restart or any other live-state write on a device. Say what you want to run and
  why, then wait for a yes. Deploying a script and running it read-only is routine.
- **Plans for large changes cover rollback,** since a bad install can strand the device.
- **Install, update and uninstall stay in lockstep:** `install_rm520n.sh`, the OTA update
  path and `uninstall_rm520n.sh` (file copy, config seed, unit + wants-symlink, `/tmp` and
  reload-flag cleanup). A change one of them misses leaves upgraded or removed devices
  broken. Every installer and OTA step is safe to run twice, since a failed update is
  simply run again.
- **Verify on the device,** then run the gates in `docs/reference/change-workflow.md`.
  Don't build test harnesses for this edition: the owner's own tarball run is the authority.
- **After two failed fix rounds, stop and ask the owner** rather than try a third theory.
- **Docs move with behaviour:** update the reference doc and its router row; a user-visible
  change also gets a line in `RELEASE_NOTES.md`, written by `docs/reference/release-notes.md`.
- **Redesign, polish and repolish requests** start with the `qm-redesign-review` skill
  (`.claude/skills/qm-redesign-review/SKILL.md`; providers without skills read it).
- **VPN (NetBird) and Low Power Mode were removed.** Don't reference or re-create their
  code unless the owner asks to re-port one.

## Design

For UI or product work, read the canon `../../docs/product/PRODUCT.md` and
`../../docs/product/DESIGN.md` (binding, shared by every port), then
`docs/reference/design-rules.md`, which maps it onto this edition. `components/dashboard/**`
and `components/cellular/radio/**` are the reference implementations when a rule is
ambiguous. The canon's **Port Status** notes describe another codebase.

## Modem platform

The reference target is the Quectel RM520N-GL, which runs **vanilla Linux internally**
(SDXLEMUR, ARMv7l), not OpenWRT on a host. The app (static Next.js export plus CGI shell
backend) runs **on the modem**, so a reboot also kills in-flight requests: defer reboots by
dialog and persistent banner, never `AT+CFUN=1,1` mid-request. Per-device facts, RG501Q-EU
included, are in `docs/reference/platform-matrix.md`; treat a claim not listed there as
RM520N-GL-only.

- **systemd:** units in `/lib/systemd/system/`, enabled by wants-symlink, not
  `systemctl enable`. Config lives in `/usrdata/` and `/etc/qmanager/`; lighttpd (Entware,
  at `/opt`) serves CGI as `www-data`; iptables apply directly on `rmnet+`. `/bin/bash`
  sits beside BusyBox, and scripts that use Bash do so on purpose.
- **Rootfs** is UBIFS and boots `ro` (proof: `/proc/cmdline`). Remount `rw` once, `sync`,
  and never restore `ro` (`docs/BACKEND.md` §2.1).
- **AT commands** go through `qcmd`, which fails by exit status and stderr; QManager never
  sees URCs (`docs/reference/at-command-transport.md`).
- **No battery RTC:** every boot starts in 1970 and armed `OnCalendar` timers misfire twice
  when the clock steps. A new timer passes the guard in `schedule_timer.sh` or uses
  `OnBootSec=` (`docs/reference/scheduled-timers.md`).
- Deeper internals: `docs/rm520n-gl-architecture.md`, `docs/reference/qmanager-independence.md`.
  `simpleadmin-source/` is the original admin panel, kept for reference only.

### Live devices

Two bench units answer through `qm-device`: `device: rm520n` (RM520N-GL, BusyBox 1.31.1,
the reference target) and `device: rg501q` (RG501Q-EU, SDX55, BusyBox 1.29.3, community
tier); `docs/reference/modem-bridge.md` has the details. The devices, not the docs, are the
source of truth for platform facts.

- **Compare both devices.** Every cross-device defect so far (`wget`, `timeout`,
  `mountpoint`) came from running a command on both and diffing, not from reading code.
- **Prove which device answered** with `cat /etc/quectel-project-version`, because a
  wrong-device capture fails silently. Never print the serial.
- **Check reachability first;** either unit may be offline.
- **Verify backend changes by running them:** copy the script up, run it, read the real
  output. Typical read-only probes: `systemctl status` / `journalctl -u <unit> -n 50`,
  `/tmp/qmanager_*.json`, `/etc/qmanager/` and `/usrdata/` config, `curl -sS
  http://127.0.0.1/cgi-bin/quecmanager/...` (runs as `www-data`), `qcmd 'AT+...'` queries,
  `pgrep -fa qmanager`.
