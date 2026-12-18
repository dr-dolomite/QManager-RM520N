#!/bin/bash
# uninstall_rm520n.sh: removes QManager from the RM520N-GL modem.
# Keeps /etc/qmanager/ (config, passwords, profiles) unless --purge.
# Entware (/opt/) is never removed, whatever the flags.
#
# Usage: bash uninstall_rm520n.sh [--purge] [--force] [--no-reboot] [--help]

set -e


if [ -t 1 ]; then
    RED='\033[0;31m'; GREEN='\033[0;32m'; YELLOW='\033[1;33m'
    BLUE='\033[0;34m'; BOLD='\033[1m'; DIM='\033[2m'; NC='\033[0m'
else
    RED='' GREEN='' YELLOW='' BLUE='' BOLD='' DIM='' NC=''
fi
ICO_OK='✓'; ICO_WARN='⚠'; ICO_ERR='✗'; ICO_STEP='▶'


LOG_FILE="/tmp/qmanager_uninstall.log"

log_init() {
    printf "QManager Uninstall Log — %s\n" "$(date '+%Y-%m-%d %H:%M:%S')" > "$LOG_FILE"
    printf "Args: %s\n\n" "$*" >> "$LOG_FILE"
}

_log_raw() { printf "%s\n" "$1" >> "$LOG_FILE" 2>/dev/null || true; }

info()  {
    local msg="$1"
    printf "    ${GREEN}${ICO_OK}${NC}  %s\n" "$msg"
    _log_raw "[INFO]  $msg"
}
warn()  {
    local msg="$1"
    printf "    ${YELLOW}${ICO_WARN}${NC}  %s\n" "$msg"
    _log_raw "[WARN]  $msg"
}
error() {
    local msg="$1"
    printf "    ${RED}${ICO_ERR}${NC}  %s\n" "$msg"
    _log_raw "[ERROR] $msg"
}
die() {
    error "$1"
    exit 1
}

TOTAL_STEPS=0; CURRENT_STEP=0

step() {
    CURRENT_STEP=$(( CURRENT_STEP + 1 ))
    local label="$1"
    printf "\n  ${DIM}[Step %d/%d]${NC}\n" "$CURRENT_STEP" "$TOTAL_STEPS"
    printf "  ${BLUE}${BOLD}${ICO_STEP}${NC}${BOLD} %s${NC}\n" "$label"
    _log_raw ""
    _log_raw "=== Step ${CURRENT_STEP}/${TOTAL_STEPS}: ${label} ==="
}


QMANAGER_ROOT="/usrdata/qmanager"
WWW_ROOT="/usrdata/qmanager/www"
CGI_DIR="/usrdata/qmanager/www/cgi-bin/quecmanager"
LIB_DIR="/usr/lib/qmanager"
BIN_DIR="/usr/bin"
SYSTEMD_DIR="/lib/systemd/system"
WANTS_DIR="/lib/systemd/system/multi-user.target.wants"
CONF_DIR="/etc/qmanager"
CERT_DIR="/usrdata/qmanager/certs"
CONSOLE_DIR="/usrdata/qmanager/console"
SESSION_DIR="/tmp/qmanager_sessions"
LIGHTTPD_CONF="/usrdata/qmanager/lighttpd.conf"
TAILSCALE_DIR="/usrdata/tailscale"

# Detect Entware vs system sudoers location at startup
if [ -d /opt/etc/sudoers.d ]; then
    SUDOERS_FILE="/opt/etc/sudoers.d/qmanager"
elif [ -d /etc/sudoers.d ]; then
    SUDOERS_FILE="/etc/sudoers.d/qmanager"
else
    SUDOERS_FILE=""
fi


PURGE=0
FORCE=0
NO_REBOOT=0

usage() {
    printf "QManager Uninstaller (RM520N-GL)\n\n"
    printf "Usage: bash uninstall_rm520n.sh [OPTIONS]\n\n"
    printf "Options:\n"
    printf "  --purge       Also remove /etc/qmanager/ (config, passwords, profiles)\n"
    printf "                and Tailscale installation\n"
    printf "  --force       Skip interactive [y/N] confirmation prompt\n"
    printf "  --no-reboot   Print summary and exit instead of rebooting\n"
    printf "  --help, -h    Show this help\n\n"
    printf "Notes:\n"
    printf "  - Entware (/opt/) is preserved unconditionally — it is a shared\n"
    printf "    dependency. To remove it manually:\n"
    printf "      rm -rf /opt /usrdata/opt\n"
    printf "      rm -f /lib/systemd/system/opt.mount\n"
    printf "      rm -f /lib/systemd/system/start-opt-mount.service\n"
    printf "      rm -f /lib/systemd/system/rc.unslung.service\n"
    printf "      rm -f /lib/systemd/system/multi-user.target.wants/opt.mount\n"
    printf "      rm -f /lib/systemd/system/multi-user.target.wants/start-opt-mount.service\n"
    printf "      rm -f /lib/systemd/system/multi-user.target.wants/rc.unslung.service\n"
    printf "      reboot\n\n"
    printf "Log: %s\n\n" "$LOG_FILE"
}

ORIGINAL_ARGS="$*"

while [ $# -gt 0 ]; do
    case "$1" in
        --purge)     PURGE=1 ;;
        --force)     FORCE=1 ;;
        --no-reboot) NO_REBOOT=1 ;;
        --help|-h)   usage; exit 0 ;;
        *) error "Unknown option: $1"; usage; exit 1 ;;
    esac
    shift
done


if [ "$(id -u)" -ne 0 ]; then
    error "Must be run as root"
    exit 1
fi

# Twelve steps on every run: step 8 is the Tailscale teardown with --purge and a
# "preserved" step without it.
TOTAL_STEPS=12


confirm_uninstall() {
    # Non-TTY or --force skips the prompt: useful for scripted uninstalls
    if [ "$FORCE" = "1" ] || [ ! -t 0 ]; then
        return 0
    fi

    printf "\n  ${BOLD}QManager — RM520N-GL Uninstaller${NC}\n\n"
    printf "  The following will be removed:\n"
    printf "    • All QManager systemd services and boot symlinks\n"
    printf "    • Daemons and binaries: /usr/bin/qmanager_* (incl. the qmanager_atd broker), qcmd, qsms\n"
    printf "    • Shared libraries: %s\n" "$LIB_DIR"
    printf "    • udev rule: /etc/udev/rules.d/99-qmanager-smd11.rules\n"
    printf "    • CGI endpoints and frontend: %s\n" "$WWW_ROOT"
    printf "    • lighttpd config and TLS certs\n"
    printf "    • Sudoers rules\n"
    printf "    • Web console (ttyd): %s\n" "$CONSOLE_DIR"
    printf "    • Speedtest CLI: /usrdata/root/bin/speedtest\n"
    printf "    • Traffic Engine binary: %s/bin\n" "$QMANAGER_ROOT"
    printf "    • Runtime state: /tmp/qmanager_*, /var/run/qmanager*, /run/qmanager_at (AT lock)\n"
    printf "    • Cron jobs referencing qmanager\n"
    if [ "$PURGE" = "1" ]; then
        printf "    • Config directory: %s  ${YELLOW}[--purge]${NC}\n" "$CONF_DIR"
        printf "    • Tailscale installation: %s  ${YELLOW}[--purge]${NC}\n" "$TAILSCALE_DIR"
    fi
    printf "\n"
    printf "  ${YELLOW}Entware (/opt/) is preserved unconditionally.${NC}\n\n"
    printf "  Continue? [y/N] "
    local answer
    read -r answer
    case "$answer" in
        [Yy]|[Yy][Ee][Ss]) ;;
        *) die "Uninstall aborted by user" ;;
    esac
}


log_init "$ORIGINAL_ARGS"

printf "\n"
printf "  ══════════════════════════════════════════\n"
printf "  ${BOLD}  QManager — RM520N-GL Uninstaller${NC}\n"
printf "  ══════════════════════════════════════════\n"

confirm_uninstall

# /usr and /lib are on the read-only root (ubi0); /etc is a bind mount that is always rw.
# Left rw afterwards, like install_rm520n.sh: remount rw once, never restore ro.
mount -o remount,rw / 2>/dev/null || true

# Step 1: Stop services and kill daemons

step "Stopping QManager services and daemons"

# Stop every installed qmanager-*.service unit in one batched call, so systemd stops them in parallel.
_units=""
for unit_file in "$SYSTEMD_DIR"/qmanager-*.service; do
    [ -f "$unit_file" ] || continue
    _units="$_units $(basename "$unit_file" .service)"
done
# Old v0.1.14-v0.1.18 sms_forward never exited on TERM; queue its stop, then KILL the cgroup.
systemctl --no-block stop qmanager-sms-forward 2>/dev/null || true
systemctl kill -s KILL qmanager-sms-forward 2>/dev/null || true
# Also stop lighttpd (QManager owns its service file; restored below)
if [ -n "$_units" ]; then
    systemctl stop $_units lighttpd 2>/dev/null || true
    systemctl reset-failed $_units 2>/dev/null || true
else
    systemctl stop lighttpd 2>/dev/null || true
fi

info "Systemd services stopped"

# Scenario schedule timer: armed at runtime by qmanager_scenario_schedule_arm, so the Step 2
# service glob misses it. Must run before Step 3 removes the helper. Its teardown verb is
# authoritative; the manual sequence covers a partial install.
if [ -x "$BIN_DIR/qmanager_scenario_schedule_arm" ]; then
    "$BIN_DIR/qmanager_scenario_schedule_arm" teardown >/dev/null 2>&1 || true
    info "Scenario schedule timer torn down"
else
    systemctl stop qmanager-scenario-schedule.timer 2>/dev/null || true
    rm -f /lib/systemd/system/timers.target.wants/qmanager-scenario-schedule.timer
    rm -f /etc/systemd/system/qmanager-scenario-schedule.timer
    systemctl daemon-reload 2>/dev/null || true
    info "Scenario schedule timer torn down (manual fallback)"
fi

# Scheduled reboot timer: runtime-armed like the one above, so the Step 2 glob misses it.
# Same ordering rule.
if [ -x "$BIN_DIR/qmanager_scheduled_reboot_arm" ]; then
    "$BIN_DIR/qmanager_scheduled_reboot_arm" teardown >/dev/null 2>&1 || true
    info "Scheduled reboot timer torn down"
else
    systemctl stop qmanager-scheduled-reboot.timer 2>/dev/null || true
    rm -f /lib/systemd/system/timers.target.wants/qmanager-scheduled-reboot.timer
    rm -f /etc/systemd/system/qmanager-scheduled-reboot.timer
    systemctl daemon-reload 2>/dev/null || true
    info "Scheduled reboot timer torn down (manual fallback)"
fi

# Tower lock schedule timers (apply and clear): one helper call tears down both.
if [ -x "$BIN_DIR/qmanager_tower_schedule_arm" ]; then
    "$BIN_DIR/qmanager_tower_schedule_arm" teardown >/dev/null 2>&1 || true
    info "Tower lock schedule timers torn down"
else
    systemctl stop qmanager-tower-schedule-apply.timer qmanager-tower-schedule-clear.timer 2>/dev/null || true
    rm -f /lib/systemd/system/timers.target.wants/qmanager-tower-schedule-apply.timer
    rm -f /lib/systemd/system/timers.target.wants/qmanager-tower-schedule-clear.timer
    rm -f /etc/systemd/system/qmanager-tower-schedule-apply.timer
    rm -f /etc/systemd/system/qmanager-tower-schedule-clear.timer
    systemctl daemon-reload 2>/dev/null || true
    info "Tower lock schedule timers torn down (manual fallback)"
fi

# Traffic Engine REDIRECT rule: dpi_state.sh adds an iptables nat PREROUTING rule for LAN
# tcp/80,443 and no systemd unit owns it. Stopping the ensure timer does not remove it, so it
# would survive uninstall and point at a dead port until QCMAP flushes iptables. Must run
# before Step 3 removes dpi_state.sh.
if [ -x "$BIN_DIR/qmanager_dpi_run" ]; then
    "$BIN_DIR/qmanager_dpi_run" --clear >/dev/null 2>&1 || true
    info "Traffic Engine REDIRECT rule torn down"
fi

# Auto-update timer: a static installer-shipped unit, so the Step 2 glob misses it, and the
# arm helper's disarm drops only the symlink. Its wants symlink is in timers.target.wants/,
# not $WANTS_DIR. Remove both.
systemctl stop qmanager-auto-update.timer 2>/dev/null || true
rm -f /lib/systemd/system/timers.target.wants/qmanager-auto-update.timer
rm -f "$SYSTEMD_DIR/qmanager-auto-update.timer"
systemctl daemon-reload 2>/dev/null || true
info "Auto-update timer torn down"

# Traffic Engine ensure timer: static like the auto-update timer. The Step 2 glob already
# removes the engine service units.
systemctl stop qmanager-dpi-ensure.timer 2>/dev/null || true
rm -f /lib/systemd/system/timers.target.wants/qmanager-dpi-ensure.timer
rm -f "$SYSTEMD_DIR/qmanager-dpi-ensure.timer"
systemctl daemon-reload 2>/dev/null || true
info "Traffic Engine ensure timer torn down"

# SIGTERM, then SIGKILL stragglers. Uninstall is terminal, so update daemons that service
# teardown normally skips are included.
for proc in $(ls "$BIN_DIR"/qmanager_* 2>/dev/null | xargs -I{} basename {} 2>/dev/null); do
    killall -TERM "$proc" 2>/dev/null || true
done
sleep 1
for proc in $(ls "$BIN_DIR"/qmanager_* 2>/dev/null | xargs -I{} basename {} 2>/dev/null); do
    killall -KILL "$proc" 2>/dev/null || true
done

info "Daemon processes terminated"

# Step 2: Remove systemd unit files and boot symlinks

step "Removing systemd units and boot symlinks"

for unit_file in "$SYSTEMD_DIR"/qmanager-*.service "$SYSTEMD_DIR"/qmanager*.target; do
    [ -f "$unit_file" ] || continue
    svc=$(basename "$unit_file")
    rm -f "$WANTS_DIR/$svc"
    rm -f "$unit_file"
    _log_raw "  removed: $unit_file"
done

# QManager owns the lighttpd.service override: removing it restores Entware default
if [ -f "$SYSTEMD_DIR/lighttpd.service" ]; then
    rm -f "$WANTS_DIR/lighttpd.service"
    rm -f "$SYSTEMD_DIR/lighttpd.service"
    info "Removed QManager lighttpd.service override"
fi

# The installer disables Entware's S80lighttpd so it cannot win the port-80 race against
# QManager's lighttpd.service. Restore it now that the unit is gone, or the device has no web
# server after uninstall. opt.mount's symlink and start-opt-mount.service stay, since Entware
# is kept and needs /opt mounted. The glob above removes qmanager-wait-usrdata.service, so
# /opt races /usrdata as it did before QManager.
if [ -f /opt/etc/init.d/S80lighttpd ] && [ ! -x /opt/etc/init.d/S80lighttpd ]; then
    # `a+x`, not `+x`: a bare `+x` skips umask-set bits and could leave no web server.
    chmod a+x /opt/etc/init.d/S80lighttpd
    info "Restored Entware S80lighttpd"
fi

# Old /etc/systemd/system/ location from earlier installs
rm -f /etc/systemd/system/qmanager*.service /etc/systemd/system/qmanager*.target
rm -rf /etc/systemd/system/qmanager.target.wants

systemctl daemon-reload
info "Systemd units and boot symlinks removed"

# Step 3: Remove binaries and shared libraries

step "Removing binaries and shared libraries"

rm -f "$BIN_DIR"/qmanager_*
info "Removed /usr/bin/qmanager_*"

rm -f "$BIN_DIR/qcmd" "$BIN_DIR/qcmd_test"
# atcli_smd11 and sms_tool are retired; older installs still carry them.
rm -f "$BIN_DIR/atcli_smd11" "$BIN_DIR/sms_tool"
info "Removed qcmd and retired AT binaries"

# qsms is a symlink to qmanager_atd; remove the link only, never a real directory
if [ -L "$BIN_DIR/qsms" ]; then
    rm -f "$BIN_DIR/qsms"
    info "Removed qsms"
fi

# Shared libraries (includes staged tailscaled.service + qmanager_smd11_udev.sh)
rm -rf "$LIB_DIR"
info "Removed $LIB_DIR"

rm -f /usrdata/root/bin/speedtest
rm -f /bin/speedtest
rmdir /usrdata/root/bin 2>/dev/null || true
info "Removed speedtest CLI"

# Traffic Engine's tpws, downloaded on demand. Not user config, so it goes on every
# uninstall; left behind it blocks the final rmdir of $QMANAGER_ROOT. Step 1 has already
# stopped qmanager-dpi, the only unit that runs it.
rm -rf "$QMANAGER_ROOT/bin"
info "Removed Traffic Engine binary dir ($QMANAGER_ROOT/bin)"

# Step 4: Remove udev rule

step "Removing udev rule for /dev/smd11"

if [ -f /etc/udev/rules.d/99-qmanager-smd11.rules ]; then
    rm -f /etc/udev/rules.d/99-qmanager-smd11.rules
    if command -v udevadm >/dev/null 2>&1; then
        udevadm control --reload-rules 2>/dev/null || true
    fi
    info "Removed udev rule and reloaded rules"
else
    info "No udev rule found (already removed)"
fi

# Console login-shell PATH snippet from install_backend. Left behind, it would keep
# prepending /opt/bin to login shells.
if [ -f /etc/profile.d/qmanager-path.sh ]; then
    rm -f /etc/profile.d/qmanager-path.sh
    info "Removed console PATH snippet (/etc/profile.d/qmanager-path.sh)"
fi

# Step 5: Remove CGI, frontend, lighttpd config, and TLS certs

step "Removing CGI, frontend, lighttpd config, and TLS certs"

rm -rf "$WWW_ROOT"
info "Removed frontend and CGI endpoints ($WWW_ROOT)"

rm -f "$LIGHTTPD_CONF" "${LIGHTTPD_CONF}.bak" "${LIGHTTPD_CONF}.new"
info "Removed lighttpd config"

# The web port file belongs to this conf; the stock lighttpd that comes back uses its own port.
rm -f "$QMANAGER_ROOT/web_port" "$QMANAGER_ROOT"/.web_port.*
rm -rf /run/qmanager_web_port
info "Removed web port setting"

rm -rf "$CERT_DIR"
info "Removed TLS certs ($CERT_DIR)"

# Step 6: Remove sudoers rules

step "Removing sudoers rules"

if [ -n "$SUDOERS_FILE" ] && [ -f "$SUDOERS_FILE" ]; then
    rm -f "$SUDOERS_FILE"
    info "Removed sudoers rules from $SUDOERS_FILE"
else
    info "No sudoers rules to remove"
fi

# Step 7: Remove web console

step "Removing web console (ttyd)"

# Stop the console service before removing its binary
systemctl stop qmanager-console 2>/dev/null || true

rm -rf "$CONSOLE_DIR"
info "Removed console directory ($CONSOLE_DIR)"

# The qmanager-console.service unit was already removed in Step 2.
# Confirm the wants symlink is gone regardless of filesystem-scan order.
rm -f "$WANTS_DIR/qmanager-console.service"

info "Web console removed"

# Step 8: Tailscale teardown (--purge only)

if [ "$PURGE" = "1" ]; then
    step "Removing Tailscale"

    if systemctl is-active tailscaled >/dev/null 2>&1; then
        systemctl stop tailscaled 2>/dev/null || true
        info "tailscaled stopped"
    fi

    rm -f "$SYSTEMD_DIR/tailscaled.service"
    rm -f "$WANTS_DIR/tailscaled.service"

    rm -rf "$TAILSCALE_DIR"
    info "Removed $TAILSCALE_DIR (binaries + state)"

    rm -rf /usrdata/tailscale_*_arm*
    rm -f "$SYSTEMD_DIR/qmanager_tailscale_install.service"

    # Two symlinks the installer creates for CLI accessibility
    rm -f /usrdata/root/bin/tailscale
    rm -f "$BIN_DIR/tailscale"

    rm -rf /etc/tailscale/

    systemctl daemon-reload
    info "Tailscale removed"
else
    step "Tailscale (preserved — use --purge to remove)"
    info "Tailscale preserved (use --purge to remove Tailscale and its state)"
fi

# Step 9: Firewall cleanup

step "Cleaning up firewall rules"

# Legacy TTL/MTU helper files that may persist independently of the service
rm -f /etc/firewall.user.ttl /etc/firewall.user.mtu 2>/dev/null || true
# Leftover per-PID temps from the root MTU / hostname helpers
rm -f /etc/firewall.user.mtu.tmp.* /etc/firewall.user.mtu.prev.* /etc/hostname.tmp.* 2>/dev/null || true

# The qmanager-firewall service flushes its rules in ExecStop. The fallbacks below cover a
# service that was already gone, for both the chain layout and older INPUT-direct rules.
if command -v iptables >/dev/null 2>&1; then
    # Chain layout: the QMANAGER_FW chain, plus a staging chain left by an interrupted reload.
    for _ipt in iptables ip6tables; do
        command -v "$_ipt" >/dev/null 2>&1 || continue
        for _chain in QMANAGER_FW QMANAGER_FW_NEW; do
            while "$_ipt" -C INPUT -j "$_chain" 2>/dev/null; do
                "$_ipt" -D INPUT -j "$_chain" 2>/dev/null || break
            done
            "$_ipt" -F "$_chain" 2>/dev/null || true
            "$_ipt" -X "$_chain" 2>/dev/null || true
        done
    done
    if command -v ip6tables >/dev/null 2>&1; then
        for _chain in QMANAGER_FWD6 QMANAGER_FWD6_NEW; do
            while ip6tables -C FORWARD -i rmnet+ -j "$_chain" 2>/dev/null; do
                ip6tables -D FORWARD -i rmnet+ -j "$_chain" 2>/dev/null || break
            done
            ip6tables -F "$_chain" 2>/dev/null || true
            ip6tables -X "$_chain" 2>/dev/null || true
        done
    fi
    rm -f /run/qmanager_firewall.lock

    # Older INPUT-direct rules from pre-chain installs
    for port in 80 443; do
        while iptables -C INPUT -p tcp --dport "$port" -j DROP 2>/dev/null; do
            iptables -D INPUT -p tcp --dport "$port" -j DROP 2>/dev/null || break
        done
        for iface in lo bridge0 eth0 tailscale0 rmnet_data0; do
            while iptables -C INPUT -i "$iface" -p tcp --dport "$port" -j ACCEPT 2>/dev/null; do
                iptables -D INPUT -i "$iface" -p tcp --dport "$port" -j ACCEPT 2>/dev/null || break
            done
            while iptables -C INPUT -i "$iface" -p tcp --dport "$port" -j DROP 2>/dev/null; do
                iptables -D INPUT -i "$iface" -p tcp --dport "$port" -j DROP 2>/dev/null || break
            done
        done
    done
fi

info "Firewall rules cleared"

# Step 10: Remove runtime state and temporary files

step "Removing runtime state and temporary files"

# One prefix glob instead of a list: every file this product writes to /tmp is named
# qmanager_*, so extension-less runtime files cannot outlive an uninstall. Directories under
# the prefix fail `rm -f` with EISDIR, which `|| true` swallows; $SESSION_DIR is removed
# explicitly below. Uninstall never runs from the OTA path, so no staging state needs
# protecting. qmanager.log* needs its own line: a dot follows the prefix there.
# $LOG_FILE also matches the prefix and is skipped, so the log named at the end stays whole.
for _f in /tmp/qmanager_*; do
    [ "$_f" = "$LOG_FILE" ] && continue
    rm -f "$_f" 2>/dev/null || true
done
rm -f  /tmp/qmanager.log* 2>/dev/null || true
rm -f  /tmp/.qmanager_web_port_result.* 2>/dev/null || true
rm -f  /run/qmanager_profile_boot_applied 2>/dev/null || true
rm -rf "$SESSION_DIR"
rm -rf /tmp/qmanager_discord_spool   # Discord alert spool dir from qmanager_setup
rm -rf /tmp/qmanager_console_tokens
rm -rf /tmp/qmanager_ping_fan.* 2>/dev/null || true   # ping daemon fan-out dirs (rm -f above skips dirs)
rm -rf /tmp/qmanager_stage   # OTA stage dir (a staged download is tens of MB of RAM)

# qmanager_atd broker runtime (/var/run, not /tmp) and the QMI sidecar
rm -f  /var/run/qmanager_atd.sock /var/run/qmanager_atd.proto 2>/dev/null || true
rm -rf /var/run/qmanager 2>/dev/null || true
rm -rf /run/qmanager_at 2>/dev/null || true   # AT lock dir; the line above does not match it
rm -f  /tmp/qmanager_qmi.json 2>/dev/null || true

# Update artifacts that live under /etc/qmanager but are runtime, not config
rm -f "$CONF_DIR/VERSION.pending"                2>/dev/null || true
rm -f "$CONF_DIR/updates/previous_version"       2>/dev/null || true
rmdir "$CONF_DIR/updates"                        2>/dev/null || true

info "Runtime state removed"

# Step 11: Remove cron jobs

step "Removing cron jobs"

# Scrub qmanager markers from the spool file, not through `crontab`: RM520N-GL has no working
# cron and `crontab -l` errors here ("can't open 'root'"). Mirrors scrub_legacy_cron() in
# qmanager_update.
CRON_FILE="/var/spool/cron/crontabs/root"
if [ -f "$CRON_FILE" ] && grep -q qmanager "$CRON_FILE" 2>/dev/null; then
    # Same directory as CRON_FILE, so the mv below is an atomic rename.
    CRON_TMP="${CRON_FILE}.tmp"
    # `grep -v` exits 1 when it selects no lines, which here means the whole crontab is ours.
    # Capture the status and treat 0 and 1 alike; only 2+ is an error. `|| rc=$?` also keeps
    # set -e from aborting.
    CRON_RC=0
    grep -v qmanager "$CRON_FILE" > "$CRON_TMP" 2>/dev/null || CRON_RC=$?
    if [ "$CRON_RC" -le 1 ]; then
        # Crontabs are 0600 root:root; the redirect above used the ambient umask.
        chmod 600 "$CRON_TMP" 2>/dev/null || true
        # Report success only if the rename happened.
        if mv "$CRON_TMP" "$CRON_FILE" 2>/dev/null; then
            info "Removed qmanager cron jobs"
        else
            rm -f "$CRON_TMP" 2>/dev/null || true
            warn "Could not replace $CRON_FILE — qmanager cron entries left in place"
        fi
    else
        rm -f "$CRON_TMP" 2>/dev/null || true
        warn "Could not scrub qmanager cron entries from $CRON_FILE"
    fi
else
    info "No qmanager cron jobs found"
fi

# Step 12: Config directory and empty-dir cleanup

step "Config directory"

# The first-login setup code is a credential: it goes on every uninstall, purge or not.
rm -f "$CONF_DIR/setup_code" "$CONF_DIR"/setup_code.tmp.*
info "Removed first-login setup code"

if [ "$PURGE" = "1" ]; then
    rm -rf "$CONF_DIR"
    info "Purged config directory $CONF_DIR"

    # The daemon EnvironmentFile is user config, so --purge removes it. It lives outside
    # $CONF_DIR because a www-data-writable EnvironmentFile for root daemons would be a
    # privilege-escalation path (see migrate_environment_location() in install_rm520n.sh),
    # so the rm -rf above does not reach it.
    rm -f /etc/qmanager.env
    info "Purged daemon environment file (/etc/qmanager.env)"

    # Alert secrets store (Discord token, Gmail app password, msmtprc). Outside $CONF_DIR for the
    # same reason (see migrate_alert_secrets() in install_rm520n.sh). Skipping it would leave
    # live secrets on disk after a purge.
    rm -rf /etc/qmanager-secrets
    info "Purged alert secrets store (/etc/qmanager-secrets)"

    # Auth backups: timestamped auth.json snapshots, so up to 5 generations of the login
    # password. Outside $CONF_DIR for the same reason (see migrate_backup_location() in
    # install_rm520n.sh).
    rm -rf /etc/qmanager-backups
    info "Purged auth backup store (/etc/qmanager-backups)"

    # Sidecar files directly under $QMANAGER_ROOT, outside www/, so install_frontend never
    # touches them; left behind they block the rmdir below. The APN sidecars now live in
    # $CONF_DIR, but devices that never OTA'd through migrate_apn_sidecars() still have them
    # here, so keep this line.
    rm -f "$QMANAGER_ROOT/apn_setting.json" "$QMANAGER_ROOT/apn_names.json"
    info "Purged APN sidecar state (apn_setting.json, apn_names.json)"

    # Language-pack store: also directly under $QMANAGER_ROOT, so it would block the rmdir below.
    rm -rf "$QMANAGER_ROOT/locales-packs" "$QMANAGER_ROOT/locales-staging"
    info "Purged language-pack store (locales-packs, locales-staging)"

    # Sites monitor history sits directly under $QMANAGER_ROOT and would block the rmdir below.
    rm -rf "$QMANAGER_ROOT/sites"
    info "Purged sites monitor history"

    # Data usage counters from the poller, also directly under $QMANAGER_ROOT.
    rm -f "$QMANAGER_ROOT/data_used.json" "$QMANAGER_ROOT/data_used.json.tmp"
    info "Purged data usage counters"

    # Moved out of www-data's /etc/qmanager; it would also block the rmdir below.
    rm -f "$QMANAGER_ROOT/crash.log" "$QMANAGER_ROOT"/crash.log.* "$QMANAGER_ROOT/.crash_log_migrated"
    info "Purged crash log"
elif [ -d "$CONF_DIR" ]; then
    warn "Config preserved at $CONF_DIR, /etc/qmanager.env, /etc/qmanager-secrets and /etc/qmanager-backups (use --purge to remove)"
    warn "/etc/qmanager-secrets still holds the Discord token / email app password (root-only, 0700)"
    warn "/etc/qmanager-backups still holds up to 5 auth.json password snapshots (root-only, 0700)"
fi

# Scratch dir for the atomic dnsmasq.conf rename. Not user config, so it goes on every uninstall.
rm -rf /etc/data/qmanager

# Only when empty; the console and certs are already gone.
rmdir "$QMANAGER_ROOT" 2>/dev/null || true


printf "\n"
printf "  ══════════════════════════════════════════\n"
printf "  ${GREEN}${BOLD}  QManager uninstalled successfully.${NC}\n"
printf "  ══════════════════════════════════════════\n\n"
printf "  ${DIM}Log: %s${NC}\n\n" "$LOG_FILE"

rm -f /etc/data/.qm_lan_apply.lock /usrdata/.qm_lan_subnet_set
if [ -f /etc/data/mobileap_cfg.xml.qm-bak ]; then
    info "LAN settings left as they are; original LAN config saved at /etc/data/mobileap_cfg.xml.qm-bak"
fi

if [ "$NO_REBOOT" = "1" ]; then
    info "Skipping reboot (--no-reboot). Some changes (udev, kernel modules) require a reboot to take full effect."
    exit 0
fi

printf "  Rebooting in 5 seconds — press Ctrl+C to cancel...\n\n"
sync
sleep 5
reboot
