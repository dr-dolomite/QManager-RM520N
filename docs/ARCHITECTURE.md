# QManager Architecture

This document describes the overall system architecture, data-flow patterns, and key design decisions in QManager. It is the high-level map; deeper per-subsystem detail lives in [`reference/`](reference/) and [`rm520n-gl-architecture.md`](rm520n-gl-architecture.md), which this doc cross-links rather than duplicates.

> ℹ️ NOTE: QManager runs **on the Quectel RM520N-GL modem itself** — there is no external OpenWRT host. The project began life as an OpenWRT-hosted panel for the RM551E (procd/UCI/uhttpd); that lineage is history only. Everything below describes the RM520N-GL as it runs today. See [Legacy Heritage](#legacy-heritage) for the one paragraph of history worth keeping.

---

## System Overview

QManager is a two-tier application, but both tiers live on the modem:

1. **Frontend** — A statically-exported Next.js app (React 19) served by the modem's own web server, **lighttpd** (installed via Entware). It runs entirely in the browser.
2. **Backend** — Shell scripts running on the modem's internal **vanilla Linux** (SDXLEMUR SoC, ARMv7l, kernel 5.4.210): CGI endpoints for API requests, long-running daemons for data collection, and **systemd** units for process management. CGI runs as the unprivileged `www-data:dialout` user; daemons run as root.

```
┌──────────────────────────────────────────────────────────┐
│                      Browser (Client)                     │
│  ┌─────────────────────────────────────────────────────┐ │
│  │            Next.js Static App (React 19)            │ │
│  │  ┌─────────┐ ┌──────────┐ ┌──────────┐ ┌────────┐ │ │
│  │  │Dashboard│ │ Cellular │ │ Network  │ │Monitor │ │ │
│  │  │ Cards   │ │ Settings │ │ Settings │ │& Alerts│ │ │
│  │  └────┬────┘ └────┬─────┘ └────┬─────┘ └───┬────┘ │ │
│  │       └──────┬─────┴────────────┴───────────┘      │ │
│  │              │  authFetch() — session cookie sent   │ │
│  └──────────────┼──────────────────────────────────────┘ │
└─────────────────┼────────────────────────────────────────┘
                  │ HTTP GET/POST
                  ▼
┌──────────────────────────────────────────────────────────┐
│        RM520N-GL Modem (Vanilla Linux · systemd)          │
│  ┌──────────────────────────────────────────────────────┐│
│  │ lighttpd → /usrdata/qmanager/www/cgi-bin/quecmanager/ ││
│  │  ┌──────────────────────────────────────────────┐    ││
│  │  │ cgi_base.sh (auth + headers + JSON helpers)  │    ││
│  │  │ platform.sh (systemctl/sudo/pid_alive)       │    ││
│  │  └──────────────────────────────────────────────┘    ││
│  │       │ reads cache        │ runs AT + QMI reads     ││
│  │       ▼                    ▼                          ││
│  │  /tmp/qmanager_      qcmd → qmanager_atd (broker)     ││
│  │  status.json         │  AT lane  → /dev/smd11 (flock) ││
│  │       ▲              │  QMI lane → QRTR (read-only)   ││
│  │       │ writes every ~4s (measured cycle 3.7–4.0s)    ││
│  │  ┌──────────────────────────────────────────────┐    ││
│  │  │  qmanager_poller (main data collector)       │    ││
│  │  │  + qmanager_ping  + qmanager_watchcat        │    ││
│  │  │  (systemd services, run as root)             │    ││
│  │  └──────────────────────────────────────────────┘    ││
│  └──────────────────────────────────────────────────────┘│
└──────────────────────────────────────────────────────────┘
```

The rootfs is UBIFS and read-only on stock boot; the installer remounts it read-write only where it must. All persistent app state lives on the writable `/usrdata/` volume and under `/etc/qmanager/`.

---

## Data Flow

### Polling Architecture (Backend)

The poller daemon (`qmanager_poller`, at `/usr/bin/qmanager_poller`) is the single owner of the modem's AT channel for routine reads. Its design rule is **"Sip, Don't Gulp"**: acquire the AT lock, run one command, release, sleep, repeat — leaving gaps so the terminal, watchdog, and CGI writes can reach the modem too.

It runs a tiered loop and writes everything into one cache file. Each cycle body is followed by a `POLL_INTERVAL=2s` sleep, so the measured period is ~3.7–4.0 s, not 2 s:

| Tier | Cadence | Data Collected | Source |
|------|---------|----------------|--------|
| **Tier 1 (Hot)** | every cycle (~4s) | Serving cell (RSRP/RSRQ/SINR/RSSI), carrier aggregation, traffic/data-usage counters, CPU/mem/uptime, modem crash watcher, system health | `AT+QENG="servingcell"`, `AT+QCAINFO`, `/proc/net/dev`, sysfs; QMI overlay fills LTE RSRP/RSRQ/RSSI when the cycle has no fresh `+QENG` reply |
| **Tier 1.5 (Signal)** | every 5 cycles (~20s) | Per-antenna signal, signal-history NDJSON, ping-history NDJSON, watchcat state | `AT+QRSRP;+QRSRQ;+QSINR` |
| **Tier 2 (Warm)** | every 15 cycles (~60s) | Temperature, carrier/COPS, SIM slot & status, APN + WAN IPs, timing advance, MIMO layers, CFUN | `AT+QTEMP;+COPS?;+QUIMSLOT?;+CPIN?`, `AT+CGCONTRDP`, `AT+QNWCFG=...` |
| **Boot (once)** | at startup | Firmware, model, IMEI, IMSI, ICCID, phone number, capabilities, supported bands, IP-passthrough config, active-profile auto-apply | `AT+CVERSION;+CGMM;+CGSN;+CIMI;+QCCID;+CNUM;+QGETCAPABILITY`, `AT+QNWPREFCFG="policy_band"` |

Key mechanics verified from the poller source:

- **Compound AT reads.** Many tiers batch several queries into one `qcmd` call (e.g. `AT+QTEMP;+COPS?;+QUIMSLOT?;+CNUM;+CPIN?`) to hold the AT lock once instead of five times. Fragile queries (`+CPIN?`, mode-specific MIMO reads) are ordered last or gated by `network_type` so one `ERROR` cannot kill the whole chain.
- **Single atomic cache write.** Each cycle ends in `write_cache`, which builds `/tmp/qmanager_status.json` with `jq` into a `.tmp` file and `mv`s it into place — readers never see a half-written file.
- **`system_health` is precomputed.** Tier 1 runs `update_system_health()`, a no-AT, sysfs-only collector (modem subsystem state, crash counters, load, CPU freq, `/usrdata` storage) that fills the top-level `system_health` block. The `/system/modem-subsys.sh` CGI is a thin reader over that block — no live computation at request time.
- **Data-usage counter.** Tier 1 also runs `update_data_used()`, which accumulates kernel RX/TX bytes from `/proc/net/dev` (`rmnet_ipa0`) into a persistent, reboot-surviving JSON at `/usrdata/qmanager/data_used.json`. Counter orientation (which raw field is download vs upload) is resolved once at startup from the SoC branch name. Full detail: [`reference/data-usage-counter.md`](reference/data-usage-counter.md).
- **Activity tiers.** The table above is the `active` tier, which holds while a browser has fetched `fetch_data.sh` or `overview.sh` within 20 s (those CGIs rewrite `/tmp/qmanager_ui_active`). With no browser the poller drops to `idle` (no heartbeat for 20 s+) and, after 300 s without one, to `deep`. Idle runs the serving-cell, CA and per-antenna reads every 15 s and Tier 2 every 60 s; Deep runs the serving-cell read every 60 s and Tier 2 every 300 s. Local work still runs every cycle. The tier is published as `.device.poller_tier`. Full detail: [`reference/adaptive-polling.md`](reference/adaptive-polling.md).
- **QMI overlay.** Read-only QMI reads (NAS, DMS, UIM, WDS, DSD over QRTR) do not go through the AT lane. The broker answers them on its own lane, and the poller merges the sidecar `/var/run/qmanager/qmi.json` into the cache via `qmi_merge.sh`. Every write, the active-cycle serving cell, all NR reads and the eUICC APDU path still use AT. SMS goes over QMI WMS, not AT.
- **On-demand refresh flags.** Touching `/tmp/qmanager_tier2_refresh` (e.g. from a SIM-slot-change CGI) pulls the warm refresh into the next cycle instead of waiting up to ~30s.

### Frontend Polling

The frontend never touches the modem. Each polling hook fetches a CGI endpoint that simply reads a cache file the poller already wrote:

```
useModemStatus()    ── GET /at_cmd/fetch_data.sh           ── reads /tmp/qmanager_status.json
  (one shared timer per tab: the shortest interval any caller asks for,
   5s by default, never longer than 10s; stopped while the tab is hidden)

useSignalHistory()  ── GET /at_cmd/fetch_signal_history.sh ── reads signal-history NDJSON
  (every 10s)

useLatencyHistory() ── GET /at_cmd/fetch_ping_history.sh   ── reads ping-history NDJSON
  (every 30s)

useRecentActivities() ─ GET /at_cmd/fetch_events.sh        ── reads events NDJSON
```

All requests go through `authFetch()` (`lib/auth-fetch.ts`), which auto-sends the session cookie and, on a `401`, clears the client login flag and redirects to `/login`. Hooks also do **staleness detection**: `useModemStatus` marks data stale if the cache's `timestamp` is older than 10s, so a wedged poller is visible in the UI instead of silently showing frozen numbers.

### Write Operations

User configuration changes follow a synchronous request/response pattern:

```
User Action → React Component → authFetch() POST → CGI Script
                                                      │
                                              ┌───────┴───────┐
                                              │ Parse POST    │
                                              │ qcmd AT+...   │  (flock-serialized
                                              │ Return JSON   │   against the poller)
                                              └───────────────┘
```

Long or multi-step operations are asynchronous — a start endpoint spawns a background worker, and the frontend polls a status endpoint:

```
POST /profiles/apply.sh    → spawns qmanager_profile_apply (double-fork, background)
                              ↓
Frontend polls GET /profiles/apply_status.sh
                              ↓
Worker writes progress → /tmp/qmanager_profile_state.json
```

The same start/poll shape is used for cell scans (`/at_cmd/cell_scan_*`), neighbour scans, and speedtests. Because a full cell scan (`AT+QSCAN=3,1`) can hold the AT mutex for 30–180s, the `qmanager_atd` broker raises the root-only flag `/run/qmanager_at/long_running` once it holds the lock for `AT+QSCAN` (the worker itself never writes it), so `qmanager_poller` drops into a ping-only, no-AT mode (`system_state="scan_in_progress"`) and `qmanager_watchcat` parks in `LOCKED` until the sweep finishes. The neighbour worker deliberately does not raise it: `AT+QENG="neighbourcell"` holds the mutex for ~2s, which is shorter than the poller's own cadence. Full contract: [reference/cell-scanner.md](reference/cell-scanner.md).

### CGI Endpoint Namespaces

CGI scripts are grouped by subsystem under `/usrdata/qmanager/www/cgi-bin/quecmanager/`. The frontend addresses them by the same relative path (e.g. `/cgi-bin/quecmanager/at_cmd/fetch_data.sh`).

| Namespace | Responsibility |
|-----------|----------------|
| `at_cmd/` | Cache readers (`fetch_data`, `fetch_*_history`, `fetch_events`), raw AT (`send_command`), scan & speedtest start/status |
| `auth/` | Login, logout, setup check, password + SSH-password change |
| `public/` | Pre-login read-only overview (`overview`, `units`, `hostname`); these set `_SKIP_AUTH=1` |
| `cellular/` | Serving-cell/SIM settings, band & network-mode control |
| `bands/` · `frequency/` · `tower/` | Band locking, frequency locking, tower (PCI) locking + failover |
| `profiles/` · `scenarios/` | SIM profiles and Connection Scenarios (CRUD + async apply) |
| `network/` | TTL/HL, MTU, custom DNS, IP passthrough, ethernet link speed |
| `monitoring/` | Ping profile, quality thresholds, email/SMS/Discord alerts |
| `settings/` · `system/` · `device/` | System settings, OTA update, health, web console, modem-subsystem status |
| `vpn/` | Tailscale status and control (`tailscale.sh`) |

Every script sources `cgi_base.sh` first (which enforces auth, sets `PATH` to include Entware's `/opt/bin`, and loads `platform.sh`). See [`API-REFERENCE.md`](API-REFERENCE.md) for per-endpoint request/response schemas.

---

## Authentication

QManager uses cookie-based session auth, implemented in `cgi_auth.sh` and enforced automatically by `cgi_base.sh`.

| Cookie | Type | Purpose |
|--------|------|---------|
| `qm_session` | HttpOnly, SameSite=Strict | Session token (validated server-side) |
| `qm_logged_in` | JS-readable, SameSite=Strict | Client-side login indicator |

### Flow

1. **First-time setup**: with no password file present, `require_auth` returns `401 setup_required`; the UI routes the user to create a password, which needs the one-time setup code from `qmanager_setup_code` (the installer's `/setup/#code=…` link carries it). Setup state is "`/etc/qmanager/auth.json` does not exist"; an empty file counts as set up.
2. **Login**: `POST /auth/login.sh` verifies the password (salted SHA-256, timing-safe compare) → creates a session file under `/tmp/qmanager_sessions/<token>` → sets both cookies (1-hour `Max-Age`).
3. **Authenticated requests**: the browser auto-sends `qm_session`; `cgi_base.sh` calls `require_auth`, which validates the token against its session file and checks it hasn't expired.
4. **401 handling**: `authFetch()` catches `401` → clears `qm_logged_in` → redirects to `/login`.
5. **Session model**: one file per session (the file's contents are the creation epoch), so there is no shared-file race. Expired files are pruned lazily on the next login.

`cgi_base.sh` enforces auth on **every** CGI by default. The handful of endpoints that must run pre-login (`auth/check.sh`, `auth/login.sh`) set `_SKIP_AUTH=1` before sourcing the base library. Login is rate-limited via `/tmp/qmanager_auth_attempts.json`: 5 failed attempts within a 5-minute window start a progressive lockout (30 s → 120 s → 300 s → 900 s, capped at the last step).

> ⚠️ WARNING: Validate CGI endpoints as `www-data`, not root. Testing with a root shell and `_SKIP_AUTH=1` masks the file-permission and PATH bugs that only appear under lighttpd's stripped-down CGI environment.

---

## State Management Patterns

### Frontend Hook Categories

| Pattern | Examples | Behavior |
|---------|----------|----------|
| **Polling Hooks** | `useModemStatus`, `useSignalHistory`, `useLatencyHistory`, `useRecentActivities` | Auto-fetch at interval, staleness detection, manual refresh |
| **One-Shot Hooks** | `useCellularSettings`, `useApnSettings` (`use-apn-settings`), `useMbnSettings` | Fetch on mount, local cache, explicit `saveSettings()` |
| **Form Hooks** | `useAuth`, `useAutoLogout` | Cookie check, submit actions, rate-limit handling |
| **Async Process Hooks** | `useProfileApply`, `useCellScanner`, `useSpeedtest`, `useNeighbourScanner` | Start operation → poll status → completion/error |

All ~70 hooks live in `hooks/` and talk to the CGI layer exclusively through `authFetch()`. See [`FRONTEND.md`](FRONTEND.md) for the full hook/component catalogue.

### Backend State Files

Runtime state is coordinated through files. The one socket is the AT/QMI broker, `/var/run/qmanager_atd.sock`, which `qcmd` talks to. Daemons write files; CGIs read them; CGIs write config and "poke" trigger files that daemons notice on their next tick.

| File | Owner | Format | Purpose |
|------|-------|--------|---------|
| `/tmp/qmanager_status.json` | poller | JSON | Main modem-status cache (the frontend's source of truth) |
| `/tmp/qmanager_signal_history.json` | poller | NDJSON | Per-antenna signal history (~30 min, 180 lines @ 10s) |
| `/tmp/qmanager_ping_history.json` | poller | NDJSON | Latency history (24 h, max 8640 lines @ 10s) |
| `/tmp/qmanager_events.json` | poller (+ 4 other producers) | NDJSON | Network events (max 300 entries) |
| `/tmp/qmanager_pci_state.json` | poller | JSON | SCC PCI tracking for event detection |
| `/var/run/qmanager/qmi.json` (+ `qmi.env`, `/tmp/qmanager_qmi.json`) | broker QMI snapshot sampler | JSON | QMI sidecar the poller merges; `/tmp` copy is for CGIs |
| `/var/run/qmanager_atd.sock` | broker (`qmanager_atd`) | Unix socket | Request channel for `qcmd` (AT and QMI verbs) |
| `/usrdata/qmanager/data_used.json` | poller | JSON | Persistent RX/TX byte accounting (survives reboot) |
| `/tmp/qmanager_ping.json` | ping daemon | JSON | Current connectivity/latency result |
| `/tmp/qmanager_watchcat.json` | watchcat | JSON | Watchdog state machine |
| `/tmp/qmanager_profile_state.json` | profile_apply | JSON | SIM-profile apply progress |
| `/run/qmanager_at/at.lock` | qmanager_setup creates it (`root:dialout` 0640, dir 0750; `/run`, not `/tmp`, since T4.3); `qmanager_atd` (broker, `qcmd`) locks it | flock target | Serializes all AT access across daemons + CGIs |
| `/tmp/qmanager_sessions/<token>` | auth | one file/session | Session store (RAM, cleared on reboot) |
| `/etc/qmanager/` | CGI + daemons | Various | Persistent configuration (see below) |

---

## Daemon Architecture

### Process Model (systemd)

QManager ships `.service` units to `/lib/systemd/system/`. Boot persistence is done with **explicit symlinks into `multi-user.target.wants/`** — the RM520N-GL's minimal systemd ignores `systemctl enable`, so `platform.sh`'s `svc_enable()` writes the symlink directly. All service control from CGI goes through `platform.sh` (`svc_start`/`svc_stop`/`svc_is_running`), which prefixes `sudo` because lighttpd runs CGI as `www-data`.

Core long-running services:

```
qmanager-setup.service      one-shot bootstrap (dirs, perms, lock files) — ordered before the rest
  │
  ├── qmanager-atd.service       qmanager_atd — AT broker that qcmd talks to (RM520N-GL, RG501Q-EU;
  │                                Type=notify, WatchdogSec=30, Before= poller)
  │
  ├── qmanager-ping.service      qmanager_ping — connectivity/latency probe (writes qmanager_ping.json)
  │
  └── qmanager-poller.service    qmanager_poller — main data collector (After= setup, ping)
                                   • ExecStartPre waits up to 30s for /dev/smd11
                                   • sources parse_at.sh, events.sh, email/sms alerts, profile_mgr.sh

qmanager-watchcat.service   qmanager_watchcat — connection-health watchdog
                             • ExecStartPre gate: only starts if config watchcat.enabled=1

lighttpd.service            web server (serves the static frontend + CGI)
tailscaled.service          Tailscale VPN daemon
qmanager-discord.service    qmanager_discord — optional Discord bot
qmanager-console.service    web console (ttyd, started directly by the unit)
```

Other shipped units (services unless noted): `qmanager-dpi` (+ `qmanager-dpi-ensure` oneshot, `.timer` every 60 s monotonic), `qmanager-firewall-watch`, `qmanager-auto-update` (+ `.timer`, daily), `qmanager-scenario-schedule`, `qmanager-scheduled-reboot`, `qmanager-sites`, `qmanager-sms-forward`, `qmanager-sms-storage`, `qmanager-tower-schedule-apply`, `qmanager-tower-schedule-clear`. The repo ships 27 `qmanager-*` units: 25 services and 2 timers.

Boot-time one-shots (apply persisted config, then exit):

```
qmanager-firewall.service     qmanager_firewall  — iptables ruleset
qmanager-ethernet.service     qmanager_ethernet_apply — persisted eth0 link-speed cap
qmanager-ttl.service          persisted TTL/HL iptables rules (rmnet+)
qmanager-mtu.service          qmanager_mtu_apply — waits for rmnet_data0, applies MTU
qmanager-imei-check.service   qmanager_imei_check — boot-time IMEI rejection check
qmanager-tower-failover.service  qmanager_tower_failover — tower-lock failover watchdog
qmanager-cfun-fix.service     qmanager_cfun_fix — recovers a modem stuck in CFUN=0
```

Scheduled work: `qmanager_scheduled_reboot` fires a reboot at a user-configured time. Its timer is armed at runtime (`qmanager_scheduled_reboot_arm`) rather than shipped as a unit, and the runtime timer setup is described in [`reference/scheduled-timers.md`](reference/scheduled-timers.md). The only timers shipped in the repo are `qmanager-auto-update.timer` (daily) and `qmanager-dpi-ensure.timer` (60 s monotonic).

For the full unit dependency graph, Entware bootstrap, and lighttpd config, see [`rm520n-gl-architecture.md`](rm520n-gl-architecture.md).

### AT Command Transport

All modem communication funnels through one gatekeeper, `qcmd` (`/usr/bin/qcmd`):

| Aspect | Behavior |
|--------|----------|
| Tool | `qcmd` is a symlink to `qmanager_atd` (a static ARMv7 Rust binary) on every model; it talks to the `qmanager_atd` broker on the RM520N-GL and the RG501Q-EU, and runs AT in-process when no broker runs (unknown model, or the broker is down) |
| Device | `/dev/smd11`, opened directly — **no socat/PTY bridge** |
| Locking | `flock` on `/run/qmanager_at/at.lock` (`root:dialout` 0640, in a root-only 0750 dir), opened read-only; only root creates it (`qmanager_setup`, or a root in-process client), and a non-root caller that finds it missing gets `modem_busy`. See [at-command-transport.md](reference/at-command-transport.md#the-at-lock-and-who-may-hold-it) |
| Timeout | Lock wait 5 s, 10 s for long commands (`QSCAN`, `COPS=2`, …); then `modem_busy` |
| Exit code | Failure is **exit 1** with empty stdout and `ERROR: modem_busy` / `ERROR: command_failed` on stderr — check `$?`, never match `ERROR` in stdout |
| SMS | `qsms` over QMI WMS on the RM520N-GL, no AT lock — see [`reference/sms.md`](reference/sms.md#transport-qsms) |

Full detail — including the retired `atcli_smd11` / `sms_tool` binaries and `pid_alive()` for cross-user PID checks — is in [`reference/at-command-transport.md`](reference/at-command-transport.md).

---

## Event System

The poller's `events.sh` library detects state changes each cycle and appends them to the events NDJSON file (max 300; the CGI serves only the newest 50), which the UI surfaces as "Recent Activity":

| Event Type | Trigger | Severity |
|-----------|---------|----------|
| `network_mode` | LTE ↔ 5G-NSA ↔ 5G-SA switch | info/warning |
| `band_change` | LTE or NR band settled on a new value (debounced), or is churning | info/warning |
| `pci_change` | PCC cell handoff (debounced), or cell is churning | info/warning |
| `scc_pci_change` | SCC cell handoff | info |
| `ca_change` | Carrier aggregation activated/deactivated/count changed | info/warning |
| `nr_anchor` | 5G NR anchor gained/lost | info/warning |
| `airplane_mode` | CFUN state toggled (radio on/off) | info/warning |
| `signal_lost` / `signal_restored` | Modem reachability change | warning/info |
| `internet_lost` / `internet_restored` | Internet connectivity change | warning/info |
| `high_latency` / `latency_recovered` | Latency over threshold (debounced) | warning/info |
| `high_packet_loss` / `packet_loss_recovered` | Loss over threshold (debounced) | warning/info |

Band and PCI are **settle-debounced**: a value must hold for `EV_SETTLE_SAMPLES` (3, ~9s) consecutive non-blank readings before an event is written, and a value that churns faster than that emits one `warning`-severity "unstable" row per `EV_FLAP_WINDOW` (300s) instead. Blank readings — what `AT+QENG` returns during a service drop — are treated as absent observations, not as values. See [`reference/recent-activities.md`](reference/recent-activities.md).

Two additional events are emitted from outside `events.sh`: `sim_swap_detected` (poller `collect_boot_data`, when the boot ICCID differs from the stored one) and watchdog recovery/failover events (from `qmanager_watchcat`). Events are suppressed during active watchdog recovery to prevent noise.

---

## Watchdog (Connection Health)

`qmanager_watchcat` implements a tiered escalation recovery. It only runs when `watchcat.enabled=1` in config (the systemd unit's `ExecStartPre` checks this and refuses to start otherwise), and it reads the poller's connectivity verdict rather than probing independently.

```
MONITOR ──(failures)──► SUSPECT ──(confirmed)──► RECOVERY ──► COOLDOWN ──► MONITOR
                                                     │                        ▲
                                                     │   (max retries)        │
                                                     └──► LOCKED ─────────────┘
                                                           (manual reset)

Tier 1: Re-register to network   (AT+COPS=2 then AT+COPS=0)
Tier 2: CFUN toggle              (reset radio — skipped if a tower lock is active)
Tier 3: SIM failover             (switch SIM slot via the "Golden Rule" sequence)
Tier 4: Full reboot              (token-bucket capped, then auto-disables)
```

Individual tiers can be disabled in config (`tier1_enabled`…`tier4_enabled`). The **Golden Rule** for any SIM-slot switch is `AT+CFUN=0` → sleep → `AT+QUIMSLOT=N` → sleep → `AT+CFUN=1`, aborting immediately if `CFUN=0` fails. A successful SIM failover (or revert) also triggers profile auto-apply for the newly-active SIM.

---

## Custom SIM Profiles

A SIM profile bundles a complete modem configuration — APN + TTL/HL + optional Connection Scenario + optional IMEI — bound to a SIM by ICCID and applied as a unit. When a matching ICCID is detected (at boot, on manual SIM switch, or after a watchdog failover), `auto_apply_profile()` in `profile_mgr.sh` sets the profile active and spawns `qmanager_profile_apply` in the background.

The apply worker runs four ordered steps and skips any that already match (making it a no-op when nothing has drifted):

```
Step 1: APN       → set PDP context + full attach cycle
Step 2: TTL/HL    → iptables rules on rmnet+
Step 3: Scenario  → AT+QNWPREFCFG mode + optional band locks (only if scenario_id set)
Step 4: IMEI      → AT+EGMR + AT+CFUN=1,1 reboot (only if IMEI changed)
```

Order matters: `AT+CFUN=1,1` reboots the radio, so Scenario writes **must** precede the IMEI step or they would be lost. The frontend polls `/profiles/apply_status.sh` for progress. The full profile JSON schema, the page-gating matrix, and the `scenario_id` reference-by-id semantics are documented in [`reference/sim-profiles.md`](reference/sim-profiles.md); APN internals are in [`reference/wan-profile-management.md`](reference/wan-profile-management.md).

---

## Configuration Persistence

There is **no UCI** on this platform. Structured config lives in a single JSON file managed by `config.sh` (a drop-in replacement for `uci get`/`set`/`commit`, using `jq`); everything else is purpose-specific files under `/etc/qmanager/`.

| What | Where | Format |
|------|-------|--------|
| Watchdog / ethernet / bridge-monitor / general settings | `/etc/qmanager/qmanager.conf` | JSON (via `config.sh`) |
| Auth password | `/etc/qmanager/auth.json` | Salt + SHA-256 hash (chmod 600) |
| SIM profiles | `/etc/qmanager/profiles/<id>.json` | JSON |
| Active SIM-profile marker | `/etc/qmanager/active_profile` | Plain text (profile ID) |
| Connection scenarios | `/etc/qmanager/scenarios/<id>.json` | JSON |
| Active scenario marker | `/etc/qmanager/active_scenario` | Plain text (scenario ID) |
| Ping profile | `/etc/qmanager/ping_profile.json` | JSON |
| Quality thresholds | `/etc/qmanager/quality_thresholds.json` | JSON |
| Last SIM ICCID | `/etc/qmanager/last_iccid` | Plain text |
| Email SMTP config | `/etc/qmanager-secrets/msmtprc` | msmtp config (`0600 root:root`, in the `0700` root-only secrets store — see [BACKEND.md](BACKEND.md#alert-secrets-store-etcqmanager-secrets)) |
| Alert channel secrets | `/etc/qmanager-secrets/{discord_bot_token,email_app_password}` | Raw credentials (`0600 root:root`); the config JSONs carry only `*_set` markers |
| Auth password backups | `/etc/qmanager-backups/auth.json.<timestamp>` | Timestamped snapshots of `auth.json`, newest 5 kept (`0700 root:root` store). Relocated from `/etc/qmanager/backups` in v0.1.14 — see [qmanager-independence.md](reference/qmanager-independence.md#migration-migrate_backup_location) |
| Persistent data-usage counter | `/usrdata/qmanager/data_used.json` | JSON |
| Sessions | `/tmp/qmanager_sessions/<token>` | One file per session (RAM) |

TTL/HL, MTU, tower-lock, band-lock, and IMEI-backup state are each managed by their own feature scripts and files; see the relevant [`reference/`](reference/) docs. Persistent config on `/etc/` requires the rootfs to be remounted read-write, which the installer and the boot one-shots handle.

---

## Legacy Heritage

QManager descends from an OpenWRT-hosted admin panel (targeting the external-host RM551E, using procd init, UCI config, and uhttpd). The `scripts/etc/init.d/` directory still carries a few procd-style scripts as vestigial artifacts of that lineage, and `config.sh` documents its functions in terms of their old UCI equivalents — but **none of that is live behavior**. On the RM520N-GL the init system is systemd, config is file-based, and the web server is lighttpd. Treat any OpenWRT/UCI/procd/uhttpd reference in older code or comments as history, not as something to extend.

The upstream reference panel (iamromulan/quectel-rgmii-toolkit, "SimpleAdmin") lives under `simpleadmin-source/` for historical comparison only; QManager is now fully independent of it.

---

> **See also:** [`rm520n-gl-architecture.md`](rm520n-gl-architecture.md) for the complete platform analysis (systemd service graph, Entware bootstrap, lighttpd config, boot sequence, troubleshooting), [`BACKEND.md`](BACKEND.md) for the CGI/daemon/library catalogue, [`FRONTEND.md`](FRONTEND.md) for components and hooks, and [`API-REFERENCE.md`](API-REFERENCE.md) for per-endpoint request/response schemas.
