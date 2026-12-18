# RM520N-GL Architecture Report — AT Command Handling & System Analysis

This document is the platform architecture reference for the **shipped RM520N-GL target** — the Quectel modem QManager runs on. It covers the modem's internal Linux environment: the AT command transport layer, system services, boot sequence, Entware packaging, lighttpd/CGI infrastructure, filesystem layout, and firewall. It describes the platform as QManager ships today; it is not a porting guide.

For AT command access, QManager's `qcmd` (a symlink to the Rust `qmanager_atd` binary) talks to `/dev/smd11` **directly**, through the `qmanager_atd` broker when it runs and in-process otherwise, serialized by `flock` on `/run/qmanager_at/at.lock`. See **[AT Command Transport](reference/at-command-transport.md)** for the current transport. (An earlier socat-based PTY bridge approach was explored during the initial port and then abandoned; the [AT Command Transport Layer](#at-command-transport-layer) section below is retained only as historical background and is clearly marked as such.)

> ℹ️ **Historical origin.** QManager was originally built for the **RM551E running OpenWRT** on an external host router, and this document began life during the port to the RM520N-GL. It still contains porting-era comparison material (clearly marked) that contrasts the two platforms. The RM520N-GL is a fundamentally different platform: it runs its own Linux OS internally (not OpenWRT on an external host), uses systemd instead of procd, Entware opkg instead of a built-in package manager, lighttpd instead of uhttpd, and iptables instead of fw4 — so the porting-era contrasts remain useful when reading older RM551E code.

---

## Table of Contents

- [Quick Reference](#quick-reference)
- [Platform Comparison](#platform-comparison)
- [Platform Tooling Inventory](#platform-tooling-inventory)
- [SimpleAdmin RGMII Toolkit Foundation](#simpleadmin-rgmii-toolkit-foundation)
  - [Toolkit Overview](#toolkit-overview)
  - [Installation Flow](#installation-flow)
  - [Entware Bootstrapping](#entware-bootstrapping)
  - [Lighttpd Web Server Configuration](#lighttpd-web-server-configuration)
  - [HTTPS Certificate and Authentication](#https-certificate-and-authentication)
  - [Console and TTY Architecture (ttyd)](#console-and-tty-architecture-ttyd)
  - [SimpleFirewall Subsystem](#simplefirewall-subsystem)
  - [TTL Override Mechanism](#ttl-override-mechanism)
  - [SimpleUpdate System](#simpleupdate-system)
  - [Complete Boot Sequence](#complete-boot-sequence)
- [Known Platform Quirks](#known-platform-quirks)
  - [`fs.protected_regular=1` — Sticky Directory File Protection](#fsprotected_regular1--sticky-directory-file-protection)
  - [`systemctl enable` Does Not Work for Boot Startup](#systemctl-enable-does-not-work-for-boot-startup)
- [AT Command Transport Layer](#at-command-transport-layer)
  - [Physical Layer: SMD Ports](#physical-layer-smd-ports)
  - [PTY Bridge Architecture](#pty-bridge-architecture)
  - [Socat PTY Parameters Explained](#socat-pty-parameters-explained)
  - [Data Flow Diagram](#data-flow-diagram)
  - [AT Command Tools](#at-command-tools)
  - [QManager qcmd Integration](#qmanager-qcmd-integration)
  - [Systemd Service Dependency Graph](#systemd-service-dependency-graph)
  - [Socat-AT-Bridge Installation](#socat-at-bridge-installation)
  - [Troubleshooting: AT Bridge](#troubleshooting-at-bridge)
  - [Porting Considerations: AT Transport](#porting-considerations-at-transport)
- [System Architecture](#system-architecture)
  - [Platform Specs](#platform-specs)
  - [Filesystem Layout](#filesystem-layout)
  - [Service Hierarchy](#service-hierarchy)
  - [Package Management (Entware)](#package-management-entware)
- [CGI and Web UI Layer](#cgi-and-web-ui-layer)
  - [Web Server: lighttpd](#web-server-lighttpd)
  - [CGI AT Command Execution](#cgi-at-command-execution)
  - [Existing CGI Endpoints](#existing-cgi-endpoints)
  - [Security Concerns](#security-concerns)
  - [Frontend (Existing)](#frontend-existing)
- [Networking and Firewall](#networking-and-firewall)
  - [RGMII Ethernet](#rgmii-ethernet)
  - [Firewall and TTL](#firewall-and-ttl)
  - [LAN Configuration](#lan-configuration)
- [Development Access](#development-access)
- [Watchdog Services](#watchdog-services)
- [VPN (Tailscale)](#vpn-tailscale)
- [Porting Strategy Summary](#porting-strategy-summary)
- [Custom SIM Profiles — Auto-Apply on ICCID Match](#custom-sim-profiles--auto-apply-on-iccid-match)
- [Appendix: AT Commands Unique to RM520N-GL](#appendix-at-commands-unique-to-rm520n-gl)

---

## Quick Reference

| Item | Value |
|------|-------|
| **SoC / Kernel** | Qualcomm SDXLEMUR (X62/X65 family) on RM520N-GL/RM521F; SDXPRAIRIE (X55) on RG502Q/RM502Q. Probed dev device: kernel `5.4.210-perf`, ARMv7l Cortex-A7 single-core, glibc 2.31, distro `qti-distro-nogplv3-perf` `LE.UM.6.3.6.r1-02600-SDX65.0`. The OEM build name says `SDX65` even on X62 silicon because Quectel ships one firmware build for the SDXLEMUR family. |
| **Memory budget** | 178 MB RAM total, ~91 MB zram swap, 89 MB `/tmp` tmpfs, ~124 MB writable ubifs (shared by `/etc /opt /usrdata /data /cache /persist /systemrw`). Plan daemon footprints accordingly. |
| **CPU features** | `half thumb fastmult vfp edsp neon vfpv3 tls vfpv4 idiva idivt vfpd32 lpae evtstrm`. Native binaries must target armhf VFPv4. |
| **Init system** | systemd 244 (`-PAM -SECCOMP -APPARMOR -PCRE2`, hybrid cgroup v1+v2). `systemd-analyze` is **not installed**. Journald is volatile-only (`/run/log/journal`, no `/var/log/journal`) — see [§Known Platform Quirks](#known-platform-quirks). |
| **Shell** | `/bin/sh` is **BusyBox `ash`** (`/bin/sh -> busybox.nosuid`); `/bin/bash` exists at `/bin/bash.bash` but is **bash 3.2.57(1)-release** (2007) — no `mapfile`/`readarray`/`${var,,}`/`declare -A`/`wait -n`. See [Platform Tooling Inventory](#platform-tooling-inventory). |
| **AT port (QManager)** | `/dev/smd11` (direct access via `qcmd` / the `qmanager_atd` broker, no socat needed) |
| **AT device perms** | Defaults `crw------- root:root`; `qmanager_setup` sets `660 root:dialout` at boot |
| **AT port (legacy)** | `/dev/smd7` (claimed by `port_bridge` at boot — used by socat-at-bridge if installed) |
| **AT tools** | `qcmd` → `qmanager_atd` (Rust, production; replaced `atcli_smd11` in T5.1 S6), `microcom` (interactive), `atcmd`/`atcmd11` (legacy socat) |
| **Web server** | lighttpd (Entware: base + mod-cgi + mod-openssl + mod-redirect + mod-proxy) |
| **Web root** | `/usrdata/qmanager/www` (independent, not SimpleAdmin) |
| **CGI PATH caveat** | lighttpd CGI excludes `/opt/bin`; `cgi_base.sh` exports full PATH |
| **Config storage** | `/usrdata/` (persistent, writable) |
| **LAN config** | `/etc/data/mobileap_cfg.xml` — parsed with **`xmllint`** (`/usr/bin/xmllint`, system-bundled). `xmlstarlet` is **NOT** installed by default; if a feature truly needs it, add `opkg install xmlstarlet` to the installer. |
| **Root filesystem** | ubifs (`ubi0:rootfs`), boots read-only (`ro` in `/proc/cmdline`). `mount -o remount,rw /` before any rootfs write, `sync` after; **never remount back to `ro`** — see [BACKEND.md §2.1](BACKEND.md#21-rootfs-mount-mode-contract) |
| **`/etc/`** | `/dev/ubi2_0` ubifs — **persistent, mounted `rw` at boot**, no remount needed (same volume as `/usrdata` and `/opt`). Not tmpfs. Only exception: `/etc/machine-id` is a single-file `ro` tmpfs bind |
| **Persistent partition** | `/usrdata/` |
| **Package manager** | Entware opkg at `/opt` (bind-mounted from `/usrdata/opt`) |
| **Firewall** | iptables (direct rules, no framework like fw4) |
| **TTL interface** | `rmnet+` (wildcard, not `wwan0`) |
| **Default gateway** | `192.168.225.1` |
| **LAN mask** | Factory `255.255.252.0` (/22, `192.168.224.0`–`227.255`); the installer normalizes an unmodified factory layout to `255.255.255.0` (/24), effective at the next reboot. Mask is settable only in `mobileap_cfg.xml` — see [lan-gateway-ip.md](reference/lan-gateway-ip.md) |

---

## Platform Comparison

This table contrasts every major subsystem between the **legacy RM551E-on-OpenWRT target** and the shipped **RM520N-GL** platform. It is retained as porting-era reference — each row was a porting decision during the migration, and the contrasts stay useful when reading older RM551E code.

| Aspect | RM551E (OpenWRT) | RM520N-GL (Vanilla Linux) | Porting Impact |
|--------|------------------|---------------------------|----------------|
| **OS** | OpenWRT on host router | SDXLEMUR vanilla Linux (on-modem) | Different userspace assumptions |
| **Init** | procd + rc.d | systemd | Rewrite all init.d scripts as `.service` units |
| **Package mgr** | opkg (built-in) | Entware opkg at `/opt` | Different package names, install paths |
| **Root FS** | Writable (SquashFS + overlay) | Read-only (remount required) | Must stage writes, prefer `/usrdata/` |
| **AT transport** | `sms_tool` via USB CDC ACM | `qcmd` → `qmanager_atd` on `/dev/smd11` (direct SMD access, no socat) | `qcmd` serializes via `flock` on `/run/qmanager_at/at.lock` |
| **AT device** | USB device (host-side) | `/dev/smd7`, `/dev/smd11` (internal) | No USB enumeration dependency |
| **AT locking** | Implicit (single `sms_tool` call) | `flock` inside `qmanager_atd` (read-only, no-create open for `fs.protected_regular`) | Implemented: `qcmd` and the broker serialize all access |
| **Web server** | uhttpd (built-in) | lighttpd (Entware) | Different CGI config, auth mechanism |
| **Firewall** | nftables (fw4) | iptables (direct) | Rewrite all firewall rules |
| **TTL interface** | `wwan0` | `rmnet+` (wildcard) | Update interface names in rules |
| **CGI shell** | `/bin/sh` (BusyBox ash) | `/bin/sh` is also BusyBox ash here; `/bin/bash` (3.2.57) available for explicit `#!/bin/bash` scripts | Same POSIX baseline as OpenWRT — bash 3.2 lacks modern bashisms (no `mapfile`, `${var,,}`, `declare -A`, `wait -n`) |
| **Config system** | UCI (`/etc/config/`) | Files in `/usrdata/` + XML for LAN | Replace all `uci` calls |
| **Persistent storage** | `/overlay/`, `/etc/` | `/usrdata/` and `/etc/` (both `ubi2_0`, incl. `/etc/qmanager/`), plus rootfs `/lib/systemd/`. `/etc/` is persistent ubifs, **not** tmpfs. | Different backup/restore paths |
| **Auth** | Cookie-based multi-session | HTTP Basic Auth (`.htpasswd`) | Different auth middleware |
| **LAN config** | UCI network config | XML (`mobileap_cfg.xml`) via xmlstarlet | Completely different API |
| **Compound AT** | Semicolon batching via `qcmd` | Supported, but needs serialization | Add `flock` around compound commands |
| **`fs.protected_regular`** | Not set (typical) | `=1` (kernel default) | Shared `/tmp` files must be seeded `root:root 0666` and written **in place** (never tmp+`mv`); see [Known Platform Quirks](#known-platform-quirks) and [reference/tmp-file-ownership.md](reference/tmp-file-ownership.md) |

---

## Platform Tooling Inventory

This section consolidates everything an automation author needs to know about the userspace tooling on Quectel-on-modem platforms (SDXLEMUR X62/X65, SDXPRAIRIE X55). Findings were probed live on RM520N-GL firmware `LE.UM.6.3.6.r1-02600-SDX65.0` on 2026-05-09 and cross-referenced with PRAIRIE deviations recorded in
[`reference/platform-matrix.md`](./reference/platform-matrix.md).

### Toolchain Summary

| Tool | Variant | Path | Notes |
|------|---------|------|-------|
| `sh` | BusyBox ash 1.31.1 | `/bin/sh -> busybox.nosuid` | Default shell. POSIX-only. **No bashisms.** |
| `bash` | bash **3.2.57(1)-release** | `/bin/bash -> /bin/bash.bash` | 2007-vintage. Missing `mapfile`/`readarray`/`${var,,}`/`${var^^}`/`declare -A`/`wait -n`. Works: `<<<`, `[[ =~ ]]`, indexed arrays, `local`, process substitution. |
| `awk` | BusyBox awk 1.31.1 | `/usr/bin/awk` | Has `length`, indexed arrays, `gensub()`, `systime()`, `strftime()`. **No `--version` flag** (silent stderr). Do not assume gawk-only features beyond what is listed. |
| `sed` | BusyBox sed 1.31.1 | `/bin/sed` | Reports "This is not GNU sed version 4.0". Supports `-i`, `-i.bak`, `-E`, `-r`, `-e`, `-f`. Avoid GNU-specific `\<`/`\>` and `--expression`. |
| `grep` | **GNU grep 3.12** | `/opt/bin/grep` | From Entware. Full GNU featureset. |
| `find` | **GNU findutils 4.10.0** | `/opt/bin/find` | From Entware. |
| `xargs` | GNU | `/opt/bin/xargs` | From Entware. |
| `tar` | BusyBox tar 1.31.1 | `/bin/tar` | Short flags only: `c\|x\|t -ZzJjahmvokO -f -C -T -X --exclude`. **Missing:** `--owner=`, `--group=`, `--transform=`, `--newer-mtime=`, `--mode=`, `--exclude-from`. |
| `gzip` / `xz` / `bzip2` | BusyBox | `/bin/gzip` | Via `tar -z\|J\|j`. |
| `jq` | jq-1.7.1 | `/opt/bin/jq` | Full jq. Remember the `// "default"` gotcha for `false` (treated as absent — see BACKEND.md §2). |
| `xmllint` | libxml2 | `/usr/bin/xmllint` | System-bundled. Use this for XML on-device. |
| `xmlstarlet` | **MISSING** | — | Not installed. Earlier docs referencing `xmlstarlet` for `mobileap_cfg.xml` are aspirational; current code uses `xmllint`/`sed`. |
| `flock` | util-linux | `/usr/bin/flock` | BusyBox `flock` lacks `-w` (timeout). Use `flock -x -n` in a polling loop — see `sim_registry_flock_wait()` in `sim_registry.sh`. (`qcmd` is now the Rust `qmanager_atd` binary, which calls `flock(2)` directly on the same 100 ms grain — `native/qmanager_atd/src/common/lock.rs`.) |
| `pgrep` / `pkill` | procps-ng | `/usr/bin/pgrep` | Standard. |
| `ps` | procps-ng | `/usr/bin/ps` | **No `-o etimes`** — only `etime` (HH:MM:SS). Read `/proc/<pid>/stat` for jiffies. |
| `mktemp` | BusyBox | `/bin/mktemp` | **No `--tmpdir=` flag.** Use `mktemp /tmp/prefix.XXXXXX`. |
| `date` | BusyBox | system | **No `%N` (nanoseconds).** Returns literal `%N`. **No `-d "now - 1 hour"`.** Compute offsets via `$(( $(date +%s) - 3600 ))` and feed back via `date -d @<epoch>`. |
| `realpath` / `dirname` / `basename` / `stat` | coreutils-ish | `/usr/bin/`, `/bin/` | `stat -c %Y` works. |
| `getconf` | broken | system | Returns empty for `ARG_MAX`, `PIPE_BUF`, `PATH_MAX`. Assume Linux defaults. |
| `ss` | **MISSING** | — | Use `/opt/bin/netstat` (Entware net-tools) or BusyBox `netstat`. |
| `ip` | iproute2 5.10.0 | `/opt/sbin/ip` | From Entware. |
| `iptables` | **1.8.4 legacy** | `/usr/sbin/iptables` | Legacy backend (xtables, not nftables). `nft` is **not** installed. |
| `conntrack` | netfilter | `/usr/sbin/conntrack` | Useful for clearing stuck connections during failover. `conntrack_max=12288` — small NAT table. |
| `curl` | 8.12.0 / OpenSSL 1.1.1l | `/usr/bin/curl` | Full TLS. Preferred HTTP downloader, but **not required** — the install/OTA pipeline auto-detects `curl` or `wget` via `/usr/lib/qmanager/downloader.sh`. |
| `openssl` | 1.1.1l (system); 3.5.5 (Entware `libopenssl`) | `/usr/bin/openssl` | Two versions coexist — prefer system `/usr/bin/openssl` for scripts unless a 3.x feature is needed. |
| `dropbear` | 2024.86 | Entware | SSH server. No `sftp-server` — use `scp -O` (legacy mode) for transfers. |
| `lighttpd` | 1.4.82 | `/opt/sbin/lighttpd` | Modules: `mod_cgi`, `mod_dirlisting`, `mod_h2`, `mod_openssl`, `mod_proxy` confirmed loaded. |
| `python` / `python3` / `perl` / `lua` / `node` | **MISSING** | — | No script interpreters beyond shell. Pure POSIX shell + jq is the only option. Adding any of these means an Entware install (~5–15 MB on the persistent partition). |
| Editor | BusyBox `vi` | `/bin/vi` | Only editor on-device. No `nano`, no `vim`. |
| Hashing | `md5sum` `sha1sum` `sha256sum` `sha512sum` `base64` | `/usr/bin/`, `/bin/` | `xxd` is **not** installed. |

### Filesystem Topology

This is **the** layout to internalize before any code that touches persistent paths:

```
ubi0:rootfs       → /                   (~100 MB ubifs, boots ro, remount rw before writes)
                    ├── /lib/systemd    (persistent — service unit files live here)
                    └── /usr            (persistent system binaries)
                    NOTE: /etc is NOT part of this volume — it is a separate
                    mount from ubi2_0 (see below).

/dev/ubi2_0       → /etc, /usrdata, /opt, /data, /cache, /persist, /systemrw
                    ALL OF THESE ARE THE SAME 124 MB UBIFS VOLUME, BIND-MOUNTED
                    and all are mounted rw at boot — no remount needed.
                    Writes anywhere drain the same pool.
                    /etc is mounted in its ENTIRETY (not "parts"): /etc,
                    /etc/qmanager, /etc/data and /etc/systemd/system all
                    report the same device id as /usrdata.

ubi1:firmware     → /firmware           (~91 MB, modem firmware blobs)

tmpfs             → /tmp                (89 MB, volatile, fs.protected_regular=1)
                    /run                (89 MB, volatile)
                    /var/volatile       (89 MB, volatile)
                    /var/lib            (89 MB, volatile — ⚠ /var/lib is volatile!)
                    /sys/fs/cgroup      (ro, hybrid v1+v2)
                    /etc/machine-id     (single-file ro tmpfs)
```

**Implications for backend code:**

- `/var/lib/` is a tmpfs. Anything written there is lost on reboot. Use `/etc/qmanager/` or `/usrdata/qmanager/` (both `ubi2_0`) for persistence.
- **`/etc/` is persistent, always-`rw` ubifs on `ubi2_0` — it is NOT tmpfs.** The "/etc is tmpfs / volatile" claim that appeared throughout the older docs is simply wrong, and it caused real design errors (reboot-surviving state being pushed to `/usrdata` or `/tmp` to dodge a volatility that does not exist). `/etc/qmanager/` persists because all of `/etc/` persists — it is not an exception carved out of a volatile parent, and it is **not** on the rootfs.
- **Only the rootfs needs a remount.** `/` boots `ro` and `qmanager-setup` runs exactly one `mount -o remount,rw /`. Nothing remounts `/etc`, `/usrdata` or `/opt`, because the kernel already mounts `ubi2_0` `rw`. If you are writing under `/etc/**`, you need no mount handling at all.
- **The rootfs is the volume that is not reliably writable.** It boots `ro`, is remounted `rw` once at boot, and a third-party installer (notably Tailscale) can leave it `ro` again for the rest of the session — which is how boot symlinks under `/lib/systemd/system/` silently failed to write. Treat "is `/` writable right now?" as something to verify, never assume; `/etc` carries no such caveat.
- All write-heavy operations (logs, backups, SMS spool) compete for the same 124 MB ubifs pool spanning `/usrdata + /opt + /data + /cache + /persist + /systemrw`. Quota one feature at a time.
- The rootfs (`/`) is a **separate** ubifs volume with its own ~100 MB budget — installer changes to `/lib/systemd/system/`, `/usr/bin/`, `/usr/lib/qmanager/` consume there.

### Time and Clock

- **No NTP service.** `timedatectl` reports `System clock synchronized: no` and `NTP service: n/a`. Wall-clock time is set when the modem registers on the cellular network; if the modem is offline at boot the clock can be years off (probed device showed RTC time stuck at `1970-01-01 02:13:52`).
- **Timezone is applied via `/etc/localtime`** (corrects the older "no `/etc/localtime`, system runs in UTC" claim). This platform's libc is **glibc 2.31**, which reads `/etc/localtime` (or the `TZ` env var) as authoritative and **never** reads `/etc/TZ` (that file is a musl/BusyBox convention and is inert here). QManager sets the zone from **System Settings** by copying the matching TZif file over `/etc/localtime` through the `qmanager_timezone_apply` root helper. Zone data comes from Entware's `/opt/share/zoneinfo` (the vendor path `/usr/share/zoneinfo` ships **empty**). `/etc` is its own persistent read-write UBIFS volume (`/dev/ubi2_0`), so the copied `/etc/localtime` survives reboot with no boot unit. See [Timezone](reference/timezone.md).
- **The modem does not set the zone.** NITZ (`AT+CTZU`, Network Identity and Time Zone) is disabled, so cellular registration never restamps the zone over a user selection.
- **RM520N-GL runs no `crond` at all.** Confirmed live: no `crond` process, and `/var/spool/cron/crontabs/` is empty. There is no `cron`/`crond`/`cronie` systemd unit either — this is not a "cron runs but isn't systemd-managed" situation, it's "nothing reads a crontab on this device." `www-data` can still write `/var/spool/cron/crontabs/root` (the directory is world-writable) and any code path that does so reports success, but the entries never fire. `which crond` finding `/usr/sbin/crond` is the trap — the binary's presence is not evidence a daemon consumes crontabs. Time-of-day scheduling that actually needs to fire on this platform uses a **systemd `OnCalendar` timer**, armed at runtime by a root helper: **auto-update** (`qmanager_auto_update_arm`), the **Custom SIM Profile scenario schedule** (`qmanager_scenario_schedule_arm`), and now **Scheduled Reboot** + **Tower Lock Schedule** (`qmanager_scheduled_reboot_arm` / `qmanager_tower_schedule_arm`, via the shared `schedule_timer.sh`) all use it. The old cron-writing versions of Scheduled Reboot and Tower Lock were silent no-ops and have been migrated; the **Low Power** scheduler was removed outright. `date`, log, and alert timestamps still go local immediately on a timezone change (each is a fresh process reading `/etc/localtime` at exec time) — that part is unaffected. See `docs/reference/scheduled-timers.md`, `docs/reference/qmanager-independence.md`, and `docs/reference/sim-profiles.md`.
- **Never rely on absolute timestamps** for security-sensitive ordering. Use `/proc/uptime` for monotonic deltas where possible.

### Hardened Kernel Tunables

| Tunable | Value | Effect on automation |
|---------|-------|----------------------|
| `fs.protected_regular` | 1 | Already documented — see [Known Platform Quirks](#known-platform-quirks). |
| `fs.protected_fifos` | 1 | Same protection extends to FIFOs in `/tmp/`. |
| `fs.protected_symlinks` | 1 | Symlink races blocked in sticky dirs. |
| `kernel.dmesg_restrict` | 1 | Non-root cannot read kernel ring buffer. CGI scripts that scrape `dmesg` will get empty output under www-data. |
| `kernel.kptr_restrict` | 2 | Pointer values zeroed in `/proc`. Affects any kernel-debug helper. |

No SELinux, no AppArmor (systemd built `-APPARMOR -SELINUX`). Cgroups are **hybrid v1+v2** (`default-hierarchy=hybrid`) — systemd resource limits work but don't assume pure-v2 features.

### Known Discrepancies and Bugs Surfaced by Probing

These are issues observed on a running device; they should be fixed in code or tracked separately.

- **`qmanager-firewall.service` uses a dedicated `QMANAGER_FW` user chain** (since 2026-05). Probe-validated layout: `iptables -L QMANAGER_FW -n -v` is the single source of truth; `INPUT` carries one `-j QMANAGER_FW` jump and nothing else QManager-owned. The script also drains pre-chain orphan rules (e.g. legacy `DROP -i rmnet_data0`) on every `start`/`stop` so upgrades self-heal. See `docs/BACKEND.md` §14 for the full pattern.
- **The INPUT chain policy is `ACCEPT`** for IPv4 and IPv6. The web-UI ports are gated only by the `QMANAGER_FW` chain and the `rmnet_data0` DROP rules, never by a default-deny.
- **`qmanager-imei-check.service` is in `failed` state** on the dev device alongside expected OEM service failures (`pcie-diag`, `pcie`, `ql_ctcc_selfreg`, `r8168`). Worth investigating whether this is environmental or a real regression.
- **Doc claim `/etc/ is tmpfs` / `/etc is read-only rootfs`** is wrong. Probing shows `/dev/ubi2_0 on /etc type ubifs (rw,...)`, i.e. `/etc` is its **own persistent read-write UBIFS volume** (the same `ubi2_0` pool as `/usrdata` and `/opt`), separate from the read-only rootfs `/` (`ubi0`). Files written under `/etc` (for example `/etc/localtime`, `/etc/qmanager/`, `/etc/data/dnsmasq.conf`) persist across reboot with no rootfs remount. Only specific single-file subpaths (`/etc/machine-id`) are tmpfs-backed. Code that relies on `/etc/` being volatile, or on remounting the rootfs to write `/etc`, should be re-checked. **Status: re-confirmed by reboot probe on 2026-08-10 and the rest of this document has been corrected to match** — this finding sat here contradicting the tables above it for months.
- **Kernel version is `5.4.210-perf`** on the probed device, not `5.4.180` as older docs say. Update references when convenient.

---

## SimpleAdmin RGMII Toolkit Foundation

During the initial port, QManager was bootstrapped on top of the **SimpleAdmin** web panel, originally created by the [quectel-rgmii-toolkit](https://github.com/iamromulan/quectel-rgmii-toolkit) project. QManager is **now fully independent** and does not require SimpleAdmin — in particular it no longer uses the socat-at-bridge (it talks to `/dev/smd11` directly via `qcmd` / `qmanager_atd`, see [AT Command Transport](reference/at-command-transport.md)). This section is retained because QManager's Entware installation, lighttpd web server, firewall approach, and systemd service patterns still derive from this foundation, and understanding it helps when reading older code or a device that also has SimpleAdmin installed. The toolkit source is preserved in `simpleadmin-source/` for reference.

### Toolkit Overview

The `RMxxx_rgmii_toolkit.sh` master installer script is the entry point for all RM520N-GL setup. It validates the hardware is ARMv7l (32-bit ARM) and provides an interactive menu to install components:

| Component | Installer Script | Purpose |
|-----------|-----------------|---------|
| **Entware** | `installentware.sh` / inline | Package manager (`/opt` bind-mounted from `/usrdata/opt`) |
| **SimpleAdmin** | `update_simpleadmin.sh` | Web panel (lighttpd + CGI + ttyd console) |
| **socat-at-bridge** | `update_socat-at-bridge.sh` | Virtual TTY bridge for AT commands |
| **SimpleFirewall** | `update_simplefirewall.sh` | iptables port blocking + TTL override |
| **SimpleUpdate** | Bundled with toolkit | Automatic component updater daemon |
| **SSH (Dropbear)** | `update_sshd.sh` | SSH server for remote access |
| **Tailscale** | `update_tailscale.sh` | VPN client (optional) |

Each component has a `.rev` file for version tracking (e.g., `/usrdata/simpleadmin/.rev`, `/usrdata/socat-at-bridge/.rev`).

### Installation Flow

The toolkit installs SimpleAdmin through a multi-stage process. Each stage is idempotent — re-running updates rather than duplicates.

#### Stage 1: Entware Bootstrap (`ensure_entware_installed()`)

1. **Remount root filesystem read-write:** `mount -o remount,rw /`
2. **Install opkg:** Downloads from `http://bin.entware.net/armv7sf-k3.2/installer/` if `/opt/bin/opkg` is missing
3. **Bootstrap Entware:** `opkg update && opkg install entware-opt`
4. **System integration:**
   - Links `/opt/etc/passwd`, `/opt/etc/group`, `/opt/etc/shadow` etc. from `/etc/`
   - Creates `/opt/tmp` (mode 777)
   - Installs `shadow-login`, `shadow-passwd`, `shadow-useradd`
5. **Root user setup:**
   - Creates `/usrdata/root` home directory
   - Writes `/usrdata/root/.profile` with PATH including `/opt/bin:/opt/sbin`
   - Modifies `/opt/etc/passwd` to point root home to `/usrdata/root`
   - Replaces `/bin/login` with symlink to `/opt/bin/login`
   - Prompts for root password
6. **Utility installation:** `opkg install mc htop dfc lsof` + symlinks to `/bin/`
7. **Systemd mount units:**
   - Creates `/lib/systemd/system/opt.mount` to bind `/usrdata/opt` → `/opt`
   - Creates `/lib/systemd/system/rc.unslung.service` to start Entware init.d services at boot
   - Enables both services

#### Stage 2: SimpleAdmin Components (`install_simple_admin()`)

Installs dependencies in order, then the web panel:

1. **socat-at-bridge** — via `update_socat-at-bridge.sh` (see [Socat-AT-Bridge Installation](#socat-at-bridge-installation))
2. **SimpleFirewall** — via `update_simplefirewall.sh`
3. **Admin password** — installs `htpasswd` from Entware, creates `/opt/etc/.htpasswd`
4. **SimpleAdmin content** — via `update_simpleadmin.sh`:
   - Downloads web panel files to `/usrdata/simpleadmin/`
   - Installs lighttpd + required modules via Entware opkg
   - Generates self-signed HTTPS certificate
   - Installs ttyd terminal server binary
   - Creates and enables systemd services for lighttpd and ttyd
   - Remounts root filesystem read-only when done

### Entware Bootstrapping

Entware provides the package management layer on the RM520N-GL. It is the equivalent of OpenWRT's built-in opkg but installed as an overlay.

**Target architecture:** `armv7sf-k3.2` (soft float, kernel 3.2+, glibc 2.27)

**Mount architecture:**
```
/usrdata/opt/          (persistent partition, survives reboots)
    ↓ bind mount via opt.mount
/opt/                  (standard Entware path)
    ├── bin/           (user binaries: opkg, curl, sudo, mc, htop, etc.)
    ├── sbin/          (system binaries: lighttpd, dropbear)
    ├── etc/           (config: opkg.conf, .htpasswd, lighttpd/, sudoers.d/)
    ├── lib/           (shared libraries for Entware packages)
    ├── var/run/       (runtime files: lighttpd.pid)
    └── tmp/           (Entware temp, mode 777)
```

**Boot mount units:**
- `opt.mount` — systemd `.mount` unit that bind-mounts `/usrdata/opt` → `/opt`
- `start-opt-mount.service` — a `Type=oneshot` fallback that shells out to `systemctl start opt.mount`. It never reaches `active` (defect **F9**), though the mount itself succeeds
- `rc.unslung.service` — runs `/opt/etc/init.d/rc.unslung start`, which starts every executable `S*` script under `/opt/etc/init.d/`, initializing Entware services

> ⚠️ **`rc.unslung.service` declares no `After=` at all** — not against `opt.mount`,
> not against anything. It does not run "after mount"; it runs whenever
> `multi-user.target` pulls it, delayed only by its own `ExecStartPre=/bin/sleep 5`.
> This is the root of defect **F8** (Entware's `S80lighttpd` taking port 80 ahead of
> QManager's own server) — see the Complete Boot Sequence section below and
> [`docs/reference/platform-matrix.md`](./reference/platform-matrix.md).
>
> **The RM520N-GL is confirmed exposed** (measured 2026-08-25, serial `<rm520n-unit>`):
> all four preconditions are present, and on the captured boot `rc.unslung` started
> at 30.055s while QManager's `lighttpd.service` was inside a 4.4s `ExecStartPre`
> window (activating 30.692s, main process 35.123s). The transient `lighttpd -tt`
> config test in that window is what satisfied `pidof lighttpd` and made
> `S80lighttpd` stand down — an accident of timing, not a mitigation. The installer
> disables the script outright; that exec-bit clear is the load-bearing part.

**Critical symlinks created during install:**
```
/bin/opkg    → /opt/bin/opkg
/bin/mc      → /opt/bin/mc
/bin/htop    → /opt/bin/htop
/bin/login   → /opt/bin/login     (replaces stock login with shadow-login)
/usr/bin/passwd  → /opt/bin/passwd
/usr/bin/useradd → /opt/bin/useradd
```

### Lighttpd Web Server Configuration

Lighttpd serves both SimpleAdmin's original web panel and QManager's replacement frontend. Understanding its configuration is essential because QManager reuses it.

**Configuration file:** `/usrdata/simpleadmin/lighttpd.conf`
**Binary:** `/opt/sbin/lighttpd` (from Entware)
**Service:** `/lib/systemd/system/lighttpd.service`

#### Service Definition

```ini
[Unit]
Description=Lighttpd Daemon
After=network.target opt.mount         # /opt must be mounted (lighttpd binary is there)

[Service]
Type=simple
PIDFile=/opt/var/run/lighttpd.pid
ExecStartPre=/opt/sbin/lighttpd -tt -f /usrdata/simpleadmin/lighttpd.conf   # syntax check
ExecStart=/opt/sbin/lighttpd -D -f /usrdata/simpleadmin/lighttpd.conf       # foreground daemon
ExecReload=/bin/kill -USR1 $MAINPID                                          # graceful reload
Restart=on-failure

[Install]
WantedBy=multi-user.target
```

#### Server Configuration

```apache
server.username  = "www-data"            # Process runs as www-data
server.groupname = "dialout"             # dialout group grants access to /dev/ttyOUT*
server.port      = 80                    # HTTP port (redirected to HTTPS)
server.document-root = "/usrdata/simpleadmin/www"
index-file.names = ( "index.html" )
```

**Loaded modules:**
```apache
server.modules = (
    "mod_redirect",        # HTTP → HTTPS redirect
    "mod_cgi",             # CGI script execution
    "mod_proxy",           # Reverse proxy (for ttyd console)
    "mod_openssl",         # HTTPS/TLS
    "mod_authn_file",      # HTTP Basic Auth via htpasswd file
)
```

#### HTTP → HTTPS Redirect

```apache
$HTTP["scheme"] == "http" {
    url.redirect = ("" => "https://${url.authority}${url.path}${qsa}")
}
```

All HTTP requests are automatically redirected to HTTPS. Query strings are preserved (`${qsa}`).

#### CGI Script Handling

```apache
$HTTP["url"] =~ "/cgi-bin/" {
    cgi.assign = ( "" => "" )
}
```

All files in `/cgi-bin/` are treated as executable CGI scripts. The empty `cgi.assign` value means the script's shebang line (`#!/bin/bash`) determines the interpreter. Scripts must have execute permission (`chmod +x`).

CGI scripts run as `www-data:dialout` (lighttpd's process user). This grants:
- Direct read/write access to `/dev/ttyOUT` and `/dev/ttyOUT2` (serial devices in dialout group)
- No root access — elevated operations require sudo (see [Authentication and Sudo](#https-certificate-and-authentication))

#### Console Reverse Proxy (ttyd)

```apache
$HTTP["url"] =~ "(^/console)" {
    proxy.header = (
        "map-urlpath" => ( "/console" => "/" ),
        "upgrade" => "enable"                     # WebSocket upgrade for interactive terminal
    )
    proxy.server = ( "" => ("" => ( "host" => "127.0.0.1", "port" => 8080 )))
}
```

The `/console` URL path is proxied to ttyd running on `127.0.0.1:8080`. WebSocket upgrade is enabled for the interactive terminal session. ttyd itself is bound to localhost only — external access goes through lighttpd's auth layer.

### HTTPS Certificate and Authentication

#### Self-Signed Certificate Generation

During installation, the toolkit generates a self-signed TLS certificate:

```bash
openssl req -new -newkey rsa:2048 -days 3650 -nodes -x509 \
    -subj "/C=US/ST=MI/L=Romulus/O=RMIITools/CN=localhost" \
    -keyout /usrdata/simpleadmin/server.key \
    -out /usrdata/simpleadmin/server.crt
```

- **RSA 2048-bit** key, **10-year** validity
- Self-signed (browsers will show a certificate warning)
- Stored on persistent partition (`/usrdata/simpleadmin/`)

#### SSL Configuration

```apache
$SERVER["socket"] == "0.0.0.0:443" {
    ssl.engine    = "enable"
    ssl.privkey   = "/usrdata/simpleadmin/server.key"
    ssl.pemfile   = "/usrdata/simpleadmin/server.crt"
    ssl.openssl.ssl-conf-cmd = ("MinProtocol" => "TLSv1.2")
}
```

TLS 1.2+ is enforced. ACME ALPN challenge support exists for potential Let's Encrypt integration.

#### SimpleAdmin HTTP Basic Auth

SimpleAdmin's **original** auth uses HTTP Basic Authentication:

```apache
auth.backend = "htpasswd"
auth.backend.htpasswd.userfile = "/opt/etc/.htpasswd"

$SERVER["socket"] == "0.0.0.0:443" {
    auth.require = ( "/" => (
        "method"  => "basic",
        "realm"   => "Authorized users only",
        "require" => "valid-user"
    ))
}
```

- Credential file: `/opt/etc/.htpasswd` (username:bcrypt_hash format)
- Created during install via the `simplepasswd` command (wrapper around `htpasswd`)
- Auth scope: All HTTPS requests (the entire `"/"` path)
- Auth method: HTTP Basic (browser shows username/password dialog)

> **NOTE (QManager):** QManager does **NOT** use SimpleAdmin's HTTP Basic Auth. When QManager's lighttpd.conf is deployed, the `auth.require` block is removed because QManager implements its own cookie-based session authentication at the application level. The `mod_authn_file` module may still be loaded but has no active `auth.require` directives.

#### Sudo for Elevated CGI Operations

Since lighttpd runs as `www-data`, CGI scripts need sudo for privileged operations. SimpleAdmin's original sudoers file (`/opt/etc/sudoers.d/www-data`):

```bash
www-data ALL = (root) NOPASSWD: /usr/sbin/iptables, /usr/sbin/ip6tables, \
    /usrdata/simplefirewall/ttl-override, /bin/echo, /bin/cat
```

QManager installs its own sudoers drop-in at `$SUDOERS_DIR/qmanager` — `/opt/etc/sudoers.d/qmanager` when Entware sudo is present, `/etc/sudoers.d/qmanager` otherwise. Since 2026-10 it grants `www-data` validating root helpers rather than raw commands: `qmanager_svc` (QManager unit control and boot symlinks), `qmanager_fw_apply` (allow-listed iptables), `qmanager_dns_apply`, `/sbin/reboot ""` (no arguments), the schedule-timer arm helpers (`qmanager_scheduled_reboot_arm` / `qmanager_tower_schedule_arm`, which replaced the removed `crontab` grant), `qmanager_set_ssh_password`, and — critically for OTA updates — `qmanager_update`. It also sets `Defaults:www-data secure_path`, because this sudo has no built-in one. Full list: [qmanager-independence.md](reference/qmanager-independence.md#privilege-boundary-sudoers-grants-for-www-data).

The `qmanager_update` rule deserves special mention:
```
www-data ALL=(root) NOPASSWD: /usr/bin/qmanager_update
```
This allows the `update.sh` CGI to invoke the OTA update worker as root via `sudo -n`. The CGI spawn-line redirects to `/dev/null 2>&1` — the worker creates `/tmp/qmanager_update.log` as root, sidestepping `fs.protected_regular=1` which would block root from truncating a www-data-owned log file.

### Console and TTY Architecture (ttyd)

ttyd provides a browser-accessible terminal through lighttpd's reverse proxy.

**Binary:** `/usrdata/simpleadmin/console/ttyd` (ARM EABI, ttyd v1.7.7)
**Service:** `/lib/systemd/system/ttyd.service`

```ini
[Unit]
Description=TTYD Service
After=network.target

[Service]
Type=simple
ExecStartPre=/bin/sleep 5                    # Wait for other services to stabilize
ExecStart=/usrdata/simpleadmin/console/ttyd \
    -i 127.0.0.1 -p 8080 \                  # Localhost only (proxied via lighttpd)
    -t 'theme={"foreground":"white","background":"black"}' \
    -t fontSize=25 --writable \
    /usrdata/simpleadmin/console/ttyd.bash   # Shell script to execute
Restart=on-failure
```

**Shell wrapper** (`ttyd.bash`): Executes `/usrdata/simpleadmin/console/menu/start_menu.sh`

**Start menu** (`start_menu.sh`): Interactive color-coded menu with nested submenus:

```
┌─────────────────────────────────────┐
│   Welcome to Simple Console Menu     │
├─────────────────────────────────────┤
│ 1. Apps Menu                         │
│    ├── File Browser (mc)             │
│    ├── Disk Space (dfc)              │
│    ├── Task Manager (htop)           │
│    └── Speed Tests                   │
│ 2. Settings Menu                     │
│    ├── LAN Settings                  │
│    ├── Firewall/TTL Settings         │
│    ├── Change Admin Password         │
│    └── Change Root Password          │
│ 3. Toolkit Menu                      │
│    ├── Run Stable Toolkit            │
│    └── Run Dev Toolkit               │
│ 4. Exit (Root Shell)                 │
└─────────────────────────────────────┘
```

**Console login profile** (`/usrdata/simpleadmin/console/.profile`): Sets PATH to include `/opt/bin:/opt/sbin:/usrdata/root/bin` and auto-launches the start menu. This applies to both ttyd sessions and SSH logins.

> **GOTCHA:** The auto-menu breaks SCP file transfer (WinSCP hangs). Fix: set WinSCP shell to `/bin/bash --norc --noprofile`. See [Development Access](#development-access).

**Access flow:**
```
Browser → https://<modem-ip>/console
    → lighttpd (port 443, HTTPS + auth)
        → mod_proxy (WebSocket upgrade enabled)
            → ttyd (127.0.0.1:8080, localhost only)
                → /usrdata/simpleadmin/console/ttyd.bash
                    → start_menu.sh (interactive menu)
```

### SimpleFirewall Subsystem

SimpleFirewall provides basic iptables port blocking to restrict web UI access to trusted interfaces.

**Script:** `/usrdata/simplefirewall/simplefirewall.sh`
**Service:** `/lib/systemd/system/simplefirewall.service` (Type=oneshot, RemainAfterExit=yes)

```bash
#!/bin/bash
PORTS=("80" "443")  # Configurable via toolkit menu

# Allow on trusted interfaces
for port in "${PORTS[@]}"; do
    iptables -A INPUT -i bridge0 -p tcp --dport $port -j ACCEPT     # LAN bridge
    iptables -A INPUT -i eth0 -p tcp --dport $port -j ACCEPT        # Physical Ethernet
    iptables -A INPUT -i tailscale0 -p tcp --dport $port -j ACCEPT  # VPN (if installed)
done

# Block on all others (cellular, external)
for port in "${PORTS[@]}"; do
    iptables -A INPUT -p tcp --dport $port -j DROP
done
```

**Effect:** Web UI (ports 80/443) is only accessible from the LAN bridge, Ethernet, and Tailscale VPN interfaces. Cellular-side access is blocked.

The `PORTS` array is user-configurable through the toolkit's console menu or the `sfirewall_settings.sh` script.

### TTL Override Mechanism

TTL (Time To Live) override modifies outgoing IP packet headers to disguise tethered traffic on cellular networks.

**Script:** `/usrdata/simplefirewall/ttl-override` (start/stop/restart)
**Config:** `/usrdata/simplefirewall/ttlvalue` (plain text integer, `0` = disabled)
**Service:** `/lib/systemd/system/ttl-override.service`

```ini
[Unit]
Description=TTL Override
After=ql-netd.service          # Wait for cellular interfaces to exist
DefaultDependencies=no

[Service]
Type=oneshot
ExecStart=/usrdata/simplefirewall/ttl-override start
User=root
```

**TTL override script logic:**

```bash
case "$1" in
start)
    if (( $TTLVALUE > 0 )); then
        # IPv4: Set TTL on all outgoing rmnet interfaces
        iptables -t mangle -I POSTROUTING -o rmnet+ -j TTL --ttl-set ${TTLVALUE}
        # IPv6: Set Hop Limit on all outgoing rmnet interfaces
        ip6tables -t mangle -I POSTROUTING -o rmnet+ -j HL --hl-set ${TTLVALUE}
    fi
    ;;
stop)
    # Remove rules (silently ignore if not present)
    iptables -t mangle -D POSTROUTING -o rmnet+ -j TTL --ttl-set ${TTLVALUE} &>/dev/null || true
    ip6tables -t mangle -D POSTROUTING -o rmnet+ -j HL --hl-set ${TTLVALUE} &>/dev/null || true
    ;;
esac
```

The `rmnet+` wildcard matches all cellular data interfaces (multiple PDN support). Common TTL values: `64` (Linux default), `65` (common bypass), `128` (Windows default).

**Web UI integration:** The `set_ttl` CGI script stops the service, updates `/usrdata/simplefirewall/ttlvalue`, calls `ttl_script.sh`, then restarts the service. The `get_ttl_status` CGI script reads iptables mangle rules and returns JSON:

```json
{ "isEnabled": true, "ttl": 65 }
```

### SimpleUpdate System

The toolkit includes a self-updating daemon that can automatically update all components.

**Daemon:** `/usrdata/simpleupdates/simpleupdate`
**Config:** `/usrdata/simpleupdates/simpleupdate.conf`
**Service:** `/lib/systemd/system/simpleupdated.service`

```ini
[Unit]
Description=Simple Update Daemon
After=network.target

[Service]
Type=simple
ExecStart=/usrdata/simpleupdates/simpleupdate d    # 'd' = daemon mode
```

**Configuration options:**

```bash
CONF_ENABLED=yes               # Enable/disable updates
CHECK_AT_BOOT=yes              # Check immediately on startup
UPDATE_FREQUENCY=daily         # daily, weekly, monthly, or none
SCHEDULED_TIME=03:00           # 24-hour format (UTC)
WEEKLY_DAY=Mon                 # For weekly checks
MONTHLY_DATE=15                # For monthly checks
```

**Version tracking:** Each component has a `.rev` file containing an integer revision number:

| Component | Rev File | Update Script |
|-----------|----------|---------------|
| SimpleAdmin | `/usrdata/simpleadmin/.rev` | `update_simpleadmin.sh` |
| socat-at-bridge | `/usrdata/socat-at-bridge/.rev` | `update_socat-at-bridge.sh` |
| SimpleFirewall | `/usrdata/simplefirewall/.rev` | `update_simplefirewall.sh` |
| SSH | `/usrdata/sshd/.rev` | `update_sshd.sh` |

**Update check flow:**
1. Daemon reads local `.rev` file
2. Downloads remote `.rev` from GitHub
3. If `remote_rev > local_rev`, runs the component's update script
4. Each update script: stops services → downloads files → sets permissions → creates systemd units → starts services
5. Logs to `/tmp/simpleupdate.log` (trimmed to last 100 lines)

### Complete Boot Sequence

This is the full systemd boot order showing how all SimpleAdmin components start:

> ℹ️ NOTE: This tree reflects the **historical SimpleAdmin layout**. On a current, independent QManager install the `socat-*` services are **not** present — QManager talks to `/dev/smd11` directly via `qcmd` / `qmanager_atd`, so its services no longer order themselves after `socat-smd7-from-ttyIN2`; they order after `qmanager-setup.service` (rootfs remount + `/dev/smd11` perms) instead. The `socat-*` and `simple*` entries below are retained to document the foundation QManager was bootstrapped from.

```
Kernel boot → initrd → basic.target
    │
    ├── ql-netd.service                    (Qualcomm network daemon — modem ready)
    │
    ├── opt.mount                          (Bind mount /usrdata/opt → /opt; no After=/Before=)
    │   └── start-opt-mount.service        (oneshot fallback; never reaches active — F9)
    │
    ├── rc.unslung.service                 (Entware init.d: /opt/etc/init.d/rc.unslung start)
    │                                      (⚠ NO After= at all — indentation here is
    │                                       grouping, NOT an ordering guarantee)
    │
    ├── network.target                     (Network interfaces up)
    │
    └── multi-user.target
        │
        ├── socat-killsmd7bridge.service   (oneshot: kill port_bridge on smd7)
        │
        ├── socat-smd11.service            (socat PTY: /dev/ttyIN + /dev/ttyOUT)
        │   ├── socat-smd11-to-ttyIN       (cat /dev/smd11 > /dev/ttyIN)
        │   └── socat-smd11-from-ttyIN     (cat /dev/ttyIN > /dev/smd11)
        │
        ├── socat-smd7.service             (socat PTY: /dev/ttyIN2 + /dev/ttyOUT2)
        │   ├── socat-smd7-to-ttyIN2       (cat /dev/smd7 > /dev/ttyIN2)
        │   └── socat-smd7-from-ttyIN2     (cat /dev/ttyIN2 > /dev/smd7)
        │
        ├── simplefirewall.service         (oneshot: iptables port blocking rules)
        ├── ttl-override.service           (oneshot: iptables TTL rules on rmnet+)
        │
        ├── lighttpd.service               (HTTPS web server, After=opt.mount)
        ├── ttyd.service                   (Web terminal, 5s startup delay)
        │
        ├── simpleupdated.service          (Update daemon)
        │
        ├── qmanager-setup.service         (oneshot: remount rw, pre-create /tmp files)
        ├── qmanager-ping.service          (After=socat-smd7-from-ttyIN2)
        ├── qmanager-poller.service        (After=socat-smd7-from-ttyIN2, ping, setup)
        ├── qmanager-imei-check.service    (After=socat-smd7-from-ttyIN2, setup)
        ├── qmanager-tower-failover        (After=poller, socat-smd7-from-ttyIN2)
        └── qmanager-watchcat.service      (After=poller, socat-smd7-from-ttyIN2)
```

**Critical path for AT commands (current QManager):** `ql-netd` → `qmanager-setup` (remount rw + set `/dev/smd11` to `660 root:dialout`) → QManager services, which reach the modem on `/dev/smd11` through `qcmd` (via the `qmanager-atd` broker, which starts after `qmanager-setup`). Any failure setting up `/dev/smd11` permissions means AT commands are unavailable. (Historically, under SimpleAdmin the path ran `ql-netd` → `socat-killsmd7bridge` → `socat-smd7` → `socat-smd7-{to,from}-ttyIN2`; that socat chain is no longer used.)

**Web UI startup — what the units actually declare.** An earlier revision of this
document asserted a critical path of `opt.mount` → `rc.unslung` → `lighttpd` as
fact. **No unit enforces that order**, and stating it as one is very likely where
defect F8's original "the two lighttpds race as peers" framing came from. What the
units really say:

| Unit | Declared ordering |
| --- | --- |
| `opt.mount` | none — no `After=`, no `Before=`. Bind-mounts `/usrdata/opt` → `/opt`. Until commit `952309e` it was written with `WantedBy=multi-user.target` but **never enabled**, so it was not in the boot transaction at all |
| `start-opt-mount.service` | `After=network.target`. A `Type=oneshot` fallback that shells out to `systemctl start opt.mount`; it never reaches `active` (see F9) though the mount itself succeeds |
| `rc.unslung.service` | **no `After=` whatsoever.** `ExecStartPre=/bin/sleep 5`, then `/opt/etc/init.d/rc.unslung start` |
| `lighttpd.service` | `After=network.target opt.mount` — real, but inert for as long as `opt.mount` was unenabled |
| `ttyd.service` | its own 5s startup delay |

So the only ordering guarantee in this group is `lighttpd.service` after
`opt.mount`, and `rc.unslung.service` floats freely relative to both. If `/opt`
fails to mount, the lighttpd binary (`/opt/sbin/lighttpd`) is inaccessible and the
unit cannot start.

> ⚠️ `rc.unslung.service` starts Entware's own `S80lighttpd` init script, a **second**
> web server with a different config. On the RG501Q-EU it was measured taking port 80
> before QManager's server on one boot out of two. The installer now disables it. Full
> mechanism, measured timeline and current status: **F8** in
> [`docs/reference/platform-matrix.md`](./reference/platform-matrix.md).

**Measured RM520N-GL boot ordering (2026-08-25, serial `<rm520n-unit>`).** The tables
above describe what the units *declare*; this is what one real boot on the reference
device actually did. Times are monotonic — seconds since kernel boot — because these
devices have no battery RTC and their wall clock is still 1970 here.

| Unit | InactiveExit | ExecMainStart | ActiveEnter |
| --- | --- | --- | --- |
| `start-opt-mount.service` | 24.783 s | 24.783 s | 0 (oneshot; never reports active — F9) |
| `opt.mount` | 29.010 s | — | 29.523 s |
| `dropbear.service` | 29.165 s | — | 29.165 s |
| `rc.unslung.service` | 24.321 s | 30.055 s | 32.870 s |
| `lighttpd.service` | 30.692 s | 35.123 s | 35.123 s |

Two things to read off it. First, `rc.unslung` did reach `S80lighttpd` **before**
QManager's server had bound anything — F8's window is real on this device, not just
on the RG501Q-EU. Second, `opt.mount` had **no wants-symlink** here either; it was
reached only through the `start-opt-mount.service` wrapper. On a device that has not
yet had the F8 change applied, checking for that symlink is a false negative for
`opt.mount` specifically — a different trap from F12's `systemctl is-enabled`
mislabelling.

**Post-fix reboot, same device, 2026-08-25** (exec bit cleared, `opt.mount`
wants-symlink created):

| Unit | InactiveExit | ExecMainStart | ActiveEnter |
| --- | --- | --- | --- |
| `start-opt-mount.service` | 23.972 s | 23.971 s | 0 (F9) |
| `rc.unslung.service` | 23.345 s | 28.721 s | 31.730 s |
| `opt.mount` | 27.861 s | — | **28.404 s** |
| `dropbear.service` | 28.772 s | 28.772 s | 28.772 s |
| `lighttpd.service` | 28.562 s | 34.195 s | 34.195 s |

> ⚠️ **`rc.unslung.service` beat `opt.mount` to active by only 0.32 s** (28.404 s →
> 28.721 s). It reads `/opt/etc/init.d/rc.unslung`, a file that does not exist until
> that mount lands, and it declares no `After=` — only a hardcoded
> `ExecStartPre=/bin/sleep 5`. 0.32 s is the **worst measured margin** on either
> device, and `opt.mount` timing is known to be probabilistic (F11: 4.5 s–22.25 s
> across identical RG501Q-EU boots). Tracked as **F14**; deferred **on measured
> evidence** — `S51dropbear` and `S80lighttpd` are the only `S*` scripts on either
> device, so post-F8 a failure here cannot bring back the second web server and
> cannot cost SSH.

`dropbear.service` came up with `NRestarts=2` on this boot — **F10** reproducing on
the RM520N-GL, having previously only been seen on the RG501Q-EU.

> ℹ️ Three of the units in these tables — `rc.unslung.service`, `opt.mount` and
> `start-opt-mount.service` — were **mode `0666` in `/lib/systemd/system/`** on both
> devices: writable by any local user, on a rootfs the installer leaves mounted
> `rw`, and run as root at boot. The installer's heredocs wrote them with no
> `chmod`, so they inherited a `umask 0`. Fixed 2026-08-26 by
> `harden_entware_unit_modes()`, which chmods all three to a numeric `0644`
> unconditionally from `main()` so the correction also reaches existing devices
> over OTA. Full write-up as **F13** in
> [`docs/reference/platform-matrix.md`](./reference/platform-matrix.md).

> ℹ️ NOTE: the earlier RG501Q-derived boot-ordering figures in this section were
> never wrong about the *declarations*, but do not carry their RG501Q-EU timings over
> to the RM520N-GL. The two devices interleave `opt.mount` and `rc.unslung`
> differently, and F8's outcome turns entirely on that interleaving.

---

## Known Platform Quirks

### `fs.protected_regular=1` — Sticky Directory File Protection

The RM520N-GL kernel ships with `fs.protected_regular=1`. This Linux security feature restricts opening files with `O_CREAT` in world-writable, sticky-bit directories like `/tmp/`. The rule (`may_create_in_sticky()`, `fs/namei.c`) is:

> Opening is **blocked** unless `file_owner == dir_owner` **OR** `caller_uid == file_owner`.

Two details decide everything downstream, and both are easy to misread:

- The escape clause is `file_owner == **dir**_owner` — **not** `dir_owner == caller`.
- **There is no root override.** No capability exempts a caller from this check.

Since `/tmp` is owned by `root`:
- **www-data opening a root-owned file:** `file_owner` (root) matches `dir_owner` (root) — **ALLOWED** (subject to ordinary mode bits, so the file still needs the `w` bit for others)
- **Root opening a www-data-owned file:** neither clause holds — **BLOCKED** (`Permission denied`), at any mode including `0666`

> ⚠️ WARNING: earlier revisions of this document stated that pairing backwards and concluded that "all shared `/tmp` files must be `www-data`-owned". That is the opposite of correct, and it shipped three silent-failure bugs. The only ownership under which **both** UIDs can write a shared `/tmp` file is **`root:root` mode `0666`**. See [reference/tmp-file-ownership.md](reference/tmp-file-ownership.md) for the full protocol, the seeding contract, and the evidence.

Note also that a root-owned `0644` file blocks `www-data` through **plain Unix mode bits**, not through this sysctl. The two mechanisms are routinely conflated; they fail in opposite directions.

This affects **every file in `/tmp/` that both root processes (daemons, setup scripts) and `www-data` processes (CGI scripts via lighttpd) need to access**. Shell `>` and `>>` redirects include the `O_CREAT` flag internally, triggering this protection even on existing files. A `9>"$LOCK_FILE"` redirect used for `flock` serialization is especially affected.

**Affected shared files:**

| File | Purpose | Accessed By | Seeded as |
|------|---------|-------------|-----------|
| `/tmp/qmanager_at.pid` | Was the shell `qcmd`'s PID record; no longer seeded; nothing reads or writes it since the shell `qcmd` was retired (the broker keeps its PID in `/var/run/qmanager/atd.pid`) | — | `www-data:www-data 0666` |
| `/tmp/qmanager.log` | Centralized `qlog` output | All daemons (root) + log viewer CGI (www-data) | `root:root 0666` |
| `/tmp/qmanager_events.json` | Recent Activities NDJSON ring | Root daemons + every CGI that sources `events.sh` | `root:root 0666` |
| `/tmp/qmanager_profile_state.json` | Profile-apply progress | `qmanager_profile_apply` (both UIDs) + `profiles/*.sh` | `root:root 0666` |
| `/tmp/qmanager_profile_apply.pid` | Profile-apply singleton lock | `qmanager_profile_apply` (both UIDs) | `root:root 0666` |

The AT lock used to be in this table as a `www-data`-owned exception (root opened it read-only). Since T4.3 it is not in `/tmp` at all: it is `/run/qmanager_at/at.lock` (`root:dialout` 0640 in a `root:dialout` 0750 dir that only root writes), so `protected_regular` does not apply to it. See [AT Command Transport](reference/at-command-transport.md#the-at-lock-and-who-may-hold-it). Every genuinely dual-writer file is `root:root 0666`.

**Two-part fix (confirmed working in deployment):**

**1. Pre-create files with correct ownership.** The `qmanager_setup` boot service (systemd oneshot, runs as root before other QManager services) pre-creates these files, splitting them by who actually writes:

```bash
# qmanager_setup — pre-create shared /tmp files for fs.protected_regular
# root-owned: BOTH root daemons and www-data CGI write these. root:root 0666
# is the only ownership under which both UIDs can (see the rule above).
touch /tmp/qmanager.log /tmp/qmanager_events.json \
      /tmp/qmanager_profile_state.json /tmp/qmanager_profile_apply.pid
chown root:root /tmp/qmanager.log /tmp/qmanager_events.json \
      /tmp/qmanager_profile_state.json /tmp/qmanager_profile_apply.pid
chmod 666 /tmp/qmanager.log /tmp/qmanager_events.json \
      /tmp/qmanager_profile_state.json /tmp/qmanager_profile_apply.pid
```

> ⚠️ WARNING: seeding is only half the contract. Every writer of a seeded file must write **in place** (`>`, `>>`, `cat tmp > file`, `: >`) and never tmp-file + `mv`, and must never `rm` the file to reset it. `rename(2)` and `unlink(2)` both replace the seeded inode with one owned by whoever wrote it, at their umask — which locks the other UID out for the rest of the boot. See [reference/tmp-file-ownership.md](reference/tmp-file-ownership.md).

**2. Use read-only FD redirects for flock.** `9>"$LOCK_FILE"` fails for a cross-UID caller because shell `>` always passes `O_CREAT` to the `open()` syscall, regardless of whether the file exists. The fix in shell is to use `9<` (read-only open) instead of `9>`; the Rust `qmanager_atd` does the same with `OpenOptions::new().read(true)` and `O_NOFOLLOW | O_NONBLOCK`, never `create`:

```bash
# RM520N-GL — read-only FD, no O_CREAT
( flock_wait 9 "$LOCK_WAIT_LONG"; ...; ) 9<"$LOCK_FILE"

# OpenWRT — write FD works fine (no protected_regular)
( flock_wait 9 "$LOCK_WAIT_LONG"; ...; ) 9>"$LOCK_FILE"
```

This works because `flock()` operates on file descriptors, not files — it does not care whether the FD is opened for reading or writing. Read-only FDs have been valid for `flock` since Linux 2.6.12+. The lock file just needs to exist (handled by step 1).

> **WARNING:** Any new daemon or CGI script that creates shared files in `/tmp/` must follow this pattern: pre-create in `qmanager_setup` — `root:root 0666` if both UIDs write it, `www-data:www-data 0666` only if root's access is read-only — and open with `<` (not `>`) when using `flock`. Whoever creates the file first decides its ownership for the whole boot, so an unseeded shared file is a boot race one of the two UIDs silently loses.

> **NOTE:** This protection does NOT affect `/usrdata/` or `/etc/qmanager/` (neither has the sticky bit set). It is specific to `/tmp/` (and any other `+t` directories).

### `systemctl enable` Does Not Work for Boot Startup

On the RM520N-GL's minimal systemd, `systemctl enable` appears to succeed (service shows "enabled" in `systemctl status`) but **services do not actually start on boot**. The `WantedBy=` directives in `[Install]` sections are silently ignored.

**Root cause:** The systemd implementation on this platform does not process `[Install]` stanzas during `systemctl enable`. It marks the service as enabled in its database but does not create the symlinks that `multi-user.target` needs to pull services in at boot.

**Fix (confirmed working in deployment):** Create explicit symlinks directly into `multi-user.target.wants/`, following the pattern proven by SimpleAdmin on this same platform. The intermediate `qmanager.target` was dropped -- each service is symlinked directly into `multi-user.target.wants/`:

```bash
# Service files live in /lib/systemd/system/ (persistent on RM520N-GL rootfs)
UNIT_DIR="/lib/systemd/system"
WANTS_DIR="/lib/systemd/system/multi-user.target.wants"
mkdir -p "$WANTS_DIR"

# Symlink each service directly into multi-user.target.wants
ln -sf "$UNIT_DIR/qmanager-poller.service" "$WANTS_DIR/qmanager-poller.service"
ln -sf "$UNIT_DIR/qmanager-ping.service" "$WANTS_DIR/qmanager-ping.service"
# ... repeat for each service
```

**Boot chain:** `multi-user.target` --> individual services (via direct symlinks in `multi-user.target.wants/`).

**Runtime enable/disable:** `platform.sh` provides `svc_enable`/`svc_disable` functions that create/remove these symlinks (with sudo for www-data context). `systemctl enable/disable` is NOT used.

> **WARNING:** Do not rely on `systemctl enable` for boot persistence on the RM520N-GL. Always use `svc_enable`/`svc_disable` from `platform.sh` (or direct symlink creation in install scripts). `systemctl start/stop/restart` works fine for runtime control; only enable/disable is broken.

> **NOTE:** Service files are installed to `/lib/systemd/system/` (persistent rootfs); the wants directory is `/lib/systemd/system/multi-user.target.wants/`. Earlier revisions of this doc justified that by claiming `/etc/systemd/system/` is tmpfs and does not survive reboots — **that is false**. `/etc/systemd/system/` exists, sits on the same persistent `ubi2_0` volume as the rest of `/etc`, and is populated by the OEM. `/lib/systemd/system/` is the project convention (it matches where the OEM ships its own units and where `svc_enable`/`svc_disable` look), not a persistence workaround. Keep using it — but do not repeat the tmpfs rationale.

### `/dev/smd11` Permissions — udev Rule

QManager owns `/etc/udev/rules.d/99-qmanager-smd11.rules`, which fires on
every kernel `add` event for `smd11` and runs
`/usr/lib/qmanager/qmanager_smd11_udev.sh`. The helper sets the device to
`root:dialout` mode `660` so `www-data` (member of `dialout`) can open it
through `qcmd`.

Why udev instead of a one-shot at boot:

- On PRAIRE-derived platforms (e.g. RG502Q / RM502Q), the modem subsystem
  re-creates `/dev/smd11` *after* `qmanager-setup.service` runs, so the
  one-shot's `if [ -e /dev/smd11 ]` guard returns false and permissions are
  never set. udev fires the moment the device node exists.
- The rule also fires on in-session modem resets (firmware update,
  watchcat-triggered modem-only restart), restoring permissions without
  requiring a full system reboot.

The `qmanager_setup` one-shot retains the same `chown`/`chmod` as a
fallback in case udev hasn't loaded the rule yet. The two paths are
idempotent and never conflict.

The rule is removed by the uninstaller, which also reloads udev so the
removal takes effect immediately.

---

## AT Command Transport Layer

> ⚠️ HISTORICAL — ABANDONED APPROACH. This entire section documents the **socat-based PTY bridge** that was explored during the initial port to the RM520N-GL and then **abandoned**. It is **not** how QManager ships. The shipped transport is `qcmd`, a link to the Rust `qmanager_atd` binary, talking to `/dev/smd11` **directly** (through the broker daemon, or in-process when it is not running) — no socat, no PTY bridge, no `ttyIN`/`ttyOUT`/`ttyOUT2` — serialized by `flock` on `/run/qmanager_at/at.lock`. For the current transport see **[AT Command Transport](reference/at-command-transport.md)** and [CGI AT Command Execution](#cgi-at-command-execution) below. Treat every `socat`/`ttyOUT`/`microcom`/`atcmd` reference in this section as describing the abandoned design, not current behavior.
>
> The physical-layer facts in [Physical Layer: SMD Ports](#physical-layer-smd-ports) below (SMD character devices, `port_bridge`, `/dev/smd7` vs `/dev/smd11`) remain accurate; only the socat PTY layering that was built on top of them was abandoned.

This section is retained as historical background on why the PTY approach was rejected. During the port, the entire QManager backend communicated with the modem through AT commands, and the transport mechanism was the highest-risk area of the migration.

### Physical Layer: SMD Ports

The RM520N-GL exposes AT command channels as Shared Memory Driver (SMD) character devices — kernel-level IPC channels between the application processor and the modem baseband processor. Unlike the RM551E (where the host accesses the modem over USB CDC ACM), these are internal device files.

| Port | Path | Default State | Notes |
|------|------|---------------|-------|
| Primary | `/dev/smd7` | **Claimed** by `port_bridge` | Must kill `port_bridge` to use |
| Secondary | `/dev/smd11` | **Free** | Immediately available, no contention |

**`port_bridge`** is a Qualcomm process that runs at boot:

```
/usr/bin/port_bridge smd7 at_usb2 1
```

It bridges `/dev/smd7` to the USB-exposed AT port (`at_usb2`), making AT commands available to an external host over USB. Since QManager runs on the modem itself, this bridge is unnecessary and must be killed to reclaim `/dev/smd7`.

> **NOTE:** `/dev/smd11` is the safer default for QManager's poller. It requires no process killing and is available immediately at boot. Reserve `/dev/smd7` for secondary uses (e.g., a dedicated channel for user AT terminal commands).

### PTY Bridge Architecture

The raw SMD devices cannot be opened by multiple processes safely, and they lack terminal discipline (echo control, line buffering). The socat PTY bridge solves both problems by creating virtual TTY pairs that front-end the SMD devices.

```
                    socat PTY Pair                    cat Bridges
                ┌──────────────────┐          ┌────────────────────┐
                │                  │          │                    │
  Callers       │  /dev/ttyOUT     │          │                    │
  (microcom,    │  (readable side) │◄──PTY──► │  /dev/ttyIN        │
   atcmd, CGI)  │  echo=1, raw     │ loopback │  (writable side)   │
                │                  │          │  echo=0, raw       │
                └──────────────────┘          └──────┬─────────────┘
                                                     │
                                          ┌──────────┴──────────┐
                                          │                     │
                                    ┌─────▼──────┐     ┌───────┴────┐
                                    │ cat ttyIN   │     │ cat smd11  │
                                    │  > smd11    │     │  > ttyIN   │
                                    │ (cmd path)  │     │ (rsp path) │
                                    └─────┬──────┘     └───────┬────┘
                                          │                     │
                                          ▼                     ▲
                                    ┌─────────────────────────────┐
                                    │       /dev/smd11            │
                                    │   (modem AT processor)      │
                                    └─────────────────────────────┘
```

Key design details:

- **socat creates PTY pairs only** — it does NOT connect to the SMD device. It creates two linked pseudo-terminals (`/dev/ttyIN` + `/dev/ttyOUT` for smd11; `/dev/ttyIN2` + `/dev/ttyOUT2` for smd7).
- **Four `cat` processes do the actual bridging** — two per channel, one for each direction.
- **`echo=0` on the IN side** prevents command echo from being looped back.
- **`echo=1` on the OUT side** allows callers to see what they wrote (for interactive use).
- Both sides run in `raw` mode (no line discipline transformations).

> **WARNING:** This architecture means 7 processes (1 socat + 2 cats per channel, plus `killsmd7bridge`) must be running for AT commands to work. If any `cat` process dies, that direction of the bridge goes silent. The `BindsTo=` systemd directive handles automatic restart.

### Socat PTY Parameters Explained

The socat command line used by each bridge service:

```bash
/usrdata/socat-at-bridge/socat-armel-static -d -d \
    pty,link=/dev/ttyIN2,raw,echo=0,group=20,perm=660 \
    pty,link=/dev/ttyOUT2,raw,echo=1,group=20,perm=660
```

| Parameter | Meaning |
|-----------|---------|
| `-d -d` | Dual debug verbosity (logged to journal) |
| `pty` | Create a pseudo-terminal pair (master + slave) |
| `link=/dev/ttyIN2` | Create a symlink at this path to the PTY slave device |
| `raw` | Raw mode — no line discipline, no buffering, all bytes passed immediately. Critical because AT commands use `\r` (carriage return) not `\n` as line terminator |
| `echo=0` (IN side) | Disable local echo — prevents command echo from being looped back to the modem |
| `echo=1` (OUT side) | Enable echo — allows callers to see what they wrote (useful for interactive debugging) |
| `group=20` | Set PTY device group to GID 20 (dialout) — allows `www-data:dialout` (lighttpd) to access |
| `perm=660` | Permissions `rw-rw----` — owner and group can read/write, others cannot |

**Binary:** `/usrdata/socat-at-bridge/socat-armel-static` — statically linked ARM EABI binary (no shared library dependencies). Downloaded from the toolkit repository during installation.

**Process model:** socat runs continuously (`Restart=always`, `RestartSec=1s`). Each `ExecStartPost` includes `sleep 2s` to ensure the PTY device files exist before dependent `cat` bridge services start.

### Data Flow Diagram

Complete round-trip for an AT command sent via smd11:

```
1. Caller writes "AT+CSQ\r\n" to /dev/ttyOUT
                    │
2. socat PTY ───────┤ (loopback: ttyOUT ↔ ttyIN)
                    │
3. /dev/ttyIN receives "AT+CSQ\r\n"
                    │
4. cat /dev/ttyIN ──┤──► writes to /dev/smd11
                    │
5. Modem baseband processes AT+CSQ
                    │
6. /dev/smd11 ◄─────┤── modem writes "+CSQ: 20,99\r\nOK\r\n"
                    │
7. cat /dev/smd11 ──┤──► writes response to /dev/ttyIN
                    │
8. socat PTY ───────┤ (loopback: ttyIN ↔ ttyOUT)
                    │
9. /dev/ttyOUT now contains "+CSQ: 20,99\r\nOK\r\n"
                    │
10. Caller reads response from /dev/ttyOUT
```

For smd7, substitute: `ttyIN2`/`ttyOUT2` for `ttyIN`/`ttyOUT`, and `smd7` for `smd11`.

### AT Command Tools

Two tools are available for sending AT commands. QManager's CGI layer should use `microcom` (Approach A) for its superior timing characteristics.

#### microcom (Production — Recommended)

```bash
runcmd=$(echo -en "${command}\r\n" | microcom -t ${wait_time} /dev/ttyOUT2)
```

- BusyBox minimal terminal emulator
- `-t` accepts timeout in **milliseconds**
- Adaptive wait strategy: starts at 200ms, increments 1ms per retry until `OK` or `ERROR` is found in output
- No background processes spawned
- **Synchronous** — blocks until response or timeout

Used by: `get_atcommand`, `send_sms` (the production CGI scripts).

#### atcmd / atcmd11 (Interactive — Not Recommended for CGI)

```bash
# atcmd targets /dev/ttyOUT2 (smd7 bridge)
atcmd 'AT+CSQ'

# atcmd11 targets /dev/ttyOUT (smd11 bridge)
atcmd11 'AT+CSQ'
```

- Two modes: single-command (with argument) and interactive REPL (no argument)
- Single-command mode: configures stty, flushes device, echoes command, spawns background `cat` to tmpfile, polls for `OK`/`ERROR` with **1-second sleep** granularity
- **No hard timeout** — infinite loop until response marker found (can hang forever)
- **No file locking** — concurrent calls produce garbage
- **ANSI color codes in output** — must be stripped with `awk '{ gsub(/\x1B\[[0-9;]*[mG]/, "") }1'`

**atcmd internals:** Before sending, the script configures the TTY device with raw terminal settings:

```bash
stty -F /dev/ttyOUT cs8 115200 ignbrk -brkint -icrnl -imaxbel \
    -opost -onlcr -isig -icanon -iexten -echo -echoe -echok \
    -echoctl -echoke noflsh -ixon -crtscts
```

Then sends the command and reads the response:

```bash
echo -e "AT+CGMM\r" > /dev/ttyOUT           # Write with carriage return
tmpfile=$(mktemp)
cat /dev/ttyOUT > "$tmpfile" &               # Background reader
CAT_PID=$!
while ! grep -qe "OK" -e "ERROR" "$tmpfile"; do
    sleep 1                                   # Poll every 1 second
done
kill $CAT_PID                                 # Kill reader when done
```

Both `atcmd` and `atcmd11` target `/dev/ttyOUT` (smd11 channel). They are functionally identical — `atcmd11` is an alias.

> **WARNING:** The existing `user_atcommand` CGI script uses `atcmd` with a quoting bug: `'$x'` (single quotes) prevents variable expansion, so the actual AT command is never sent. This endpoint is effectively broken.

### Systemd Service Dependency Graph

```
multi-user.target
│
├── socat-killsmd7bridge.service
│   Type=oneshot, RemainAfterExit=yes
│   No After= (runs ASAP)
│   ExecStart: pkill -f "/usr/bin/port_bridge smd7 at_usb2 1"
│   Purpose: Free /dev/smd7 from Qualcomm's USB-AT bridge
│
├── socat-smd11.service
│   After=ql-netd.service
│   Restart=always, RestartSec=1s
│   ExecStart: socat (creates /dev/ttyIN + /dev/ttyOUT)
│   ExecStartPost: sleep 2s (wait for PTY creation)
│   │
│   ├── socat-smd11-to-ttyIN.service
│   │   BindsTo=socat-smd11.service
│   │   ExecStart: cat /dev/ttyIN > /dev/smd11
│   │
│   └── socat-smd11-from-ttyIN.service
│       BindsTo=socat-smd11.service
│       ExecStart: cat /dev/smd11 > /dev/ttyIN
│
└── socat-smd7.service
    After=ql-netd.service
    Restart=always, RestartSec=1s
    ExecStart: socat (creates /dev/ttyIN2 + /dev/ttyOUT2)
    │
    ├── socat-smd7-to-ttyIN2.service
    │   BindsTo=socat-smd7.service
    │   ExecStart: cat /dev/ttyIN2 > /dev/smd7
    │
    └── socat-smd7-from-ttyIN2.service
        BindsTo=socat-smd7.service
        ExecStart: cat /dev/smd7 > /dev/ttyIN2
```

**Critical dependency:** `After=ql-netd.service` — Qualcomm's network daemon (`ql-netd`) must be running before the AT bridge starts. `ql-netd` manages the cellular data path and initializes the baseband. Starting the AT bridge before `ql-netd` can cause SMD read failures or stale responses.

**`BindsTo=` semantics:** If the parent socat service stops or fails, all child `cat` bridge services are automatically stopped too. Combined with `Restart=always` on the socat service, this provides automatic recovery of the entire bridge stack.

### QManager qcmd Integration

> ⚠️ HISTORICAL — this subsection describes the pre-broker `qcmd` that wrapped `sms_tool` over the socat PTY bridge. `sms_tool` and `atcli_smd11` were removed on 2026-10-29, and `qcmd` now talks to the `qmanager_atd` broker (or runs in-process) on `/dev/smd11` directly. The diagrams, timeouts, PID-file details and boot-dependency chain below are stale. For the current contract see [AT Command Transport](reference/at-command-transport.md) and [BACKEND.md §5.5](BACKEND.md#55-helper-utilities).

QManager uses `qcmd` as the single serialized entry point for all AT commands. Understanding how it interacts with the socat bridge is critical for debugging.

**Architecture:**

```
┌────────────────────────────────────────────────────────────┐
│  All QManager AT Callers                                    │
│  ├─ qmanager-poller (every 30s)                            │
│  ├─ QManager web UI CGI scripts                            │
│  ├─ qmanager-tower-failover (on demand)                    │
│  ├─ qmanager-watchcat (periodic pings)                     │
│  └─ qmanager-imei-check (at boot)                          │
│       ↓                                                    │
│  qcmd "AT+COMMAND"   [unified interface]                   │
│       ↓                                                    │
│  /tmp/qmanager_at.lock   [flock-based serialization]       │
│       ↓                                                    │
│  sms_tool -d /dev/ttyOUT2 at "AT+COMMAND"                  │
│       ↓                                                    │
│  /dev/ttyOUT2 → socat PTY → /dev/smd7 → modem             │
└────────────────────────────────────────────────────────────┘
```

#### flock Serialization

Lock file: `/tmp/qmanager_at.lock` (pre-created by `qmanager_setup` with 666 permissions and `www-data` ownership — required for `fs.protected_regular`).

```bash
# Read-only FD (9<) to avoid O_CREAT — mandatory on RM520N-GL
( flock_wait 9 "$LOCK_WAIT_SHORT"; sms_tool -d /dev/ttyOUT2 at "$CMD"; ) 9<"$LOCK_FILE"
```

Lock wait strategy: custom `flock_wait()` function polls `flock -x -n` every 1 second up to the timeout, rather than using `flock -w` (which may not be available in all BusyBox versions).

Default timeouts: `LOCK_WAIT_SHORT=5s` (normal commands), `LOCK_WAIT_LONG=10s` (long commands).

#### Short vs Long Command Paths

| Path | Commands | Timeout | Mechanism |
|------|----------|---------|-----------|
| **Short** | `AT+CSQ`, `AT+CGMM`, most commands | 3s | `timeout 3 sms_tool -d /dev/ttyOUT2 at "$CMD"` |
| **Long** | `AT+QSCAN`, `AT+QSCANFREQ` | 240s | Direct PTY I/O with polling (bypasses sms_tool) |

**Why long commands bypass sms_tool:** `sms_tool` has a hardcoded read timeout of ~5 seconds, insufficient for `AT+QSCAN` (30-180s). For long commands, `qcmd` writes directly to the PTY and uses a background `cat` reader with a polling loop:

```bash
_run_long_at() {
    printf '%s\r' "$CMD" > /dev/ttyIN2          # Write directly to PTY input
    cat /dev/ttyOUT2 > "$tmpfile" &              # Background reader (no timeout)
    CAT_PID=$!
    # Poll for OK/ERROR every 1s, up to 240s
    while ! grep -qe "OK" -e "ERROR" "$tmpfile"; do
        sleep 1
        elapsed=$((elapsed + 1))
        [ "$elapsed" -ge 240 ] && break
    done
    kill "$CAT_PID" 2>/dev/null
}
```

The broker raises the root-only flag `/run/qmanager_at/long_running` while a long command is active, so other callers can detect it and back off; see [reference/at-command-transport.md](reference/at-command-transport.md#the-long-command-flag-trust-rule).

#### Exit Codes

| Code | Meaning |
|------|---------|
| 0 | Success (response contains OK) |
| 1 | Command returned ERROR |
| 2 | Lock timeout (modem busy — another qcmd is running) |
| 3 | Modem not ready (AT device not found) |
| 4 | Command timeout (no response within timeout period) |

#### Stale Lock Recovery

Each `qcmd` invocation records its PID in `/tmp/qmanager_at.pid`. If a subsequent call finds the lock held but the recorded PID no longer exists (`kill -0` check fails or `/proc/$pid` not found), the lock is treated as stale and cleaned up. This handles crashed `sms_tool` processes.

#### Boot Dependencies

All QManager services declare `After=socat-smd7-from-ttyIN2.service` to ensure the smd7 bridge is fully operational before any AT commands are attempted:

```
socat-smd7-from-ttyIN2.service (bridge ready)
    ↓
qmanager-setup.service (pre-create /tmp files, oneshot)
    ↓
qmanager-ping.service
    ↓
qmanager-poller.service → qmanager-tower-failover.service
                        → qmanager-watchcat.service
```

### Socat-AT-Bridge Installation

The bridge is installed by `update_socat-at-bridge.sh`, called during both fresh installs and updates.

**Installation flow:**

1. **Stop and remove existing services:**
   ```bash
   systemctl stop socat-smd11 socat-smd11-to-ttyIN socat-smd11-from-ttyIN
   systemctl stop socat-smd7 socat-smd7-to-ttyIN2 socat-smd7-from-ttyIN2
   systemctl stop socat-killsmd7bridge
   rm /lib/systemd/system/socat-*.service
   systemctl daemon-reload
   rm -rf /usrdata/socat-at-bridge
   ```

2. **Download components to `/usrdata/socat-at-bridge/`:**
   - `socat-armel-static` — Static ARM socat binary
   - `killsmd7bridge` — port_bridge cleanup script
   - `atcmd`, `atcmd11` — Interactive AT command wrappers
   - All systemd unit files to `systemd_units/` subdirectory

3. **Set permissions and create symlinks:**
   ```bash
   chmod +x socat-armel-static killsmd7bridge atcmd atcmd11
   ln -sf /usrdata/socat-at-bridge/atcmd /bin
   ln -sf /usrdata/socat-at-bridge/atcmd11 /bin
   ```

4. **Install systemd units:**
   ```bash
   cp /usrdata/socat-at-bridge/systemd_units/*.service /lib/systemd/system/
   # Create direct symlinks (systemctl enable doesn't work — see Known Quirks)
   ln -sf /lib/systemd/system/socat-killsmd7bridge.service /lib/systemd/system/multi-user.target.wants/
   ln -sf /lib/systemd/system/socat-smd11.service /lib/systemd/system/multi-user.target.wants/
   # ... (repeat for all 7 services)
   ```

5. **Start services in dependency order:**
   ```bash
   systemctl daemon-reload
   systemctl start socat-smd11         # Create PTY pair for smd11
   sleep 2s
   systemctl start socat-smd11-to-ttyIN socat-smd11-from-ttyIN
   systemctl start socat-killsmd7bridge  # Kill port_bridge
   sleep 1s
   systemctl start socat-smd7          # Create PTY pair for smd7
   sleep 2s
   systemctl start socat-smd7-to-ttyIN2 socat-smd7-from-ttyIN2
   ```

**The `killsmd7bridge` script:**

```bash
#!/bin/bash
pkill -f "/usr/bin/port_bridge smd7 at_usb2 1"
```

One-shot: kills the Qualcomm `port_bridge` process that claims smd7 at boot. Must run before `socat-smd7.service` attempts to use `/dev/smd7`. The `port_bridge` process does not respawn after being killed.

**Verification after install:**
```bash
ls -la /dev/ttyIN2 /dev/ttyOUT2 /dev/ttyIN /dev/ttyOUT   # PTY devices exist
systemctl status socat-smd7 socat-smd7-from-ttyIN2         # Services active
echo -e "AT\r" | microcom -t 500 /dev/ttyOUT2              # AT command works
```

### Troubleshooting: AT Bridge

| Symptom | Diagnosis | Fix |
|---------|-----------|-----|
| `ERROR: AT device /dev/ttyOUT2 not found` | socat-smd7 not running | `systemctl status socat-smd7` → `systemctl restart socat-smd7` |
| AT commands hang (timeout) | Bridge cat processes died | `systemctl restart socat-smd7-from-ttyIN2 socat-smd7-to-ttyIN2` |
| `/dev/ttyIN2` doesn't exist | port_bridge still holds smd7 | `ps aux \| grep port_bridge` → `/usrdata/socat-at-bridge/killsmd7bridge` → restart socat-smd7 |
| `qcmd` returns `modem_busy` repeatedly | Stale lock from crashed sms_tool | `pkill -9 sms_tool; rm /tmp/qmanager_at.pid` |
| Modem not responsive at all | Baseband not initialized | Check `systemctl status ql-netd` — may need modem reboot |
| Permission denied on `/tmp/qmanager_at.lock` | fs.protected_regular blocking www-data | `chown www-data:www-data /tmp/qmanager_at.lock; chmod 666 /tmp/qmanager_at.lock` |

**Performance characteristics:**

| Command Type | Typical Latency | Notes |
|--------------|----------------|-------|
| Simple query (`AT`, `AT+CSQ`) | 50-100ms | Fastest possible round-trip |
| Status query (`AT+QENG`) | 100-500ms | Varies with network state |
| SMS operations | 200ms-2s | Depends on network |
| Cell scan (`AT+QSCAN`) | 30-180s | Full frequency sweep |

**Resource overhead:** The entire bridge stack (2 socat processes + 4 cat processes) uses ~5 MB RAM and <1% CPU at idle. The `cat` processes block on read and consume no CPU until data arrives.

### Porting Considerations: AT Transport

This was the highest-risk area of the port. The entire QManager backend communicates through `qcmd`, which originally wrapped `sms_tool` over USB on OpenWRT.

#### 1. `qcmd` — RM520N-GL Variant (COMPLETE)

> ⚠️ SUPERSEDED: The socat-based design above is not how QManager ships. The shipped `qcmd` is a symlink to the Rust `qmanager_atd` binary, which talks to **`/dev/smd11` directly** — no socat, no `ttyOUT2` — with `flock` serialization on `/run/qmanager_at/at.lock`. Current contract: [AT Command Transport](reference/at-command-transport.md).

Key design decisions (current implementation):
- **`qcmd` → `qmanager_atd` on `/dev/smd11`** — direct SMD access through the broker daemon, or in-process when it is not running. The device path is fixed in the binary. (Earlier releases shipped a shell `qcmd` over `atcli_smd11`, and an interim variant used `sms_tool` on the smd7 PTY bridge; both are gone.)
- **The binary is bundled** as a static ARM build in `dependencies/` — installed by the install script, no internet required. SMS goes through `qsms`, another link to the same binary.
- **`flock` with read-only FD** (`9<"$LOCK_FILE"`) for any shell caller that takes the lock itself, to avoid `fs.protected_regular` issues (see Known Platform Quirks).
- **Long command detection:** `QSCAN`, `QSCANFREQ`, `QFOTADL`, `COPS=2`, `COPS=0`, plus patterns in `/etc/qmanager/long_commands.list`, get a 300 s exchange deadline and make short commands answer `modem_busy` at once.

> **CRITICAL: `flock` is mandatory.** Unlike the RM551E (where `sms_tool` implicitly serializes access), the RM520N-GL's PTY bridge has no locking. Concurrent AT commands from the poller, CGI scripts, and user terminal will interleave on the wire, producing corrupt responses. Every AT access must go through the single locked `qcmd` wrapper.

#### 2. Compound AT command support

The RM520N-GL modem firmware supports semicolon-batched commands (same as RM551E):

```
AT+CSQ;+QTEMP;+QUIMSLOT?
```

The existing compound-AT batching strategy from QManager's poller should work unchanged, but the wrapper must hold the `flock` for the entire batch duration to prevent interleaving.

#### 3. Dual-channel strategy

With two independent SMD channels, QManager could dedicate each to a specific purpose:

| Channel | Device | Use Case |
|---------|--------|----------|
| smd11 (`/dev/ttyOUT`) | Primary | Poller (Tier 1/2/Boot), CGI read commands |
| smd7 (`/dev/ttyOUT2`) | Secondary | User AT terminal, long-running commands (QSCAN), write operations |

This eliminates contention between the high-frequency poller and user-initiated commands. Each channel needs its own `flock` file.

#### 4. Timeout handling

The `microcom` approach with adaptive wait is superior to `atcmd`'s 1-second polling. However, some commands need longer timeouts:

| Command | Expected Duration | Recommended Timeout |
|---------|-------------------|---------------------|
| `AT+CSQ`, `AT+QTEMP` | <100ms | 2000ms (default) |
| `AT+QENG="servingcell"` | 100-500ms | 3000ms |
| `AT+QSCAN` (cell scan) | 30-120s | 180000ms |
| `AT+EGMR=1,7,"..."` (IMEI write) | 1-5s | 10000ms |
| `AT+CFUN=0` / `AT+CFUN=1` | 2-10s | 15000ms |

The `qcmd` wrapper should accept an optional timeout parameter or use command-specific defaults.

---

## System Architecture

### Platform Specs

| Property | Value |
|----------|-------|
| SoC | Qualcomm SDXLEMUR |
| Kernel | Linux 5.4.180 |
| Architecture | ARMv7l (32-bit ARM) |
| C library | glibc 2.27 |
| Init system | systemd |
| Shell | `/bin/bash` (native) |
| Root FS | Read-only by default |
| Writable partition | `/usrdata/` |

> **NOTE:** The ARMv7l (32-bit) architecture affects binary compatibility. Any precompiled tools (like `nfqws` for the Video Optimizer feature) must be compiled for ARM32, not ARM64. The existing `qmanager_dpi_install` script's architecture detection logic will need updating.

### Filesystem Layout

```
/                           ← ubifs (ubi0:rootfs), boots read-only (`ro` in /proc/cmdline)
│                             mount -o remount,rw / before writes, sync after,
│                             never remount back to ro (BACKEND.md §2.1)
├── bin/
│   ├── bash                ← Native bash (not BusyBox)
│   ├── systemctl           ← systemd control (NOTE: /bin/, not /usr/bin/)
│   ├── ln                  ← Used by svc_enable (full path: /bin/ln)
│   └── rm                  ← Used by svc_disable (full path: /bin/rm)
├── sbin/
│   └── reboot              ← Symlink to /bin/systemctl
├── dev/
│   ├── smd7                ← Primary AT channel (raw SMD)
│   ├── smd11               ← Secondary AT channel (raw SMD)
│   ├── ttyIN, ttyOUT       ← socat PTY pair for smd11
│   └── ttyIN2, ttyOUT2     ← socat PTY pair for smd7
├── etc/                    ← SEPARATE MOUNT: /dev/ubi2_0 ubifs, rw at boot,
│   │                         PERSISTENT (not tmpfs, not part of rootfs)
│   ├── data/
│   │   └── mobileap_cfg.xml  ← LAN/DHCP config (xmllint; xmlstarlet is NOT installed)
│   ├── systemd/system/     ← exists and persists, but QManager ships units to
│   │                         /lib/systemd/system by convention
│   ├── machine-id          ← the one volatile item: single-file ro tmpfs bind
│   └── qmanager/           ← QManager config — persists because ALL of /etc does
├── lib/
│   └── systemd/system/     ← ON rootfs — service files and symlinks PERSIST
│       └── multi-user.target.wants/  ← Boot symlinks (svc_enable/svc_disable)
├── opt/ → /usrdata/opt     ← Entware (bind mount)
│   ├── bin/                ← Entware binaries (incl. sudo)
│   ├── sbin/               ← Entware system binaries
│   └── etc/lighttpd/       ← Web server config
├── usr/
│   ├── bin/
│   │   ├── port_bridge     ← Qualcomm USB-AT bridge (killed at boot)
│   │   ├── socat-armel-static  ← Static socat binary
│   │   ├── atcmd            ← AT tool for smd7
│   │   └── atcmd11          ← AT tool for smd11
│   └── sbin/
│       ├── iptables         ← Firewall (www-data reaches it only via qmanager_fw_apply)
│       └── ip6tables        ← IPv6 firewall
├── usrdata/                ← Persistent writable partition
│   ├── opt/                ← Entware installation
│   ├── simplefirewall/     ← TTL value, firewall scripts
│   └── ...
└── tmp/                    ← Tmpfs (volatile, always writable)
    └── watchcat.json       ← Watchdog state
```

#### Filesystem Persistence Model

| Mount point | Type | Persists? | Notes |
|-------------|------|-----------|-------|
| `/` (rootfs) | ubifs (`ubi0:rootfs`) | **Yes** | Boots **`ro`** — proof is `ro` in `/proc/cmdline`, not `/proc/mounts` (which shows QManager's own boot-time remount) and **not** the `assert=read-only` mount option, which is UBIFS's assertion-failure policy and appears on `rw` volumes too. `mount -o remount,rw /` before writes, never back to `ro` — [BACKEND.md §2.1](BACKEND.md#21-rootfs-mount-mode-contract) |
| `/lib/systemd/system/` | On rootfs | **Yes** | Service files and boot symlinks survive reboots |
| `/etc/` | ubifs (`/dev/ubi2_0`) | **Yes** | Separate mount, **`rw` from boot, no remount needed**. Not tmpfs — verified by planting a marker file, rebooting, and reading it back (2026-08-10) |
| `/etc/qmanager/` | ubifs (`/dev/ubi2_0`) | **Yes** | Not an exception and **not** on the rootfs — it persists because all of `/etc/` does. Same device id as `/usrdata` |
| `/etc/machine-id` | tmpfs (`ro` bind) | **No** | The only volatile path under `/etc/` |
| `/usrdata/` | Persistent partition | **Yes** | Primary writable storage for config, Entware, etc. |
| `/tmp/` | tmpfs | **No** | Always writable, volatile |

> **WARNING:** Always run `sync` after writing to the rootfs before rebooting. ubifs writes may not flush to NAND immediately, and data written just before reboot can be lost.

**Key difference from OpenWRT:** On OpenWRT, `/etc/config/` (UCI) is the canonical config store and survives reboots via the overlay filesystem. On the RM520N-GL there is no overlay — `/etc/` is a plain persistent ubifs mount (`/dev/ubi2_0`, the same volume as `/usrdata`), mounted `rw` at boot. QManager's config directory `/etc/qmanager/` therefore persists for the ordinary reason: the filesystem under it is persistent. Bulk data lives under `/usrdata/` for space budgeting, not persistence.

> **Historical correction:** every "`/etc` is tmpfs / volatile / lost on reboot" statement in earlier revisions of this document was wrong. The rootfs `ro` boot contract is real and unchanged — the two facts were conflated. See the verification note below.

**How this was verified (2026-08-10, live RM520N-GL):** `stat -c %d` reports the same device id for `/etc`, `/etc/qmanager`, `/etc/data`, `/etc/systemd/system`, `/usrdata` and `/opt`, and a different one for `/` and `/lib/systemd/system`. `/proc/mounts` shows `/dev/ubi2_0 /etc ubifs rw`. A marker file written to `/etc/`, plus one each to `/usrdata/`, `/var/lib/` and `/tmp/`, survived a real reboot in `/etc/` and `/usrdata/` (still carrying the *previous* boot's `boot_id`) and was gone from `/var/lib/` and `/tmp/`. `qmanager_setup` contains exactly one remount, `mount -o remount,rw /` — nothing remounts `/etc`.

### Service Hierarchy

> ⚠️ HISTORICAL — this tree is the SimpleAdmin-era layout (socat bridges, `ttyd.service`, `simplefirewall.service`, `ttl-override.service`). Current QManager units (27 `qmanager-*` units plus `lighttpd`/`tailscaled`) are listed in [ARCHITECTURE.md](ARCHITECTURE.md#daemon-architecture) and [BACKEND.md §6](BACKEND.md#6-systemd-services).

```
systemd
├── ql-netd.service              ← Qualcomm network daemon (MUST start first)
│   ├── socat-smd11.service      ← AT bridge for smd11
│   │   ├── socat-smd11-to-ttyIN.service
│   │   └── socat-smd11-from-ttyIN.service
│   ├── socat-smd7.service       ← AT bridge for smd7
│   │   ├── socat-smd7-to-ttyIN2.service
│   │   └── socat-smd7-from-ttyIN2.service
│   └── socat-killsmd7bridge.service (oneshot)
│
├── opt.mount                    ← Bind-mount /usrdata/opt → /opt
│   └── rc.unslung.service       ← Entware startup
│       ├── lighttpd.service     ← Web server (HTTP→HTTPS, CGI)
│       └── sshd.service         ← SSH access
│
├── simplefirewall.service       ← Port blocking, TTL rules
├── ttl-override.service         ← iptables TTL on rmnet+
├── ttyd.service                 ← Web terminal (port 8080)
└── tailscaled.service           ← Tailscale VPN
```

### Package Management (Entware)

Entware is the RM520N-GL's equivalent of OpenWRT's built-in opkg. It is installed at `/usrdata/opt` and bind-mounted to `/opt` via a systemd `.mount` unit.

Packages available via Entware that QManager depends on or could use:

| Package | Purpose | Notes |
|---------|---------|-------|
| `lighttpd` | Web server | Replaces uhttpd |
| `sudo` | Privilege escalation for CGI | `www-data` needs root for iptables |
| `xmlstarlet` | LAN config editing | Parses `mobileap_cfg.xml` |
| `curl` | HTTP client (full, not BusyBox) | Preferred but not required — install/OTA auto-detects `curl` or `wget` |
| `openssh` | SSH server | Already available |
| `jq` | JSON processing | **No regex** — built without oniguruma (verified) |

> **VERIFIED (2026-07-27):** Entware's `jq` on RM520N-GL is **1.7.1 built WITHOUT the ONIGURUMA regex library**, same as OpenWRT's. Every regex builtin — `test`, `match`, `capture`, `scan`, `split/2`, `splits`, `sub`, `gsub` — parses fine but **aborts at runtime**:
>
> ```
> jq: error (at <stdin>:1): jq was compiled without ONIGURUMA regex library.
> match/test/sub and related functions are not available.
> ```
>
> **The trap:** `jq -n builtins` still *lists* `gsub/2`, `test/1`, `match/2` and friends, because the names are registered even though the implementation is compiled out. So `builtins` is **useless as a capability probe** — the only reliable check is actually calling one.
>
> Do the string work outside jq instead: `tr` for character deletion, `sed`/`awk` for pattern edits (awk's own `gsub` is a *different, unrelated* builtin and is always available), and jq's non-regex primitives — `split/1` (literal separator), `ltrimstr`, `rtrimstr`, `startswith`, `endswith`, `contains`, `index`, `ascii_downcase`.
>
> This bit once for real: `migrate_sim_registry()` in `install_rm520n.sh` trimmed with `gsub("^[ \t\r]+|[ \t\r]+$";"")` and failed on every device, and because its stderr was sent to `/dev/null` the installer only printed a generic `WARNING: failed to seed sim_registry.json`. **Never `2>/dev/null` a jq call whose failure you report** — capture stderr into the warning instead.

---

## CGI and Web UI Layer

### Web Server: lighttpd

The RM520N-GL uses lighttpd (from Entware) instead of OpenWRT's uhttpd. Key configuration differences:

| Aspect | uhttpd (RM551E) | lighttpd (RM520N-GL) |
|--------|-----------------|----------------------|
| HTTPS | Self-signed cert, built-in | Self-signed cert, `mod_openssl` |
| Auth | QManager's cookie-based sessions | HTTP Basic Auth (`.htpasswd`) |
| CGI | Built-in interpreter support | `mod_cgi` module |
| Reverse proxy | Not used | `/console` → ttyd on 127.0.0.1:8080 |
| Process user | root (typically) | `www-data:dialout` |

**Process permissions:** lighttpd runs as `www-data:dialout`. The `dialout` group grants access to `/dev/smd11` (AT transport device). For operations requiring root (iptables, service management, OTA updates), sudoers rules in the `qmanager` drop-in (`/opt/etc/sudoers.d/qmanager` with Entware sudo) allow specific commands:

```
# OTA update worker (CGI invokes via sudo -n; worker creates log as root)
www-data ALL=(root) NOPASSWD: /usr/bin/qmanager_update

# PATH for every www-data sudo call
Defaults:www-data secure_path="/opt/bin:/opt/sbin:/usr/bin:/usr/sbin:/bin:/sbin"

# Service control + boot persistence (platform.sh svc_* functions, via a validating helper)
www-data ALL=(root) NOPASSWD: /usr/bin/qmanager_svc

# Firewall (allow-listed helper), reboot (no arguments), SSH password
www-data ALL=(root) NOPASSWD: /usr/bin/qmanager_fw_apply
www-data ALL=(root) NOPASSWD: /sbin/reboot ""
www-data ALL=(root) NOPASSWD: /usr/bin/qmanager_set_ssh_password

# Schedule timer arm helpers (systemd OnCalendar timers replace the dead crond)
www-data ALL=(root) NOPASSWD: /usr/bin/qmanager_scheduled_reboot_arm
www-data ALL=(root) NOPASSWD: /usr/bin/qmanager_tower_schedule_arm
```

> **WARNING: full absolute paths, always.** sudoers grants match the exact command path, so every `$_SUDO` command in `platform.sh` **must use the full path** the grant names. Key paths: `systemctl` is at `/bin/systemctl` (not `/usr/bin/systemctl`), `reboot` is at `/sbin/reboot`, the helpers are `/usr/bin/qmanager_svc` and `/usr/bin/qmanager_fw_apply`. The `$_SYSTEMCTL`, `$_QM_SVC` and `$_QM_FW` variables in `platform.sh` centralize them. (Older notes here claimed Entware's sudo has a restrictive `secure_path`; the drop-in's own comment records that this sudo, 1.8.31, has **none**, which is why the drop-in now sets one for `www-data`.)

QManager's `platform.sh` provides wrapper functions (`svc_start`, `svc_stop`, `run_iptables`, `run_reboot`, etc.) that pick the right privileged path automatically: as root they call `systemctl` / `iptables` directly, as `www-data` they go through `qmanager_svc` / `qmanager_fw_apply` (or the exact `tailscaled` lines). CGI scripts should use these wrappers, never bare commands.

### CGI AT Command Execution

QManager standardizes on `qcmd` for all AT command execution in CGI scripts and daemons:

```bash
result=$(qcmd 'AT+QENG="servingcell"')
```

`qcmd` (a link to `qmanager_atd`) reaches `/dev/smd11` directly with `flock` serialization. Never use `microcom`, `atcmd`, or direct `/dev/smd11` access from CGI scripts — always go through `qcmd`.

> **Historical note:** The original RM520N-GL firmware used `microcom` on `/dev/ttyOUT` (socat PTY bridge) and a broken `atcmd` wrapper. QManager replaces both with `qcmd` (first over `atcli_smd11`, now over `qmanager_atd`), eliminating the socat bridge dependency entirely.

### Existing CGI Endpoints

The RM520N-GL ships with these CGI endpoints. They represent the existing firmware's capabilities and are useful as a reference for what functionality exists, but QManager will replace them with its own CGI layer.

| Script | Method | AT Tool | Function |
|--------|--------|---------|----------|
| `get_atcommand` | `GET ?atcmd=` | microcom | General AT command execution |
| `user_atcommand` | `GET ?atcmd=` | atcmd | User AT terminal (**broken** — quoting bug) |
| `get_ping` | `GET` | — | `ping -c 1 8.8.8.8` → OK/ERROR |
| `get_ttl_status` | `GET` | — | iptables mangle read → JSON |
| `get_uptime` | `GET` | — | `uptime` → text |
| `get_watchcat_status` | `GET` | — | Read `/tmp/watchcat.json` |
| `send_sms` | `GET ?number=&msg=` | microcom | Two-step SMS (AT+CMGS) |
| `set_ttl` | `GET ?ttlvalue=` | — | iptables TTL rules via `ttl_script.sh` |
| `set_watchcat` | `GET ?WATCHCAT_ENABLED=&...` | — | Create/destroy watchcat systemd service |
| `watchcat_maker` | `GET ?WATCHCAT_ENABLED=&...` | — | Older watchcat (systemd unit writer) |

**Dashboard polling:** The **SimpleAdmin** dashboard issues a single compound AT command every 3 seconds:

```
AT+QTEMP;+QUIMSLOT?;+QSPN;+CGCONTRDP=1;+QMAP="WWANIP";
+QENG="servingcell";+QCAINFO;+QSIMSTAT?;+CSQ;+QGDNRCNT?;+QGDCNT?
```

> ℹ️ NOTE: This is SimpleAdmin's command string, kept here for historical reference — **QManager does not execute it**. QManager's own poller uses tiered compounds of its own (`qmanager_poller`), and only added `+QSIMSTAT?` to its Tier 2 compound with the Cellular Basic Settings work. See `reference/cellular-basic-settings.md` for QManager's actual compound and the ordering rule that puts `+QSIMSTAT?` before `+CPIN?`.

Responses are parsed by line-prefix matching (e.g., `line.includes('+QTEMP')`) and CSV-splitting on fixed field indices — similar to QManager's poller but done in the browser instead of a backend daemon.

**Signal normalization (existing firmware):**

| Metric | Range | 0% | 100% |
|--------|-------|-----|------|
| RSRP | -135 to -65 dBm | -135 dBm | -65 dBm |
| RSRQ | -20 to -8 dB | -20 dB | -8 dB |
| SINR | -10 to +35 dB | -10 dB | +35 dB |

A minimum floor of 15% is applied to all values. QManager's poller uses similar ranges — these can be cross-referenced during the port.

### Security Concerns

The existing RM520N-GL CGI layer has a critical vulnerability:

```bash
# Every CGI script parses query strings like this:
eval $key=$value
```

This allows **shell injection** via crafted query parameters. QManager's `cgi_base.sh` with its safe query string parser will fix this, but it is worth noting in case any existing scripts are reused during the port.

### Frontend (Existing)

The RM520N-GL ships with a static HTML frontend (Alpine.js + Bootstrap 5). QManager will completely replace this with its Next.js app. No code reuse is expected, but the existing frontend's AT command patterns (compound batching, response parsing) validated that the approach works.

| Aspect | RM520N-GL (Existing) | QManager |
|--------|---------------------|----------|
| Framework | Alpine.js + Bootstrap 5 | Next.js 16 + shadcn/ui |
| Routing | Static HTML files | App Router (static export) |
| State management | Alpine.js `x-data` | React hooks + poller cache |
| Polling | `setInterval()` 3s | `useModemStatus()` 2s tiered |
| Data flow | Browser → CGI → AT | Browser → CGI → cache/AT |

---

## Networking and Firewall

### RGMII Ethernet

The RM520N-GL has an internal RGMII Ethernet controller. The modem itself acts as a NAT gateway — this is architecturally different from the RM551E, where the modem is a WAN device on an OpenWRT router.

```
                  ┌─────────────────────────────────┐
                  │         RM520N-GL Modem          │
                  │                                  │
  Cellular ──────►│  rmnet+ (data)                  │
                  │     │                            │
                  │     ▼                            │
                  │  bridge0 ─── NAT ─── eth0 ──────┼──► LAN (192.168.225.0/24)
                  │  (internal)                      │
                  │                                  │
                  │  Gateway: 192.168.225.1          │
                  └─────────────────────────────────┘
```

- **`bridge0`** — Internal bridge interface (LAN side)
- **`eth0`** — Physical Ethernet (RGMII to external device)
- **`rmnet+`** — Cellular data interfaces (wildcard, multiple PDN support)
- **IP Passthrough:** `AT+QMAP="MPDN_rule",0,1,0,1,1,"FF:FF:FF:FF:FF:FF"` (passes cellular IP directly to LAN client)

### Firewall and TTL

The RM520N-GL uses iptables directly (no framework like OpenWRT's fw4/nftables). QManager features that manipulate firewall rules will need adaptation:

| Feature | RM551E (OpenWRT) | RM520N-GL |
|---------|------------------|-----------|
| TTL set | `iptables -t mangle ... -o wwan0` | `iptables -t mangle -I POSTROUTING -o rmnet+ -j TTL --ttl-set N` |
| TTL persist | `/etc/firewall.user.ttl` | `/usrdata/simplefirewall/ttlvalue` |
| Port blocking | nftables via fw4 | iptables on `bridge0`, `eth0` |
| DPI (nfqws) | nftables NFQUEUE | iptables NFQUEUE (if kmod available) |
| Firewall restart | `fw4 reload` | `systemctl restart simplefirewall` |

> **WARNING:** The `rmnet+` wildcard syntax works with iptables `-o` matching. It is NOT the same as `wwan0`. All firewall rules in QManager's scripts that reference `wwan0` must be updated.

### LAN Configuration

On OpenWRT, LAN settings are managed through UCI (`/etc/config/network`). On the RM520N-GL, LAN configuration is stored in an XML file and edited with `xmlstarlet`:

```
/etc/data/mobileap_cfg.xml
```

AT commands also control some LAN settings:

| Setting | AT Command |
|---------|-----------|
| LAN IP / DHCP | `AT+QMAP="LANIP"` |
| DNS proxy | `AT+QMAP="DHCPV4DNS"` |
| Auto-connect | `AT+QMAPWAC=1` |
| 2.5GbE driver | `AT+QETH="eth_driver","r8125",1` |
| PCIe RC mode | `AT+QCFG="pcie/mode",1` |

QManager features that modify network configuration (MTU, DNS, LAN IP) will need to use these AT commands and/or xmlstarlet instead of UCI.

---

## Development Access

### SSH via Dropbear

SSH access is provided by `dropbear` from Entware. Since the RM520N-GL has no internet access from its own Linux environment by default, the package must be transferred manually.

**Install (offline via ADB):**
```bash
# Download on PC
curl -O https://bin.entware.net/armv7sf-k3.2/dropbear_2024.86-1_armv7-3.2.ipk

# Push and install
adb push dropbear_2024.86-1_armv7-3.2.ipk /tmp/
adb shell "/opt/bin/opkg install /tmp/dropbear_2024.86-1_armv7-3.2.ipk"
# opkg post-install auto-generates RSA, ECDSA, and ED25519 host keys
```

**Systemd service** (`/lib/systemd/system/dropbear.service`):
```ini
[Unit]
Description=Dropbear SSH Server
After=network.target

[Service]
Type=simple
ExecStart=/opt/sbin/dropbear -F -E -p 22
Restart=on-failure

[Install]
WantedBy=multi-user.target
```

```bash
mount -o remount,rw /
# write service file above, then:
systemctl daemon-reload
systemctl enable dropbear
systemctl start dropbear
```

Connect via: `ssh root@192.168.225.1` (device default gateway IP).

### WinSCP File Transfer

Use **SCP protocol** (not SFTP — no sftp-server is installed). Connect to `root@192.168.225.1:22`.

**Gotcha — console menu blocks SCP sessions:** The device ships with an interactive console menu (from the iamromulan toolkit) that launches on every login shell. This causes WinSCP to hang at "Starting Session" because SCP's shell session is intercepted by the menu instead of running commands.

**Fix:** In WinSCP → Advanced → SCP/Shell → Shell, set:
```
/bin/bash --norc --noprofile
```
This starts a clean shell bypassing `.bashrc`/`.profile` where the menu is launched. Interactive SSH terminal sessions are unaffected — just press `4` (Exit to Root Shell) when the menu appears.

---

## Watchdog Services

The RM520N-GL has three independent watchdog mechanisms, compared to QManager's single integrated `qmanager_watchcat`:

| Watchdog | Monitors | Action | Config |
|----------|----------|--------|--------|
| Ethernet watchdog | `dmesg` for eth0 errors | `AT+CFUN=1,1` (reboot) | Systemd service |
| Ping watchdog | `ping google.com` x6 | Reboot on all-fail | Systemd service |
| Watchcat (web) | Configurable IP | Configurable timeout/action | Dynamic systemd unit |

QManager's `qmanager_watchcat` (5-state machine with 4-tier escalation) is significantly more sophisticated. For the port, QManager's watchdog should replace all three existing mechanisms. The systemd service units will need to replace the current procd-based init.d scripts.

---

## VPN (Tailscale)

The RM520N-GL already has Tailscale support, making the port of QManager's Tailscale feature straightforward:

| Aspect | RM551E (OpenWRT) | RM520N-GL |
|--------|------------------|-----------|
| Binary | opkg package | Static ARM binary from pkgs.tailscale.com |
| State dir | `/var/lib/tailscale/` | `/usrdata/tailscale/` |
| Init | procd init.d service | `tailscaled.service` (systemd) |
| Flags | `--accept-dns=false` | `--accept-dns=false` (same constraint) |
| Web UI | Not available | Optional, port 8088 |
| Firewall | fw4 zone + mwan3 ipset | iptables rules (SimpleFIrewall) |

> **NOTE:** The `--accept-routes` prohibition documented in QManager's memory (`feedback_accept-routes-forbidden.md`) applies equally here.

---

## Porting Strategy Summary

### Phase 1: AT Transport Layer ✅ COMPLETE

Delivered `qcmd` (sms_tool + flock serialization on `/dev/ttyOUT2`), `sms.sh` (SMS CGI), and `qcmd_test` (smoke tests). Source files use deployment names directly (no `_rm520n` suffix).

### Phase 2: Init System & Config Migration ✅ COMPLETE

Delivered 8 systemd service files (installed to `/lib/systemd/system/`, no intermediate `qmanager.target`), `config.sh` (UCI replacement library with JSON config at `/etc/qmanager/qmanager.conf`), `qmanager_setup` one-shot (remounts rootfs rw at boot), and daemon UCI removal.

### Phase 3: CGI & Script Migration ✅ COMPLETE

All UCI, `/etc/init.d/`, `ifdown`/`ifup`, and procd patterns removed from CGI scripts, library scripts, and daemon scripts. Created `platform.sh` (systemd service control abstraction with sudo for www-data, `svc_enable`/`svc_disable` via symlinks, `pid_alive()` for cross-user PID checks), `system_config.sh` (hostname/timezone via standard Linux APIs). Watchcat Tier 1 recovery migrated from `ifdown`/`ifup` to `AT+COPS=2`/`AT+COPS=0`. `cgi_base.sh` sources `platform.sh`, making `pid_alive` available to all CGI scripts.

### Phase 4: Web Server, Auth & Deployment ✅ COMPLETE

Delivered lighttpd config (no HTTP Basic Auth -- QManager's cookie-based sessions pass through), sudoers rules for `www-data`, `install_rm520n.sh` and `uninstall_rm520n.sh` (systemd + Entware), TLS cert management, and Web Console nav entry. Build script updated to produce RM520N-GL-only tarball with bundled dependencies (`dependencies/` folder: `sms_tool`, `jq.ipk`, `dropbear.ipk`). Install is fully offline-capable.

### Phase 5: Final Cleanup ✅ COMPLETE

Poller network interface detection (wwan0 → rmnet_ipa0 on RM520N-GL). Email alerts opkg path detection (Entware `/opt/bin/opkg`). Device About OS version fallback (`/etc/quectel-project-version`). Frontend labels updated ("System Version", "Quectel modems"). Removed dead feature defaults from config.sh.

### Remaining: Hardware Validation

1. **IP Passthrough** — verify AT+QMAP commands work identically on RM520N-GL hardware
2. **End-to-end deployment test** — full install, service startup, frontend access, auth flow
3. **Network interface confirmation** — verify `rmnet_ipa0` is the correct interface for traffic stats

### Removed Features (Not Ported)

The following features have been removed from the `dev-rm520` branch:

| Feature | Reason |
|---------|--------|
| VPN Management (NetBird only) | Third-party binary, fw4/mwan3 dependencies — Tailscale is implemented |
| Video Optimizer / Traffic Masquerade (DPI) | Depends on nftables NFQUEUE; nfqws ARM32 binary not validated. **Superseded:** re-ported on tpws as Video Optimizer / **Full Bypass** (the mode was renamed from Traffic Masquerade 2026-09-01) — see `docs/reference/dpi.md` |
| Bandwidth Monitor | ARM64 binary not portable to ARM32; websocat WSS dependency |
| Ethernet Status & Link Speed | RM520N-GL uses RGMII (bridge0/eth0) vs USB Ethernet — different management model |
| Custom DNS | Depends on UCI network config — no equivalent on RM520N-GL |
| WAN Interface Guard | OpenWRT netifd-specific (ifdown/uci network) — no netifd on RM520N-GL |
| Low Power Mode (daemons) | Daemon scripts removed; cron/config management retained in settings CGI |

---

## Custom SIM Profiles — Auto-Apply on ICCID Match

Custom SIM Profiles are automatically applied whenever the modem's current SIM ICCID matches a saved profile. This replaces the previous manual-only "Apply" workflow. The apply script (`qmanager_profile_apply`) compares current modem state against the profile's desired settings and only changes what has drifted, making auto-apply a no-op when nothing has changed.

### Key Files

| File | Purpose |
|------|---------|
| `/usr/lib/qmanager/profile_mgr.sh` | Library: `find_profile_by_iccid()`, `auto_apply_profile()`, CRUD, lock management |
| `/usr/lib/qmanager/scenario_mgr.sh` | Library: `scenario_apply()`, `scenario_set_active()`, `scenario_lookup_custom()` — used by both `scenarios/activate.sh` and `qmanager_profile_apply` step 3 |
| `/usr/bin/qmanager_profile_apply` | Daemon: 4-step apply (APN, TTL/HL, Scenario, IMEI) — spawned in background. Scenario MUST precede IMEI because `AT+CFUN=1,1` would wipe `AT+QNWPREFCFG` writes. See [reference/sim-profiles.md](reference/sim-profiles.md) for the binding semantics and gate matrix. |
| `/etc/qmanager/profiles/p_*.json` | Profile storage (one file per profile, includes `sim_iccid` field) |
| `/etc/qmanager/active_profile` | Plain text file containing the active profile ID |
| `/tmp/qmanager_profile_apply.pid` | PID file for apply singleton lock |
| `/tmp/qmanager_profile_state.json` | Apply progress (frontend polls this) |

### Auto-Apply Functions

**`find_profile_by_iccid(iccid)`** scans all profile files in `/etc/qmanager/profiles/` and returns the ID of the first profile whose `.sim_iccid` matches the given ICCID.

**`auto_apply_profile(iccid, caller)`** orchestrates the full auto-apply flow:

1. Calls `find_profile_by_iccid()` to search for a matching profile
2. If found: calls `set_active_profile()` to write the profile ID to `/etc/qmanager/active_profile`, then spawns `qmanager_profile_apply` via double-fork (`( cmd </dev/null >/dev/null 2>&1 & )`)
3. If not found: calls `clear_active_profile()` to remove any stale active marker
4. The `caller` argument (`boot`, `sim_switch`, `watchdog`, `watchdog_revert`) is logged for debugging

### Trigger Points

| Trigger | Caller Tag | Source File | When |
|---------|-----------|-------------|------|
| Boot | `boot` | `qmanager_poller` `collect_boot_data()` | After ICCID read + SIM swap detection |
| Manual SIM switch | `sim_switch` | `cellular/settings.sh` | After CFUN=1 restore completes |
| Watchdog Tier 3 failover | `watchdog` | `qmanager_watchcat` cooldown handler | After SIM failover confirmed with connectivity |
| Watchdog SIM revert | `watchdog_revert` | `qmanager_watchcat` `sim_failover_fallback()` | After reverting to original SIM |

### RM520N-GL Platform Considerations

**`fs.protected_regular` handling:** The profile apply PID file (`/tmp/qmanager_profile_apply.pid`) and state file (`/tmp/qmanager_profile_state.json`) are pre-created **`root:root` mode `0666`** by `qmanager_setup` at boot. Both are written by *both* UIDs — `qmanager_profile_apply` runs as root when the poller or watchcat spawn it, and as `www-data` when `profiles/apply.sh` does (no `sudo`, not setuid, no sudoers entry) — and `root:root 0666` is the only ownership under which both can. Every writer must also write **in place**: an earlier `mv`-based `write_state()` and an earlier `rm -f` in `cleanup()` each destroyed the seeded inode and locked the UI path out silently. See [reference/tmp-file-ownership.md](reference/tmp-file-ownership.md).

**PID checks use `/proc/$pid`:** The `profile_check_lock()` function and the watchcat's profile-apply-running check both use `[ -d "/proc/$pid" ]` instead of `kill -0`, because `www-data` (CGI) cannot send signals to root-owned processes due to EPERM. The `/proc` check works cross-user.

**Poller sources `profile_mgr.sh` at startup** with a no-op fallback if the file is missing:

```bash
. /usr/lib/qmanager/profile_mgr.sh 2>/dev/null || {
    auto_apply_profile() { :; }
}
```

This ensures the poller continues working even if `profile_mgr.sh` is deleted or corrupted — the auto-apply call in `collect_boot_data()` becomes a silent no-op.

**Watchcat and settings.sh** source `profile_mgr.sh` conditionally (`[ -f ... ] && .`). The watchcat sources it at startup alongside other libraries; `settings.sh` sources it inline at the point of use (inside the SIM switch handler).

---

## Appendix: AT Commands Unique to RM520N-GL

These AT commands are specific to the RM520N-GL platform and do not exist on the RM551E. They may be needed for new features or platform-specific configuration.

| Command | Function | Example |
|---------|----------|---------|
| `AT+QETH="eth_driver","r8125",1` | Enable Realtek 2.5GbE driver | Enable 2.5G Ethernet |
| `AT+QCFG="pcie/mode",1` | Enable PCIe Root Complex mode | For external PCIe devices |
| `AT+QMAP="LANIP"` | Query/set LAN DHCP settings | LAN IP configuration |
| `AT+QMAP="DHCPV4DNS"` | DNS proxy control | Enable/disable DNS forwarding |
| `AT+QMAPWAC=1` | Auto-connect for Ethernet clients | Enable auto data connection |
| `AT+QMAP="MPDN_rule",0,1,0,1,1,"FF:FF:FF:FF:FF:FF"` | IP Passthrough mode | Pass cellular IP to LAN |
| `AT+QGDNRCNT?` | NR5G data counter | Traffic stats (NR) |
| `AT+QGDCNT?` | LTE data counter | Traffic stats (LTE) |
