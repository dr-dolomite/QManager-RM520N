# QManager API Reference

Complete reference for all CGI endpoints. All endpoints are under `/cgi-bin/quecmanager/`.

All authenticated endpoints require a valid `qm_session` cookie (auto-sent by the browser). A `401` response means the session is expired or missing.

---

## Response Format

All endpoints return JSON with a consistent structure:

```json
// Success
{ "success": true, ... }

// Error
{ "success": false, "error": "error_code", "detail": "Human-readable message" }
```

### Boot-persistence failures (`service_enable_failed` / `service_disable_failed`)

Any endpoint that switches a background service on or off has to write a systemd boot symlink under `/lib/systemd/system/multi-user.target.wants/`, which sits on the read-only-at-boot rootfs. That write can fail (see [BACKEND.md §2.1](BACKEND.md#21-rootfs-mount-mode-contract)). These endpoints previously reported success regardless; they now report the failure, in one of two shapes.

**As an error envelope** — the setting was saved, but the service will not survive a reboot:

```json
{ "success": false, "error": "service_enable_failed",
  "detail": "Watchdog settings were saved, but the watchcat service could not be enabled on boot (rootfs may be read-only)" }
```

| Endpoint | Emits |
|----------|-------|
| `POST /monitoring/watchdog.sh` | `service_enable_failed`, `service_disable_failed` |
| `POST /monitoring/alerts.sh` (Discord channel) | `service_enable_failed` |
| `POST /cellular/sms_forwarding.sh` | `service_enable_failed`, `service_disable_failed` |
| `POST /vpn/tailscale.sh` (`set_boot_enabled`) | `service_enable_failed`, `service_disable_failed` |
| `POST /tower/lock.sh` (unlock, when the last lock is cleared) | `service_disable_failed` |

> ⚠️ WARNING: In every case the **settings write already succeeded** — only the boot symlink failed. The UI should tell the user the change applies now but will not survive a reboot, not that the save was rejected.

**As boolean fields on a success envelope** — used where the operation has a meaningful result of its own that the client still needs:

| Field | On | Meaning when `true` |
|-------|----|---------------------|
| `service_enable_failed` | `POST /tower/settings.sh`, `POST /tower/lock.sh` (both lock-success envelopes) | The failover daemon is running now, but its boot symlink was not written — failover will not resume after a reboot. |
| `service_disable_failed` | `POST /tower/settings.sh` | The failover daemon was stopped, but its boot symlink could not be removed — it will start again after a reboot. |

Both default to `false` and are always present on those envelopes.

---

## Platform Notes

### RM520N-GL Variant

On the RM520N-GL, CGI endpoints are served by lighttpd instead of uhttpd, and AT commands go through `qcmd` (a link to the `qmanager_atd` broker binary) on `/dev/smd11` directly — no socat PTY bridge. The API contract (request/response format) is the same across platforms.

Key differences:
- **Base URL**: Same (`/cgi-bin/quecmanager/`), served from `/usrdata/qmanager/www/cgi-bin/quecmanager/`
- **Auth**: Same cookie-based session mechanism
- **AT execution**: `qcmd` → `qmanager_atd` on `/dev/smd11`
- **Config**: File-based (`/etc/qmanager/`) instead of UCI

---

## Authentication

### GET `/auth/check.sh`

Check if first-time setup is required and rate limit status.

**Response:**
```json
{
  "setup_required": true,
  "setup_code_required": true,
  "rate_limited": false,
  "retry_after": 0
}
```

### POST `/auth/login.sh`

Login or first-time password setup.

**Login Request:**
```json
{ "password": "user_password" }
```

**Setup Request (first-time):**
```json
{ "password": "new_password", "confirm": "new_password", "setup_code": "ABCD-EFGH-JKMN" }
```
The one-time `setup_code` comes from `qmanager_setup_code` (the installer prints it with a `/setup/#code=…` link). Without it the unit answers `setup_code_required`, `setup_code_invalid` (counts toward the login lockout) or `setup_code_missing` (no code on the unit). See [reference/auth-rate-limiting.md](reference/auth-rate-limiting.md#first-login-setup-code).

**Success Response:**
```json
{ "success": true }
```
Sets `qm_session` (HttpOnly) and `qm_logged_in=1` cookies.

**Error Response:**
```json
{
  "success": false,
  "error": "invalid_password",
  "detail": "Invalid password",
  "attempts_remaining": 4
}
```
After too many failed attempts, `error` is `rate_limited` and the response carries `retry_after` (seconds) and `attempts_remaining`.

### POST `/auth/logout.sh`

Destroy current session.

**Response:**
```json
{ "success": true }
```
Clears session cookies.

### POST `/auth/password.sh`

Change password. Requires authentication.

**Request:**
```json
{
  "current_password": "old_password",
  "new_password": "new_password"
}
```

**Response:**
```json
{ "success": true }
```
Destroys all sessions (forces re-login).

---

## Modem Data

### GET `/at_cmd/fetch_data.sh`

Main polling endpoint. Returns the cached modem status JSON (built by `qmanager_poller`).

**Response:** Full `ModemStatus` object (see `types/modem-status.ts`)

```json
{
  "timestamp": 1710700000,
  "system_state": "normal",
  "modem_reachable": true,
  "last_successful_poll": 1710700000,
  "errors": [],
  "network": {
    "type": "5G-NSA",
    "sim_slot": 1,
    "carrier": "T-Mobile",
    "service_status": "optimal",
    "ca_active": true,
    "ca_count": 2,
    "nr_ca_active": false,
    "nr_ca_count": 0,
    "total_bandwidth_mhz": 135,
    "bandwidth_details": "B66: 20 MHz + B2: 15 MHz + N41: 100 MHz",
    "apn": "fast.t-mobile.com",
    "wan_ipv4": "10.0.0.1",
    "wan_ipv6": "",
    "primary_dns": "8.8.8.8",
    "secondary_dns": "8.8.4.4",
    "carrier_components": [...]
  },
  "lte": {
    "state": "connected",
    "band": "B66",
    "earfcn": 66486,
    "bandwidth": 20,
    "pci": 123,
    "cell_id": 12345678,
    "enodeb_id": 48225,
    "sector_id": 78,
    "tac": 12345,
    "rsrp": -95,
    "rsrq": -11,
    "sinr": 15,
    "rssi": -65,
    "ta": 3
  },
  "nr": {
    "state": "connected",
    "band": "N41",
    "arfcn": 520110,
    "pci": 456,
    "rsrp": -100,
    "rsrq": -12,
    "sinr": 18,
    "scs": 30,
    "ta": null
  },
  "device": {
    "temperature": 45,
    "cpu_usage": 12,
    "memory_used_mb": 85,
    "memory_total_mb": 256,
    "uptime_seconds": 86400,
    "conn_uptime_seconds": 43200,
    "firmware": "RM520NGLAAR03A04M4GA",
    "build_date": "Jun 25 2025",
    "manufacturer": "Quectel",
    "model": "RM520N-GL",
    "imei": "123456789012345",
    "imsi": "310260123456789",
    "iccid": "89012345678901234567",
    "phone_number": "+15551234567",
    "lte_category": "20",
    "mimo": "LTE 1x4 | NR 2x4",
    "supported_lte_bands": "B1:B2:B3:B5:B7:...",
    "supported_nsa_nr5g_bands": "N41:N71:N77:...",
    "supported_sa_nr5g_bands": "N41:N71:N77:..."
  },
  "traffic": {
    "rx_bytes_per_sec": 1562500,
    "tx_bytes_per_sec": 125000,
    "total_rx_bytes": 1073741824,
    "total_tx_bytes": 134217728
  },
  "connectivity": {
    "internet_available": true,
    "status": "connected",
    "latency_ms": 34.2,
    "avg_latency_ms": 38.5,
    "min_latency_ms": 22.1,
    "max_latency_ms": 89.3,
    "jitter_ms": 4.8,
    "packet_loss_pct": 0,
    "ping_target": "1.1.1.1",
    "latency_history": [34.2, 36.1, null, 38.0, ...],
    "history_interval_sec": 5,
    "history_size": 60,
    "during_recovery": false,
    "profile": "relaxed",
    "last_family": "ipv4"
  },
  "signal_per_antenna": {
    "lte_rsrp": [-95, -97, -102, null],
    "lte_rsrq": [-11, -12, -13, null],
    "lte_sinr": [15, 14, 12, null],
    "nr_rsrp": [-100, -103, null, null],
    "nr_rsrq": [-12, -13, null, null],
    "nr_sinr": [18, 16, null, null]
  },
  "watchcat": {
    "enabled": true,
    "state": "monitor",
    "current_tier": 0,
    "failure_count": 0,
    "last_recovery_time": null,
    "last_recovery_tier": null,
    "total_recoveries": 0,
    "cooldown_remaining": 0,
    "reboots_this_hour": 0
  },
  "sim_failover": {
    "active": false,
    "original_slot": null,
    "current_slot": null,
    "switched_at": null
  },
  "sim_swap": {
    "detected": false,
    "matching_profile_id": null,
    "matching_profile_name": null
  }
}
```

### GET `/at_cmd/fetch_events.sh`

Returns the **newest 50** network events as a JSON array, oldest first. The on-device ring holds up to 300 (`MAX_EVENTS`); the endpoint serves a slice so the browser payload stays small.

**Response:**
```json
[
  {
    "timestamp": 1710700000,
    "type": "band_change",
    "message": "LTE band settled on B66 (was B2) (PCI 305)",
    "severity": "info"
  },
  {
    "timestamp": 1710700120,
    "type": "band_change",
    "message": "LTE band unstable — 14 changes in the last 5 min",
    "severity": "warning"
  }
]
```

> ℹ️ NOTE: `band_change` and `pci_change` messages are phrased as "settled on X (was Y)" rather than "changed from X to Y" because the value is debounced — the radio may pass through intermediate values that are deliberately not reported. Both types can arrive at `severity: "warning"` when the radio is churning; do not assume they are always `info`.

### GET `/at_cmd/fetch_signal_history.sh`

Returns signal history entries as a JSON array.

**Response:**
```json
[
  {
    "ts": 1710700000,
    "lte_rsrp": [-95, -97, -102, null],
    "lte_rsrq": [-11, -12, -13, null],
    "lte_sinr": [15, 14, 12, null],
    "nr_rsrp": [-100, -103, null, null],
    "nr_rsrq": [-12, -13, null, null],
    "nr_sinr": [18, 16, null, null]
  }
]
```

### GET `/at_cmd/fetch_ping_history.sh`

Returns ping history entries as a JSON array, oldest first.

**Query:** `last=N` (optional, digits only; anything else is ignored) returns only the newest N rows. Without it the whole 24 h file is returned (≈ 1 MB on RM520N-GL).

**Response:**
```json
[
  {
    "ts": 1710700000,
    "lat": 34.2,
    "avg": 38.5,
    "min": 22.1,
    "max": 89.3,
    "loss": 0,
    "jit": 4.8
  }
]
```

### POST `/at_cmd/send_command.sh`

Execute a raw AT command.

**Request:**
```json
{ "command": "AT+QENG=\"servingcell\"" }
```

**Response:**
```json
{ "success": true, "response": "+QENG: \"servingcell\",..." }
```

### POST `/at_cmd/cell_scan_start.sh`

Start the cell scanner worker. Takes an exclusive `flock` on `/tmp/qmanager_scan.lock` — shared with the neighbour scanner — before spawning, and the worker inherits it.

**Response:**
```json
{ "success": true }
```

**Errors** (`{"success": false, "error": …, "detail": …}`):

| `error` | Meaning |
|---------|---------|
| `already_running` | The **same** scan type is in flight. The client should attach and poll. |
| `other_scan_running` | The **other** scan type holds the modem. The client must **not** attach — it would poll a status file that does not exist and read `idle` a second later. |
| `start_failed` | The worker was spawned but was dead 0.2 s later (missing or non-executable binary). |

### GET `/at_cmd/cell_scan_status.sh`

Get cell scan results. **Non-destructive** — it does not delete the error file on read, so two tabs or a page reload can both see a failure. The error is cleared by the next scan start.

**Response** (one of):
```json
{ "status": "running" }
{ "status": "complete", "results": [...] }
{ "status": "error", "message": "…" }
{ "status": "idle" }
```

> ⚠️ The result check sits **above** the error check, and the order matters: if both files are ever present, error-first would mean a good result is delivered *never* rather than merely late. Result-first cannot mask a real failure, because a real failure means the start endpoint already deleted the result file.

> ℹ️ `idle` on a client that is actively polling means the run vanished — no pid, no result, no error. Both hooks report that as an error rather than resetting the surface to rest.

### POST `/at_cmd/neighbour_scan_start.sh` / GET `neighbour_scan_status.sh`

Same pattern, same lock, same four error codes and the same status envelope. A neighbour read whose LTE or NR leg was blocked while the other found no cells returns `{"status":"error"}` naming the failed leg, **not** an empty `complete`.

### POST `/at_cmd/speedtest_start.sh` / GET `speedtest_status.sh` / GET `speedtest_check.sh`

Start speed test, check results, and check if speedtest binary is available.

---

## Cellular Settings

### GET/POST `/cellular/settings.sh`

**GET Response:**
```json
{
  "success": true,
  "mode_pref": "AUTO",
  "nr5g_disable_mode": 0,
  "roam_pref": 255,
  "sim_slot": 1,
  "ambr_dl": "1000",
  "ambr_ul": "500"
}
```

**POST Request:**
```json
{
  "mode_pref": "NR5G",
  "nr5g_disable_mode": 0,
  "roam_pref": 1,
  "sim_slot": 1
}
```

### GET/POST `/cellular/apn.sh`

WAN Profile Management. AT-only on the RM520N-GL — every field is sourced from
AT commands through `qcmd`; there is no Casa RDB or wmmd daemon. The endpoint
exposes 6 WAN profile slots, one per PDP context CID (1-6). See
`docs/reference/wan-profile-management.md` for the full subsystem reference.

**GET (list all 6 slots):**

Iterates CIDs 1-6 and builds each slot from `AT+CGDCONT?` (APN, PDP type),
`AT+CGACT?` (activation state), `AT+QICSGP=<cid>` (auth type, username, password
presence), and — for active contexts only — `AT+CGCONTRDP=<cid>` (IP, gateway,
DNS). Profile names come from a sidecar file. Undefined CIDs (usually 4-6) are
emitted as empty slots.

```json
{
  "success": true,
  "max_profiles": 6,
  "data_source": "at",
  "profiles": [
    {
      "index": 1,
      "name": "T-Mobile",
      "apn": "fast.t-mobile.com",
      "pdp_type": "ipv4v6",
      "auth_type": "none",
      "username": "",
      "has_password": false,
      "mtu": null,
      "enabled": true,
      "default_route": false,
      "ip_passthrough": false,
      "modem_profile": 1,
      "apn_type": "",
      "vlan_index": "",
      "status_ipv4": "up",
      "status_ipv6": "",
      "connect_progress": "connected",
      "ipv4_address": "10.0.0.1",
      "ipv4_gateway": "10.0.0.2",
      "dns1": "8.8.8.8",
      "dns2": "8.8.4.4",
      "ipv6_address": "",
      "mtu_negotiated": null,
      "interface": "",
      "pdp_error": ""
    }
  ]
}
```

- `data_source`: always `"at"` on this modem. The field exists so the frontend can hide wmmd/Casa-only controls (Default Route, IP Passthrough, VLAN mapping).
- `pdp_type`: `"ipv4"` | `"ipv6"` | `"ipv4v6"` (AT `IP`/`IPV6`/`IPV4V6` mapped to lowercase).
- `auth_type`: `"none"` | `"pap"` | `"chap"`.
- `has_password`: `true` when a PDP password is stored. The password itself is **never** emitted.
- `enabled`: PDP context activation state from `AT+CGACT?` (state `1` = active).
- `apn_type`: `"ims"` or `"emergency"` for the carrier's IMS (VoLTE) and SOS contexts (usually CIDs 2/3) — the UI locks those slots read-only. Empty for normal data profiles.
- `mtu` / `mtu_negotiated`: always `null`. RM520N-GL AT has no reliable per-context MTU read or write, and `AT+CGCONTRDP` on this firmware returns no MTU field.
- `connect_progress`: `"connected"` (has an IP) | `"connecting"` (enabled, no IP yet) | `"disconnected"`.

**POST `save` (write a profile):**

```json
{
  "action": "save",
  "index": 1,
  "name": "T-Mobile",
  "apn": "fast.t-mobile.com",
  "pdp_type": "ipv4v6",
  "auth_type": "none",
  "username": "",
  "password": ""
}
```

Detaches the radio with `AT+COPS=2`, writes APN + PDP type via `AT+CGDCONT`,
writes auth via `AT+QICSGP` (`AT+CGAUTH` is unsupported on RM520N-GL
firmware), persists `name` to the sidecar, then re-attaches with `AT+COPS=0`
so the modem sends a fresh Attach Request carrying the new APN. The full
attach cycle is required because the default EPS bearer's APN is a contract
field set at attach time — `AT+CGACT` alone cannot change it. The cellular
WAN drops briefly (~5-10s) during the cycle; SSH and the CGI HTTP path are
on LAN/Wi-Fi and are not affected. See
`docs/reference/wan-profile-management.md` for the full rationale.

- `index`: required, 1-6 (the PDP context CID).
- `apn`: required. `apn`/`username`/`password` may not contain a double-quote.
- `pdp_type`: required, one of `ipv4` / `ipv6` / `ipv4v6`.
- `auth_type`: `none` (default) / `pap` / `chap`. With `none`, stored credentials are cleared.
- `password`: optional. A blank password on a PAP/CHAP save **keeps** the existing stored secret.
- `mtu`: optional. A non-default MTU is logged and ignored (no per-context MTU write exists). It is never reported as a successful write.

**POST `toggle` (activate/deactivate a context):**

```json
{
  "action": "toggle",
  "index": 1,
  "enabled": false
}
```

Activates (`true`) or deactivates (`false`) one PDP context via `AT+CGACT`.

**Error codes:**

| Code | Meaning |
|------|---------|
| `invalid_index` | `index` missing or not 1-6 |
| `invalid_action` | `action` not `save`, `toggle`, or `deactivate` |
| `missing_fields` | Required field absent (`apn` for save, `enabled` for toggle) |
| `invalid_pdp_type` | `pdp_type` not `ipv4`/`ipv6`/`ipv4v6` |
| `invalid_value` | APN/username/password contains a double-quote |
| `cops_detach_failed` / `cgdcont_failed` / `qicsgp_failed` / `cops_attach_failed` / `cgact_failed` | The underlying AT command failed. Saves are **write-first** (`AT+CGDCONT` before `AT+COPS=2`), so a `cgdcont_failed` / `qicsgp_failed` happens with the modem still registered — there is no recovery re-attach to run. Only `cops_attach_failed` can leave it deregistered |
| `apn_mismatch` | The modem re-attached, but the APN the network granted (`AT+CGCONTRDP`) differs from the one requested — the apply did **not** take. Distinct from an AT failure: every command succeeded |
| `apn_busy` | Another APN apply is mid-flight and the bracket lock could not be acquired within 5s. No AT command was issued and the modem is unchanged — surface as "try again shortly", not a hard failure |
| `parse_failed` | GET could not assemble the profile list |

### GET/POST `/cellular/mbn.sh`

**GET Response:**
```json
{
  "success": true,
  "profiles": [
    { "name": "Commercial-TMO", "active": true }
  ],
  "auto_sel": true
}
```

**POST Actions:** `"apply_profile"`, `"auto_sel"`, `"reboot"`

### GET/POST `/cellular/imei.sh`

**GET Response:**
```json
{
  "success": true,
  "imei": "123456789012345",
  "backup": { "enabled": true, "imei": "123456789012345" }
}
```

**POST Actions:** `"set_imei"`, `"save_backup"`, `"reboot"`

### GET/POST `/cellular/network_priority.sh`

**GET Response:**
```json
{
  "success": true,
  "mode_pref": "AUTO",
  "nr5g_disable_mode": 0
}
```

### GET/POST `/cellular/fplmn.sh`

**GET Response:**
```json
{
  "success": true,
  "has_entries": true
}
```

**POST Request:**
```json
{ "action": "clear" }
```

### GET/POST `/cellular/sms.sh`

SMS inbox and send functionality.

---

## Band Locking

### GET `/bands/current.sh`

Current locked band configuration.

### GET/POST `/bands/lock.sh`

**POST Request:**
```json
{
  "lte_bands": "B2:B66",
  "nr_bands": "N41:N71"
}
```

### GET `/bands/failover_status.sh`

Band failover daemon status.

### POST `/bands/failover_toggle.sh`

Enable/disable band failover automation.

---

## Frequency Locking

### GET/POST `/frequency/lock.sh`

**POST Request:**
```json
{
  "earfcn": 66486,
  "pci": 123
}
```

### GET `/frequency/status.sh`

Current frequency lock state.

---

## Tower Locking

### GET/POST `/tower/lock.sh`

**POST Request:**
```json
{
  "lte_pci": 123,
  "nr_pci": 456,
  "lte_earfcn": 66486,
  "nr_arfcn": 520110
}
```

**POST Response (lock success):**
```json
{ "success": true, "type": "lte", "action": "lock", "num_cells": 2,
  "failover_armed": true, "service_enable_failed": false }
```
The `nr_sa` variant is the same minus `num_cells`. `failover_armed` describes the **running** daemon; `service_enable_failed: true` means that daemon is alive now but its boot symlink was not written, so failover will not resume after a reboot. See [Boot-persistence failures](#boot-persistence-failures-service_enable_failed--service_disable_failed).

On unlock, if this was the last active lock the endpoint disables the failover service; a failed disable returns `{"success": false, "error": "service_disable_failed", ...}` instead of the unlock envelope.

### GET `/tower/status.sh`

Current tower lock state.

### GET/POST `/tower/settings.sh`

Tower locking general settings.

**POST Response:**
```json
{ "success": true, "persist": true, "failover_enabled": true, "failover_threshold": 3,
  "watcher_spawned": true, "service_disable_failed": false, "service_enable_failed": false }
```
`persist_command_failed: true` is added when the persist AT command failed. The two `service_*_failed` booleans report boot-symlink writes for `qmanager-tower-failover.service` and are always present — see [Boot-persistence failures](#boot-persistence-failures-service_enable_failed--service_disable_failed).

### GET `/tower/failover_status.sh`

Tower failover daemon status.

### GET/POST `/tower/schedule.sh`

Scheduled tower lock changes (time-based).

---

## Network Settings

### GET/POST `/network/ethernet.sh`

**GET Response:**
```json
{
  "success": true,
  "operstate": "up",
  "speed": 1000,
  "duplex": "full",
  "autoneg": "on",
  "speed_limit": "auto"
}
```

**POST Request:**
```json
{ "speed_limit": "auto" }
```
Values: `"auto"`, `"10"`, `"100"`, `"1000"`

### GET/POST `/network/ttl.sh`

**GET Response:**
```json
{
  "success": true,
  "ttl": 65,
  "hl": 65,
  "autostart": true
}
```

**POST Request:**
```json
{ "ttl": 65, "hl": 65 }
```
`0` = disabled.

### GET/POST `/network/mtu.sh`

**GET Response:**
```json
{
  "success": true,
  "mtu": 1500,
  "active": true
}
```

**POST Request:**
```json
{ "mtu": 1500 }
```
`"disable"` POST to remove MTU override.

### GET/POST `/network/custom_dns.sh`

Custom DNS override settings. Writes the QManager-managed dnsmasq block and applies it through `qmanager_dns_apply`.

### GET/POST `/network/ip_passthrough.sh`

IP passthrough mode configuration.

---

## Custom Profiles

### GET `/profiles/list.sh`

```json
{
  "success": true,
  "profiles": [
    {
      "id": "abc123",
      "name": "T-Mobile Optimized",
      "active": true,
      "created_at": 1710700000
    }
  ]
}
```

### GET `/profiles/get.sh?id=abc123`

Full profile details including APN, TTL/HL, and optional IMEI.

### POST `/profiles/save.sh`

Create or update a profile.

**POST Request:**
```json
{
  "id": "p_1715000000_abc12",
  "name": "T-Mobile Gaming",
  "mno": "T-Mobile",
  "sim_iccid": "8901260...",
  "settings": {
    "apn": { "cid": 1, "name": "fast.t-mobile.com", "pdp_type": "IPV4V6" },
    "imei": "",
    "ttl": 65,
    "hl": 65,
    "scenario_id": "gaming"
  }
}
```

`scenario_id` is optional. Valid values: `""` (no binding), `balanced`, `gaming`, `streaming`, or a `custom-<timestamp>` ID that exists at `/etc/qmanager/scenarios/<id>.json`. No `invalid_scenario_id` error exists in the code. An ID whose scenario file is gone is reported at apply time as a skipped step (see the apply status section above).

### POST `/profiles/delete.sh`

```json
{ "id": "abc123" }
```

### POST `/profiles/apply.sh`

Start the 4-step async apply process (`apn` → `ttl_hl` → `scenario` → `imei`).

```json
{ "id": "abc123" }
```

### GET `/profiles/apply_status.sh`

```json
{
  "status": "applying",
  "profile_id": "p_1715000000_abc12",
  "profile_name": "T-Mobile Gaming",
  "started_at": 1715000000,
  "current_step": 3,
  "total_steps": 4,
  "steps": [
    { "name": "apn",      "status": "done",     "detail": "APN updated to fast.t-mobile.com" },
    { "name": "ttl_hl",   "status": "done",     "detail": "TTL/HL applied" },
    { "name": "scenario", "status": "running",  "detail": "Applying scenario: gaming..." },
    { "name": "imei",     "status": "pending",  "detail": "" }
  ],
  "requires_reboot": false,
  "error": null
}
```

Per-step `status` values: `pending`, `running`, `done`, `skipped`, `failed`. The top-level `status` is `applying` while in progress, then `complete` or `failed`. A dangling `scenario_id` produces a scenario step with status `skipped` and detail `"Scenario <id> no longer exists"`.

### POST `/profiles/deactivate.sh`

Deactivate the currently active profile.

### GET `/profiles/current_settings.sh`

Get current modem settings for pre-filling profile creation forms. One compound
AT read (`AT+CGDCONT?;+CGSN;+QCCID;+CGPADDR;+QMAP="WWAN";+QSPN`), called once
per form open — never polled.

```json
{
  "apn_profiles": [ { "cid": 1, "apn": "fbb.home", "pdp_type": "IPV4V6" } ],
  "imei": "860000000000000",
  "iccid": "8901260123456789012",
  "active_cid": 1,
  "spn": "GLOBE",
  "mcc": "515",
  "mnc": "02"
}
```

`spn` / `mcc` / `mnc` are the carrier identity parsed from `+QSPN`; the MCC/MNC
split is first-3 / rest (MNC is 2 **or** 3 digits). All three fail soft to `""`
on an absent or malformed `+QSPN` — the endpoint always returns 200, including
on a SIM-less modem. `iccid` is already canonicalized (trailing BCD pad `F`
stripped). See
[sim-profiles.md](reference/sim-profiles.md#live-modem-settings-get-profilescurrent_settingssh).

---

## Connection Scenarios

### GET `/scenarios/list.sh`

List all saved connection scenarios (preset templates).

### POST `/scenarios/save.sh`

Create or update a scenario.

### POST `/scenarios/delete.sh`

Delete a scenario.

### POST `/scenarios/activate.sh`

Activate a scenario. Applies network mode (`AT+QNWPREFCFG="mode_pref",...`) and, for custom scenarios, optional LTE / NSA-NR / SA-NR band locks.

**POST Request (built-in):**
```json
{ "id": "gaming" }
```

**POST Request (custom):**
```json
{
  "id": "custom-1715000000",
  "mode": "NR5G",
  "lte_bands": "1:3:28",
  "nsa_nr_bands": "",
  "sa_nr_bands": "78"
}
```
`mode` is required for `custom-*` IDs (valid: `AUTO`, `LTE`, `NR5G`, `LTE:NR5G`). Band fields are optional; values must contain only digits and colons.

**Error responses:**

| `error` value | Cause |
|---------------|-------|
| `profile_managed` | The active SIM profile binds a non-Balanced scenario via `settings.scenario_id` (`gaming`, `streaming`, or a `custom-*` ID). The CGI does not touch the modem — the user must edit the profile to change scenarios. Defense-in-depth against stale frontends bypassing the UI gate. A `"balanced"` binding is deliberately allowed through, since Balanced is treated as "no opinion." |
| `no_id` | Missing `id` field |
| `invalid_id` | Unknown scenario ID (not built-in, not a known custom) |
| `no_mode` | Custom scenario request missing `mode` |
| `invalid_mode` | `mode` not in `{AUTO, LTE, NR5G, LTE:NR5G}` |
| `invalid_bands` | Band field contains non-digit/non-colon characters |
| `modem_error` | `AT+QNWPREFCFG="mode_pref",...` failed |

### GET `/scenarios/active.sh`

Get the currently active scenario.

---

## Monitoring

### GET/POST `/monitoring/alerts.sh`

Unified endpoint for all three alert channels (SMS, email, Discord) plus the routing × capability matrix consumed by `alert_engine.sh`. Replaces the removed per-channel endpoints (`email_alerts.sh`, `email_alert_log.sh`, `sms_alerts.sh`, `sms_alert_log.sh`, `discord_bot/{configure,status,test,alert_log}.sh`). See `docs/reference/alerts.md` for the full contract.

**GET Response** — aggregated settings + routing + capabilities + reboot history. Secrets are never returned (only `app_password_set` / `token_set` booleans):
```json
{
  "success": true,
  "channels": {
    "sms":     { "enabled": false, "recipient_phone": "", "threshold_minutes": 5, "configured": false },
    "email":   { "enabled": true, "sender_email": "alerts@gmail.com", "recipient_email": "admin@example.com",
                 "app_password_set": true, "threshold_minutes": 5, "msmtp_installed": true, "configured": true },
    "discord": { "enabled": false, "owner_discord_id": "", "token_set": false, "threshold_minutes": 5,
                 "connected": false, "configured": false }
  },
  "routing": { "events": { "connection_lost": {"sms":true,"email":false,"discord":false},
               "connection_restored": {"sms":true,"email":true,"discord":true},
               "reboot": {"sms":true,"email":true,"discord":true} } },
  "capabilities": { "connection_lost": {"sms":true,"email":false,"email_reason":"email_needs_internet",
                    "discord":false,"discord_reason":"discord_needs_internet"},
                    "connection_restored": {"sms":true,"email":true,"discord":true},
                    "reboot": {"sms":true,"email":true,"discord":true} },
  "reboots": [ {"epoch":1721400000,"cause":"watchdog"}, {"epoch":1721390000,"cause":"user"} ]
}
```

**POST** — dispatched on `action`:

| Action | Purpose |
|--------|---------|
| `save_settings` | Persist all three channel configs + routing atomically. `app_password` / `bot_token` are sent only when the user typed a new one; an omitted secret leaves the stored credential untouched and carries its `*_set` marker forward. The secrets are written by a root helper into `/etc/qmanager-secrets/` and never land in the config JSONs. `connection_lost.email` and `connection_lost.discord` routing cells are hard-clamped to `false` server-side. |
| `send_test` | `{ "channel": "sms" \| "email" \| "discord" }` — send a real test alert via that channel's live transport. |
| `get_log` | Merged NDJSON activity log across all three channels, newest first, cap 100. |
| `install_msmtp` | Background `opkg` install of the `msmtp` mailer (optional email dependency). |
| `install_status` | Poll `install_msmtp` progress (`idle`/`running`/`complete`/`error`). |

**POST (save settings) example:**
```json
{
  "action": "save_settings",
  "sms":     { "enabled": false, "recipient_phone": "", "threshold_minutes": 5 },
  "email":   { "enabled": true, "sender_email": "alerts@gmail.com", "recipient_email": "admin@example.com",
               "app_password": "xxxx xxxx xxxx xxxx", "threshold_minutes": 5 },
  "discord": { "enabled": false, "owner_discord_id": "", "threshold_minutes": 5 },
  "routing": { "events": { "connection_lost": {"sms":true,"email":false,"discord":false},
               "connection_restored": {"sms":true,"email":true,"discord":true},
               "reboot": {"sms":true,"email":true,"discord":true} } }
}
```

**POST (get log) response:**
```json
{
  "success": true,
  "entries": [
    { "timestamp": "2026-07-20 14:03:11", "trigger": "connection_restored", "status": "sent",
      "recipient": "admin@example.com", "channel": "email" }
  ],
  "total": 5
}
```

### GET/POST `/monitoring/watchdog.sh`

**GET Response:**
```json
{
  "success": true,
  "enabled": true,
  "state": "monitor",
  "config": {
    "check_interval": 10,
    "suspect_threshold": 3,
    "recovery_timeout": 60,
    "cooldown_period": 120,
    "max_tier": 4,
    "sim_failover_enabled": true,
    "reboot_enabled": true
  },
  "status": {
    "current_tier": 0,
    "failure_count": 0,
    "total_recoveries": 0,
    "reboots_this_hour": 0
  }
}
```

### GET/POST `/settings/ping_profile.sh`

Connectivity probe sensitivity and target configuration. Controls the `qmanager_ping` daemon's check interval, failure thresholds, and the two probe URLs.

**GET Response:**
```json
{
  "success": true,
  "settings": {
    "profile": "regular",
    "interval_sec": 5,
    "interval_override": null,
    "target_host_1": "cp.cloudflare.com",
    "target_host_2": "www.gstatic.com",
    "target_ip_1": "1.1.1.1",
    "target_ip_2": "8.8.8.8"
  }
}
```

**POST (save_settings):**
```json
{
  "action": "save_settings",
  "profile": "regular",
  "target_host_1": "youtube.com",
  "target_host_2": "google.com",
  "target_ip_1": "1.1.1.1",
  "target_ip_2": "8.8.8.8"
}
```

`{ "action": "clear_interval" }` drops the stored `interval_sec` override so the profile's own cadence applies.

- `profile`: optional. One of `"sensitive"`, `"regular"`, `"relaxed"`, `"quiet"` — the sensitivity preset applied by `qmanager_ping`. When omitted, the stored profile is kept.
- `target_host_1` / `target_host_2`: probe hostnames. `target_ip_1` / `target_ip_2`: IPv4 literals.
- Hostnames are at most 128 characters with no whitespace (`mv_validate_target` in `scripts/usr/lib/qmanager/monitoring_validate.sh`).

**Error codes:**

| Code | Meaning |
|------|---------|
| `invalid_target` | A host or IP field failed validation |
| `invalid_profile` | `profile` is not one of `sensitive`, `regular`, `relaxed`, `quiet` |
| `invalid_interval` | `interval_sec` is not an integer from 1 to 60 |
| `unknown_action` | `action` is not `save_settings` or `clear_interval` |

---

## Device

### GET `/device/about.sh`

Device hardware and firmware information.

---

## System

### GET `/system/logs.sh`

System log output.

### GET/POST `/system/settings.sh`

System preferences and scheduled reboot. Low Power Mode has been removed (see `CLAUDE.md`).

**GET Response:**
```json
{
  "success": true,
  "settings": {
    "wan_guard_enabled": true,
    "temp_unit": "celsius",
    "distance_unit": "km",
    "timezone": "PHT-8",
    "zonename": "Asia/Manila",
    "effective_offset": "+0800",
    "effective_zone_abbr": "PHT",
    "timezone_applied": true
  },
  "scheduled_reboot": {
    "enabled": false,
    "time": "04:00",
    "days": [0, 1, 2, 3, 4, 5, 6]
  }
}
```

- `timezone`/`zonename`: the **configured** POSIX TZ string and IANA zone name (echoed from config)
- `effective_offset`: the **live** clock UTC offset from `date +%z` (e.g. `"+0800"`, `"+0000"`)
- `effective_zone_abbr`: the **live** zone abbreviation from `date +%Z` (e.g. `"PHT"`, `"UTC"`)
- `timezone_applied`: `true` when the live clock matches the configured zone; `false` when config and clock disagree (the UI shows a "not applied" warning). Reported by `sys_get_effective_tz`. See [reference/timezone.md](reference/timezone.md)

**POST (save_settings):**
```json
{
  "action": "save_settings",
  "wan_guard_enabled": true,
  "temp_unit": "celsius",
  "distance_unit": "km",
  "timezone": "EST5EDT,M3.2.0,M11.1.0",
  "zonename": "America/New_York"
}
```

- `temp_unit`: `"celsius"` or `"fahrenheit"`
- `distance_unit`: `"km"` or `"miles"`
- `wan_guard_enabled`: accepted in the payload but **not ported to the RM520N-GL** — the handler silently ignores it
- `timezone`/`zonename`: persisted, then applied to the live clock via `sys_set_timezone` (which copies the resolved TZif over `/etc/localtime` through the `qmanager_timezone_apply` root helper), not UCI

**POST (save_settings) Response:**
```json
{ "success": true, "timezone_apply_status": "applied" }
```

- `timezone_apply_status`: outcome of pushing the configured zone to the live clock. One of `"applied"` (clock updated), `"failed"` (config saved but the clock apply did not take), `"not_attempted"` (`zonename` was empty), or `"invalid"` (`timezone` was empty). The frontend warns the user on `"failed"`. See [reference/timezone.md](reference/timezone.md)

**POST (save_scheduled_reboot):**

```json
{
  "action": "save_scheduled_reboot",
  "enabled": true,
  "time": "04:00",
  "days": [0, 1, 2, 3, 4, 5, 6]
}
```

- `days`: array of integers 0-6 (0=Sunday, 6=Saturday)
- Arms or disarms the scheduled-reboot timer through the `qmanager_scheduled_reboot_arm` sudo helper. The timer runs `/usr/bin/qmanager_scheduled_reboot`.
- Config persisted in the JSON config store via `qm_config_set settings sched_reboot_*` (`/etc/qmanager/`, no UCI)

### POST `/system/reboot.sh`

Triggers a device reboot. POST-only, no request body required.

**Response:**

```json
{ "success": true }
```

The HTTP response is flushed before the device reboots asynchronously. The connection will drop shortly after.

### GET `/system/update.sh`

Check current version, update availability, and update worker status.

**Response:**
```json
{
  "success": true,
  "current_version": "0.1.5",
  "latest_version": "0.1.6",
  "update_available": true,
  "status": "idle",
  "previous_install_failed": false,
  "pending_version": null
}
```

- `status`: one of `idle`, `checking`, `update_available`, `downloading`, `verifying`, `ready`, `installing`, `rebooting`, `error`
- `previous_install_failed`: `true` when `/etc/qmanager/VERSION.pending` exists after a reboot, indicating the last install did not finalize. The UI should offer rollback.
- `pending_version`: the version string from `VERSION.pending` when `previous_install_failed` is `true`, otherwise `null`

### POST `/system/update.sh`

Control the OTA update worker. All install/rollback actions invoke `/usr/bin/qmanager_update` via `sudo -n` so the worker runs as root.

**Check for updates:** `GET /system/update.sh` with no `action` parameter.

**Download (stage) a release:**
```json
{ "action": "download", "version": "0.1.6" }
```
`version` must be a valid release tag. The staged tarball is installed by `install_staged`.

**Legacy one-step install** (used by the auto-updater):
```json
{ "action": "install", "download_url": "https://github.com/.../qmanager-0.1.6.tar.gz" }
```

**Install staged (already downloaded):**
```json
{ "action": "install_staged" }
```

**Rollback to previous version:**
```json
{ "action": "rollback" }
```

**Preferences:** `{ "action": "save_prerelease", "enabled": true }` and `{ "action": "save_auto_update", "enabled": true, "time": "04:00" }` (`time` is `HH:MM`).

During installation the worker tails `=== Step N/M: <label> ===` lines from `/tmp/qmanager_install.log` and mirrors them as `status: "installing", message: "<label>"` in the status JSON. Poll GET to track progress.

**Error response:** `{ "success": false, "error": "<code>", "detail": "..." }`. POST codes: `missing_action`, `unknown_action`, `missing_version`, `invalid_version`, `missing_url`, `no_staged`, `no_rollback`, `invalid_rollback`, `invalid_value`, `update_in_progress`, `restore_in_progress`. GET check codes: `ota_check_failed`, `ota_rate_limited`.

### GET `/system/modem-subsys.sh`

System Health telemetry consumed by the System Health card in System Settings. Read-only — POST returns 405.

**Implementation:** Thin reader over `/tmp/qmanager_status.json`. The poller refreshes the cache's top-level `system_health` block on every Tier 1 cycle (~2s); this CGI just `jq`-extracts and reshapes for backward-compat. Falls back to an all-null shape when the cache is missing or older than 30s. See `BACKEND.md` § `qmanager_poller` for source-of-truth details.

**Response:**
```json
{
  "state": "online",
  "state_raw": "ONLINE",
  "crash_count": 0,
  "coredump_present": false,
  "last_crash_at": null,
  "total_logged_crashes": 0,
  "uptime_seconds": 86400,
  "cpu": {
    "load_1m": 0.42,
    "core_count": 4,
    "usage_pct": 12,
    "freq_khz": 1804800,
    "max_freq_khz": 1804800
  },
  "memory": {
    "total_kb": 186880,
    "used_kb": 87040,
    "available_kb": 99840
  },
  "storage": {
    "mount": "/usrdata",
    "total_kb": 524288,
    "used_kb": 73728,
    "available_kb": 450560
  }
}
```

- `state`: normalized to `online` | `offline` | `crashed` | `unknown`. `state_raw` is the unmodified sysfs string.
- `crash_count`: monotonic counter from `/sys/.../subsys0/crash_count`. `null` when the path is unreadable.
- `coredump_present`: `true` when a non-empty file exists under `/sys/.../ramdump/ramdump_modem/` (sysfs metadata pseudo-files excluded).
- `last_crash_at` / `total_logged_crashes`: derived from `/etc/qmanager/modem_crashes.json`.
- `cpu.usage_pct`: percent of total core capacity (`(load / cores) * 100`-style aggregate computed in the poller from `/proc/stat`); not the raw 1-minute load average.
- `cpu.freq_khz` / `cpu.max_freq_khz`: from `/sys/devices/system/cpu/cpu0/cpufreq/`.
- `memory`: derived from the existing `device.memory_*_mb` cache fields (× 1024).
- `storage`: `df -P /usrdata`. The `mount` field is fixed at `/usrdata`.

**Degraded response** (cache missing or stale):
```json
{
  "state": "unknown",
  "state_raw": null,
  "crash_count": null,
  "coredump_present": false,
  "last_crash_at": null,
  "total_logged_crashes": 0,
  "uptime_seconds": 0,
  "cpu": null,
  "memory": null,
  "storage": null
}
```

The frontend hook (`hooks/use-modem-subsys.ts`) treats `null` fields the same as missing — UI shows em-dashes, never blanks out. Polled every 2000ms with an in-flight guard matching the poller's Tier 1 cadence.

---

## DPI Settings

The **Traffic Engine** page manages two modes through a single CGI endpoint: **Video Optimizer** (SNI splitting scoped to a hostlist) and **Full Bypass** (the same recipe applied to every 80/443 connection). This is the zapret add-on: the engine is one userspace `tpws` instance behind an iptables REDIRECT — not the legacy nfqws/NFQUEUE model. The two modes differ in **scope, not technique**, which is why Full Bypass is no longer called "Traffic Masquerade": there is no fake ClientHello anywhere in this engine. The endpoint also exposes the standalone **QUIC Force-TCP** toggle and the test-bypass comparison. See `docs/reference/dpi.md` for the architecture and recipe.

### GET `/network/video_optimizer.sh`

Read video optimizer settings and service status.

**Response:**
```json
{
  "success": true,
  "enabled": true,
  "status": "running",
  "uptime": "2h 34m",
  "packets_processed": 48291,
  "domains_loaded": 22,
  "binary_installed": true,
  "kernel_module_loaded": true,
  "force_tcp": false,
  "force_tcp_active": false
}
```

Status values: `running`, `stopped`, `restarting`, `error`. `force_tcp` is the config intent (`quic.force_tcp`); `force_tcp_active` is whether the FORWARD rule rejecting QUIC (UDP 443) is currently applied — independent of the engine.

### GET `/network/video_optimizer.sh?section=full_bypass`

Read Full Bypass settings and service status.

> **Renamed 2026-09-01.** This section was `?section=masquerade` ("Traffic
> Masquerade") until v0.1.14. The old name came from the RM551E, where nfqws
> forged a TLS ClientHello carrying a spoofed SNI; the tpws engine used here has
> no fake-SNI mode and only splits the real ClientHello, so nothing was ever
> masqueraded on this platform. The mode differs from Video Optimizer in
> **scope** (no hostlist), which is what the new name says.
>
> `?section=masquerade` and `action=save_masquerade` are still accepted as
> **deprecated aliases for one release**, so a browser tab held open across an
> OTA does not get `unknown_action` on its next write. Do not write new clients
> against them. The persisted config section moved with the name
> (`traffic_masquerade` → `full_bypass`) and existing devices are migrated in
> place on install/OTA — see `docs/reference/dpi.md` > Modes.

**Response:**
```json
{
  "success": true,
  "enabled": true,
  "status": "running",
  "uptime": "1h 12m",
  "packets_processed": 15320,
  "sni_domain": "speedtest.net",
  "binary_installed": true,
  "kernel_module_loaded": true,
  "force_tcp": false,
  "force_tcp_active": false
}
```

Status values: `running`, `stopped`

### GET `/network/video_optimizer.sh?action=verify_status`

Poll verification test progress/results.

**Response (running):**
```json
{"success": true, "status": "running"}
```

**Response (complete):**
```json
{
  "success": true,
  "status": "complete",
  "timestamp": "2026-03-24T14:30:00Z",
  "without_bypass": {"speed_mbps": 2.4, "throttled": true},
  "with_bypass": {"speed_mbps": 47.2, "throttled": false},
  "reference": {"speed_mbps": 48.1, "source": "speedtest"},
  "improvement": "19.7x"
}
```

`reference` is the "3rd opinion" — the raw line sampled through speedtest.net with a Cloudflare fallback (`source` is `speedtest` or `cloudflare`, and `null` when both are down). The `throttled` verdicts consult it: a slow fast.com beside a healthy reference reads throttled, while a slow result on both reads not throttled; a broken reference falls back to the absolute-speed rule.

### GET `/network/video_optimizer.sh?action=install_status`

Poll binary installation progress/results.

**Response (idle — no install started):**
```json
{"success": true, "status": "idle"}
```

**Response (running):**
```json
{"success": false, "status": "running", "message": "Downloading zapret v69...", "detail": ""}
```

**Response (complete):**
```json
{"success": true, "status": "complete", "message": "nfqws installed successfully", "detail": "v69"}
```

**Response (error):**
```json
{"success": false, "status": "error", "message": "Binary not found in archive", "detail": "No nfqws for linux-arm64 in tarball"}
```

### POST `/network/video_optimizer.sh`

**Save video optimizer settings:**
```json
{"action": "save", "enabled": true}
```

**Save Full Bypass settings:**
```json
{"action": "save_full_bypass", "enabled": true, "sni_domain": "speedtest.net"}
```

- `enabled` (boolean, required): Enable or disable Full Bypass.
- `sni_domain` (string, optional): Must contain at least one dot, max 253 characters. Defaults to `speedtest.net` if not provided. **Inert on this platform** — it is validated and stored for RM551E contract parity only, and tpws never reads it (there is no fake ClientHello to put it in). Kept deliberately through the rename; removing it would be a contract change.
- Legacy alias: `"action": "save_masquerade"` is accepted for one release (see the GET section above).

Saving Full Bypass settings restarts the `qmanager-dpi` service to apply changes, and the CGI-enforced mutex disables Video Optimizer in the same write.

**Force QUIC over TCP (standalone):**
```json
{"action": "save_force_tcp", "enabled": true}
```

- `enabled` (boolean, required): Install/remove the FORWARD rule rejecting QUIC (UDP 443) on the LAN bridge, so QUIC-first apps fall back to HTTPS over TCP. Applies immediately; fully independent of the engine — no binary check, no mode mutex, no service restart. Config key: `quic.force_tcp`.

**Start verification:**
```json
{"action": "verify"}
```

**Install the tpws binary** (the engine; `nfqws` is the legacy name). The helper fetches a pinned zapret release and verifies its SHA-256:
```json
{"action": "install"}
```

Returns `{"success": true, "status": "started"}` if the installer was spawned, or `{"success": true, "status": "running"}` if an install is already in progress. Poll `?action=install_status` for progress.

**Remove the tpws binary (idempotent):**
```json
{"action": "uninstall"}
```

---

## VPN

### GET/POST `/vpn/tailscale.sh`

Tailscale VPN status and configuration.

---

## Additional Endpoints

Brief entries for endpoints without a full section above. Each script's header comment (`scripts/www/cgi-bin/quecmanager/<path>`) has the full request and response shape.

### Access and identity

- `POST /auth/ssh_password.sh` — change the root SSH password. Body: `current_password`, `new_password`, `confirm_password`, `enforce_strong`. `verify_only: true` checks the current password without changing it.
- `GET /public/hostname.sh`, `GET /public/overview.sh`, `GET /public/units.sh` — **unauthenticated**. Hostname for the login screen, an allowlisted subset of the status cache, and the unit preference.
- `GET /system/console_token.sh` — issues a single-use, 30-second token that the web console requires before it opens a shell.

### Radio and SMS

- `GET /at_cmd/speedtest_servers.sh` — nearby speed test servers.
- `GET/POST /cellular/sms_storage.sh` — where incoming SMS are stored (`ME` or `SM`) and the routing setting.

### Network

- `GET /network/data_used.sh` — accumulated data usage from the poller. `POST /network/data_used_reset.sh` — queues a counter reset for the poller.
- `GET/POST /network/lan_config.sh` — LAN gateway IP and subnet.
- `GET /network/lan_devices.sh` — connected LAN devices (DHCP leases merged with the neighbour table).

### Monitoring and settings

- `GET/POST /monitoring/sites.sh` — site monitor. `GET ?range=now|1h|3h|6h|12h|24h|7d|30d|90d` returns the latest result and history.
- `GET/POST /settings/quality_thresholds.sh` — latency and loss presets, and the alert wait (`alert_after_min`).
- `GET/POST /system/adaptive_polling.sh` — poller activity tiers.

### System

- `GET /system/config-backup/collect.sh`, `POST /system/config-backup/apply.sh`, `GET /system/config-backup/apply_status.sh`, `POST /system/config-backup/apply_cancel.sh` — configuration backup export and restore.
- `POST /system/diagnostics.sh` — body `{"action":"capture"}` returns a debug report.
- `POST /system/health-check/run.sh`, `GET /system/health-check/status.sh`, `GET /system/health-check/download.sh`, `POST /system/health-check/clear.sh` — System Health Check runner.
- `GET/POST /system/known_sims.sh` — database of ICCIDs the device has seen.
- `GET/POST /system/sim_registry.sh` — persistent SIM registry (carrier, phone number, dismissed flag).
- `GET /system/language-packs/list.sh`, `POST /system/language-packs/install.sh`, `GET /system/language-packs/install_status.sh`, `POST /system/language-packs/install_cancel.sh`, `POST /system/language-packs/remove.sh` — runtime language packs.
- `GET/POST /system/web_port.sh` — HTTP and HTTPS web ports. `last_result` reports the apply status.
