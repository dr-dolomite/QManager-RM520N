# Live Device Access (`qm-device`)

> **Applies to:** RM520N-GL and RG501Q-EU

Live devices are reached through the unified `qm-device` MCP server, which replaced the
per-edition modem servers in C1.8. Its setup, tools, deny-list and device ids are in
[`tools/device-mcp/README.md`](../../../../tools/device-mcp/README.md) at the repo root.

- Device ids for this edition: `rm520n` (RM520N-GL) and `rg501q` (RG501Q-EU).
- Pass `device` on every call except `devices`, which lists the ids.
- Pass `confirm: true` only for an action the user has approved.
- Never open a `.env` file or the device inventory to find connection details.

Probes are query-only: no `rm`, `mv` or `>` over device files, no remount, no `opkg`, no `qmanager_*` apply helper and no AT write (`AT+...=`). Anything else is a live-state write and needs the owner's OK.

If the server is unavailable, tell the owner rather than connecting another way.
