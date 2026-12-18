#!/bin/bash
# install_rm520n.sh: installs QManager (frontend and backend) onto the RM520N-GL modem.
#
# Archive layout (tar.gz extracted to /tmp/qmanager_install/):
#   out/               Next.js static export (frontend)
#   scripts/           backend shell scripts, mirroring the device filesystem
#   dependencies/      bundled binaries and Entware packages (qmanager_atd, jq.ipk, dropbear_*.ipk)
#   install_rm520n.sh  this script
#
# Usage: cd /tmp/qmanager_install && bash install_rm520n.sh
#
# Flags:
#   --frontend-only    Only install frontend files
#   --backend-only     Only install backend scripts
#   --no-enable        Don't enable systemd services
#   --no-start         Don't start services after install
#   --skip-packages    Skip dependency installation
#   --no-reboot        Don't reboot after installation
#   --force            Skip modem firmware detection in preflight
#   --help             Show this help

set -e


# Placeholder, overwritten by build.sh at package time. Run from a git checkout it stamps this
# placeholder as the installed version, so a dev box always sees "update available".
VERSION="v0.1.5"
INSTALL_DIR="$(cd "$(dirname "$0")" && pwd)"

QMANAGER_ROOT="/usrdata/qmanager"
WWW_ROOT="/usrdata/qmanager/www"
CGI_DIR="/usrdata/qmanager/www/cgi-bin/quecmanager"
LIB_DIR="/usr/lib/qmanager"
BIN_DIR="/usr/bin"
SYSTEMD_DIR="/lib/systemd/system"
WANTS_DIR="/lib/systemd/system/multi-user.target.wants"
TIMERS_WANTS_DIR="/lib/systemd/system/timers.target.wants"
TAILSCALE_DIR="/usrdata/tailscale"

# Detect Entware vs system sudo. A function because it must re-evaluate after
# install_dependencies installs sudo on a fresh modem.
detect_sudo() {
    if [ -f /opt/etc/sudoers ]; then
        SUDOERS_DIR="/opt/etc/sudoers.d"
        SUDOERS_CONF="/opt/etc/sudoers"
        SUDO_BIN="/opt/bin/sudo"
    elif [ -f /etc/sudoers ]; then
        SUDOERS_DIR="/etc/sudoers.d"
        SUDOERS_CONF="/etc/sudoers"
        SUDO_BIN="/usr/bin/sudo"
    else
        SUDOERS_DIR=""
        SUDOERS_CONF=""
        SUDO_BIN=""
    fi
}
detect_sudo
CONF_DIR="/etc/qmanager"
# Root-only store for alert secrets (Discord token, Gmail app password, msmtprc). A SIBLING of
# $CONF_DIR, not inside it: www-data owns $CONF_DIR and could rename any subdirectory away.
# See migrate_alert_secrets().
SECRETS_DIR="/etc/qmanager-secrets"
CERT_DIR="/usrdata/qmanager/certs"
SESSION_DIR="/tmp/qmanager_sessions"
# Timestamped auth.json snapshots, one per install/OTA run, newest 5 kept. A SIBLING of $CONF_DIR
# like $SECRETS_DIR: unlink and rename permission come from the parent directory, and
# qmanager_setup chowns the whole $CONF_DIR tree to www-data on every boot.
# See migrate_backup_location().
BACKUP_DIR="/etc/qmanager-backups"
LIGHTTPD_CONF="/usrdata/qmanager/lighttpd.conf"

SRC_FRONTEND="$INSTALL_DIR/out"
SRC_SCRIPTS="$INSTALL_DIR/scripts"
SRC_DEPS="$INSTALL_DIR/dependencies"

OPKG="/opt/bin/opkg"

# Optional packages (not bundled: installed from Entware if available)
OPTIONAL_PACKAGES="msmtp"

# Two-phase version write: written at preflight, finalized at the end
VERSION_PENDING="/etc/qmanager/VERSION.pending"

# Watchcat lock prevents Tier-4 reboot during install
WATCHCAT_LOCK="/tmp/qmanager_watchcat.lock"

# Status of early SSH bootstrap; set by setup_ssh_early(), read by print_summary().
# Values: installed | skipped_ota | skipped_existing | failed_install | failed_start | failed_password | not_run
SSH_BOOTSTRAP_STATUS="not_run"
SSH_BOOTSTRAP_PASSWORD=""  # printed once by print_summary; never logged

# Install log (qmanager_update tails this for step progress)
LOG_FILE="/tmp/qmanager_install.log"

# Services gated on config: only re-enable if they were already enabled.
UCI_GATED_SERVICES="qmanager-watchcat qmanager-tower-failover qmanager-discord qmanager-sms-forward"

# Conflict packages that must be removed before installing
CONFLICT_PACKAGES="socat socat-at-bridge"

# Full IANA tzdata; the vendor /usr/share/zoneinfo ships empty. See ensure_zoneinfo_packages().
ZONEINFO_PACKAGE="zoneinfo-all"


if [ -t 1 ]; then
    RED='\033[0;31m'; GREEN='\033[0;32m'; YELLOW='\033[1;33m'
    BLUE='\033[0;34m'; BOLD='\033[1m'; DIM='\033[2m'; NC='\033[0m'
else
    RED='' GREEN='' YELLOW='' BLUE='' BOLD='' DIM='' NC=''
fi
ICO_OK='✓'; ICO_WARN='⚠'; ICO_ERR='✗'; ICO_STEP='▶'


log_init() {
    : > "$LOG_FILE"
    _log_raw "QManager install started — version $VERSION"
}

_log_raw() {
    printf '[%s] %s\n' "$(date '+%Y-%m-%d %H:%M:%S')" "$1" >> "$LOG_FILE"
}

info() {
    _log_raw "INFO  $1"
    printf "    ${GREEN}${ICO_OK}${NC}  %s\n" "$1"
}

warn() {
    _log_raw "WARN  $1"
    printf "    ${YELLOW}${ICO_WARN}${NC}  %s\n" "$1"
}

error() {
    _log_raw "ERROR $1"
    printf "    ${RED}${ICO_ERR}${NC}  %s\n" "$1"
}

die() {
    error "$1"
    exit 1
}

# Local copy of qm_timeout() from usr/lib/qmanager/platform.sh. The installer cannot source the
# lib: LIB_DIR is the deployed path, absent early in a fresh install, and --frontend-only never
# deploys libs but still runs code that needs a portable timeout. Keep both copies logically
# identical; platform.sh has the full rationale.
#
# BusyBox 1.30 changed `timeout` from `-t SECS` to a positional SECS. RG501Q-EU (1.29.3) and
# RM520N-GL (1.31.1) straddle that, and `command -v` cannot tell them apart, so detect by
# behaviour: run `timeout 1 true` and check for exit 127.
#
# Probes use `cmd || rc=$?`, not `cmd; rc=$?`: under `set -e` a bare non-zero exit would abort
# the whole install, even on the probe that exists to detect it.
_QM_TIMEOUT_BIN=""
_QM_TIMEOUT_FORM=""   # "positional" (coreutils/BusyBox >=1.30) or "legacy" (-t, BusyBox <1.30)

if [ -x /opt/bin/timeout ]; then
    _qm_probe_rc=0
    /opt/bin/timeout 1 true >/dev/null 2>&1 || _qm_probe_rc=$?
    if [ "$_qm_probe_rc" -ne 127 ]; then
        _QM_TIMEOUT_BIN="/opt/bin/timeout"
        _QM_TIMEOUT_FORM="positional"
    fi
fi

if [ -z "$_QM_TIMEOUT_BIN" ] && [ -x /usr/bin/timeout ]; then
    _qm_probe_rc=0
    /usr/bin/timeout 1 true >/dev/null 2>&1 || _qm_probe_rc=$?
    if [ "$_qm_probe_rc" -eq 127 ]; then
        _QM_TIMEOUT_BIN="/usr/bin/timeout"
        _QM_TIMEOUT_FORM="legacy"
    else
        _QM_TIMEOUT_BIN="/usr/bin/timeout"
        _QM_TIMEOUT_FORM="positional"
    fi
fi
unset _qm_probe_rc

# qm_timeout SECS COMMAND [ARGS...]: callers use the coreutils (positional) form. Dispatches to
# the detected CLI shape and remaps a BusyBox SIGTERM relay (143) to 124. The remap is scoped
# to this function; see platform.sh.
qm_timeout() {
    local secs="$1"
    shift
    local rc=0
    local cmd_pid waited killed

    if [ -n "$_QM_TIMEOUT_BIN" ] && [ "$_QM_TIMEOUT_FORM" = "positional" ]; then
        "$_QM_TIMEOUT_BIN" "$secs" "$@" || rc=$?
    elif [ -n "$_QM_TIMEOUT_BIN" ] && [ "$_QM_TIMEOUT_FORM" = "legacy" ]; then
        "$_QM_TIMEOUT_BIN" -t "$secs" "$@" || rc=$?
    else
        # Fail open but bounded: no usable `timeout` was found (should not happen on either
        # device). An unbounded call under `set -e` would hang the install.
        "$@" &
        cmd_pid=$!
        waited=0
        killed=0
        while kill -0 "$cmd_pid" 2>/dev/null; do
            if [ "$waited" -ge "$secs" ]; then
                kill -TERM "$cmd_pid" 2>/dev/null || true
                wait "$cmd_pid" 2>/dev/null || true
                rc=143
                killed=1
                break
            fi
            sleep 1
            waited=$((waited + 1))
        done
        if [ "$killed" -eq 0 ]; then
            wait "$cmd_pid" || rc=$?
        fi
    fi

    [ "$rc" -eq 143 ] && rc=124
    return "$rc"
}

TOTAL_STEPS=9; CURRENT_STEP=0

# step() writes the header qmanager_update tracks; the exact "=== Step N/M: <label> ===" format
# is its tail pattern.
step() {
    CURRENT_STEP=$(( CURRENT_STEP + 1 ))
    local label="$1"
    _log_raw "=== Step ${CURRENT_STEP}/${TOTAL_STEPS}: ${label} ==="
    printf "\n  ${DIM}[Step %d/%d]${NC}\n" "$CURRENT_STEP" "$TOTAL_STEPS"
    printf "  ${BLUE}${BOLD}${ICO_STEP}${NC}${BOLD} %s${NC}\n" "$label"
}

count_files() { find "$1" -type f 2>/dev/null | wc -l | tr -d ' '; }


# install_file <src> <dst> <mode>
# Copies src to dst atomically (temp + mv). Strips CRLF for non-ELF files.
install_file() {
    local src="$1" dst="$2" mode="$3"
    local tmp="${dst}.qm_install.$$"

    cp "$src" "$tmp" || return 1

    if ! head -c 4 "$tmp" 2>/dev/null | grep -q $'\x7fELF'; then
        tr -d '\r' < "$tmp" > "${tmp}.cr" && mv "${tmp}.cr" "$tmp" \
            || { rm -f "$tmp" "${tmp}.cr"; return 1; }
    fi

    chmod "$mode" "$tmp" || { rm -f "$tmp"; return 1; }
    mv "$tmp" "$dst" || { rm -f "$tmp"; return 1; }
    return 0
}

# install_dir_flat <src> <dst> <mode>
# Installs all regular files from a flat source dir. Dies on any failure.
install_dir_flat() {
    local src="$1" dst="$2" mode="$3"
    local count=0
    for f in "$src"/*; do
        [ -f "$f" ] || continue
        install_file "$f" "$dst/$(basename "$f")" "$mode" \
            || die "Failed to install $(basename "$f") from $src"
        count=$(( count + 1 ))
    done
    printf '%d' "$count"
}

# install_tree <src> <dst>
# Recursively copies src tree to dst (wiping dst first), then sets permissions.
install_tree() {
    local src="$1" dst="$2"
    rm -rf "$dst"
    mkdir -p "$dst"
    cp -r "$src"/. "$dst/"
    # Strip CRLF first: the rewrite + mv replaces files with new ones whose mode comes from
    # umask. Set final modes afterwards so the executable bit is not wiped.
    find "$dst" -type f -not -name "*.sh" | while IFS= read -r f; do
        if ! head -c 4 "$f" 2>/dev/null | grep -q $'\x7fELF'; then
            tr -d '\r' < "$f" > "${f}.cr" && mv "${f}.cr" "$f" 2>/dev/null || true
        fi
    done
    find "$dst" -name "*.sh" | while IFS= read -r f; do
        tr -d '\r' < "$f" > "${f}.cr" && mv "${f}.cr" "$f" 2>/dev/null || true
    done
    # Final mode pass; must be last to survive the CRLF rewrites.
    find "$dst" -name "*.sh" -exec chmod 755 {} \;
    find "$dst" -not -name "*.sh" -type f -exec chmod 644 {} \;
}


mark_version_pending() {
    # SECURITY: pin the mode. This is the first step that creates $CONF_DIR, and a bare `mkdir -p`
    # honours the ambient umask and does nothing on an existing directory, which is how 0777
    # reached fielded devices. `install -d` re-applies the mode every run, so an OTA self-heals.
    # The owner is set later by install_backend(), once www-data exists (install_dependencies()).
    install -d -m 0755 "$CONF_DIR"
    printf '%s\n' "$VERSION" > "$VERSION_PENDING"
    _log_raw "Version $VERSION marked as pending"
}

finalize_version() {
    if [ -f "$VERSION_PENDING" ]; then
        # Runs after services are back up (see main()), so a failed rename warns instead of
        # aborting the reboot over a stale VERSION marker.
        if mv "$VERSION_PENDING" "$CONF_DIR/VERSION"; then
            _log_raw "Version $VERSION finalized"
        else
            warn "Could not finalize $CONF_DIR/VERSION — install completed, marker left pending"
        fi
    fi
}

# curl/wget auto-detection, mirroring usr/lib/qmanager/downloader.sh, which is not on disk yet
# when the installer runs. curl is preferred; wget is a first-class fallback.

_DL_TOOL=""

dl_resolve() {
    if [ -z "$_DL_TOOL" ]; then
        if command -v curl >/dev/null 2>&1; then
            _DL_TOOL="curl"
        elif command -v wget >/dev/null 2>&1; then
            _DL_TOOL="wget"
        else
            _DL_TOOL="none"
        fi
    fi
    [ "$_DL_TOOL" != "none" ]
}

# dl_get <url> <dest> [max_time_secs]: removes dest on failure, so a partial file or HTTP error
# page never counts as success. The optional bound (curl --max-time / wget -T) is for callers
# that must not hang; without it curl is unbounded and wget uses its 60s default.
dl_get() {
    local url="$1" dest="$2" max_time="${3:-}" rc
    dl_resolve || return 1
    case "$_DL_TOOL" in
        curl)
            if [ -n "$max_time" ]; then
                curl -fsSL --max-time "$max_time" -o "$dest" "$url"
            else
                curl -fsSL -o "$dest" "$url"
            fi
            ;;
        wget) wget -q -T "${max_time:-60}" -O "$dest" "$url" ;;
    esac
    rc=$?
    [ "$rc" -ne 0 ] && rm -f "$dest"
    return "$rc"
}

# sha256_ok <file> <expected_hex>: 0 only if sha256sum exists and matches.
sha256_ok() {
    local actual
    command -v sha256sum >/dev/null 2>&1 || return 1
    actual=$(sha256sum "$1" 2>/dev/null | awk '{ print $1 }')
    [ -n "$actual" ] && [ "$actual" = "$2" ]
}

# dl_get_pinned <url> <dest> <sha256> [max_time]: dl_get, then remove dest
# and fail unless its SHA-256 matches. Used for fixed-version third-party files.
dl_get_pinned() {
    dl_get "$1" "$2" "${4:-}" || return 1
    if ! sha256_ok "$2" "$3"; then
        warn "SHA-256 mismatch (or no sha256sum) for $1 — discarding download"
        rm -f "$2"
        return 1
    fi
    return 0
}


preflight() {
    step "Running pre-flight checks"

    if [ "$(id -u)" -ne 0 ]; then
        die "This script must be run as root"
    fi

    # A downloader is required (Entware, GitHub releases). curl is preferred, wget accepted. The
    # downloads are the real TLS test; here we only confirm a tool exists and warn if HTTPS
    # looks unreachable.
    if ! dl_resolve; then
        die "No downloader found. Install 'curl' or 'wget' and re-run."
    fi
    info "Using '$_DL_TOOL' to download files"
    if [ "$_DL_TOOL" = "wget" ]; then
        if ! wget -q -T 8 -O /dev/null https://api.github.com/ 2>/dev/null; then
            warn "Could not confirm HTTPS works with wget — if downloads fail,"
            warn "your wget may lack TLS support; install curl or a TLS-capable wget."
        fi
    fi

    if [ "$DO_FORCE" = "1" ]; then
        warn "--force: skipping modem firmware detection"
        # --force skips the model arms below; still note the community tier.
        if grep -q "^Project Name:[[:space:]]*RG501Q" /etc/quectel-project-version 2>/dev/null; then
            info "Detected: RG501Q-EU — community-supported model"
        fi
    else
        if [ -f /etc/quectel-project-version ]; then
            local ver project_name
            ver=$(cat /etc/quectel-project-version 2>/dev/null)
            project_name=$(grep -m1 "^Project Name:" /etc/quectel-project-version 2>/dev/null \
                | sed 's/^Project Name:[[:space:]]*//' | tr -d '[:space:]')

            case "$project_name" in
                RM551E*)
                    die "Incompatible device: $project_name detected. Use the QManager RM551E installer."
                    ;;
                RM520N*)
                    info "Detected: RM520N-GL ($ver)"
                    ;;
                RG501Q*)
                    # Community tier (see qm_hw_tier() in hw_profile.sh). Info only, no prompt, so the
                    # RG501Q does not fall through to the `*` arm's "proceed anyway?" question.
                    info "Detected: RG501Q-EU ($ver) — community-supported model"
                    ;;
                "")
                    warn "Cannot parse device model from firmware version — proceeding anyway"
                    ;;
                *)
                    warn "Unrecognized device: $project_name"
                    printf "\n"
                    printf "%s\n" "$ver" | sed 's/^/    /'
                    printf "\n  This installer targets RM520N-GL devices. Your device may not be compatible.\n"
                    printf "  Do you want to proceed anyway? [y/N] "

                    # Prefer /dev/tty so the prompt works with piped stdin. Probe by opening it, not
                    # [ -r ]: it is always readable but fails with ENXIO without a terminal.
                    local answer=""
                    if { true </dev/tty; } 2>/dev/null; then
                        read -r answer </dev/tty || answer=""
                    elif [ -t 0 ]; then
                        read -r answer || answer=""
                    fi
                    # No terminal (OTA, curl|bash, headless ADB): proceed with a warning. Workers older
                    # than v0.1.8 do not pass --force, so dying here would break OTA on variant devices.
                    if [ -z "$answer" ]; then
                        printf "\n"
                        warn "No terminal available — proceeding non-interactively. Use --force to suppress this check."
                        answer="y"
                    fi
                    case "$answer" in
                        [Yy]|[Yy][Ee][Ss]) info "Proceeding on user request" ;;
                        *) die "Installation aborted by user" ;;
                    esac
                    ;;
            esac
        else
            warn "Cannot detect firmware version (/etc/quectel-project-version not found) — proceeding anyway"
        fi
    fi

    if ! touch /usr/.qm_rw_test 2>/dev/null; then
        mount -o remount,rw / 2>/dev/null || die "Could not remount / read-write"
    fi
    rm -f /usr/.qm_rw_test

    if [ "$DO_FRONTEND" = "1" ] && [ ! -d "$SRC_FRONTEND" ]; then
        die "Frontend source not found at $SRC_FRONTEND"
    fi
    if [ "$DO_BACKEND" = "1" ] && [ ! -d "$SRC_SCRIPTS" ]; then
        die "Backend scripts not found at $SRC_SCRIPTS"
    fi

    # The shipped sudoers drop-in must parse BEFORE anything is stopped or installed: new helpers
    # with the old, broader grants are worse than an early abort. install_backend checks again.
    if [ "$DO_BACKEND" = "1" ] && [ -f "$SRC_SCRIPTS/etc/sudoers.d/qmanager" ]; then
        local _pf_visudo="" _pf_c
        for _pf_c in /opt/sbin/visudo /opt/bin/visudo /usr/sbin/visudo /usr/bin/visudo; do
            [ -x "$_pf_c" ] && { _pf_visudo="$_pf_c"; break; }
        done
        [ -z "$_pf_visudo" ] && _pf_visudo=$(command -v visudo 2>/dev/null) || true
        if [ -n "$_pf_visudo" ]; then
            if ! "$_pf_visudo" -c -f "$SRC_SCRIPTS/etc/sudoers.d/qmanager" >/dev/null 2>&1; then
                "$_pf_visudo" -c -f "$SRC_SCRIPTS/etc/sudoers.d/qmanager" 2>&1 | head -5 || true
                die "Shipped sudoers drop-in failed visudo syntax check — aborting before any change"
            fi
        fi
    fi

    mark_version_pending

    # Write the advisory hardware profile. Placement matters:
    #  1. After mark_version_pending(), the first step that creates $CONF_DIR.
    #     qm_hw_write_profile() will not create its parent, so earlier it writes nothing on a
    #     fresh install.
    #  2. Outside the --force gate above: every OTA passes --force.
    #  3. After the RM551E and remount dies, so a refused device keeps no config.
    # Sourced from the staging tree, not /usr/lib/qmanager, which is the previous version's copy
    # on OTA and absent on a fresh install. It is the first staging file sourced before line
    # endings are normalised, so it relies on .gitattributes (`scripts/**/*.sh text eol=lf`).
    # The profile is advisory, so guard both the source and the call: under `set -e`,
    # --frontend-only (no $SRC_SCRIPTS check) or a legitimate return 1 must not abort.
    local hw_lib="$SRC_SCRIPTS/usr/lib/qmanager/hw_profile.sh"
    if [ -f "$hw_lib" ] && . "$hw_lib" && command -v qm_hw_write_profile >/dev/null 2>&1; then
        if qm_hw_write_profile "$CONF_DIR/platform.json"; then
            info "Hardware profile written: $CONF_DIR/platform.json"
        else
            warn "Could not write hardware profile — continuing (it is advisory)"
        fi
    else
        warn "Hardware profile library unavailable — skipping (it is advisory)"
    fi

    info "Pre-flight checks passed"
}

# Mask-only LAN fix (/22 -> /24) for factory configs; applies on next reboot.
# Sourced from the staging tree; advisory, so every failure returns 0.
normalize_lan_subnet() {
    local lan_lib="$SRC_SCRIPTS/usr/lib/qmanager/lan_subnet.sh"
    if [ ! -f "$lan_lib" ] || ! . "$lan_lib"; then
        warn "LAN subnet library unavailable — skipping (it is advisory)"
        return 0
    fi
    if ! command -v qm_lan_subnet_normalize >/dev/null 2>&1; then
        warn "LAN subnet function missing — skipping (it is advisory)"
        return 0
    fi
    if qm_lan_subnet_normalize /etc/data/mobileap_cfg.xml; then
        info "LAN subnet check done (takes effect on next reboot if changed)"
    else
        warn "LAN subnet normalization failed — config left untouched"
    fi
    return 0
}


# Removes packages that must not coexist with QManager (e.g. socat-at-bridge, which holds
# /dev/smd11 open and blocks qcmd). Runs even with --skip-packages, so every update clears them.
remove_conflicts() {
    # Skip silently if Entware isn't available yet (fresh install, pre-bootstrap)
    if [ ! -x "$OPKG" ]; then
        _log_raw "remove_conflicts: opkg not available — skipping (pre-Entware)"
        return 0
    fi

    for pkg in $CONFLICT_PACKAGES; do
        if "$OPKG" list-installed 2>/dev/null | grep -q "^${pkg} "; then
            info "Removing conflicting package: $pkg"
            if "$OPKG" remove "$pkg" >/dev/null 2>&1; then
                info "Removed $pkg"
            elif "$OPKG" remove --force-removal-of-dependent-packages "$pkg" >/dev/null 2>&1; then
                info "Removed $pkg (force-deps)"
            elif "$OPKG" remove --force-depends "$pkg" >/dev/null 2>&1; then
                info "Removed $pkg (force-depends)"
            else
                die "Cannot remove conflicting package '$pkg' — please remove it manually and re-run"
            fi
        fi
    done
}


# Disables Entware's S80lighttpd so it cannot win the boot-time port-80 race against QManager's
# lighttpd.service. rc.unslung starts it via `pidof lighttpd` (a name check, not a port check)
# and selects scripts with `find /opt/etc/init.d/ -perm '-u+x' -name 'S*'`, so clearing the
# executable bit disables it. Seen on an RG501Q-EU: the same config won one boot by 1.18s and
# lost another.
#
# Never die() or return non-zero (failure only keeps today's intermittent behaviour), and stay
# idempotent: safe on every install and OTA, including when the file is already non-executable
# or absent.
neutralize_entware_lighttpd() {
    local _s80="/opt/etc/init.d/S80lighttpd"

    if [ ! -f "$_s80" ]; then
        return 0
    fi

    if [ ! -x "$_s80" ]; then
        info "Entware S80lighttpd already disabled"
        return 0
    fi

    # `a-x`, not `-x`: with no "who" prefix chmod skips umask-set bits, which could leave
    # S80lighttpd armed while we log success.
    if chmod a-x "$_s80" 2>/dev/null; then
        info "Disabled Entware S80lighttpd (QManager's lighttpd.service owns ports 80/443)"
    else
        warn "Could not disable $_s80 — the Entware lighttpd may take port 80 on some boots"
    fi

    return 0
}


# The three Entware bootstrap units written by heredocs in install_dependencies() are created
# 0666 & ~umask, and the install shell's umask is 0000 (measured on RM520N-GL and RG501Q-EU), so
# they land world-writable. systemd runs them as root at boot and / stays rw, so the mode is the
# only barrier: a local user could append an ExecStart. Numeric 0644 is idempotent and avoids
# the umask quirks of symbolic modes.
#
# Runs unconditionally from main(), like neutralize_entware_lighttpd, so OTA reaches installed
# devices (qmanager_update passes --skip-packages, which skips the heredocs). Never die() or
# return non-zero.
harden_entware_unit_modes() {
    local _unit

    # dropbear.service is extra here: it does not exist yet on a fresh install, and
    # _write_dropbear_unit chmods 0644 itself.
    for _unit in /lib/systemd/system/opt.mount \
                 /lib/systemd/system/start-opt-mount.service \
                 /lib/systemd/system/rc.unslung.service \
                 /lib/systemd/system/dropbear.service; do
        [ -f "$_unit" ] || continue
        chmod 0644 "$_unit" 2>/dev/null \
            || warn "Could not chmod 0644 $_unit — it may remain world-writable"
    done

    # / is UBIFS and stays rw; sync like every other rootfs write here. No daemon-reload: a mode
    # change does not make systemd re-parse the unit.
    sync 2>/dev/null || true

    return 0
}


# opkg and stock firmware leave root-owned files at 0666 (install shell umask
# is 0000), so www-data could rewrite opkg state, dbus config or the timezone
# tables root reads. Numeric 0644 is idempotent; each path is guarded because
# the RG501Q-EU may lack some. Runs after install_dependencies so a later opkg
# run cannot undo it, and on OTA too. Must never die() or return non-zero.
harden_world_writable_modes() {
    local _f

    for _f in /opt/etc/opkg.conf               /opt/lib/opkg/status               /lib/systemd/system/dbus.service.d/dbus.conf               /bin/timezone21.bin               /bin/iana_tzdb; do
        [ -f "$_f" ] || continue
        chmod 0644 "$_f" 2>/dev/null             || warn "Could not chmod 0644 $_f — it may remain world-writable"
    done

    # info/ holds hundreds of *.list files; -perm -0002 matches world-writable
    # in both BusyBox and GNU find. Only files, never the directory.
    if [ -d /opt/lib/opkg/info ]; then
        find /opt/lib/opkg/info -type f -perm -0002 -exec chmod 0644 {} + 2>/dev/null || true
    fi

    # Only root uses /opt/tmp.
    if [ -d /opt/tmp ] && [ -w /opt/tmp ]; then
        chmod 0755 /opt/tmp 2>/dev/null || true
    fi

    sync 2>/dev/null || true
    return 0
}


# Entware's dropbear reads /opt/etc/shadow; the bootstrap skips any file absent
# at that moment, so re-link on every install and OTA. Must never return non-zero.
ensure_entware_account_links() {
    local _f _cur

    # Only the bind-mounted /usrdata/opt; never write into a rootfs /opt.
    if ! awk '$5 == "/opt" { f = 1 } END { exit !f }' /proc/self/mountinfo 2>/dev/null \
        || [ ! -d /opt/etc ]; then
        info "/opt not mounted — Entware account links left unchanged"
        return 0
    fi

    for _f in passwd group shells shadow gshadow; do
        [ -e "/etc/$_f" ] || continue
        if [ -L "/opt/etc/$_f" ]; then
            _cur=$(readlink "/opt/etc/$_f" 2>/dev/null) || _cur=""
            [ "$_cur" = "/etc/$_f" ] && continue
            # -n: replace a link to a directory instead of writing inside it.
            if ln -sfn "/etc/$_f" "/opt/etc/$_f" 2>/dev/null; then
                warn "Replaced /opt/etc/$_f (pointed to '$_cur') with a link to /etc/$_f"
            else
                warn "Could not relink /opt/etc/$_f"
            fi
        elif [ -e "/opt/etc/$_f" ]; then
            warn "/opt/etc/$_f is not a link to /etc/$_f — left as is"
        elif ln -s "/etc/$_f" "/opt/etc/$_f" 2>/dev/null; then
            info "Linked /opt/etc/$_f to /etc/$_f"
        else
            warn "Could not link /opt/etc/$_f"
        fi
    done

    return 0
}


# opt.mount binds /usrdata/opt to /opt, but the vendor kernel mounts /usrdata (no fstab, no
# unit), so systemd cannot order against it. Measured on RM520N-GL: opt.mount runs at 2.54s and
# fails with mount exit 32 because /usrdata arrives at 3.86s; /opt appears only at ~30s via
# start-opt-mount.service's retry. See platform-matrix.md F11.
#
# Ordering only, never a Requires= of opt.mount: on timeout opt.mount behaves as before, with
# start-opt-mount.service as the fallback. DefaultDependencies=no is required: the default
# After=basic.target would form a cycle with opt.mount's Before=local-fs.target, and systemd
# breaks it by silently deleting a job.
_usrdata_wait_unit_body() {
    cat << 'WAITEOF'
[Unit]
Description=Wait for /usrdata before opt.mount
DefaultDependencies=no
Before=opt.mount shutdown.target
Conflicts=shutdown.target

[Service]
Type=oneshot
ExecStart=/bin/sh -c 'while ! grep -q " /usrdata " /proc/self/mountinfo || [ ! -d /usrdata/opt ]; do sleep 0.25; done'
TimeoutStartSec=15

[Install]
WantedBy=multi-user.target
WAITEOF
}

# Runs unconditionally from main() so it reaches installed devices: qmanager_update passes
# --skip-packages, which skips install_dependencies. Never die() or return non-zero.
ensure_usrdata_wait_unit() {
    local _dest="$SYSTEMD_DIR/qmanager-wait-usrdata.service"
    local _tmp="${_dest}.new"
    local _link="$WANTS_DIR/qmanager-wait-usrdata.service"

    # Nothing to gate: opt.mount is written only in the Entware bootstrap branch, so a device
    # that had Entware first has no such file (enable_services guards its symlink the same way).
    [ -f "$SYSTEMD_DIR/opt.mount" ] || return 0

    if [ -f "$_dest" ] && [ "$(cat "$_dest" 2>/dev/null)" = "$(_usrdata_wait_unit_body)" ]; then
        info "qmanager-wait-usrdata.service already current"
    else
        mount -o remount,rw / 2>/dev/null || true

        if ! _usrdata_wait_unit_body > "$_tmp" 2>/dev/null; then
            rm -f "$_tmp" 2>/dev/null
            warn "Could not stage $_tmp — opt.mount ordering left unchanged"
            return 0
        fi
        # Mode before the rename: a heredoc into /lib is created 0666 & ~umask, and umask is 0 here (F13).
        chmod 0644 "$_tmp" 2>/dev/null || true
        sync 2>/dev/null || true

        if ! mv -f "$_tmp" "$_dest" 2>/dev/null; then
            rm -f "$_tmp" 2>/dev/null
            warn "Could not install $_dest — opt.mount ordering left unchanged"
            return 0
        fi
        sync 2>/dev/null || true
        systemctl daemon-reload 2>/dev/null || true
    fi

    ln -sf "$_dest" "$_link" 2>/dev/null || true

    # Verify by reading the fragment bytes, not `systemctl show`: systemd derives After=/BindsTo=
    # for mount units from /proc/self/mountinfo, so a property readback passes on an unmodified device.
    if grep -q '^Before=opt.mount shutdown.target$' "$_dest" 2>/dev/null \
        && grep -q '^DefaultDependencies=no$' "$_dest" 2>/dev/null \
        && [ -L "$_link" ]; then
        info "opt.mount gated on /usrdata (qmanager-wait-usrdata.service)"
    else
        warn "qmanager-wait-usrdata.service did not verify — removing it"
        rm -f "$_link" "$_dest" 2>/dev/null || true
        sync 2>/dev/null || true
        systemctl daemon-reload 2>/dev/null || true
    fi

    return 0
}

# opkg update with its error kept: rc as opkg's, first error line in OPKG_UPDATE_ERR,
# full output in the install log (failure only).
qm_opkg_update() {
    local _out
    OPKG_UPDATE_ERR=""
    if _out=$("$OPKG" update 2>&1); then
        return 0
    fi
    _log_raw "opkg update failed: $(printf '%s' "$_out" | tr -d '\r' | tr '\n' ' ' | cut -c1-600)"
    OPKG_UPDATE_ERR=$(printf '%s\n' "$_out" | tr -d '\r' | grep -E 'Failed|returned|Cannot' | head -n1 | sed 's/^[ *]*//' | cut -c1-200) || true
    [ -n "$OPKG_UPDATE_ERR" ] || OPKG_UPDATE_ERR="no error text"
    return 1
}


# Installs zoneinfo-all (full IANA tzdata) into /opt/share/zoneinfo; the vendor
# /usr/share/zoneinfo is empty, so qmanager_timezone_apply has nothing to copy without it.
#
# Runs even with --skip-packages (like remove_conflicts()): OTA passes that flag, which gates
# install_dependencies(), so gating this would leave the main upgrade path without zoneinfo.
# Warn-only on failure, so an offline device still completes the upgrade.
ensure_zoneinfo_packages() {
    # Skip silently if Entware is not there yet; install_dependencies() bootstraps it and this
    # catches up on the next run.
    if [ ! -x "$OPKG" ]; then
        _log_raw "ensure_zoneinfo_packages: opkg not available — skipping (pre-Entware)"
        return 0
    fi

    if "$OPKG" list-installed 2>/dev/null | grep -q "^${ZONEINFO_PACKAGE} "; then
        info "$ZONEINFO_PACKAGE already installed"
        return 0
    fi

    info "Installing timezone data ($ZONEINFO_PACKAGE)..."
    if qm_opkg_update && "$OPKG" install "$ZONEINFO_PACKAGE" >/dev/null 2>&1; then
        info "$ZONEINFO_PACKAGE installed"
    else
        warn "Failed to install $ZONEINFO_PACKAGE (offline?) — timezone apply will fail until this succeeds"
        warn "  Retry manually: $OPKG update && $OPKG install $ZONEINFO_PACKAGE"
    fi
}


# Copies the first-party binaries bundled in dependencies/ (qmanager_atd, its qsms link,
# qmanager_discord) into $BIN_DIR; install_backend() links qcmd to it.
#
# Runs even with --skip-packages (like remove_conflicts() and ensure_zoneinfo_packages()): these
# are app payload that ships a new revision with every release, so they refresh on every upgrade.
# A binary is skipped via `cmp -s` when identical, to avoid a needless UBIFS rewrite on OTA.
_atd_on() {
    command -v qm_hw_atd_enabled >/dev/null 2>&1 && qm_hw_atd_enabled
}

# 0 only for a definite model without the broker; unknown model or no hw_profile.sh = 1.
_atd_definitely_off() {
    command -v qm_hw_model >/dev/null 2>&1 || return 1
    case "$(qm_hw_model 2>/dev/null)" in
        ""|unknown|RM520N*|RG501Q*) return 1 ;;
        *) return 0 ;;
    esac
}

# AT lock dir 0750 + lock 0640, root:dialout: only root writes there, so nothing can be
# planted in it (it is not sticky; /tmp's symlink protection does not apply). Never truncates.
# Marker = bridge: new qcmd/qsms also flock a trusted legacy /tmp lock (old code holds only that).
ensure_at_lock() {
    local d=/run/qmanager_at st
    if [ -L "$d" ] || { [ -e "$d" ] && [ ! -d "$d" ]; }; then
        rm -rf "$d" || warn "Could not remove stray $d"
    fi
    if [ ! -d "$d" ]; then
        mkdir "$d" || { warn "Could not create $d"; return 0; }
    fi
    chown root:dialout "$d" || warn "chown $d failed"
    chmod 0750 "$d" || warn "chmod $d failed"
    if [ ! -e "$d/at.lock" ]; then
        : > "$d/at.lock" || warn "Could not create $d/at.lock"
    fi
    chown root:dialout "$d/at.lock" || warn "chown $d/at.lock failed"
    chmod 0640 "$d/at.lock" || warn "chmod $d/at.lock failed"
    # Trusted legacy = regular file, owner root/www-data, one link.
    st=$(stat -c '%u %h %F' /tmp/qmanager_at.lock 2>/dev/null) || st=""
    case "$st" in
        "0 1 regular"*|"33 1 regular"*)
            : > "$d/bridge" || warn "Could not create $d/bridge"
            chown root:root "$d/bridge" || warn "chown $d/bridge failed"
            chmod 0644 "$d/bridge" || warn "chmod $d/bridge failed"
            ;;
    esac
    return 0
}

install_bundled_binaries() {
    step "Installing bundled binaries"

    # Before the binary swap, regardless of DO_BACKEND/DO_START: in-process qcmd needs the dir.
    ensure_at_lock

    # qmanager_atd (AT/SMS/QMI broker) and the qsms link. The binary ships on every model; the unit
    # only where qm_hw_atd_enabled (RM520N, RG501Q).
    if [ -f "$SRC_DEPS/qmanager_atd" ]; then
        if [ -x "$BIN_DIR/qmanager_atd" ] && cmp -s "$SRC_DEPS/qmanager_atd" "$BIN_DIR/qmanager_atd"; then
            info "qmanager_atd already current"
        else
            install_file "$SRC_DEPS/qmanager_atd" "$BIN_DIR/qmanager_atd" 755 \
                || die "Failed to install qmanager_atd"
            info "qmanager_atd installed to $BIN_DIR/qmanager_atd"
        fi
    elif [ -x "$BIN_DIR/qmanager_atd" ]; then
        info "qmanager_atd already installed"
    else
        die "qmanager_atd not found in $SRC_DEPS and not installed on device"
    fi

    if [ -d "$BIN_DIR/qsms" ] && [ ! -L "$BIN_DIR/qsms" ]; then
        warn "$BIN_DIR/qsms is a directory — not creating the qsms link"
    else
        ln -sf qmanager_atd "$BIN_DIR/qsms" || warn "Failed to link $BIN_DIR/qsms"
    fi

    # Remove the unit only on a definite no-broker model, never when the model is unknown.
    if _atd_definitely_off; then
        rm -f "$WANTS_DIR/qmanager-atd.service" "$SYSTEMD_DIR/qmanager-atd.service" \
            || warn "Could not remove qmanager-atd.service"
        info "qmanager-atd not used on this model ($(qm_hw_model 2>/dev/null || echo unknown))"
    elif [ "$DO_BACKEND" = "1" ] && ! _atd_on; then
        warn "Model unknown — qmanager-atd unit left as is, qcmd runs AT in-process"
    fi

    if [ -f "$SRC_DEPS/qmanager_discord" ]; then
        if [ -x "$BIN_DIR/qmanager_discord" ] && cmp -s "$SRC_DEPS/qmanager_discord" "$BIN_DIR/qmanager_discord"; then
            info "qmanager_discord already current"
        else
            install_file "$SRC_DEPS/qmanager_discord" "$BIN_DIR/qmanager_discord" 755 \
                || warn "Failed to install qmanager_discord"
            info "qmanager_discord installed to $BIN_DIR/qmanager_discord"
        fi
    elif [ -x "$BIN_DIR/qmanager_discord" ]; then
        info "qmanager_discord already installed"
    else
        info "qmanager_discord not bundled — Discord bot feature disabled"
    fi
}


# Downloads the Ookla Speedtest CLI (proprietary, not bundled) into /usrdata/root/bin for the
# web UI's speed test.
#
# Runs even with --skip-packages (like the installs above): OTA passes that flag, and while this
# download lived inside install_dependencies() a device whose first attempt failed (offline,
# flaky cellular) never got a retry. Warn-only: optional, must never abort an install or upgrade.
#
# Relies on preflight() having remounted / rw; called from outside main() it needs its own remount.
install_speedtest_cli() {
    local speedtest_dir="/usrdata/root/bin"
    local speedtest_url="https://install.speedtest.net/app/cli/ookla-speedtest-1.2.0-linux-armhf.tgz"
    # Pinned: SHA-256 of the 1.2.0 armhf tarball. Update with the URL.
    local speedtest_sha256="e45fcdebbd8a185553535533dd032d6b10bc8c64eee4139b1147b9c09835d08d"
    # SHA-256 of the speedtest binary inside that tarball. Update with the URL.
    local speedtest_bin_sha256="66ad57568664e6f8580e14ad67316a57038fd22b30548bef98531df4ebcc8956"

    # /usrdata must be its own mount first, or the dir and binary land on whatever backs the path
    # and vanish on reboot. Compare device numbers with stat -c %d (works on both devices), not
    # the BusyBox applet that normally tests this: the RG501Q has none, and its exit 127 read
    # through `!` looks like "not mounted", which skips the install -d fix below on every RG501Q.
    if [ "$(stat -c %d /usrdata 2>/dev/null)" = "$(stat -c %d / 2>/dev/null)" ]; then
        warn "/usrdata is not a mounted filesystem — skipping speedtest CLI install"
        return 0
    fi

    # install -d, not mkdir -p, which no-ops on an existing dir and keeps a bad mode across OTAs.
    # ORDER IS LOAD-BEARING: this runs BEFORE the idempotence guard below so the mode is
    # re-asserted on every run. After the guard, a device that installed the CLI under the old
    # `mkdir -p` code (a 0777 dir) would return early and never be fixed. Only the download is
    # worth skipping.
    install -d -o root -g root -m 0755 "$speedtest_dir"

    # Idempotence guard: our own binary already in place means no download, so a normal OTA
    # makes no speedtest traffic. It checks our path, not `command -v`: /bin is on the rootfs, so
    # the link can be gone (uninstall, rootfs wipe) while the binary on /usrdata stays, and the
    # link is re-asserted here because nothing else recreates it. The kept binary is trusted only
    # if it matches the pinned hash, since a www-data CGI runs it and older installs left the dir
    # 0777; anything else is deleted and downloaded again.
    if [ -e "$speedtest_dir/speedtest" ]; then
        if sha256_ok "$speedtest_dir/speedtest" "$speedtest_bin_sha256"; then
            chown root:root "$speedtest_dir/speedtest" 2>/dev/null
            chmod 0755 "$speedtest_dir/speedtest"
            ln -sf "$speedtest_dir/speedtest" /bin/speedtest
            info "speedtest CLI is already installed"
            return 0
        fi
        warn "speedtest CLI does not match its pinned hash — downloading it again"
        rm -f "$speedtest_dir/speedtest" /bin/speedtest
    fi

    # 120s bound: a hung connection on a marginal cellular link must not stall an OTA, since
    # this runs on every upgrade.
    rm -f /tmp/speedtest.tgz
    if ! dl_get_pinned "$speedtest_url" /tmp/speedtest.tgz "$speedtest_sha256" 120 2>/dev/null; then
        warn "speedtest CLI download failed or did not verify (optional — requires internet)"
        return 0
    fi

    tar -xzf /tmp/speedtest.tgz -C "$speedtest_dir" speedtest 2>/dev/null
    rm -f /tmp/speedtest.tgz "$speedtest_dir/speedtest.md"

    # Verify extraction produced the binary before chown/chmod/linking, so a truncated archive
    # never leaves a symlink to a missing target.
    if [ ! -f "$speedtest_dir/speedtest" ]; then
        warn "speedtest CLI extraction failed (partial download?) — skipping"
        return 0
    fi

    # tar keeps the archive's owner (seen as uid/gid 10000:10000, with no passwd entry), so set
    # root:root explicitly.
    chown root:root "$speedtest_dir/speedtest" 2>/dev/null
    chmod 0755 "$speedtest_dir/speedtest"

    if [ ! -x "$speedtest_dir/speedtest" ]; then
        warn "speedtest CLI binary is not executable after extraction — skipping"
        return 0
    fi

    ln -sf "$speedtest_dir/speedtest" /bin/speedtest
    info "speedtest CLI installed to $speedtest_dir/speedtest"
}


# qm_entware_complete: the bootstrap guard, used instead of a bare "-x $OPKG" check. The opkg
# binary is written partway through and a later step can still die, so a leftover binary would
# make every future run skip ~120 lines of setup that never finished.
#   - rc.unslung is written strictly AFTER entware-opt installs, so it proves the run got past
#     the point where a failed bootstrap dies.
#   - an empty `opkg list-installed` is the signature measured on a failed RG501Q-EU: binary
#     present, no base package.
qm_entware_complete() {
    [ -x "$OPKG" ] || return 1
    [ -f /opt/etc/init.d/rc.unslung ] || return 1
    "$OPKG" list-installed 2>/dev/null | head -n 1 | grep -q . || return 1
    return 0
}

install_dependencies() {
    step "Installing dependencies"

    # Create www-data user/group if missing (lighttpd runs as www-data:dialout)
    if ! getent group dialout >/dev/null 2>&1; then
        addgroup dialout 2>/dev/null || groupadd dialout 2>/dev/null || true
        info "Created group: dialout"
    fi
    if ! getent group www-data >/dev/null 2>&1; then
        addgroup www-data 2>/dev/null || groupadd www-data 2>/dev/null || true
        info "Created group: www-data"
    fi
    if ! id www-data >/dev/null 2>&1; then
        adduser -S -H -D -G www-data www-data 2>/dev/null || \
        useradd -r -M -s /sbin/nologin -g www-data www-data 2>/dev/null || true
        info "Created user: www-data"
    fi
    # Add www-data to dialout (/dev/smd11 is 660 root:dialout). Try every known helper, then
    # VERIFY: silent failure here broke /dev/smd11 access on x5* (sdxprairie) platforms whose
    # addgroup/usermod variants lack the "add user to group" syntax.
    addgroup www-data dialout 2>/dev/null || \
    usermod -aG dialout www-data 2>/dev/null || \
    gpasswd -a www-data dialout 2>/dev/null || true

    # Membership check: `id -Gn` prints group names. `id www-data` prints
    # `groups=33(www-data),20(dialout)`, whose tokens like "20(dialout)" defeat grep -qx
    # (verified on RM520N-GL BusyBox 1.31.1).
    if ! id -Gn www-data 2>/dev/null | tr ' ' '\n' | grep -qx 'dialout'; then
        warn "addgroup/usermod/gpasswd did not add www-data to dialout — falling back to direct /etc/group edit"
        if grep -q '^dialout:' /etc/group 2>/dev/null; then
            # Group exists: append www-data to its member list. Safe only because the
            # `id -Gn | grep -qx` check above proved www-data is not yet a member.
            # The two-step sed handles an empty member list (trailing colon):
            #   "dialout:x:20:"       gets ",www-data" appended, then ":," becomes ":"
            #   "dialout:x:20:user1"  gets ",www-data" appended; nothing to clean
            sed -i \
                -e '/^dialout:/s/$/,www-data/' \
                -e '/^dialout:/s/:,/:/' \
                /etc/group
        else
            # Group missing: GID 20 is the Debian dialout GID and matches every Quectel image we know.
            echo 'dialout:x:20:www-data' >> /etc/group
        fi
        sync
        if ! id -Gn www-data 2>/dev/null | tr ' ' '\n' | grep -qx 'dialout'; then
            die "Could not add www-data to dialout group — manual /etc/group fix required"
        fi
        info "www-data added to dialout via /etc/group fallback"
    fi

    # Bundled first-party binaries are installed by install_bundled_binaries() in main(), not
    # here, so they refresh on OTA even with --skip-packages.

    # Temporary wget shim for opkg. opkg shells out to wget (fixed at build time; opkg.conf has no
    # downloader option). RM520N-GL BusyBox 1.31.1 ships wget, but RG501Q-EU's 1.29.3 has no wget
    # applet, only curl, so every opkg fetch fails and the install never finishes.
    # The curl-backed shim must be gone when this function returns. In /opt/bin it would shadow
    # the system wget (RM520N-GL has /opt/bin before /usr/bin) for the CGI backend, the poller
    # and root helpers, and the uninstaller never touches /opt. So it lives under /tmp, is first
    # on PATH only for the rest of this function, and is deleted before returning. It is a
    # stepping stone: step 2 installs the real wget-ssl from Entware.
    _QM_NEED_WGET_SHIM=0
    if ! command -v wget >/dev/null 2>&1; then
        _QM_NEED_WGET_SHIM=1
        install -d -m 0755 /tmp/qm_wget_shim
        cat > /tmp/qm_wget_shim/wget << 'SHIMEOF'
#!/bin/sh
# Minimal curl-backed stand-in for wget, used only while bootstrapping
# Entware's opkg on a device with no wget applet (see install_rm520n.sh).
# Translates the flags opkg actually passes (confirmed via `strings` on the
# opkg binary): -O <file>/-O<file>, --no-check-certificate, --timeout[=]N.
# Anything else starting with '-' is silently dropped; the last non-flag
# argument is treated as the URL.
_out=""
_url=""
_curl_args=""
while [ $# -gt 0 ]; do
    case "$1" in
        -O)
            shift
            _out="$1"
            ;;
        -O*)
            _out="${1#-O}"
            ;;
        --no-check-certificate)
            _curl_args="$_curl_args -k"
            ;;
        --timeout=*)
            _curl_args="$_curl_args --max-time ${1#--timeout=}"
            ;;
        --timeout)
            shift
            _curl_args="$_curl_args --max-time $1"
            ;;
        --version)
            # Must NOT contain the string "GNU Wget" in any form —
            # downloader.sh does `wget --version | grep -qi 'GNU Wget'` to
            # pick a header-dump strategy, and a substring match doesn't
            # care that a disclaimer was meant. Say nothing about GNU.
            echo "qm-wget-shim 1 (curl-backed, temporary)"
            exit 0
            ;;
        -*)
            # unrecognized flag — ignore
            ;;
        *)
            _url="$1"
            ;;
    esac
    shift
done
if [ -z "$_url" ]; then
    echo "qm-wget-shim: no URL given" >&2
    exit 1
fi
if [ -n "$_out" ]; then
    exec curl -fsSL $_curl_args -o "$_out" "$_url"
else
    exec curl -fsSL $_curl_args "$_url"
fi
SHIMEOF
        chmod 755 /tmp/qm_wget_shim/wget
        PATH="/tmp/qm_wget_shim:/opt/bin:/opt/sbin:$PATH"
        export PATH
        info "No wget on this device — using a temporary curl-backed shim for opkg"
    fi

    # Entware bootstrap: if opkg is missing, bootstrap Entware from scratch (mirrors the RGMII
    # toolkit).
    if ! qm_entware_complete; then
        info "Entware not found — bootstrapping from bin.entware.net"

        # Prevent library conflicts during bootstrap
        unset LD_LIBRARY_PATH
        unset LD_PRELOAD

        ENTWARE_ARCH="armv7sf-k3.2"
        ENTWARE_PATH="bin.entware.net/${ENTWARE_ARCH}/installer"
        # Pinned SHA-256 of the files as served by the mirror (opkg 752580 B); hash the download,
        # never an installed copy. Check: scripts-dev/check-pins.sh
        ENTWARE_OPKG_SHA256="c00a33892e950a16b3064fdca0b1a02ede9447351a61d00e27f9b415770a1cf9"
        ENTWARE_CONF_SHA256="bca7307a5d323911be95875037dfa83f0e0720a7c88a59ddc233b080495c6b5f"

        # Rename factory opkg if present (conflicts with Entware opkg)
        if command -v opkg >/dev/null 2>&1; then
            _old_opkg=$(command -v opkg)
            mv "$_old_opkg" "${_old_opkg}_old" 2>/dev/null || true
            info "Renamed factory opkg to opkg_old"
        fi

        # Create /usrdata/opt and bind-mount it to /opt via systemd. install -d, not mkdir -p, so a
        # bad mode from a prior run is fixed on OTA.
        install -d -m 0755 /usrdata/opt

        if [ ! -f /lib/systemd/system/opt.mount ]; then
            cat > /lib/systemd/system/opt.mount << 'MOUNTEOF'
[Unit]
Description=Bind /usrdata/opt to /opt

[Mount]
What=/usrdata/opt
Where=/opt
Type=none
Options=bind

[Install]
WantedBy=multi-user.target
MOUNTEOF
            info "Created opt.mount systemd unit"
        fi

        # Bootstrap service ensures opt.mount starts at boot
        if [ ! -f /lib/systemd/system/start-opt-mount.service ]; then
            cat > /lib/systemd/system/start-opt-mount.service << 'SVCEOF'
[Unit]
Description=Ensure opt.mount is started at boot
After=network.target

[Service]
Type=oneshot
ExecStart=/bin/systemctl start opt.mount

[Install]
WantedBy=multi-user.target
SVCEOF
            ln -sf /lib/systemd/system/start-opt-mount.service \
                /lib/systemd/system/multi-user.target.wants/start-opt-mount.service
            info "Created start-opt-mount.service"
        fi

        systemctl daemon-reload 2>/dev/null || warn "daemon-reload failed (transient?) — continuing"
        systemctl start opt.mount 2>/dev/null || true
        info "Mounted /usrdata/opt → /opt"

        # Create the directory structure. entware-opt normally creates sbin, but dropbear.service
        # hardcodes /opt/sbin/dropbear and it was absent on the RG501Q-EU, so create it up front.
        for folder in bin sbin etc lib/opkg tmp var/lock; do
            mkdir -p "/opt/$folder"
        done
        chmod 0755 /opt/tmp

        # Download opkg binary and config: https first, then plain http for a
        # BusyBox wget, which fails the TLS handshake with this mirror.
        # Both are checked against the pinned SHA-256.
        dl_get_pinned "https://$ENTWARE_PATH/opkg" /opt/bin/opkg "$ENTWARE_OPKG_SHA256" \
            || dl_get_pinned "http://$ENTWARE_PATH/opkg" /opt/bin/opkg "$ENTWARE_OPKG_SHA256" \
            || die "Failed to download a verified opkg from $ENTWARE_PATH"
        # wget (unlike curl -f) writes HTTP error pages to the output file on 4xx/5xx. Verify a real
        # ELF: every ELF starts with 0x7F 'E' 'L' 'F', so "ELF" is in the first 4 bytes. head +
        # grep only, no od.
        if ! head -c4 /opt/bin/opkg 2>/dev/null | grep -q 'ELF'; then
            rm -f /opt/bin/opkg
            die "Downloaded opkg is not a valid binary (server error or bad mirror?)"
        fi
        chmod 755 /opt/bin/opkg
        dl_get_pinned "https://$ENTWARE_PATH/opkg.conf" /opt/etc/opkg.conf "$ENTWARE_CONF_SHA256" \
            || dl_get_pinned "http://$ENTWARE_PATH/opkg.conf" /opt/etc/opkg.conf "$ENTWARE_CONF_SHA256" \
            || { rm -f /opt/bin/opkg; die "Failed to download a verified opkg.conf from $ENTWARE_PATH"; }
        info "Downloaded opkg package manager"

        # Install base Entware. Both failure paths remove the just-downloaded opkg binary before
        # dying (like the ELF check), so a failed bootstrap leaves no poison-pill binary for
        # qm_entware_complete() to detect. Safe only because it runs after the opt.mount start
        # above, so /opt is the bind-mounted /usrdata/opt, never the rootfs.
        qm_opkg_update \
            || { rm -f /opt/bin/opkg; die "Package list download failed (opkg: $OPKG_UPDATE_ERR) — check connectivity, or opkg has no usable wget"; }
        /opt/bin/opkg install entware-opt >/dev/null 2>&1 \
            || { rm -f /opt/bin/opkg; die "Failed to install entware-opt base package"; }
        info "Entware base installed"

        # Link system user/group files
        for file in passwd group shells shadow gshadow; do
            [ -f "/etc/$file" ] && ln -sf "/etc/$file" "/opt/etc/$file"
        done
        [ -f /etc/localtime ] && ln -sf /etc/localtime /opt/etc/localtime

        # Create Entware init.d service (starts Entware services at boot)
        if [ ! -f /lib/systemd/system/rc.unslung.service ]; then
            _rc_unslung_unit_body > /lib/systemd/system/rc.unslung.service
            ln -sf /lib/systemd/system/rc.unslung.service \
                /lib/systemd/system/multi-user.target.wants/rc.unslung.service
            info "Created rc.unslung.service"
        fi

        # Create global symlinks for critical Entware binaries
        ln -sf /opt/bin/opkg /bin/opkg 2>/dev/null || true
        ln -sf /opt/bin/jq /usr/bin/jq 2>/dev/null || true

        systemctl daemon-reload 2>/dev/null || warn "daemon-reload failed (transient?) — continuing"
        info "Entware bootstrap complete"
    else
        info "Entware already bootstrapped at $OPKG"
    fi

    _opkg_ready=0
    if [ -x "$OPKG" ]; then
        if qm_opkg_update; then
            _opkg_ready=1
        else
            warn "Package list download failed (opkg: $OPKG_UPDATE_ERR) — check connectivity, or opkg has no usable wget"
            warn "Skipping Entware package installs (lighttpd, sudo, jq, etc.)"
            warn "Re-run the installer with internet to complete package setup"
        fi
    fi

    if [ "$_opkg_ready" = "1" ]; then
        # wget-ssl: the permanent replacement for the shim above. Installed first so every later
        # opkg call, and anything else shelling out to wget, gets the real one. Not fatal on
        # failure: the shim got opkg this far and is needed again next run.
        if [ "$_QM_NEED_WGET_SHIM" = "1" ]; then
            "$OPKG" install wget-ssl >/dev/null 2>&1 \
                && info "wget-ssl installed from Entware (replaces temporary shim)" \
                || warn "wget-ssl install failed — opkg will need the temporary shim again next run"
        fi

        # lighttpd (web server + required modules)
        if [ -x /opt/sbin/lighttpd ]; then
            info "lighttpd is already installed"
            # Upgrade lighttpd + all modules together to prevent version mismatch
            # (plugin-version must match lighttpd-version or modules fail to load)
            "$OPKG" upgrade lighttpd lighttpd-mod-cgi lighttpd-mod-openssl \
                lighttpd-mod-redirect lighttpd-mod-proxy >/dev/null 2>&1 \
                && info "lighttpd packages synced" \
                || true
        else
            "$OPKG" install lighttpd >/dev/null 2>&1 \
                && info "lighttpd installed from Entware" \
                || die "Failed to install lighttpd from Entware"
        fi
        # Install required modules (Entware packages them ALL separately)
        for mod in lighttpd-mod-cgi lighttpd-mod-openssl lighttpd-mod-redirect lighttpd-mod-proxy; do
            "$OPKG" install "$mod" >/dev/null 2>&1 \
                && info "$mod installed" \
                || warn "$mod not available"
        done

        # sudo (privilege escalation for CGI)
        if command -v sudo >/dev/null 2>&1; then
            info "sudo is already installed"
        else
            "$OPKG" install sudo >/dev/null 2>&1 \
                && info "sudo installed from Entware" \
                || warn "sudo not available — CGI privilege escalation will not work"
        fi

        if command -v jq >/dev/null 2>&1; then
            info "jq is already installed"
        elif ls "$SRC_DEPS"/jq*.ipk >/dev/null 2>&1; then
            "$OPKG" install "$SRC_DEPS"/jq*.ipk >/dev/null 2>&1 \
                && info "jq installed from bundled package" \
                || die "Failed to install jq from bundled package"
        else
            "$OPKG" install jq >/dev/null 2>&1 \
                && info "jq installed from Entware" \
                || die "Failed to install jq"
        fi

        # Ensure jq is in standard PATH (lighttpd CGI won't see /opt/bin)
        [ -x /opt/bin/jq ] && ln -sf /opt/bin/jq /usr/bin/jq 2>/dev/null || true

        # Same for curl: Entware-installed curl lands in /opt/bin/, but
        # CGI scripts and BusyBox shells don't have /opt/bin on PATH.
        [ -x /opt/bin/curl ] && [ ! -e /usr/bin/curl ] && \
            ln -sf /opt/bin/curl /usr/bin/curl 2>/dev/null || true

        # coreutils-timeout: defense in depth only. qm_timeout() above is the real fix for BusyBox's
        # `-t SECS` vs positional SECS split, and Entware's timeout lands in /opt/bin, which is
        # missing from the PATH sudo gives root helpers (measured). `command -v timeout` cannot be
        # the detector: BusyBox always ships the applet, so the package would never install on a
        # legacy-CLI device. Reuse qm_timeout's behaviour probe.
        if [ "$_QM_TIMEOUT_FORM" = "legacy" ]; then
            info "BusyBox timeout uses the legacy -t form — installing GNU coreutils-timeout as defense-in-depth (qm_timeout wrapper is the actual portability fix)"
            "$OPKG" install coreutils-timeout >/dev/null 2>&1 \
                && info "coreutils-timeout installed from Entware" \
                || warn "coreutils-timeout not available — qm_timeout's fail-open bound still applies"
        else
            info "BusyBox timeout is coreutils-compatible (positional SECS) — no separate package needed"
        fi

        # dropbear (SSH server)
        if command -v dropbear >/dev/null 2>&1; then
            info "dropbear is already installed"
        elif ls "$SRC_DEPS"/dropbear*.ipk >/dev/null 2>&1; then
            "$OPKG" install "$SRC_DEPS"/dropbear*.ipk >/dev/null 2>&1 \
                && info "dropbear installed from bundled package" \
                || warn "dropbear install failed (optional — SSH server)"
        else
            info "dropbear not bundled and not installed (optional)"
        fi
    fi

    if [ -x "$OPKG" ]; then
        for pkg in $OPTIONAL_PACKAGES; do
            if command -v "$pkg" >/dev/null 2>&1; then
                info "$pkg is already installed"
            else
                "$OPKG" install "$pkg" >/dev/null 2>&1 && info "$pkg installed" \
                    || warn "$pkg not available (optional)"
            fi
        done
    fi

    # Remove the temporary wget shim before anything outside this function can see it, and before
    # the /opt/bin/wget check below: while the shim is on PATH, a PATH-based probe finds it.
    if [ "$_QM_NEED_WGET_SHIM" = "1" ]; then
        rm -rf /tmp/qm_wget_shim
    fi

    # Same intent as the jq/curl symlinks above: Entware wget lands in /opt/bin, which CGI scripts
    # and BusyBox shells lack on PATH (downloader.sh, behind OTA, probes wget with an unmutated
    # PATH). Test the symlink target /usr/bin/wget directly, not `! command -v wget`: the PATH set
    # for the shim still carries /opt/bin, so that probe would find /opt/bin/wget and skip the
    # symlink on the devices that need it.
    # The PATH change is NOT restored: setup_ssh_early() runs after this and probes
    # `command -v dropbear`, which exists only at /opt/sbin/dropbear with no symlink. Dropping
    # /opt/sbin would trigger a redundant reinstall on every fresh install. coreutils-timeout
    # (used by at_stack_check) has the same shape.
    [ -x /opt/bin/wget ] && [ ! -e /usr/bin/wget ] && \
        ln -sf /opt/bin/wget /usr/bin/wget 2>/dev/null || true
}


stop_services() {
    step "Stopping QManager services"

    # Stop watchcat first: it can trigger Tier-4 reboots if it sees the poller die
    touch "$WATCHCAT_LOCK"
    systemctl stop qmanager-watchcat 2>/dev/null || true
    killall -9 qmanager_watchcat 2>/dev/null || true
    touch "$WATCHCAT_LOCK"  # re-touch after SIGKILL as defense in depth

    # Old v0.1.14-v0.1.18 sms_forward never exited on TERM (90 s stop timeout -> failed).
    # Queue the stop first so Restart=on-failure can't respawn it; KILL takes the whole cgroup.
    systemctl --no-block stop qmanager-sms-forward 2>/dev/null || true
    systemctl kill -s KILL qmanager-sms-forward 2>/dev/null || true

    # Stop socat-at-bridge services if present from previous installations
    # (idempotent: systemctl stop is a no-op for inactive/missing units)
    systemctl stop socat-smd11 socat-smd11-to-ttyIN socat-smd11-from-ttyIN 2>/dev/null || true
    for svc in socat-smd11 socat-smd11-to-ttyIN socat-smd11-from-ttyIN; do
        rm -f "$WANTS_DIR/${svc}.service"
    done

    # Collect all qmanager-* units (excluding watchcat: already stopped above).
    # The firewall stays up so 22/80/443 are never open on the WAN mid-OTA;
    # start_services reloads it in place.
    _units=""
    for unit in "$SYSTEMD_DIR"/qmanager-*.service; do
        [ -f "$unit" ] || continue
        svc=$(basename "$unit" .service)
        [ "$svc" = "qmanager-watchcat" ] && continue
        [ "$svc" = "qmanager-firewall" ] && continue
        _units="$_units $svc"
    done
    # Single batched stop: systemd processes these in parallel internally
    if [ -n "$_units" ]; then
        systemctl stop $_units 2>/dev/null || true
    fi

    # SIGTERM all qmanager_* processes (update and auto_update excluded —
    # qmanager_update is our own parent; qmanager_auto_update owns the outer loop)
    for bin in "$BIN_DIR"/qmanager_*; do
        [ -f "$bin" ] || continue
        proc=$(basename "$bin")
        case "$proc" in
            qmanager_update|qmanager_auto_update) continue ;;
        esac
        killall "$proc" 2>/dev/null || true
    done

    sleep 1

    # SIGKILL any stragglers (same exclusions)
    for bin in "$BIN_DIR"/qmanager_*; do
        [ -f "$bin" ] || continue
        proc=$(basename "$bin")
        case "$proc" in
            qmanager_update|qmanager_auto_update) continue ;;
        esac
        killall -9 "$proc" 2>/dev/null || true
    done

    # Clear failed state left by the kills (named units only); drop the pre-/run long flag.
    systemctl reset-failed $_units qmanager-watchcat 2>/dev/null || true
    rm -f /tmp/qmanager_long_running

    info "All services stopped"
}


backup_originals() {
    step "Backing up original files"

    # install -d, not mkdir -p: both shipped devices had this dir at 0777 www-data (umask 0000 at
    # install, and mkdir -p no-ops on an existing dir). The auth.json snapshots are 0600, but a
    # world-writable, non-sticky parent lets any uid unlink and replace them.
    # Root ownership persists: the store sits beside /etc/qmanager (see
    # migrate_backup_location()), so qmanager_setup's boot-time `chown -R www-data /etc/qmanager`
    # does not reach it and 0700 means root-only. Only this installer (as root) reads or writes
    # it, so a root-only mode breaks no consumer.
    install -d -o root -g root -m 0700 "$BACKUP_DIR"

    # Backup existing QManager auth (preserves password across upgrades)
    if [ -f "$CONF_DIR/auth.json" ]; then
        local ts; ts=$(date +%Y%m%d_%H%M%S)
        cp "$CONF_DIR/auth.json" "$BACKUP_DIR/auth.json.$ts" 2>/dev/null || true
        info "Backed up auth config"

        # Prune to the newest 5 auth.json backups: every install/OTA adds one, so the dir would grow
        # without bound on constrained UBI flash. Names use %Y%m%d_%H%M%S, so a plain lexicographic
        # sort is chronological, with no reliance on `ls -t` or `head -n -N` (not portable on BusyBox).
        local _keep=5
        local _backups; _backups=$(ls -1 "$BACKUP_DIR"/auth.json.* 2>/dev/null | sort)
        if [ -n "$_backups" ]; then
            local _total; _total=$(printf '%s\n' "$_backups" | wc -l)
            if [ "$_total" -gt "$_keep" ]; then
                local _excess=$(( _total - _keep ))
                printf '%s\n' "$_backups" | head -n "$_excess" | while IFS= read -r f; do
                    rm -f "$f" 2>/dev/null || true
                done
                info "Pruned $_excess old auth.json backup(s), keeping newest $_keep"
            fi
        fi
    fi

    # Backup existing lighttpd config (if upgrading)
    if [ -f "$LIGHTTPD_CONF" ]; then
        cp "$LIGHTTPD_CONF" "${LIGHTTPD_CONF}.bak"
        info "Backed up existing lighttpd.conf"
    fi

    info "Backups complete"
}


install_frontend() {
    step "Installing frontend"

    # Create the web root (independent install, no SimpleAdmin). SECURITY: 0755, never
    # world-writable. lighttpd serves this tree and runs CGI from cgi-bin/, and a writable PARENT
    # lets any local user replace assets or the whole cgi-bin/ subtree despite its own 0755.
    install -d -o root -g root -m 0755 "$WWW_ROOT"
    install -d -o root -g root -m 0755 "$WWW_ROOT/cgi-bin"

    local file_count
    file_count=$(count_files "$SRC_FRONTEND")
    info "Deploying $file_count frontend files to $WWW_ROOT"

    # Clean www root: preserve cgi-bin
    for item in "$WWW_ROOT"/*; do
        name=$(basename "$item")
        case "$name" in
            cgi-bin) continue ;;
            *) rm -rf "$item" ;;
        esac
    done

    cp -r "$SRC_FRONTEND"/* "$WWW_ROOT/"

    # Re-derive the served language-pack copy from the persistent store. /usrdata/qmanager/locales-packs/
    # lives OUTSIDE $WWW_ROOT so it survives the wipe above; this puts installed packs back under
    # the web root on every run. Idempotent: safe on fresh installs and every OTA.
    mkdir -p "$WWW_ROOT/locales-packs"
    if [ -d /usrdata/qmanager/locales-packs ]; then
        for d in /usrdata/qmanager/locales-packs/*/; do
            [ -d "$d" ] && cp -r "$d" "$WWW_ROOT/locales-packs/"
        done
    fi

    info "Frontend installed ($file_count files)"
}


install_backend() {
    step "Installing backend scripts"

    # SECURITY: pin $QMANAGER_ROOT to root-only-writable FIRST, before anything is written into it.
    # qmanager-console.service has no User=, so it runs ttyd and console.sh as root. Write
    # permission on this PARENT lets someone delete and recreate console/ whatever its own mode,
    # and the next start would run attacker-supplied console.sh as root with no authentication.
    # It is up here, before the console block below, because `mkdir -p` there would create it first,
    # honouring the ambient umask and doing nothing on an existing dir (how 0777 reached fielded
    # devices). `install -d` re-applies owner and mode every run, so an OTA self-heals.
    install -d -o root -g root -m 0755 "$QMANAGER_ROOT"

    # Traffic Engine binary dir: home of the tpws binary (installed on demand by
    # /usr/bin/qmanager_dpi_install from the zapret release). Must stay root-owned 0755: a root
    # systemd unit execs it, so www-data write access would be root code execution. It lives on the
    # persistent ubi2_0 volume ($QMANAGER_ROOT) so, unlike /usr/bin, it survives a rootfs wipe on OTA.
    install -d -o root -g root -m 0755 "$QMANAGER_ROOT/bin"

    # Sites monitor rollups: root-written hourly JSONL, read-only for the CGI.
    install -d -o root -g root -m 0755 "$QMANAGER_ROOT/sites"

    # SECURITY: this directory MUST NOT be group/world-writable. Root helpers (qmanager_*_apply, run
    # by www-data through a NOPASSWD sudoers grant) source these libraries AS ROOT, and directory
    # write permission governs create, rename and DELETE. A world-writable dir would let www-data
    # replace a root-owned lib and get root on the next helper call, whatever the files' own modes.
    # `install -d`, not `mkdir -p`: the latter honours the umask and no-ops on an existing dir,
    # which shipped this as 0777. `install -d` re-applies owner and mode every run, so an OTA
    # self-heals (same idiom as /etc/data/qmanager below).
    install -d -o root -g root -m 0755 "$LIB_DIR"
    if [ -d "$SRC_SCRIPTS/usr/lib/qmanager" ]; then
        local lib_count
        lib_count=$(install_dir_flat "$SRC_SCRIPTS/usr/lib/qmanager" "$LIB_DIR" 644)
        info "$lib_count libraries installed to $LIB_DIR"
    fi

    # Tailscale systemd units, staged but not active: qmanager_tailscale_mgr copies them to
    # /lib/systemd/system/ when the user clicks "Install Tailscale".
    for f in tailscaled.service tailscaled.defaults qmanager-console.service; do
        src="$SRC_SCRIPTS/etc/systemd/system/$f"
        if [ -f "$src" ]; then
            install_file "$src" "$LIB_DIR/$f" 644 \
                || warn "Failed to stage $f"
        fi
    done

    # Upgrade an existing Tailscale deployment: refresh the live unit and the staged copy, so
    # service fixes (e.g. ExecStartPost chmod) apply on next boot.
    if [ -x "$TAILSCALE_DIR/tailscaled" ] && [ -f "$LIB_DIR/tailscaled.service" ]; then
        install_file "$LIB_DIR/tailscaled.service" "$SYSTEMD_DIR/tailscaled.service" 644 \
            || warn "Failed to update live tailscaled.service"
        mkdir -p "$TAILSCALE_DIR/systemd"
        install_file "$LIB_DIR/tailscaled.service" "$TAILSCALE_DIR/systemd/tailscaled.service" 644 \
            || warn "Failed to update staged tailscaled.service"
        info "Updated deployed tailscaled.service"
    fi

    local bin_count=0
    if [ -d "$SRC_SCRIPTS/usr/bin" ]; then
        for f in "$SRC_SCRIPTS/usr/bin"/*; do
            [ -f "$f" ] || continue
            local fname; fname=$(basename "$f")
            install_file "$f" "$BIN_DIR/$fname" 755 \
                || die "Failed to install $fname"
            bin_count=$(( bin_count + 1 ))
        done
        info "$bin_count daemons/utilities installed to $BIN_DIR"
    fi

    # qcmd is the broker client (argv[0] link) on every model; it runs AT in-process without the daemon.
    local qtmp="$BIN_DIR/qcmd.qm_install.$$"
    ln -sf qmanager_atd "$qtmp" && mv -f "$qtmp" "$BIN_DIR/qcmd" \
        || die "Failed to link $BIN_DIR/qcmd"

    if [ -d "$SRC_SCRIPTS/www/cgi-bin/quecmanager" ]; then
        install_tree "$SRC_SCRIPTS/www/cgi-bin/quecmanager" "$CGI_DIR"
        # Defensive chmod: install_tree should have set 755/644, but a silent mode regression here
        # means lighttpd 500s on every request.
        find "$CGI_DIR" -name "*.sh" -type f -exec chmod 755 {} \;
        find "$CGI_DIR" -name "*.json" -exec chmod 644 {} \;
        local cgi_count
        cgi_count=$(find "$CGI_DIR" -name "*.sh" -type f | wc -l | tr -d ' ')
        info "$cgi_count CGI scripts installed to $CGI_DIR"
    fi

    # Console startup script. console/ holds console.sh, which qmanager-console.service runs AS ROOT
    # (no User=). This dir and its parent are pinned to 0755; see the SECURITY note on
    # $QMANAGER_ROOT at the top of this function.
    if [ -d "$SRC_SCRIPTS/usrdata/qmanager/console" ]; then
        install -d -o root -g root -m 0755 "$QMANAGER_ROOT/console"
        for f in "$SRC_SCRIPTS/usrdata/qmanager/console"/*; do
            [ -f "$f" ] || continue
            local mode=644
            case "$f" in *.sh) mode=755 ;; esac
            install_file "$f" "$QMANAGER_ROOT/console/$(basename "$f")" "$mode" || true
        done
        info "Console startup script installed"
    fi

    if [ -d "$SRC_SCRIPTS/etc/systemd/system" ]; then
        # Ensure rootfs is writable (may have reverted since preflight)
        mount -o remount,rw / 2>/dev/null || true

        # Remove old /etc/systemd/system/ units from previous installs
        rm -f /etc/systemd/system/qmanager*.service /etc/systemd/system/qmanager*.target
        rm -rf /etc/systemd/system/qmanager.target.wants

        # Copy service files to /lib/systemd/system/ (persistent on RM520N-GL)
        for f in "$SRC_SCRIPTS/etc/systemd/system"/qmanager*.service; do
            [ -f "$f" ] || continue
            # qmanager-atd.service only where qm_hw_atd_enabled (see install_bundled_binaries).
            if [ "$(basename "$f")" = "qmanager-atd.service" ]; then
                if ! _atd_on; then
                    continue
                fi
            fi
            install_file "$f" "$SYSTEMD_DIR/$(basename "$f")" 644 \
                || die "Failed to install $(basename "$f")"
        done

        # Timer units too (e.g. qmanager-auto-update.timer): the glob above matches only *.service,
        # so timers need their own loop or they never deploy. enable_services() gates enablement
        # (timers.target.wants).
        for f in "$SRC_SCRIPTS/etc/systemd/system"/qmanager*.timer; do
            [ -f "$f" ] || continue
            install_file "$f" "$SYSTEMD_DIR/$(basename "$f")" 644 \
                || die "Failed to install $(basename "$f")"
        done

        # Install the lighttpd service file so it points at QManager's /usrdata/qmanager/lighttpd.conf,
        # not Entware's default /opt/etc/lighttpd/lighttpd.conf.
        if [ -f "$SRC_SCRIPTS/etc/systemd/system/lighttpd.service" ]; then
            install_file "$SRC_SCRIPTS/etc/systemd/system/lighttpd.service" \
                "$SYSTEMD_DIR/lighttpd.service" 644 \
                || die "Failed to install lighttpd.service"
            info "lighttpd.service installed (config: /usrdata/qmanager/lighttpd.conf)"
        fi
        sync

        systemctl daemon-reload 2>/dev/null || warn "daemon-reload failed (transient?) — continuing"
        info "Systemd units installed to $SYSTEMD_DIR"
    fi

    # Console login-shell PATH snippet (/etc/profile.d). SSH and CGI already get /opt/bin on PATH;
    # the gap is an interactive serial/getty login shell, which starts with the vendor's bare PATH.
    # Cosmetic, so failures warn instead of die().
    if [ -f "$SRC_SCRIPTS/etc/profile.d/qmanager-path.sh" ]; then
        # /etc/profile.d does not exist on stock RM520N-GL, and the vendor /etc/profile sources it
        # only `if [ -d /etc/profile.d ]`, so create it first. install_file also writes its temp
        # file inside the destination dir. (/etc is its own always-rw UBIFS volume; no remount needed.)
        # install -d, NOT mkdir -p: /etc/profile sources /etc/profile.d/*.sh as root, and this dir
        # measured 0777 on both shipped devices (the install shell's umask is 0000, and mkdir -p then
        # no-ops forever). With no sticky bit, www-data (web-reachable) could drop in or replace a
        # snippet that runs as root at the next root login, since unlink permission comes from the
        # directory. install -d re-applies the mode every run, so an OTA heals an affected device.
        install -d -o root -g root -m 0755 /etc/profile.d 2>/dev/null || true
        if [ -d /etc/profile.d ] && install_file "$SRC_SCRIPTS/etc/profile.d/qmanager-path.sh" \
            "/etc/profile.d/qmanager-path.sh" 644; then
            sync
            info "Console PATH snippet installed (/etc/profile.d/qmanager-path.sh)"
        else
            warn "Failed to install qmanager-path.sh profile.d snippet"
        fi
    fi

    # Sudoers: re-detect, since install_dependencies may have installed sudo.
    detect_sudo
    if [ -f "$SRC_SCRIPTS/etc/sudoers.d/qmanager" ] && [ -n "$SUDOERS_DIR" ]; then
        # install -d, not mkdir -p, for the sudoers drop-in dir (whatever detect_sudo resolved
        # SUDOERS_DIR to; on RM520N-GL Entware's /opt/etc/sudoers.d, since /etc/sudoers.d does not
        # exist). 0750, not 0755: sudo is setuid-root and reads it regardless, and 0750 only stops
        # non-root users (www-data) listing it, like the 0700 SECRETS_DIR.
        install -d -o root -g root -m 0750 "$SUDOERS_DIR"
        # Ensure sudoers includes the drop-in directory
        if ! grep -q "includedir.*sudoers.d" "$SUDOERS_CONF" 2>/dev/null; then
            echo "#includedir $SUDOERS_DIR" >> "$SUDOERS_CONF"
            info "Added #includedir $SUDOERS_DIR to $SUDOERS_CONF"
        fi
        # SYNTAX-GATE the drop-in before it goes live. sudo parses sudoers.d as one unit, so a single
        # malformed line makes sudo reject the ENTIRE directory and takes out every privileged CGI
        # action (reboot, OTA, Tailscale, ethernet, timezone, secret writes).
        # Stage in the DESTINATION dir so the final `mv` is a same-filesystem rename(2) and a failed
        # validation leaves the installed, known-good file untouched. Safe in place: sudo skips
        # include-dir files whose name contains a '.', so `qmanager.qm_stage.$$` is never parsed even
        # after a crash (the same property install_file's `.qm_install.$$` temp relies on).
        _sudo_stage="$SUDOERS_DIR/qmanager.qm_stage.$$"
        _sudoers_ok=0
        if install_file "$SRC_SCRIPTS/etc/sudoers.d/qmanager" "$_sudo_stage" 440; then
            chown root:root "$_sudo_stage" 2>/dev/null || true
            # visudo lives in sbin, which is not always on PATH here; probe the Entware and system
            # locations. If it is genuinely absent (sudo without visudo), proceed unvalidated rather
            # than block the install, but say so loudly.
            _visudo=""
            for _c in /opt/sbin/visudo /opt/bin/visudo /usr/sbin/visudo /usr/bin/visudo; do
                [ -x "$_c" ] && { _visudo="$_c"; break; }
            done
            [ -z "$_visudo" ] && _visudo=$(command -v visudo 2>/dev/null) || true
            if [ -n "$_visudo" ]; then
                if "$_visudo" -c -f "$_sudo_stage" >/dev/null 2>&1; then
                    _sudoers_ok=1
                else
                    warn "sudoers drop-in FAILED visudo syntax check — refusing to install it"
                    warn "Existing $SUDOERS_DIR/qmanager left untouched; privileged CGI actions unchanged"
                    "$_visudo" -c -f "$_sudo_stage" 2>&1 | head -5 || true
                fi
            else
                warn "visudo not found — installing sudoers drop-in WITHOUT syntax validation"
                _sudoers_ok=1
            fi
        else
            # If the file cannot even be staged, the install is broken in a way the operator must see.
            rm -f "$_sudo_stage" 2>/dev/null || true
            die "Failed to install sudoers rules"
        fi

        if [ "$_sudoers_ok" = "1" ]; then
            if mv "$_sudo_stage" "$SUDOERS_DIR/qmanager"; then
                chown root:root "$SUDOERS_DIR/qmanager" 2>/dev/null || true
                chmod 440 "$SUDOERS_DIR/qmanager" 2>/dev/null || true
                info "Sudoers rules installed to $SUDOERS_DIR (440, visudo-checked)"
            else
                rm -f "$_sudo_stage" 2>/dev/null || true
                die "Failed to install sudoers rules"
            fi
        else
            rm -f "$_sudo_stage" 2>/dev/null || true
        fi
    elif [ -z "$SUDOERS_DIR" ]; then
        warn "sudo not found — install Entware sudo: $OPKG install sudo"
        warn "Skipping sudoers rules (CGI privilege escalation will not work)"
    fi

    # $QMANAGER_ROOT is already secured at the top of this function.
    if [ -f "$SRC_SCRIPTS/usrdata/qmanager/lighttpd.conf" ]; then
        install_file "$SRC_SCRIPTS/usrdata/qmanager/lighttpd.conf" "$LIGHTTPD_CONF" 644 \
            || die "Failed to install lighttpd.conf"
        info "lighttpd config installed"
        # The shipped conf is 80/443; carry a saved custom port into it. Fail-soft: never die after stop_services.
        local _wp_out=""
        if [ -x "$BIN_DIR/qmanager_web_port" ] \
           && _wp_out=$("$BIN_DIR/qmanager_web_port" render 2>/dev/null); then
            info "Web port: ${_wp_out:-unknown}"
        else
            warn "Could not render the web port into lighttpd.conf; lighttpd renders it at its next start"
        fi
    fi

    # TLS certificates. SECURITY: 0755 root:root. lighttpd reads the 0600 private key as root at
    # startup and then drops to www-data, so www-data never needs the key, but it needs traverse
    # and read on the public cert, hence 0755 not 0750. The fix is the world-WRITE bit: a writable
    # certs/ let any local user replace server.key/server.crt (bypassing the key's own 0600) and
    # MITM the HTTPS admin UI.
    install -d -o root -g root -m 0755 "$CERT_DIR"
    if [ ! -f "$CERT_DIR/server.key" ]; then
        openssl req -x509 -newkey rsa:2048 -keyout "$CERT_DIR/server.key" \
            -out "$CERT_DIR/server.crt" -days 3650 -nodes \
            -subj "/CN=QManager" 2>/dev/null
        info "Generated self-signed TLS certificate"
    else
        info "TLS certs already exist"
    fi
    # Re-assert file modes every run: the key must not be group/world readable, and the cert
    # shipped 0666 on fielded devices. Unconditional so a drifted device self-heals on OTA.
    [ -f "$CERT_DIR/server.key" ] && chmod 600 "$CERT_DIR/server.key"
    [ -f "$CERT_DIR/server.crt" ] && chmod 644 "$CERT_DIR/server.crt"

    # Required directories. www-data (lighttpd CGI) needs write access to the config dir (auth.json,
    # profiles) and the session dir, and the dialout group for the serial device.
    addgroup www-data dialout 2>/dev/null || true

    # SECURITY: $CONF_DIR must be 0755, never group/world-writable, and the mode matters apart from
    # the ownership carve-out below. Removing or replacing a file needs write permission on its
    # PARENT DIRECTORY, so a 0777 $CONF_DIR lets any local user replace files here whatever their
    # own mode.
    # 0755 closes group and world, but www-data OWNS this directory, so it can still create,
    # rename and unlink anything here. That is by design (the CGI writes auth.json, profiles/,
    # ping_profile.json, *_alerts.json), but nothing that must be protected FROM www-data can live
    # here; the daemon EnvironmentFile is at /etc/qmanager.env for that reason (see
    # migrate_environment_location()).
    # `install -d`, not `mkdir -p` (as in mark_version_pending()): it re-applies owner AND mode
    # every run, so an OTA self-heals a drifted device.
    install -d -o www-data -g www-data -m 0755 "$CONF_DIR"
    install -d -o www-data -g www-data -m 0755 "$CONF_DIR/profiles"
    chown -R www-data:www-data "$CONF_DIR"

    # NOTE: do not carve out a root:root file inside $CONF_DIR. The daemon EnvironmentFile once was,
    # and it failed: replacing a file needs write permission on the parent, which www-data owns, and
    # qmanager_setup runs `chown -R www-data:www-data /etc/qmanager` on every boot. A file that must
    # not be www-data-writable belongs outside $CONF_DIR (see migrate_environment_location()).

    # Alert secrets store (root-only, OUTSIDE $CONF_DIR). The Discord bot token and Gmail app
    # password were plain strings in 0644 files inside the directory www-data owns, so any local user
    # could read them and www-data could rewrite them. No mode or ownership pin inside $CONF_DIR can
    # fix that (qmanager_setup re-chowns it every boot), so migrate_alert_secrets() relocates them.
    # 0700 root:root. www-data writes them only through the /usr/bin/qmanager_secret_set sudoers
    # grant, which takes the value on stdin, never argv.
    # `install -d` re-applies the mode every run. The explicit chmod/chown afterwards do not assume
    # uniform `install -o/-g/-m` semantics, and everything here is non-fatal: an abort in
    # install_backend would kill an in-flight OTA with services stopped.
    install -d -m 0700 "$SECRETS_DIR" 2>/dev/null || warn "Could not create $SECRETS_DIR"
    if [ -d "$SECRETS_DIR" ]; then
        chown root:root "$SECRETS_DIR" 2>/dev/null || true
        chmod 0700 "$SECRETS_DIR" 2>/dev/null || true
    fi

    # Custom DNS staging dir: www-data-owned on /dev/ubi2_0 (same volume as /etc/data/dnsmasq.conf)
    # so the CGI can write the candidate config and the final rename stays atomic. install -d
    # self-heals owner and mode on re-run.
    install -d -o www-data -g www-data -m 0700 /etc/data/qmanager

    # Runtime language-pack storage. The persistent store stays root-owned: only the
    # qmanager_language_pack_apply root helper writes it (see sudoers.d/qmanager). The staging dir is
    # www-data-owned so the unprivileged download worker can extract and validate a pack before
    # handing it to the root helper. Both use install -d, so owner and mode self-heal on re-run; a
    # bare `mkdir -p` here once left the store 0777 under the installer's umask 0000.
    # 0755, NOT 0700: the store must stay world-READABLE. Only root writes it, but the www-data CGI
    # system/language-packs/list.sh reads each <code>/_pack.json from it, and 0700 would break that
    # endpoint.
    install -d -o root -g root -m 0755 /usrdata/qmanager/locales-packs
    install -d -o www-data -g www-data -m 0700 /usrdata/qmanager/locales-staging

    # One-time, non-fatal migration of the legacy TTL state file. Old: /etc/firewall.user.ttl
    # (root-owned, unwritable by the CGI). New: /etc/qmanager/ttl_state (www-data-owned via the
    # $CONF_DIR chown above).
    if [ -f /etc/firewall.user.ttl ] && [ ! -f "$CONF_DIR/ttl_state" ]; then
        info "Migrating legacy TTL state from /etc/firewall.user.ttl ..."
        (
            . "$LIB_DIR/platform.sh" 2>/dev/null
            . "$LIB_DIR/ttl_state.sh" 2>/dev/null
            old_ttl=$(grep -o -- '--ttl-set [0-9]*' /etc/firewall.user.ttl 2>/dev/null | awk '{print $2}' | head -n1)
            old_hl=$(grep -o -- '--hl-set [0-9]*' /etc/firewall.user.ttl 2>/dev/null | awk '{print $2}' | head -n1)
            [ -z "$old_ttl" ] && old_ttl=0
            [ -z "$old_hl" ] && old_hl=0
            if [ "$old_ttl" -eq 0 ] && [ "$old_hl" -eq 0 ]; then
                info "Legacy /etc/firewall.user.ttl had no parseable TTL/HL — leaving in place for inspection"
            else
                # Delete the legacy file only once the new state file is confirmed written. The migration
                # is gated on ttl_state not existing, so it never retries, and deleting unconditionally
                # would lose the operator's TTL/HL on a write failure.
                if ttl_state_write_persisted "$old_ttl" "$old_hl"; then
                    info "Migrated TTL=$old_ttl HL=$old_hl to $TTL_STATE_FILE"
                    rm -f /etc/firewall.user.ttl || true
                    info "Removed legacy /etc/firewall.user.ttl"
                else
                    warn "Failed to write $TTL_STATE_FILE — leaving /etc/firewall.user.ttl in place to retry next run"
                fi
            fi
        ) || true
    fi

    mkdir -p "$SESSION_DIR"
    chown www-data:www-data "$SESSION_DIR"
    chmod 700 "$SESSION_DIR"
    mkdir -p /var/lock

    # Config files: deploy new ones, never overwrite existing.
    if [ -d "$SRC_SCRIPTS/etc/qmanager" ]; then
        for f in "$SRC_SCRIPTS/etc/qmanager"/*; do
            [ -f "$f" ] || continue
            local fname; fname=$(basename "$f")
            if [ ! -f "$CONF_DIR/$fname" ]; then
                install_file "$f" "$CONF_DIR/$fname" 644 \
                    || warn "Failed to deploy config: $fname"
                info "Deployed config: $fname"
            fi
        done
    fi

    if [ -f "$LIB_DIR/config.sh" ]; then
        . "$LIB_DIR/config.sh"
        qm_config_init
        info "Config initialized at /etc/qmanager/qmanager.conf"
        migrate_watchcat_fail_threshold
        migrate_traffic_masquerade_to_full_bypass
    fi

    install_ping_profile
    migrate_ping_environment
    prune_stale_ping_environment
    # MUST stay after the two above: they are hardcoded to the OLD path and would silently no-op
    # if the file moved first. See the ordering note in migrate_environment_location().
    migrate_environment_location
    migrate_ping_targets
    # After migrate_ping_targets, so the second read-modify-rename sees the first one's result.
    # They touch disjoint keys, and this order lands both edits on one file in a single OTA.
    migrate_ping_debounce_shadow
    migrate_sim_registry
    migrate_apn_sidecars
    # Relocates the Discord token, Gmail app password and msmtprc out of $CONF_DIR into $SECRETS_DIR.
    # Needs only $SECRETS_DIR to exist (created earlier in this function); see migrate_alert_secrets().
    migrate_alert_secrets

    info "Backend installed"
}


# The Connection Watchdog owns the fail cadence (fail_threshold, compared with the ping daemon's
# raw streak_fail, replacing the old max_failures double-debounce) and the probe cadence
# (probe_interval, propagated to ping_profile.json's interval_sec by monitoring/watchdog.sh); the
# Connectivity Sensitivity card keeps only the probe targets. Runs on every install/OTA and is
# idempotent. Cases:
#   1. fail_threshold unset, max_failures set   -> copy value, delete old key
#   2. fail_threshold unset, max_failures unset -> seed fail_threshold=5
#   3. fail_threshold already set               -> just drop any leftover max_failures
# Also seeds probe_interval=5 (the daemon's relaxed-profile default) if unset.
migrate_watchcat_fail_threshold() {
    command -v qm_config_get >/dev/null 2>&1 || return 0

    # qm_config_set/qm_config_delete (config.sh) return 1 on a jq failure (e.g. a corrupt
    # qmanager.conf), and this runs under `set -e` called bare from install_backend(), so an
    # unguarded call would abort the installer/OTA over a non-fatal migration. `|| true` on each:
    # worst case the migration is skipped and retried next run. config.sh's writers are
    # self-contained (temp file + gated mv), so a skip cannot corrupt the config.
    local current legacy probe_interval
    current=$(qm_config_get watchcat fail_threshold "")
    if [ -n "$current" ]; then
        qm_config_delete watchcat max_failures || true
    else
        legacy=$(qm_config_get watchcat max_failures "")
        if [ -n "$legacy" ]; then
            qm_config_set watchcat fail_threshold "$legacy" || true
            qm_config_delete watchcat max_failures || true
            echo "  Migrated watchcat.max_failures -> watchcat.fail_threshold ($legacy)"
        else
            qm_config_set watchcat fail_threshold 5 || true
            echo "  Seeded watchcat.fail_threshold=5 (default)"
        fi
    fi

    probe_interval=$(qm_config_get watchcat probe_interval "")
    if [ -z "$probe_interval" ]; then
        qm_config_set watchcat probe_interval 5 || true
        echo "  Seeded watchcat.probe_interval=5 (default)"
    fi
}

# Renames the traffic_masquerade config section to full_bypass. The mode was renamed because the
# old name implied a capability this platform lacks: the RM551E's nfqws spoofed the SNI, while the
# tpws engine here only splits and reorders the real ClientHello.
#
# The section must move with the name, and config.sh has no key-migration primitive:
# qm_config_init seeds only an empty file. Without this, a deployed device keeps
# traffic_masquerade, the renamed reader looks up full_bypass, `// empty` returns the default, and
# a user who had the mode ON comes back from an OTA with it OFF, silently.
#
# Runs on every install/OTA and is idempotent, like migrate_ping_environment and
# migrate_watchcat_fail_threshold above. Cases:
#   1. full_bypass absent, traffic_masquerade present -> copy both keys over, then retire the old section
#   2. both present (an earlier run died between copy and delete) -> full_bypass WINS and is left
#      alone; only the legacy section is retired, so a change made in between is not reverted
#   3. neither present                                -> seed full_bypass
#   4. full_bypass present, legacy absent             -> nothing to do
#
# sni_domain travels with enabled: it is inert in the tpws engine but still validated, stored and
# published by the CGI for RM551 API-contract parity, so dropping it would change the contract.
migrate_traffic_masquerade_to_full_bypass() {
    command -v qm_config_get >/dev/null 2>&1 || return 0

    # qm_config_set/qm_config_delete_section return 1 on a jq failure, and this runs under `set -e`
    # called bare from install_backend(), so an unguarded call would abort the installer/OTA over
    # a non-fatal migration. `|| true` on each: worst case it is skipped and retried next install,
    # leaving the old section for case 2 to absorb. config.sh's writers are self-contained, so a
    # skip cannot corrupt the config.
    local current legacy_enabled legacy_sni
    current=$(qm_config_get full_bypass enabled "")
    legacy_enabled=$(qm_config_get traffic_masquerade enabled "")

    if [ -n "$current" ]; then
        # Cases 2 and 4. full_bypass is authoritative; drop any legacy leftover.
        if [ -n "$legacy_enabled" ]; then
            qm_config_delete_section traffic_masquerade || true
            echo "  Retired the legacy traffic_masquerade config section"
        fi
    elif [ -n "$legacy_enabled" ]; then
        # Case 1: the upgrade path that carries a real device's saved state.
        legacy_sni=$(qm_config_get traffic_masquerade sni_domain "speedtest.net")
        qm_config_set full_bypass enabled "$legacy_enabled" || true
        qm_config_set full_bypass sni_domain "$legacy_sni" || true
        qm_config_delete_section traffic_masquerade || true
        echo "  Migrated traffic_masquerade -> full_bypass (enabled=$legacy_enabled)"
    else
        # Case 3: neither section exists (a config predating the Traffic Engine, or hand-edited).
        # Seed the defaults qm_config_init would have written.
        qm_config_set full_bypass enabled 0 || true
        qm_config_set full_bypass sni_domain "speedtest.net" || true
        echo "  Seeded full_bypass (default: disabled)"
    fi
}


# Bootstrap default ping_profile.json on first install. Idempotent.
install_ping_profile() {
    local target="/etc/qmanager/ping_profile.json"
    local source_file="$SRC_SCRIPTS/etc/qmanager/ping_profile.json"

    mkdir -p /etc/qmanager
    if [ ! -f "$target" ]; then
        if [ -f "$source_file" ]; then
            # install_ping_profile is called bare under `set -e`, so a `cp` failure (e.g. disk full)
            # would abort the whole installer/OTA. The ping daemon has in-code defaults and tolerates a
            # missing profile better than a half-finished install.
            if cp "$source_file" "$target" 2>/dev/null; then
                chmod 644 "$target"
                echo "  Installed default ping profile (relaxed)"
            else
                echo "  WARNING: failed to install default ping profile to $target" >&2
            fi
        else
            echo "  WARNING: $source_file missing from installer payload" >&2
        fi
    else
        echo "  Existing ping profile preserved at $target"
    fi
}


# Rewrites a legacy ping target shape to the four-slot ICMP chain, probed in this order:
# target_host_1, target_host_2, target_ip_1, target_ip_2. The two hostname legs come first (the
# resolver picks the address family); the two IPv4 literals are the DNS-independent fallback. The
# shape was once HTTP probes (target_1/target_2), then a two-slot ICMP pair (target_ipv4/target_ipv6).
#
# config.sh has no key-migration primitive and the file is only SEEDED when absent, so a deployed
# device would keep its old shape without this. What carries across:
#   * target_ipv4 -> target_ip_1, the one legacy value that still means something. Reseeding the
#     default would discard a user's choice.
#   * Every other new slot is seeded from the documented default.
#   * target_ipv6 is deleted (the resolver decides the family), and intercept_secs with it (no
#     reader is possible under a binary reachable/not-reachable verdict), plus the stale HTTP
#     target_1/target_2.
#   * profile / interval_sec / fail_secs / recover_secs / history_secs are merged INTO, never
#     rebuilt, so the daemon's tuning survives. (migrate_ping_debounce_shadow() below retires the
#     debounce triple if it is still the untouched seeded 15/10/300.)
#
# The gate is a NON-EMPTY target_host_1, not the absence of a legacy key: a fresh install carries
# no legacy key and must not count as unmigrated. This also makes a re-fire on the next OTA a
# no-op, so a target the user changed after migrating is never reseeded.
migrate_ping_targets() {
    local target="/etc/qmanager/ping_profile.json"
    [ -f "$target" ] || return 0
    command -v jq >/dev/null 2>&1 || return 0

    # The gate tests for a NON-EMPTY target_host_1. `has()` would treat `"target_host_1": ""` as
    # migrated and leave the device probing an empty slot; readers all test with -n, so empty equals
    # absent. Re-firing on that shape reseeds the default, and idempotency holds because the
    # written value is never empty.
    local has_new
    has_new=$(jq -r '(.target_host_1 // "") != ""' "$target" 2>/dev/null)

    if [ "$has_new" = "true" ]; then
        return 0
    fi

    echo "  Migrating ping_profile.json to the four-slot ICMP probe chain..."
    # Temp file MUST live in the destination dir (/etc/qmanager), not a bare `mktemp` in /tmp: mv is
    # atomic (rename(2)) only within one filesystem, and /tmp is tmpfs while /etc is UBIFS, so a
    # cross-filesystem mv degrades to copy+unlink. That matters for crash-atomicity on flash, and
    # because lighttpd (its CGI settings/ping_profile.sh and monitoring/watchdog.sh) is NOT stopped
    # during an OTA, so there is a live concurrent writer. This does not close that race (no locks
    # on either side): a CGI write between our read and rename is lost, which is out of scope here.
    local tmp
    tmp=$(mktemp /etc/qmanager/.ping_profile.json.XXXXXX) || {
        echo "  WARNING: failed to create temp file for ping_profile.json migration — skipping" >&2
        return 0
    }
    # A legacy target_ipv4 is carried into target_ip_1; every other slot falls back to its documented
    # default, one key at a time.
    # `//` alone is not enough: jq substitutes only on null and false, so a legacy
    # `"target_ipv4": ""` would be written as `"target_ip_1": ""`. Readers test with -n so nothing
    # breaks, but the file would mislead a maintainer. `nz` turns an empty string into `empty`,
    # which `//` does substitute.
    if jq \
        --arg h1 "cloudflare.com" \
        --arg h2 "google.com" \
        --arg i1 "1.1.1.1" \
        --arg i2 "8.8.8.8" \
        'def nz: select(. != null and . != "");
         .target_host_1 = ((.target_host_1 | nz) // $h1)
         | .target_host_2 = ((.target_host_2 | nz) // $h2)
         | .target_ip_1 = ((.target_ip_1 | nz) // (.target_ipv4 | nz) // $i1)
         | .target_ip_2 = ((.target_ip_2 | nz) // $i2)
         | del(.target_ipv4)
         | del(.target_ipv6)
         | del(.intercept_secs)
         | del(.target_1)
         | del(.target_2)' \
        "$target" > "$tmp" 2>/dev/null; then
        # Set mode AND owner on the temp file BEFORE the rename: BusyBox mktemp creates 0600 root:root
        # and mv carries both to the destination, so chmod-after-mv leaves a 0600 window and flips the
        # file from www-data:www-data to root:root. www-data is the intended steady state, since
        # install_backend() chowns /etc/qmanager to it earlier. `|| true` on chown: a missing
        # www-data user must not abort the install.
        chmod 644 "$tmp"
        chown www-data:www-data "$tmp" 2>/dev/null || true
        if mv "$tmp" "$target"; then
            echo "  Migrated $target to the four-slot chain: $(jq -r '[.target_host_1, .target_host_2, .target_ip_1, .target_ip_2] | join(" -> ")' "$target" 2>/dev/null)"
        else
            rm -f "$tmp"
            echo "  WARNING: failed to install migrated $target — left untouched" >&2
        fi
    else
        rm -f "$tmp"
        echo "  WARNING: failed to migrate legacy ping targets in $target" >&2
    fi
}

# The seeded ping_profile.json used to carry fail_secs / recover_secs / history_secs as literals.
# qmanager_ping's resolve_profile() lets a per-field JSON value override the profile table, so on
# every device those keys shadowed it: changing the profile (relaxed, sensitive, quiet) altered the
# probe cadence but left the debounce windows at the seeded 15/10/300.
#
# The seed no longer writes them. This deletes the three keys from a deployed device, but ONLY when
# all three still hold the exact old seeded triple, the fingerprint of an untouched file. Any other
# combination was hand-edited and is kept, matching migrate_ping_targets()'s rule of never
# discarding a chosen value.
#
# Idempotent: after a run the keys are gone and the gate returns early. No UI writes these keys
# (settings/ping_profile.sh names them only to leave them alone), so there is no writer to race.
migrate_ping_debounce_shadow() {
    local target="/etc/qmanager/ping_profile.json"
    [ -f "$target" ] || return 0
    command -v jq >/dev/null 2>&1 || return 0

    local pristine
    pristine=$(jq -r '(.fail_secs == 15 and .recover_secs == 10 and .history_secs == 300)' \
        "$target" 2>/dev/null)
    [ "$pristine" = "true" ] || return 0

    echo "  Dropping the seeded debounce keys so the profile table governs..."
    local tmp
    # Same-filesystem mktemp, chmod+chown before the rename; see migrate_ping_targets() above
    # (/etc is UBIFS, /tmp is tmpfs, and lighttpd's CGI is a live writer of this file).
    tmp=$(mktemp /etc/qmanager/.ping_profile.json.XXXXXX) || {
        echo "  WARNING: failed to create temp file for ping_profile.json debounce migration — skipping" >&2
        return 0
    }
    if jq 'del(.fail_secs) | del(.recover_secs) | del(.history_secs)' \
        "$target" > "$tmp" 2>/dev/null && [ -s "$tmp" ]; then
        chmod 644 "$tmp"
        chown www-data:www-data "$tmp" 2>/dev/null || true
        if mv "$tmp" "$target"; then
            echo "  $target now follows the profile table for fail/recover windows"
        else
            rm -f "$tmp"
            echo "  WARNING: failed to install debounce-migrated $target — left untouched" >&2
        fi
    else
        rm -f "$tmp"
        echo "  WARNING: failed to drop seeded debounce keys in $target" >&2
    fi
}


# Moves the two APN sidecars (apn_names.json, the per-CID profile-name map, and apn_setting.json,
# the single-APN record) from /usrdata/qmanager to /etc/qmanager. /usrdata/qmanager is pinned
# 0755 root:root (the root qmanager-console.service runs ttyd from a subdirectory, so a writable
# parent is a root-escalation path), but BOTH writers run as www-data: cellular/apn.sh is CGI, and
# qmanager_profile_apply is spawned without sudo by profiles/apply.sh. Creating a file needs write
# permission on the parent, so their atomic tmp+rename silently failed and settings never persisted.
#
# /etc/qmanager is already owned by www-data and root sources nothing from it, so this adds no
# privilege surface: these are inert JSON blobs read only via jq.
#
# The migration is needed, not tidy: apn_setting.json shipped while /usrdata/qmanager was 0777, so
# devices installed then carry real user data, and apn_names.json is older and exists in the field
# (see the orphan-cleanup note in uninstall_rm520n.sh).
#
# Idempotent: no-op when the source is absent or the destination exists, so a rerun never clobbers
# newer state.
#
# Never aborts the installer: called bare from install_backend() under `set -e` after
# stop_services() has torn every service down, so every failure path warns and continues. The
# original is unlinked only after the copy AND rename both succeed, so a failure leaves it readable
# instead of losing the user's APN settings.
migrate_apn_sidecars() {
    local f src dst tmp
    for f in apn_names.json apn_setting.json; do
        src="/usrdata/qmanager/$f"
        dst="/etc/qmanager/$f"

        [ -f "$src" ] || continue

        # Guard the pathological case BEFORE anything touches $src. Nothing here creates a directory at
        # $dst, but if one existed `[ -e ]` would read it as "already migrated" and delete the
        # original, and falling through is worse: `mv file dir` succeeds by moving the file INSIDE the
        # directory where nothing reads it, and the unlink would then run. Bail out and keep $src.
        # Same guard as migrate_environment_location() below.
        if [ -d "$dst" ]; then
            echo "  WARNING: $dst exists and is a directory — skipping migration of $f, leaving $src in place" >&2
            continue
        fi

        # `-f`, not `-e`: only a regular file counts as migrated, so the unlink below is never reached
        # by a non-file at $dst.
        if [ -f "$dst" ]; then
            # Already migrated on an earlier run; drop the stale original so no reader picks up the
            # abandoned copy.
            rm -f "$src" 2>/dev/null || true
            continue
        fi

        echo "  Migrating $src -> $dst ..."
        # Temp file MUST live in the DESTINATION dir. /usrdata and /etc are separate UBIFS volumes, so a
        # direct `mv` across them is not rename(2) and loses crash-atomicity. As in
        # migrate_ping_targets() above; lighttpd is not stopped during an OTA.
        tmp=$(mktemp /etc/qmanager/.${f}.XXXXXX) || {
            echo "  WARNING: failed to create temp file for $f migration — skipping" >&2
            continue
        }
        if cat "$src" > "$tmp" 2>/dev/null; then
            # Mode AND owner BEFORE the rename: BusyBox mktemp creates 0600 root:root and mv carries both
            # across, which would leave the file unusable by the www-data CGI that owns it. Both are
            # guarded: a bare `chmod` would abort the in-flight OTA under `set -e`, which this function
            # promises never to do. Degrading is safe: the file lands 0600, but the chown below (and
            # qmanager_setup's per-boot `chown -R www-data:www-data /etc/qmanager`) makes www-data the
            # owner, and www-data is the only reader and writer, so nothing else needs the read bit.
            chmod 644 "$tmp" 2>/dev/null || true
            chown www-data:www-data "$tmp" 2>/dev/null || true
            # The rename is guarded and the original is unlinked ONLY inside the success branch. Rule:
            # unlinking the LAST COPY must live inside the success branch of whatever created the new
            # copy, never as a sibling statement after it. A bare `mv` was wrong twice: a real failure
            # would abort the in-flight OTA under `set -e` (this function is called bare, so it must
            # never return non-zero; see migrate_sim_registry()), and `mv file dir` returns 0 while
            # doing the wrong thing, which no exit-status check catches, hence the [ -d "$dst" ] guard.
            if mv "$tmp" "$dst"; then
                rm -f "$src" 2>/dev/null || true
                echo "  Migrated $f to /etc/qmanager"
            else
                rm -f "$tmp" 2>/dev/null || true
                echo "  WARNING: failed to install $dst — leaving $src in place" >&2
            fi
        else
            rm -f "$tmp"
            echo "  WARNING: failed to copy $src — leaving original in place" >&2
        fi
    done
}


# Seeds /etc/qmanager/sim_registry.json (root:root 0644, one object per ICCID) from the legacy
# known_iccids file (newline-delimited bare ICCIDs, see sim_db.sh). The registry replaces a
# browser-localStorage dismissal of the "New SIM detected" banner with a server-side record, which
# the poller (carrier/phone_number) and the sim_registry CGI (dismissed) fill in.
#
# Every known ICCID has already been acknowledged by the user, so each is seeded dismissed:true to
# avoid re-firing the banner after upgrade. carrier and phone_number are seeded empty (the poller
# fills them for the active SIM), and first_seen is seeded null: legacy entries have no recorded
# add-time, and the file's mtime reflects only the LAST add, so do not fabricate one.
#
# Idempotent via a CONTENT check (backfill of missing records), not an existence gate. An existence
# gate was a permanent bug: the original seed used jq's gsub(), which aborts on this platform (see
# the ONIGURUMA note below), so sim_registry_refresh_active() auto-vivified the file with only the
# ACTIVE SIM, and the gate then kept any later install from repairing it. A fix that never revisits
# the drifted state is not a fix (cf. docs/reference/qmanager-independence.md). So this adds records
# only for known_iccids entries with NO record, and is strictly ADDITIVE: existing records (a real
# "new SIM" record, a user's dismissal) are never modified. If nothing is missing it writes nothing,
# which also avoids clobbering a concurrent CGI write (lighttpd is NOT stopped during an OTA, unlike
# the poller).
#
# Called BARE from install_backend() under `set -e`, so a non-zero return would abort the
# installer/OTA after stop_services() with no rollback. A failed seed is recoverable (the poller and
# CGI recreate records as the SIM is re-observed), a half-finished install is not, so every failure
# path warns to stderr and returns 0, like every sibling migration here.
migrate_sim_registry() {
    local target="/etc/qmanager/sim_registry.json"
    local source_file="/etc/qmanager/known_iccids"
    command -v jq >/dev/null 2>&1 || return 0
    # Config dir must exist: the in-dir mktemp below depends on it.
    [ -d /etc/qmanager ] || return 0
    # Nothing to seed from, and nothing to repair.
    [ -f "$source_file" ] || return 0

    # Load any existing registry. A target that exists but does not parse is left alone: it may be a
    # partial CGI write, and destroying a user's dismissal state is worse than skipping.
    local existing='{}'
    if [ -f "$target" ]; then
        existing=$(jq -c '.' "$target" 2>/dev/null) || {
            echo "  WARNING: $target is not valid JSON — leaving it untouched" >&2
            return 0
        }
        [ -n "$existing" ] || existing='{}'
    fi
    # NO jq regex functions below. Entware's jq on RM520N-GL (1.7.1) is built WITHOUT ONIGURUMA, so
    # gsub/sub/test/match/capture abort at runtime, while `jq -n builtins` still LISTS gsub/2, so it is
    # not a usable capability probe. Trim with `tr` before jq: known_iccids lines are bare ICCIDs
    # (format frozen, see sim_db.sh), so deleting every space/tab/CR equals trimming each line, and
    # also strips CRLF.
    local missing
    missing=$(tr -d ' \t\r' < "$source_file" | jq -R -s --argjson existing "$existing" '
        [ split("\n")[]
          | select(length > 0)
          | . as $iccid
          | select($existing | has($iccid) | not)
        ] | length' 2>&1) || {
        echo "  WARNING: failed to read known_iccids: ${missing:-unknown error}" >&2
        return 0
    }
    case "$missing" in
        ''|*[!0-9]*) return 0 ;;
        0) return 0 ;;
    esac

    echo "  Backfilling sim_registry.json with $missing SIM(s) from known_iccids..."
    # Temp file MUST live in the destination dir: mv is atomic only within one filesystem (/tmp is
    # tmpfs, /etc is UBIFS), and a cross-filesystem mv can leave the destination half-written. This
    # atomicity bounds the residual race with a CGI dismissal write: it can be LOST, but the file
    # cannot be corrupted, and this branch runs only when a record is genuinely missing.
    local tmp
    tmp=$(mktemp /etc/qmanager/.sim_registry.json.XXXXXX) || {
        echo "  WARNING: failed to create temp file for sim_registry.json seed — skipping" >&2
        return 0
    }
    # Seed a stub for every known ICCID, then let any EXISTING record win. `+` on objects is a shallow,
    # right-hand-wins merge, so a key in $existing replaces the stub wholesale: no record is partly
    # patched, and a field the poller/CGI left absent is not resurrected. Do NOT use `*`, which
    # deep-merges into live records. stderr is captured, not discarded: `2>/dev/null` once hid the
    # ONIGURUMA failure behind a generic warning.
    local jq_err
    jq_err=$(tr -d ' \t\r' < "$source_file" | jq -R -s --argjson existing "$existing" '
        split("\n")
        | map(select(length > 0))
        | reduce .[] as $iccid ({}; .[$iccid] = {
            carrier: "",
            phone_number: "",
            first_seen: null,
            dismissed: true
          })
        | . + $existing
        ' > "$tmp" 2>&1) || {
        rm -f "$tmp"
        echo "  WARNING: failed to seed sim_registry.json from known_iccids: ${jq_err:-unknown error}" >&2
        return 0
    }
    # chmod BEFORE the rename: mktemp creates 0600, so chmod-after would leave the live file root-only
    # for a moment, unreadable to www-data's CGI. Both are guarded, since a bare failure under
    # `set -e` would abort the in-flight OTA.
    chmod 644 "$tmp" 2>/dev/null || true
    # Set the owner on the TEMP too: `mv` carries owner across a rename, and the blanket
    # `chown -R www-data:www-data "$CONF_DIR"` ran earlier in install_backend(), so a root:root temp
    # would DOWNGRADE a live www-data-owned registry. sim_registry.json has a www-data writer (the
    # dismiss/undismiss CGI, via sim_registry.sh), so www-data ownership is right, unlike the daemon
    # EnvironmentFile (no www-data writer; see migrate_environment_location()).
    chown www-data:www-data "$tmp" 2>/dev/null || true
    if ! mv "$tmp" "$target"; then
        rm -f "$tmp"
        echo "  WARNING: could not install $target — skipping seed" >&2
        return 0
    fi
    local count; count=$(jq 'length' "$target" 2>/dev/null) || true
    echo "  Seeded $target with ${count:-0} entries from known_iccids"
}


# Migrates old cycle-count env vars in /etc/qmanager/environment to time-based ones
# (FAIL_THRESHOLD=3 cycles -> FAIL_SECS=15, assuming a 5s probe interval). Idempotent: a rerun on a
# migrated file is a no-op.
migrate_ping_environment() {
    local env_file="/etc/qmanager/environment"
    [ -f "$env_file" ] || return 0

    # Skip if migration already happened (FAIL_SECS present, FAIL_THRESHOLD absent)
    if grep -q '^FAIL_SECS=' "$env_file" && ! grep -q '^FAIL_THRESHOLD=' "$env_file"; then
        return 0
    fi
    if ! grep -q '^FAIL_THRESHOLD=\|^RECOVER_THRESHOLD=\|^HISTORY_SIZE=' "$env_file"; then
        return 0
    fi

    echo "  Migrating ping env vars from cycle-count to time-based..."
    local interval=5
    if grep -q '^PING_INTERVAL=' "$env_file"; then
        interval=$(grep '^PING_INTERVAL=' "$env_file" | head -1 | cut -d= -f2)
        # Defensive default if the value is missing or non-numeric
        case "$interval" in
            ''|*[!0-9]*) interval=5 ;;
        esac
    fi

    local backup="${env_file}.pre-rust-ping.bak"
    # `|| true`: this is called bare under `set -e`, and a backup-copy failure (e.g. disk full) must
    # not abort the installer/OTA over a best-effort copy.
    cp "$env_file" "$backup" 2>/dev/null || echo "  WARNING: failed to back up $env_file to $backup" >&2

    # Temp file MUST live in the destination dir (/etc/qmanager): mv is atomic only within one
    # filesystem, and /tmp is tmpfs while /etc is UBIFS. The concern is crash-atomicity, not a
    # concurrent reader: this file is the systemd EnvironmentFile= for four units (qmanager-poller,
    # -ping, -watchcat, -discord), already stopped by stop_services(), but a power loss mid-copy can
    # leave it truncated and the daemons would start with missing env vars.
    local tmp
    tmp=$(mktemp /etc/qmanager/.environment.XXXXXX) || {
        echo "  WARNING: failed to create temp file for environment migration — skipping" >&2
        return 0
    }
    while IFS= read -r line || [ -n "$line" ]; do
        case "$line" in
            FAIL_THRESHOLD=*)
                local n="${line#FAIL_THRESHOLD=}"
                case "$n" in ''|*[!0-9]*) n=3 ;; esac
                printf 'FAIL_SECS=%s\n' "$((n * interval))" >> "$tmp"
                ;;
            RECOVER_THRESHOLD=*)
                local n="${line#RECOVER_THRESHOLD=}"
                case "$n" in ''|*[!0-9]*) n=2 ;; esac
                printf 'RECOVER_SECS=%s\n' "$((n * interval))" >> "$tmp"
                ;;
            HISTORY_SIZE=*)
                local n="${line#HISTORY_SIZE=}"
                case "$n" in ''|*[!0-9]*) n=60 ;; esac
                printf 'HISTORY_SECS=%s\n' "$((n * interval))" >> "$tmp"
                ;;
            *)
                printf '%s\n' "$line" >> "$tmp"
                ;;
        esac
    done < "$env_file"
    # Set mode AND owner on the temp file BEFORE the rename: BusyBox mktemp creates 0600, and mv
    # carries both to the destination.
    # Owner is root:root DELIBERATELY, unlike ping_profile.json below: this is the EnvironmentFile=
    # for four root daemons and no CGI touches it. A www-data-owned file would let a compromised web
    # user inject environment variables into root daemons. 0644 is all any consumer needs.
    # This function works on the OLD path /etc/qmanager/environment on purpose: it is a one-time
    # historical conversion that must run BEFORE migrate_environment_location() moves the file to
    # /etc/qmanager.env. Do not retarget it. The root:root is transient: it holds only until that
    # relocation, which is where ownership becomes durable (inside $CONF_DIR the blanket chown and
    # qmanager_setup flatten it).
    chmod 644 "$tmp"
    chown root:root "$tmp" 2>/dev/null || true
    if mv "$tmp" "$env_file"; then
        echo "  Migrated $env_file (backup at $backup)"
    else
        rm -f "$tmp"
        echo "  WARNING: failed to install migrated $env_file — original left untouched (backup at $backup)" >&2
    fi
}


# Strip env vars that were removed in a past release and are now no-ops or harmful.
# Idempotent: safe to run on every install/upgrade.
#   CARRIER_FILE: removed in v0.1.9: daemon now relies solely on HTTP probes.
prune_stale_ping_environment() {
    local env_file="/etc/qmanager/environment"
    [ -f "$env_file" ] || return 0

    local stale_keys="CARRIER_FILE"
    local pruned=0
    # Temp file MUST live in the destination dir (/etc/qmanager), not /tmp (tmpfs vs UBIFS: a
    # cross-filesystem mv is copy+unlink). As in migrate_ping_environment() above, the concern is
    # crash-atomicity: the daemons are already stopped, but a torn write on power loss would still
    # start them with missing env vars.
    local tmp
    tmp=$(mktemp /etc/qmanager/.environment.XXXXXX) || {
        echo "  WARNING: failed to create temp file for environment pruning — skipping" >&2
        return 0
    }

    while IFS= read -r line || [ -n "$line" ]; do
        local key="${line%%=*}"
        local drop=0
        for k in $stale_keys; do
            [ "$key" = "$k" ] && drop=1 && break
        done
        if [ "$drop" = "1" ]; then
            pruned=$(( pruned + 1 ))
        else
            printf '%s\n' "$line" >> "$tmp"
        fi
    done < "$env_file"

    if [ "$pruned" -gt 0 ]; then
        # Mode AND owner on the temp file BEFORE the rename; see migrate_ping_environment() above,
        # including why this still targets the OLD path and must run before
        # migrate_environment_location().
        chmod 644 "$tmp"
        chown root:root "$tmp" 2>/dev/null || true
        if mv "$tmp" "$env_file"; then
            echo "  Removed $pruned stale ping env var(s) from $env_file (CARRIER_FILE no longer used)"
        else
            rm -f "$tmp"
            echo "  WARNING: failed to install pruned $env_file — original left untouched" >&2
        fi
    else
        rm -f "$tmp"
    fi
}


# SECURITY. Moves /etc/qmanager/environment to /etc/qmanager.env.
#
# That file is the systemd EnvironmentFile= for four ROOT daemons (qmanager-poller, -ping,
# -watchcat, -discord). systemd sets every KEY=VALUE in it into their environment, including PATH=
# and LD_PRELOAD=, and the daemons shell out constantly, so anyone who can write or replace it has
# root code execution.
#
# It once lived in /etc/qmanager, pinned root:root 0644 by a carve-out in install_backend(). That
# failed for two reasons, both confirmed on hardware:
#   1. Replacing a file needs write permission on its PARENT DIRECTORY. www-data owns /etc/qmanager
#      (the CGI writes auth.json, profiles/, ping_profile.json, sim_registry.json, *_alerts.json
#      there) and 0755 gives the owner rwx, so www-data could unlink the pinned file and drop in its
#      own. Verified with `sudo -u www-data`.
#   2. qmanager_setup runs `chown -R www-data:www-data /etc/qmanager` on EVERY boot with no
#      exclusions, so the pin survived one boot. Fielded devices had the file www-data:www-data.
#
# Neither is fixable inside that directory, which must stay www-data-writable. A root-owned
# subdirectory would not help (www-data owns the parent and could rename it away), nor would the
# sticky bit (its exemption covers the directory's owner, which is www-data).
#
# /etc is root:root 0755 and unwritable by www-data (verified), so /etc/qmanager.env is out of
# reach, and qmanager_setup's blanket chown no longer touches it, which removes a lockstep hazard
# instead of adding a carve-out.
#
# ORDERING: this must run AFTER migrate_ping_environment() and prune_stale_ping_environment(). Both
# start with `env_file=/etc/qmanager/environment; [ -f "$env_file" ] || return 0` and deliberately
# keep the OLD path. If this ran first, a device still on the pre-v0.1.9 cycle-count format
# (FAIL_THRESHOLD=3, not FAIL_SECS=15) would have the unconverted file moved out from under them
# and never get its conversion. After the first relocation the old path stays empty, so both become
# permanent no-ops; that is expected.
#
# Idempotent, and never aborts the installer: called bare under `set -e`, so every failure path
# warns and returns 0. The original is removed only after the copy AND rename both succeed, so a
# failure leaves it readable by the daemons instead of losing the operator's overrides.
migrate_environment_location() {
    local src="/etc/qmanager/environment"
    local dst="/etc/qmanager.env"
    local tmp

    [ -f "$src" ] || return 0

    # Guard the pathological case BEFORE anything touches $src. Nothing here creates a directory at
    # $dst, but if one existed `[ -e ]` would count it as "already migrated" and delete the original,
    # and falling through is worse: `mv file dir` moves the file INSIDE the directory, where nothing
    # reads it, and the original would then be deleted. Bail out and keep $src.
    if [ -d "$dst" ]; then
        echo "  WARNING: $dst exists and is a directory — skipping relocation, leaving $src in place" >&2
        return 0
    fi

    if [ -f "$dst" ]; then
        # Already relocated on an earlier run. Drop the stale original so no later reader, and no
        # downgraded unit file, picks up the abandoned copy and www-data stops owning a writable leftover.
        rm -f "$src" 2>/dev/null || true
        return 0
    fi

    echo "  Relocating $src -> $dst (security: out of the www-data-owned dir) ..."

    # Temp file in the DESTINATION dir, /etc. /etc and /etc/qmanager are the same UBIFS volume
    # (/dev/ubi2_0, as is /usrdata), so `mv` is a true rename(2). A bare mktemp would land in tmpfs
    # /tmp, where mv degrades to copy+unlink and a power loss can leave a torn EnvironmentFile.
    tmp=$(mktemp /etc/.qmanager.env.XXXXXX) || {
        echo "  WARNING: failed to create temp file for environment relocation — skipping" >&2
        return 0
    }

    if cat "$src" > "$tmp" 2>/dev/null; then
        # Mode AND owner BEFORE the rename: BusyBox mktemp creates 0600 and mv carries both across.
        # root:root is the point here; 0644 is all any consumer needs, and only root writes it.
        # Both are `|| true`: a bare failure under `set -e` would abort the in-flight OTA with services
        # stopped. Degrading is safe: a chmod failure leaves the file 0600 root:root, and systemd reads
        # an EnvironmentFile as root.
        chmod 644 "$tmp" 2>/dev/null || true
        chown root:root "$tmp" 2>/dev/null || true
        # The rename is guarded too, and the original is removed ONLY if it succeeded, or the
        # operator's overrides would be lost with nothing in their place.
        if mv "$tmp" "$dst"; then
            rm -f "$src" 2>/dev/null || true
            echo "  Relocated daemon environment to $dst (root:root 0644)"
        else
            rm -f "$tmp" 2>/dev/null || true
            echo "  WARNING: failed to install $dst — leaving $src in place" >&2
        fi
    else
        rm -f "$tmp" 2>/dev/null || true
        echo "  WARNING: failed to copy $src — leaving original in place" >&2
    fi
}


# SECURITY (F22). Moves /etc/qmanager/backups/* to /etc/qmanager-backups/.
#
# The store holds timestamped auth.json snapshots (the QManager login password, one per install/OTA
# run, newest 5 kept). It leaves /etc/qmanager for the reasons in migrate_environment_location()
# and migrate_alert_secrets(): www-data OWNS /etc/qmanager, unlink/rename permission comes from the
# parent directory, and qmanager_setup chowns the whole tree to www-data on every boot, so no
# per-file owner or mode inside it means anything. An exclusion list in qmanager_setup is not the
# fix (its own comment forbids that pattern; the parent-directory rule alone suffices). The earlier
# `install -d -o root -g root -m 0700` (F15) removed other local uids but could not make the dir
# root-only inside the swept tree; relocation makes that mode mean what it says.
#
# This is NOT a copy of the two sibling functions, which move one FILE. It moves a DIRECTORY OF N
# FILES into a destination that ALREADY EXISTS on nearly every run, which breaks two codings that
# suit one file:
#   - No directory-level `mv "$src" "$dst"`: BusyBox `mv dir dir` NESTS the source inside an
#     existing destination. backup_originals() creates the destination on every run, so a bare mv
#     would bury every snapshot at $BACKUP_DIR/backups/, below the prune loop's
#     `ls -1 "$BACKUP_DIR"/auth.json.*` glob, orphaned forever. Hence the per-file copy loop.
#   - No `[ -e "$dst" ] && return` completion check: the destination's existence says nothing
#     about whether this ran. The gate keys on the OLD path, the only signal that work remains.
#
# ORDERING: run BEFORE backup_originals(), and OUTSIDE the `if [ "$DO_FRONTEND" = "1" ]` block that
# guards it in main().
#   1. backup_originals() creates the store, copies in the fresh snapshot AND prunes to the newest 5
#      in one call. Migrating after it (e.g. in install_backend()'s migration block) would deliver
#      legacy snapshots after the prune, leaving up to 10 files until the NEXT OTA. Running first
#      lets the prune cover the merged set once.
#   2. backup_originals() is gated on DO_FRONTEND, so a `--backend-only` run would never migrate,
#      leaving snapshots in the swept directory on the devices an operator was repairing. So the
#      call site is unconditional and this function creates the destination itself.
#      Accepted consequence: on `--backend-only` this runs but the prune-to-5 does not, so a legacy
#      store with more than 5 snapshots stays above the cap until the next ordinary run. Those files
#      were already unpruned in the old location, so it is not a regression, and the security fix
#      is not worth gating on it.
#
# Idempotent, and never aborts the installer: the call site is bare in main() under `set -e` with
# services stopped, so every failure path warns and returns 0. Each original is unlinked only after
# its own copy succeeded, so a partial failure leaves the rest where they were.
migrate_backup_location() {
    local src="/etc/qmanager/backups"
    local dst="$BACKUP_DIR"
    local migrated=0
    local skipped=0
    local failed=0
    local f base

    # Gate on the OLD path only, never the destination, which exists on nearly every run. Once the
    # old path is gone this is a permanent no-op, as expected.
    # The literal is spelled out again instead of reusing $src so the regression harness can anchor
    # this gate by text: a destination-existence check here is the defect it pins.
    [ -d "/etc/qmanager/backups" ] || return 0

    # Refuse to migrate onto ourselves: if $BACKUP_DIR were ever set back to the old path, the loop
    # would copy each file onto itself and then unlink it, deleting the store.
    if [ "$src" = "$dst" ]; then
        echo "  WARNING: \$BACKUP_DIR is still $src — skipping relocation" >&2
        return 0
    fi

    echo "  Relocating $src -> $dst (security: out of the www-data-owned dir) ..."

    # Create the destination ourselves (ORDERING note 2 above), with the same flags as
    # backup_originals() so a --backend-only run gets the same mode.
    if [ ! -d "$dst" ]; then
        install -d -o root -g root -m 0700 "$dst" 2>/dev/null || {
            echo "  WARNING: could not create $dst — leaving $src in place" >&2
            return 0
        }
    fi

    for f in "$src"/*; do
        # Literal glob when the directory is empty: nothing matched.
        [ -e "$f" ] || continue
        [ -f "$f" ] || continue
        # Parameter expansion, NOT $(basename "$f"): a command substitution is the one construct here
        # whose non-zero exit is unguarded, so under `set -e` a basename failure would abort the
        # installer mid-loop. `${f##*/}` cannot fail and forks nothing.
        base=${f##*/}

        # Collision: keep what is already at the destination, discard ours. Nothing writes to the old
        # path any more (backup_originals targets $BACKUP_DIR), so the source is frozen, and a same-name
        # collision means an earlier run already copied this file and its trailing `rm -f` did not take
        # effect. Source and destination are then byte-identical, so discarding costs nothing. It is
        # also the safe direction: this runs BEFORE backup_originals takes today's snapshot, so the
        # destination is at least as current.
        if [ -e "$dst/$base" ]; then
            echo "  WARNING: $dst/$base already exists — keeping it, discarding the copy at $src" >&2
            rm -f "$f" 2>/dev/null || true
            skipped=$((skipped + 1))
            continue
        fi

        # Copy, verify, then unlink, one file at a time. `cp -p` keeps the 0600 the snapshots carry;
        # the chown is a backstop for a source that drifted to www-data (the normal state on fielded
        # devices, which is the whole bug).
        if cp -p "$f" "$dst/$base" 2>/dev/null; then
            chown root:root "$dst/$base" 2>/dev/null || true
            rm -f "$f" 2>/dev/null || true
            migrated=$((migrated + 1))
        else
            rm -f "$dst/$base" 2>/dev/null || true
            failed=$((failed + 1))
        fi
    done

    if [ "$failed" -gt 0 ]; then
        echo "  WARNING: $failed snapshot(s) could not be copied — left in $src" >&2
    fi

    # Best-effort: fails harmlessly if anything is left behind, which is when we want the old dir kept.
    rmdir "$src" 2>/dev/null || true

    if [ -d "$src" ]; then
        echo "  Relocated $migrated snapshot(s) to $dst; $src kept (not empty)"
    else
        echo "  Relocated $migrated snapshot(s) to $dst (root:root 0700), removed $src"
    fi
    # A full `if`, not `[ cond ] && echo`: under `set -e` an AND-list that ends false evaluates to 1
    # and errexit applies to the list, so that idiom mid-function would abort the installer on the
    # ordinary path where nothing was skipped.
    if [ "$skipped" -gt 0 ]; then
        echo "  Discarded $skipped stale duplicate(s)"
    fi

    return 0
}


# Relocates alert secrets out of the www-data-owned config dir, for the same reasons as
# migrate_environment_location() above.
#
# /etc/qmanager/discord_bot.json shipped 0644 with a LIVE Discord bot token as a plain string, and
# /etc/qmanager/email_alerts.json did the same with the operator's Gmail app password, which
# /etc/qmanager/msmtprc held a second time. Two problems:
#   1. World-readable: every local account (web console shell, Entware daemons, anything that gets
#      a shell through a CGI bug) could read a bot token and an app password that is full IMAP/SMTP
#      access to a Google account.
#   2. www-data-writable: www-data OWNS /etc/qmanager, so no per-file pin inside it means anything,
#      and qmanager_setup re-chowns it on every boot.
#
# Neither is fixable in place (see migrate_environment_location()), so the secrets move to
# /etc/qmanager-secrets (0700 root:root, a SIBLING of /etc/qmanager under root-owned /etc), and
# www-data writes values only through the qmanager_secret_set sudoers grant.
#
# THE del() IS THE WHOLE FIX. /etc/qmanager is additive-only: nothing prunes stale keys there.
# Copying the secret and leaving the key would leave plaintext world-readable forever, so the JSON
# is rewritten with `del(.bot_token)` / `del(.app_password)` and a non-secret boolean marker
# (`token_set` / `app_password_set`) in its place, so the CGI's GET can tell the UI whether a
# secret exists without handling the value.
#
# ORDERING: runs LAST in install_backend's migration block, after migrate_environment_location()
# and the sidecar migrations, keeping the "one-time conversions first, relocations after" shape.
# Nothing else reads these keys during install. It needs $SECRETS_DIR, which install_backend
# creates much earlier.
#
# Idempotent, and a permanent no-op after the first success (the key is gone from the JSON, and
# msmtprc is at the new path). Never aborts the installer: called bare under `set -e` with services
# stopped, so every failure path warns and returns 0, and every command substitution carries a
# `|| var=default`.
migrate_alert_secrets() {
    if [ ! -d "$SECRETS_DIR" ]; then
        echo "  WARNING: $SECRETS_DIR missing — skipping alert secret relocation" >&2
        return 0
    fi

    _migrate_one_secret "$CONF_DIR/discord_bot.json"  bot_token     token_set        discord_bot_token
    _migrate_one_secret "$CONF_DIR/email_alerts.json" app_password  app_password_set email_app_password
    _migrate_msmtprc
}

# _migrate_one_secret <config.json> <secret_key> <marker_key> <secret_filename>
#
# Extract $secret_key from the JSON into $SECRETS_DIR/$secret_filename, then rewrite the JSON
# without it and with $marker_key set to a boolean. With no secret to move, still ensure
# $marker_key exists, so the CGI's GET gets a defined value instead of `null` (which the UI would
# render as neither configured nor not).
_migrate_one_secret() {
    local cfg="$1" key="$2" marker="$3" fname="$4"
    local dst="$SECRETS_DIR/$fname"
    local val tmp

    [ -f "$cfg" ] || return 0

    # Guarded: corrupt JSON makes jq exit non-zero, and a bare command substitution under `set -e`
    # would abort the OTA.
    val=$(jq -r --arg k "$key" '.[$k] // ""' "$cfg" 2>/dev/null) || val=""

    if [ -n "$val" ] && [ "$val" != "null" ]; then
        # Guard the pathological case BEFORE touching anything: `mv file dir` does not fail, it moves
        # the file INSIDE the directory, so falling through would leave the secret where nothing reads
        # it after we deleted the key from the JSON, destroying the only copy.
        if [ -d "$dst" ]; then
            echo "  WARNING: $dst is a directory — skipping $key relocation" >&2
            return 0
        fi

        # Temp file in the DESTINATION dir. /etc, /etc/qmanager and /etc/qmanager-secrets are all the
        # same UBIFS volume (/dev/ubi2_0), so `mv` is an atomic rename(2). A bare `mktemp` lands in
        # tmpfs /tmp, where mv degrades to copy+unlink and a power cut can tear the file.
        tmp=$(mktemp "$SECRETS_DIR/.secret.XXXXXX" 2>/dev/null) || {
            echo "  WARNING: failed to create temp file in $SECRETS_DIR — skipping $key" >&2
            return 0
        }

        # printf '%s' (no trailing newline): the contract is a raw value, and a stray \n would be sent
        # verbatim in the Discord Authorization header or as part of the SMTP password.
        if printf '%s' "$val" > "$tmp" 2>/dev/null; then
            # Mode AND owner BEFORE the rename: mv carries both across. Both are `|| true`, since a bare
            # failure would abort the OTA. BusyBox mktemp already creates 0600 and we run as root, so the
            # degraded state is still correct.
            chmod 600 "$tmp" 2>/dev/null || true
            chown root:root "$tmp" 2>/dev/null || true
            if mv "$tmp" "$dst" 2>/dev/null; then
                # Only now is it safe to drop the key: the secret is durably at its new home. Rewriting
                # the JSON first and failing the move would lose the token.
                _strip_secret_key "$cfg" "$key" "$marker" true
            else
                rm -f "$tmp" 2>/dev/null || true
                echo "  WARNING: failed to install $dst — leaving $key in $cfg" >&2
            fi
        else
            rm -f "$tmp" 2>/dev/null || true
            echo "  WARNING: failed to write $dst — leaving $key in $cfg" >&2
        fi
        return 0
    fi

    # No secret in the config: the key is present but empty (drop it; an empty string is still a key
    # the new readers must not see) or never there. Either way the marker must end up defined, with
    # a value that depends on whether a secret file already exists at the new path, so a device
    # migrated on an earlier OTA is not reset to false and prompted to re-enter a configured secret.
    local have=false
    [ -s "$dst" ] && have=true

    local marker_now
    marker_now=$(jq -r --arg m "$marker" '.[$m] // "absent"' "$cfg" 2>/dev/null) || marker_now="absent"

    local key_present
    key_present=$(jq -r --arg k "$key" 'has($k)' "$cfg" 2>/dev/null) || key_present="false"

    if [ "$marker_now" = "absent" ] || [ "$key_present" = "true" ]; then
        _strip_secret_key "$cfg" "$key" "$marker" "$have"
    fi
    return 0
}

# _strip_secret_key <config.json> <secret_key> <marker_key> <true|false>
#
# Atomically rewrite the JSON with the secret key DELETED and the marker set. Ownership and mode are
# re-applied from the ORIGINAL file, not pinned: it stays www-data-owned 0644 (no secret left) and
# the CGI must keep writing it.
_strip_secret_key() {
    local cfg="$1" key="$2" marker="$3" val="$4"
    local tmp

    # SECURITY: mktemp, never a predictable "${cfg}.something.$$" name. $cfg lives in $CONF_DIR, which
    # www-data OWNS, and a shell `>` redirect FOLLOWS SYMLINKS, so a predictable temp name lets a
    # compromised www-data pre-plant a symlink to any root-owned file (/etc/sudoers.d/qmanager, a
    # systemd unit, /etc/shadow) and have root's jq overwrite it: an arbitrary-root-write on every OTA.
    # mktemp uses O_EXCL, so it FAILS on a pre-planted path. This is why every migration here uses
    # mktemp in the destination dir; the later `mv` is safe because rename(2) does not follow symlinks.
    tmp=$(mktemp "${CONF_DIR}/.qmsecret.XXXXXX" 2>/dev/null) || {
        echo "  WARNING: could not create temp file for $cfg — $key NOT removed" >&2
        return 0
    }

    if ! jq --arg k "$key" --arg m "$marker" --argjson v "$val" \
            'del(.[$k]) | .[$m] = $v' "$cfg" > "$tmp" 2>/dev/null; then
        rm -f "$tmp" 2>/dev/null || true
        echo "  WARNING: could not rewrite $cfg (invalid JSON?) — $key NOT removed" >&2
        return 0
    fi

    # Refuse to install an empty result: a jq that wrote nothing but exited 0 (disk full mid-write)
    # would truncate the config.
    if [ ! -s "$tmp" ]; then
        rm -f "$tmp" 2>/dev/null || true
        echo "  WARNING: rewrite of $cfg produced an empty file — leaving original" >&2
        return 0
    fi

    chmod 644 "$tmp" 2>/dev/null || true
    chown www-data:www-data "$tmp" 2>/dev/null || true
    if mv "$tmp" "$cfg" 2>/dev/null; then
        echo "  Removed $key from $cfg (now $marker=$val)"
    else
        rm -f "$tmp" 2>/dev/null || true
        echo "  WARNING: failed to replace $cfg — $key NOT removed" >&2
    fi
    return 0
}

# Relocates the msmtp config, which holds the SMTP password in cleartext by construction (msmtp
# has no other non-interactive way to take it).
_migrate_msmtprc() {
    local src="$CONF_DIR/msmtprc"
    local dst="$SECRETS_DIR/msmtprc"
    local tmp

    [ -f "$src" ] || return 0

    # Same `mv file dir` trap as above: bail rather than scatter the file.
    if [ -d "$dst" ]; then
        echo "  WARNING: $dst is a directory — leaving $src in place" >&2
        return 0
    fi

    if [ -f "$dst" ]; then
        # Already relocated on an earlier run. Drop the stale original so the cleartext password stops
        # sitting in a world-readable, www-data-owned dir and no downgraded reader picks up the
        # abandoned copy.
        rm -f "$src" 2>/dev/null || true
        return 0
    fi

    tmp=$(mktemp "$SECRETS_DIR/.msmtprc.XXXXXX" 2>/dev/null) || {
        echo "  WARNING: failed to create temp file in $SECRETS_DIR — leaving $src in place" >&2
        return 0
    }

    if cat "$src" > "$tmp" 2>/dev/null; then
        chmod 600 "$tmp" 2>/dev/null || true
        chown root:root "$tmp" 2>/dev/null || true
        # Remove the original ONLY after the destination is confirmed in place: msmtp refuses to run
        # with no config, so losing it would silently break every email alert.
        if mv "$tmp" "$dst" 2>/dev/null; then
            rm -f "$src" 2>/dev/null || true
            echo "  Relocated msmtprc to $dst (root:root 0600)"
        else
            rm -f "$tmp" 2>/dev/null || true
            echo "  WARNING: failed to install $dst — leaving $src in place" >&2
        fi
    else
        rm -f "$tmp" 2>/dev/null || true
        echo "  WARNING: failed to copy $src — leaving original in place" >&2
    fi
    return 0
}


# Removes scripts, units, and libraries that no longer exist in the source tree.
# Prevents stale handlers from running after features are removed.
cleanup_legacy_scripts() {
    step "Cleaning up legacy scripts"

    local removed=0

    # qcmd_test was the atcli smoke test; retired with the qcmd cut-over.
    if [ -f "$BIN_DIR/qcmd_test" ]; then
        rm -f "$BIN_DIR/qcmd_test" || warn "Could not remove $BIN_DIR/qcmd_test"
        removed=$(( removed + 1 ))
    fi

    # /usr/bin/qmanager_*: remove if not in source (scripts/usr/bin/) AND not bundled in dependencies/
    for installed in "$BIN_DIR"/qmanager_*; do
        [ -f "$installed" ] || continue
        fname=$(basename "$installed")
        if [ ! -f "$SRC_SCRIPTS/usr/bin/$fname" ] && [ ! -f "$SRC_DEPS/$fname" ]; then
            rm -f "$installed"
            rm -f "$WANTS_DIR/${fname}.service"
            _log_raw "Removed legacy: $fname"
            info "Removed legacy: $fname"
            removed=$(( removed + 1 ))
        fi
    done

    # /lib/systemd/system/qmanager-*.service: remove if not in source
    for installed in "$SYSTEMD_DIR"/qmanager-*.service; do
        [ -f "$installed" ] || continue
        fname=$(basename "$installed")
        if [ ! -f "$SRC_SCRIPTS/etc/systemd/system/$fname" ]; then
            rm -f "$installed"
            rm -f "$WANTS_DIR/$fname"
            _log_raw "Removed legacy: $fname"
            info "Removed legacy: $fname"
            removed=$(( removed + 1 ))
        fi
    done

    # /usr/lib/qmanager/*.sh: remove if not in source
    for installed in "$LIB_DIR"/*.sh; do
        [ -f "$installed" ] || continue
        fname=$(basename "$installed")
        if [ ! -f "$SRC_SCRIPTS/usr/lib/qmanager/$fname" ]; then
            rm -f "$installed"
            _log_raw "Removed legacy: $fname"
            info "Removed legacy: $fname"
            removed=$(( removed + 1 ))
        fi
    done

    if [ "$removed" -eq 0 ]; then
        info "No legacy scripts to remove"
    else
        info "Removed $removed legacy file(s)"
    fi
}


# scrub_vendor_smd11_rules: remove third-party smd11 entries from vendor udev files. rgmii-toolkit
# and community fixes edit Quectel's /etc/udev/rules.d/data_udev_rules.rules and
# /etc/udev/scripts/data_udev_script.sh to chown /dev/smd11 to www-data:www-data. Vanilla Quectel
# firmware does not claim smd11 (confirmed on RM520N-GL: the vendor rules list only smd7..smd10), so
# any smd11 entry is from a third-party install and races our rule. Removing them makes
# 99-qmanager-smd11.rules the sole writer of /dev/smd11 permissions. A one-time backup
# (.qmanager.bak) is kept per file.
scrub_vendor_smd11_rules() {
    local vendor_rules="/etc/udev/rules.d/data_udev_rules.rules"
    local vendor_script="/etc/udev/scripts/data_udev_script.sh"
    local scrubbed=0

    if [ -f "$vendor_rules" ] && grep -q 'KERNEL=="smd11"' "$vendor_rules" 2>/dev/null; then
        [ -f "$vendor_rules.qmanager.bak" ] || cp "$vendor_rules" "$vendor_rules.qmanager.bak"
        sed -i '/KERNEL=="smd11"/d' "$vendor_rules"
        info "Removed competing smd11 rule from $vendor_rules (backup: .qmanager.bak)"
        scrubbed=1
    fi

    if [ -f "$vendor_script" ] && grep -qE '^[[:space:]]*smd11\)' "$vendor_script" 2>/dev/null; then
        [ -f "$vendor_script.qmanager.bak" ] || cp "$vendor_script" "$vendor_script.qmanager.bak"
        # Delete the smd11) case in two passes:
        #   1. one-liner form: "    smd11) cmd ;;", matched as a whole line.
        #   2. multi-line form: "smd11)" alone, the body, then "    ;;" alone. The end anchor needs a
        #      line whose ENTIRE non-whitespace content is ";;", so a nested "case ... ;;" cannot
        #      close the range early and over-delete (defensive; known scripts do not nest).
        sed -i '/^[[:space:]]*smd11)[^)]*;;[[:space:]]*$/d' "$vendor_script"
        sed -i '/^[[:space:]]*smd11)[[:space:]]*$/,/^[[:space:]]*;;[[:space:]]*$/d' "$vendor_script"
        info "Removed competing smd11 case from $vendor_script (backup: .qmanager.bak)"
        scrubbed=1
    fi

    if [ "$scrubbed" -eq 1 ]; then
        sync
        command -v udevadm >/dev/null 2>&1 && udevadm control --reload-rules 2>/dev/null || true
    fi
    return 0
}

install_udev_rules() {
    step "Installing udev rules for /dev/smd11"

    local rule_src="$SRC_SCRIPTS/etc/udev/rules.d/99-qmanager-smd11.rules"
    local rule_dst="/etc/udev/rules.d/99-qmanager-smd11.rules"
    local helper_src="$SRC_SCRIPTS/etc/udev/scripts/qmanager_smd11_udev.sh"
    local helper_dst="/usr/lib/qmanager/qmanager_smd11_udev.sh"

    if [ ! -f "$rule_src" ] || [ ! -f "$helper_src" ]; then
        warn "udev rule sources missing — skipping (smd11 perms rely on qmanager-setup oneshot)"
        return 0
    fi

    # Remount rootfs rw: /usr/lib is on the read-only root (ubi0). Not /etc, a bind mount of ubi2_0
    # that is always rw. Left rw afterwards: remount rw once, never restore ro. See docs/BACKEND.md.
    mount -o remount,rw / 2>/dev/null || true

    mkdir -p /etc/udev/rules.d
    # 0755 explicitly (see the SECURITY note in install_backend()): root helpers source libs from
    # here, so this dir must never be world-writable whichever creation site runs first.
    install -d -o root -g root -m 0755 /usr/lib/qmanager

    # Strip any third-party smd11 entries from vendor files first, so our rule
    # is the only one firing on smd11 add events (no race for ownership).
    scrub_vendor_smd11_rules

    # helper lives outside install_backend's LIB_DIR glob to preserve 755
    install_file "$helper_src" "$helper_dst" 755 \
        || die "Failed to install udev helper"
    chown root:root "$helper_dst"
    info "Helper installed: $helper_dst"

    install_file "$rule_src" "$rule_dst" 644 \
        || die "Failed to install udev rule"
    chown root:root "$rule_dst"
    info "Rule installed: $rule_dst"

    sync

    # Reload rules and trigger an add event on smd11 so the rule fires now
    # (rather than waiting for the next reboot or modem reset).
    if command -v udevadm >/dev/null 2>&1; then
        if udevadm control --reload-rules 2>/dev/null; then
            if [ -c /dev/smd11 ]; then
                udevadm trigger --action=add /dev/smd11 2>/dev/null || true
                udevadm settle --timeout=5 2>/dev/null || true
                local mode owner
                mode=$(stat -c '%a' /dev/smd11 2>/dev/null)
                owner=$(stat -c '%U:%G' /dev/smd11 2>/dev/null)
                if [ "$mode" = "660" ] && [ "$owner" = "root:dialout" ]; then
                    info "Rule applied: /dev/smd11 = $owner $mode"
                else
                    warn "Rule did not apply cleanly: /dev/smd11 = $owner $mode (expected root:dialout 660)"
                fi
            else
                info "/dev/smd11 not present yet — rule will fire when modem creates it"
            fi
        else
            warn "udevadm reload failed — rule will activate at next reboot"
        fi
    else
        warn "udevadm not found — rule will activate at next reboot"
    fi
}


# jq's `// false` can't tell "explicitly off" from "unreadable": map by hand
# so a failed read leaves the existing symlink alone instead of disabling it.
_apply_gated_symlink() {
    local _file="$1" _key="$2" _unit="$3" _label="$4"
    local _link="$WANTS_DIR/${_unit}.service"
    local _raw

    if [ ! -f "$_file" ]; then
        [ -L "$_link" ] && warn "$_file missing — leaving $_label symlink untouched"
        return 0
    fi

    # The assignment must live INSIDE the if-condition: a bare `_raw=$(jq ...)` is not exempt from
    # `set -e`, and a jq parse failure would abort the installer.
    if ! _raw=$(jq -r "${_key} | if . == null then \"unset\" else . end" "$_file" 2>/dev/null) || [ -z "$_raw" ]; then
        [ -L "$_link" ] && warn "Could not parse $_file — leaving $_label symlink untouched"
        return 0
    fi

    case "$_raw" in
        true|1)
            ln -sf "$SYSTEMD_DIR/${_unit}.service" "$_link"
            info "$_label enabled"
            ;;
        false|0)
            rm -f "$_link"
            info "$_label disabled"
            ;;
        *)
            # "unset" (key absent) lands here too: an absent key is not the same claim as an explicit false.
            [ -L "$_link" ] && warn "$_file has no definite setting for $_key — leaving $_label symlink untouched"
            ;;
    esac

    # This function must never return non-zero: its call sites are bare
    # statements under `set -e`, and a failed cosmetic [ -L ]/warn above must
    # not abort the installer.
    return 0
}


enable_services() {
    step "Enabling systemd services"

    # Ensure rootfs is writable for symlink creation
    mount -o remount,rw / 2>/dev/null || true

    # SimpleAdmin's pattern: symlink each service directly into multi-user.target.wants. RM520N-GL's
    # minimal systemd handles direct wants reliably, so there is no intermediate target.
    mkdir -p "$WANTS_DIR"

    # Remove old target-based setup from previous installs
    rm -f "$WANTS_DIR/qmanager.target"
    rm -rf /etc/systemd/system/qmanager.target.wants

    # Ensure lighttpd is enabled for boot
    if [ -f "$SYSTEMD_DIR/lighttpd.service" ]; then
        ln -sf "$SYSTEMD_DIR/lighttpd.service" "$WANTS_DIR/lighttpd.service"
        info "Enabled lighttpd"
    fi

    # Enable opt.mount. It has WantedBy=multi-user.target but was never symlinked into wants/, so
    # /opt was mounted by start-opt-mount.service's `systemctl start opt.mount`, a oneshot that
    # self-deadlocks on systemd's job queue for ~3.7s before /opt appears; that ate the margin behind
    # the lighttpd boot race (see neutralize_entware_lighttpd). The [ -f ] guard is required:
    # opt.mount is written only in the bootstrap branch, so a device that had Entware first has no
    # such file and the symlink would dangle. Keep start-opt-mount.service as a fallback.
    if [ -f "$SYSTEMD_DIR/opt.mount" ]; then
        ln -sf "$SYSTEMD_DIR/opt.mount" "$WANTS_DIR/opt.mount"
        info "Enabled opt.mount"
    fi

    # UCI_GATED_SERVICES are config-driven (see _apply_gated_symlink below),
    # not symlink-state-gated: nothing to capture before this run.

    # Scan all installed qmanager units and enable/skip based on gating
    for unit in "$SYSTEMD_DIR"/qmanager-*.service; do
        [ -f "$unit" ] || continue
        svc=$(basename "$unit" .service)

        # qmanager-auto-update.service has no [Install] section; only qmanager-auto-update.timer
        # starts it. Symlinking it would run it at every boot as well as on the timer schedule.
        [ "$svc" = "qmanager-auto-update" ] && continue

        # qmanager-scenario-schedule.service is the same shape. Its .timer is never shipped by the
        # installer: the qmanager_scenario_schedule_arm root helper generates and arms it at runtime
        # when a profile with an enabled schedule becomes active. So only skip the .service's boot
        # symlink.
        [ "$svc" = "qmanager-scenario-schedule" ] && continue

        # The broker is boot-linked only where qcmd is its client (RM520N, RG501Q).
        if [ "$svc" = "qmanager-atd" ] && ! _atd_on; then
            continue
        fi

        # qmanager-scheduled-reboot.service, qmanager-tower-schedule-apply.service and
        # qmanager-tower-schedule-clear.service are the same shape: no [Install] section, started only
        # by their runtime-armed .timer counterparts (see the re-arm step after this loop). Only skip
        # their boot symlinks.
        [ "$svc" = "qmanager-scheduled-reboot" ] && continue
        [ "$svc" = "qmanager-tower-schedule-apply" ] && continue
        [ "$svc" = "qmanager-tower-schedule-clear" ] && continue

        # Check if this service is in the gated list
        local is_gated=0
        for g in $UCI_GATED_SERVICES; do
            if [ "$svc" = "$g" ]; then
                is_gated=1
                break
            fi
        done

        if [ "$is_gated" = "1" ]; then
            # Owned entirely by _apply_gated_symlink below: this loop must
            # not touch its symlink either way.
            continue
        fi

        ln -sf "$unit" "$WANTS_DIR/${svc}.service"
        info "Enabled $svc"
    done

    # Auto-update timer (config-gated, NOT symlink-state-gated). Timers enable via
    # timers.target.wants, not multi-user.target.wants, so this cannot share the .service loop above.
    # It also cannot "restore whatever symlink state existed before this run": a user who already
    # opted in via System Settings > Software Update has update.auto_update_enabled=1 in config but
    # no timer symlink yet. Gating on symlink presence would ignore that opt-in; gating on the config
    # key the UI writes does not.
    mkdir -p "$TIMERS_WANTS_DIR"
    command -v qm_config_get >/dev/null 2>&1 || . "$LIB_DIR/config.sh"

    if [ -f "$SYSTEMD_DIR/qmanager-auto-update.timer" ]; then
        _auto_update_enabled=$(qm_config_get update auto_update_enabled 0 2>/dev/null) || _auto_update_enabled=0
        if [ "$_auto_update_enabled" = "1" ]; then
            ln -sf "$SYSTEMD_DIR/qmanager-auto-update.timer" "$TIMERS_WANTS_DIR/qmanager-auto-update.timer"
            info "Auto-update timer enabled (update.auto_update_enabled=1)"
        else
            # rm -f, not just skip, so a later opt-OUT is honored on re-run/OTA
            rm -f "$TIMERS_WANTS_DIR/qmanager-auto-update.timer"
            info "Auto-update timer not enabled (opt in via System Settings → Software Update)"
        fi
    fi

    # Traffic Engine ensure timer (always armed; the payload self-gates). qmanager-dpi-ensure.timer
    # re-asserts the REDIRECT rule every 60s (QCMAP flushes iptables on re-dial). There is no config
    # to gate on: the oneshot payload (qmanager_dpi_run --ensure) exits 0 doing nothing when the
    # engine is disabled, so the timer is armed unconditionally (additive ln -sf only).
    if [ -f "$SYSTEMD_DIR/qmanager-dpi-ensure.timer" ]; then
        ln -sf "$SYSTEMD_DIR/qmanager-dpi-ensure.timer" "$TIMERS_WANTS_DIR/qmanager-dpi-ensure.timer"
        info "Traffic Engine ensure timer enabled"
    fi

    # Scheduled Reboot / Tower Lock schedule timers (config-driven re-arm). Unlike
    # qmanager-scenario-schedule (armed only when a profile activates it), these are config-driven
    # like auto-update above, and re-armed HERE unconditionally so the generated .timer and its
    # timers.target.wants symlink survive an OTA. /etc/qmanager persists across OTA but /lib does not,
    # so any install run (fresh or OTA: both reach this function, since OTA never passes
    # --backend-only or --no-enable) regenerates both timers from the saved config, and a device that
    # had one armed before the update has it armed after. The arm helpers are called DIRECTLY, not via
    # sudo -n, because the installer already runs as root (as scenario_mgr.sh's
    # scenario_install_schedule does in its "already root" branch).
    if [ -x "$BIN_DIR/qmanager_scheduled_reboot_arm" ]; then
        _sched_enabled=$(qm_config_get settings sched_reboot_enabled 0 2>/dev/null) || _sched_enabled=0
        if [ "$_sched_enabled" = "1" ]; then
            _sched_time=$(qm_config_get settings sched_reboot_time "04:00" 2>/dev/null) || _sched_time="04:00"
            _sched_days=$(qm_config_get settings sched_reboot_days "0,1,2,3,4,5,6" 2>/dev/null) || _sched_days="0,1,2,3,4,5,6"
            "$BIN_DIR/qmanager_scheduled_reboot_arm" install "$_sched_time" "$_sched_days" >/dev/null 2>&1 \
                && info "Scheduled reboot timer re-armed (${_sched_time}, days=${_sched_days})" \
                || warn "Scheduled reboot timer re-arm failed (non-fatal)"
        else
            "$BIN_DIR/qmanager_scheduled_reboot_arm" teardown >/dev/null 2>&1 || true
        fi
    fi

    if [ -x "$BIN_DIR/qmanager_tower_schedule_arm" ] && [ -f /etc/qmanager/tower_lock.json ]; then
        _tower_enabled=$(jq -r '.schedule.enabled // false' /etc/qmanager/tower_lock.json 2>/dev/null) || _tower_enabled=false
        if [ "$_tower_enabled" = "true" ]; then
            _tower_start=$(jq -r '.schedule.start_time // "08:00"' /etc/qmanager/tower_lock.json 2>/dev/null) || _tower_start="08:00"
            _tower_end=$(jq -r '.schedule.end_time // "22:00"' /etc/qmanager/tower_lock.json 2>/dev/null) || _tower_end="22:00"
            _tower_days=$(jq -r '.schedule.days // [1,2,3,4,5] | join(",")' /etc/qmanager/tower_lock.json 2>/dev/null) || _tower_days="1,2,3,4,5"
            "$BIN_DIR/qmanager_tower_schedule_arm" install "$_tower_start" "$_tower_end" "$_tower_days" >/dev/null 2>&1 \
                && info "Tower lock schedule timers re-armed (apply ${_tower_start}, clear ${_tower_end}, days=${_tower_days})" \
                || warn "Tower lock schedule timer re-arm failed (non-fatal)"
        else
            "$BIN_DIR/qmanager_tower_schedule_arm" teardown >/dev/null 2>&1 || true
        fi
    fi

    # Discord / Watchcat / Tower Failover / SMS Forward (config-gated). All four
    # UCI_GATED_SERVICES go through _apply_gated_symlink, which enables AND disables; see its
    # doc-comment for why a failed config read must never be read as "disabled".
    if [ -x "$BIN_DIR/qmanager_discord" ]; then
        _apply_gated_symlink /etc/qmanager/discord_bot.json '.enabled' qmanager-discord "Discord bot service"
    fi

    # watchcat: /etc/qmanager/qmanager.conf is JSON despite the .conf name.
    if [ -x "$BIN_DIR/qmanager_watchcat" ]; then
        _apply_gated_symlink /etc/qmanager/qmanager.conf '.watchcat.enabled' qmanager-watchcat "Watchdog service"
    fi

    if [ -x "$BIN_DIR/qmanager_tower_failover" ]; then
        _apply_gated_symlink /etc/qmanager/tower_lock.json '.failover.enabled' qmanager-tower-failover "Tower failover service"
    fi

    # sms_forwarding.json is created lazily by cellular/sms_forwarding.sh on first save, so a
    # never-configured device has no file yet, which _apply_gated_symlink treats as "leave alone".
    if [ -x "$BIN_DIR/qmanager_sms_forward" ]; then
        _apply_gated_symlink /etc/qmanager/sms_forwarding.json '.enabled' qmanager-sms-forward "SMS forwarding service"
    fi

    sync
    systemctl daemon-reload 2>/dev/null || warn "daemon-reload failed (transient?) — continuing"
}


start_services() {
    step "Starting QManager services"

    # AT device permissions: www-data (dialout group) needs read/write on /dev/smd11
    if [ -e /dev/smd11 ]; then
        chown root:dialout /dev/smd11
        chmod 660 /dev/smd11
        info "Set /dev/smd11 permissions for dialout group"
    fi

    # Firewall before lighttpd. reload-or-restart, not start: the unit is kept
    # running across OTA, so `start` would be a no-op and skip the new rules.
    systemctl reload-or-restart qmanager-firewall 2>/dev/null || true
    systemctl start qmanager-firewall-watch 2>/dev/null || warn "Could not start qmanager-firewall-watch"

    # qmanager_update reboots after us, so defer; the cgroup arm covers an older updater running
    # inside lighttpd. The conf is tested after the services start (end of this function).
    local lighttpd_deferred=0
    if [ "${QM_DEFER_LIGHTTPD_RESTART:-}" = "1" ] \
       || grep -q 'lighttpd\.service' /proc/self/cgroup 2>/dev/null; then
        lighttpd_deferred=1
        info "lighttpd restart deferred to the reboot"
    elif systemctl restart lighttpd 2>/dev/null; then
        info "lighttpd restarted with QManager config"
    else
        warn "Could not restart lighttpd"
    fi

    # Run the setup oneshot (creates lock files, session dirs, permissions). `restart`, not `start`,
    # as defence in depth. qmanager-setup.service is Type=oneshot with RemainAfterExit=yes, so systemd
    # holds it `active` after ExecStart exits (that latch keeps Before=qmanager-poller.service
    # satisfiable), and `systemctl start` on an already-active unit is a no-op that does not re-run
    # ExecStart.
    # Today that does not bite: stop_services() batches a stop over every qmanager-*.service except
    # watchcat, which releases this unit's latch. But then the correctness of qmanager_setup's /tmp
    # ownership seed rests on an exclusion list in a different function. `restart` is identical to
    # `start` on an inactive or unloaded unit, and still re-runs ExecStart if that stop is ever
    # narrowed, reordered or fails. The failure mode is invisible (files keep last boot's ownership;
    # cross-UID writes fail silently), so this is cheap insurance.
    # Safe mid-install: qmanager_setup is idempotent, and chown/chmod mutate the inode in place, so a
    # flock on /run/qmanager_at/at.lock (tied to the open file description, not the mode bits) and any
    # open fd survive.
    systemctl restart qmanager-setup 2>/dev/null || true

    # Broker after setup (it needs the lock file), before the poller. StartLimitBurst
    # counts start attempts, so repeated installs reset it first.
    local atd_on=0
    if [ -f "$SYSTEMD_DIR/qmanager-atd.service" ] && [ -x "$BIN_DIR/qmanager_atd" ] && _atd_on; then
        atd_on=1
        systemctl reset-failed qmanager-atd 2>/dev/null || true
        systemctl start qmanager-atd 2>/dev/null || warn "Could not start qmanager-atd (qcmd runs in-process)"
    fi

    # Start always-on services with verification
    for svc in qmanager-cfun-fix qmanager-ping qmanager-sites qmanager-poller qmanager-ttl qmanager-mtu qmanager-imei-check; do
        systemctl start "$svc" 2>/dev/null || true
    done

    # Start Discord bot if binary present, config exists, and enabled flag is true
    if [ -x "$BIN_DIR/qmanager_discord" ] && [ -f /etc/qmanager/discord_bot.json ]; then
        # `|| _dc_enabled=false` is load-bearing: under `set -e` a corrupt discord_bot.json makes jq exit
        # non-zero and aborts the installer mid-OTA with services stopped. Matches the guarded read in
        # the enable block above.
        _dc_enabled=$(jq -r '.enabled // false' /etc/qmanager/discord_bot.json 2>/dev/null) || _dc_enabled=false
        if [ "$_dc_enabled" = "true" ]; then
            systemctl start qmanager-discord 2>/dev/null || warn "Could not start qmanager-discord"
            info "Discord bot started"
        fi
    fi
    sleep 2

    # Start the Traffic Engine ensure timer (armed; the payload self-gates on config). The engine
    # itself starts from its own config gate below, or on next boot via the unit glob in enable_services.
    systemctl start qmanager-dpi-ensure.timer 2>/dev/null || true

    # Start the Traffic Engine if enabled and the binary is provisioned, like the Discord bot guard.
    # A missing binary is non-fatal: the UI shows "stopped" until the user runs the on-demand install.
    if [ -x "$BIN_DIR/qmanager_dpi_run" ]; then
        command -v qm_config_get >/dev/null 2>&1 || . "$LIB_DIR/config.sh"
        # BOTH modes, not just video_optimizer: gating on that key alone meant a Full Bypass device's
        # engine never came back after an install or OTA.
        _dpi_enabled=$(qm_config_get video_optimizer enabled 0 2>/dev/null) || _dpi_enabled=0
        if [ "$_dpi_enabled" != "1" ]; then
            _dpi_enabled=$(qm_config_get full_bypass enabled 0 2>/dev/null) || _dpi_enabled=0
        fi
        if [ "$_dpi_enabled" = "1" ] && [ -x /usrdata/qmanager/bin/tpws ]; then
            systemctl start qmanager-dpi 2>/dev/null || warn "Could not start qmanager-dpi"
        fi
    fi

    # Download ttyd for web console (non-fatal: console is optional)
    if [ ! -x /usrdata/qmanager/console/ttyd ]; then
        info "Downloading ttyd for web console..."
        /usr/bin/qmanager_console_mgr install 2>/dev/null || warn "ttyd download failed — web console unavailable"
    elif [ -L "$SYSTEMD_DIR/multi-user.target.wants/qmanager-console.service" ]; then
        # stop_services stopped it; restart so an update's console gate applies now.
        # --no-block: After=lighttpd, whose restart hangs if an older updater runs in its cgroup.
        systemctl --no-block start qmanager-console 2>/dev/null || warn "Could not start qmanager-console"
    fi

    # Verify critical services
    local svc_errors=0
    local verify_svcs="qmanager-firewall qmanager-firewall-watch lighttpd qmanager-setup qmanager-ping qmanager-poller"
    if [ "$atd_on" = "1" ]; then
        verify_svcs="$verify_svcs qmanager-atd"
    fi
    for svc in $verify_svcs; do
        # Deferred restart: the old lighttpd is still serving this OTA's status page.
        [ "$svc" = "lighttpd" ] && [ "$lighttpd_deferred" = "1" ] && continue
        if systemctl is-active "$svc" >/dev/null 2>&1; then
            info "$svc is running"
        else
            warn "$svc is NOT running — check: journalctl -u $svc"
            svc_errors=$((svc_errors + 1))
        fi
    done

    # Verify AT device access through qcmd (the broker may hold /dev/smd11)
    if [ -x "$BIN_DIR/qcmd" ] && [ -e /dev/smd11 ]; then
        if qm_timeout 8 "$BIN_DIR/qcmd" "AT" >/dev/null 2>&1; then
            info "AT device responds (qcmd → /dev/smd11)"
        else
            warn "AT device not responding — modem may not be ready yet"
        fi
    fi

    if [ "$svc_errors" -gt 0 ]; then
        warn "$svc_errors service(s) failed to start"
    fi

    # Deferred restart: fail the install (no reboot) rather than reboot into a broken web server.
    if [ "$lighttpd_deferred" = "1" ]; then
        /opt/sbin/lighttpd -tt -f /usrdata/qmanager/lighttpd.conf >/dev/null 2>&1 \
            || die "lighttpd config test failed — not rebooting into a broken web server"
        info "lighttpd config test passed"
    fi
}


# Polls for a live qmanager_poller PID and its status cache (warn-only).
health_check() {
    local deadline=$(( $(date +%s) + 10 ))
    local ok=0
    while [ "$(date +%s)" -lt "$deadline" ]; do
        if pgrep -x qmanager_poller >/dev/null 2>&1 && \
           [ -f /tmp/qmanager_status.json ]; then
            ok=1
            break
        fi
        sleep 1
    done
    if [ "$ok" = "1" ]; then
        info "health_check: poller running and status cache present"
    else
        warn "health_check: poller not ready within 10s — check: journalctl -u qmanager-poller"
    fi
}


# Sends a test AT command through qcmd. Warn-only so a cold modem doesn't
# block a successful install from being reported.
at_stack_check() {
    local ok=0
    local i=1
    while [ "$i" -le 3 ]; do
        if command -v qcmd >/dev/null 2>&1; then
            local out
            out=$(qm_timeout 8 qcmd 'ATI' 2>/dev/null) || true
            if printf '%s' "$out" | grep -q '^OK'; then
                ok=1
                break
            fi
        fi
        i=$(( i + 1 ))
        sleep 2
    done
    if [ "$ok" = "1" ]; then
        info "at_stack_check: AT stack responding"
    else
        warn "at_stack_check: no OK from ATI after 3 attempts"
        warn "  Troubleshooting: check /dev/smd11 permissions (should be root:dialout 660)"
        warn "  and verify qcmd links to qmanager_atd: ls -l $BIN_DIR/qcmd"
    fi
}


# Removes sms_tool and atcli_smd11 (retired in T5.1 S6), each only once its
# replacement answers; a failed gate keeps the file. Rollback reinstalls both.
retire_legacy_at_binaries() {
    local f rc
    for f in sms_tool atcli_smd11; do
        [ -e "$BIN_DIR/$f" ] || continue
        rc=0
        # Each gate ends in `|| rc=$?` so a failure cannot trip set -e.
        case "$f" in
            sms_tool)    qm_timeout 8 "$BIN_DIR/qsms" status >/dev/null 2>&1 || rc=$? ;;
            atcli_smd11) { [ "$(readlink "$BIN_DIR/qcmd" 2>/dev/null)" = "qmanager_atd" ] \
                             && qm_timeout 8 "$BIN_DIR/qcmd" AT >/dev/null 2>&1; } || rc=$? ;;
        esac
        if [ "$rc" -ne 0 ]; then
            info "Kept $BIN_DIR/$f (its replacement did not answer)"
            continue
        fi
        mount -o remount,rw / 2>/dev/null || true
        if rm -f "$BIN_DIR/$f" && [ ! -e "$BIN_DIR/$f" ]; then
            info "Removed retired $BIN_DIR/$f"
        else
            warn "Could not remove retired $BIN_DIR/$f"
        fi
    done
    return 0
}


# The one place dropbear.service's content is spelled. setup_ssh_early (fresh install) and
# ensure_dropbear_unit_ordering (OTA) both emit through it, so the two paths cannot drift.
_dropbear_unit_body() {
    cat << 'DBUNITEOF'
[Unit]
Description=Dropbear SSH Server
After=network.target opt.mount
Before=rc.unslung.service
StartLimitIntervalSec=60
StartLimitBurst=40

[Service]
Type=simple
ExecStart=/opt/sbin/dropbear -F -E -p 22
Restart=on-failure
RestartSec=2s

[Install]
WantedBy=multi-user.target
DBUNITEOF
}

# The old body, verbatim. ensure_dropbear_unit_ordering only rewrites a unit byte-identical to this;
# anything else is someone's own file.
_dropbear_unit_body_legacy() {
    cat << 'DBOLDEOF'
[Unit]
Description=Dropbear SSH Server
After=network.target

[Service]
Type=simple
ExecStart=/opt/sbin/dropbear -F -E -p 22
Restart=on-failure

[Install]
WantedBy=multi-user.target
DBOLDEOF
}

# Atomic write: temp file on the same filesystem, then rename(2), which UBIFS makes atomic. A
# truncate-in-place `cat >` can leave a zero-length SSH unit on flash if power is lost mid-write.
_write_dropbear_unit() {
    local _dest="$SYSTEMD_DIR/dropbear.service"
    local _tmp="${_dest}.new"

    mount -o remount,rw / 2>/dev/null || true

    if ! _dropbear_unit_body > "$_tmp" 2>/dev/null; then
        rm -f "$_tmp" 2>/dev/null
        warn "Could not stage $_tmp — dropbear.service left unchanged"
        return 1
    fi
    # Mode is set on the temp file so the unit is never world-writable, even between rename and chmod.
    # `cat >` onto an existing file would preserve the old 0666 (F13's umask-0 heredoc mechanism).
    chmod 0644 "$_tmp" 2>/dev/null || true
    sync 2>/dev/null || true

    if ! mv -f "$_tmp" "$_dest" 2>/dev/null; then
        rm -f "$_tmp" 2>/dev/null
        warn "Could not install $_dest — dropbear.service left unchanged"
        return 1
    fi
    sync 2>/dev/null || true

    return 0
}


# dropbear.service shipped with `After=network.target` and nothing else, though ExecStart=/opt/sbin/dropbear
# lives on the /opt bind mount, so it raced the mount and was rescued only by Restart=on-failure. Two
# more hazards, measured on both devices: the stock 5-failures-in-10s start limit can latch SSH
# `failed` for good, and Entware's S51dropbear (still executable, unlike S80lighttpd, which F8
# disabled) races us for port 22 from rc.unslung with a guard keyed on a pidfile our unit never
# writes. Diagnosis and timings: docs/reference/platform-matrix.md, F10.
#
# Runs unconditionally from main() (like neutralize_entware_lighttpd and harden_entware_unit_modes)
# because setup_ssh_early returns early on every OTA, so nothing inside it reaches an installed device.
#
# Never creates a unit (only setup_ssh_early does, on fresh install) and never rewrites one it did not
# write itself. Must never die() or return non-zero: every failure path leaves today's working unit.
ensure_dropbear_unit_ordering() {
    local _dest="$SYSTEMD_DIR/dropbear.service"
    local _bak="${_dest}.qmbak"
    local _current

    [ -f "$_dest" ] || return 0

    # `|| true` is load-bearing: under `set -e` a bare assignment from a failed command substitution
    # would abort the whole install.
    _current=$(cat "$_dest" 2>/dev/null) || true

    if [ "$_current" = "$(_dropbear_unit_body)" ]; then
        info "dropbear.service ordering already current"
        return 0
    fi

    if [ "$_current" != "$(_dropbear_unit_body_legacy)" ]; then
        warn "dropbear.service is not QManager's — leaving it untouched"
        return 0
    fi

    # Written only when absent, so it always holds the true original even if a later OTA reruns this.
    if [ ! -f "$_bak" ]; then
        cp "$_dest" "$_bak" 2>/dev/null || true
        chmod 0644 "$_bak" 2>/dev/null || true
    fi

    _write_dropbear_unit || return 0
    systemctl daemon-reload 2>/dev/null || true

    # Semantic readback, not LoadState: an unknown lvalue (a directive in the wrong section) still
    # reads `loaded`, so LoadState cannot see the likeliest authoring error. Assert the properties
    # systemd parsed. dropbear is deliberately NOT restarted: the running daemon keeps this session
    # and the OTA alive, and the new unit governs from next boot.
    if _verify_dropbear_unit; then
        info "dropbear.service ordered after opt.mount, before rc.unslung"
        return 0
    fi

    warn "dropbear.service did not verify — restoring the previous unit"
    if [ -f "$_bak" ] && cp "$_bak" "$_dest" 2>/dev/null; then
        chmod 0644 "$_dest" 2>/dev/null || true
        sync 2>/dev/null || true
        systemctl daemon-reload 2>/dev/null || true
        warn "Restored the previous dropbear.service — SSH ordering unchanged"
    else
        warn "Could not restore $_bak — inspect $_dest before rebooting"
    fi

    return 0
}

# Reads back what systemd parsed. Every assertion must hold or the caller rolls
# back. `After`/`Before` are space-separated lists, hence the padded match.
_verify_dropbear_unit() {
    local _after _before _interval _burst _restart

    _after=" $(systemctl show dropbear -p After --value 2>/dev/null) "
    _before=" $(systemctl show dropbear -p Before --value 2>/dev/null) "
    _interval=$(systemctl show dropbear -p StartLimitIntervalUSec --value 2>/dev/null)
    _burst=$(systemctl show dropbear -p StartLimitBurst --value 2>/dev/null)
    _restart=$(systemctl show dropbear -p RestartUSec --value 2>/dev/null)

    case "$_after" in *" opt.mount "*) : ;; *) return 1 ;; esac
    case "$_before" in *" rc.unslung.service "*) : ;; *) return 1 ;; esac
    # systemd renders a duration in whatever unit it picks (244 says "1min", 239 has said "60s"), so
    # accept either spelling rather than rolling back a correct unit over formatting.
    case "$_interval" in 1min|60s) : ;; *) return 1 ;; esac
    [ "$_burst" = "40" ] || return 1
    [ "$_restart" = "2s" ] || return 1

    return 0
}


# install_dependencies (fresh install) and ensure_rc_unslung_unit_ordering (OTA) both emit through
# this, so the two paths cannot drift. Requires=opt.mount only when that unit file exists: a
# Requires= on a nonexistent unit makes rc.unslung fail to start.
_rc_unslung_unit_body() {
    printf '%s\n' '[Unit]' 'Description=Start Entware services'
    [ -f "$SYSTEMD_DIR/opt.mount" ] && printf '%s\n' 'Requires=opt.mount'
    printf '%s\n' \
        'After=opt.mount' \
        '' \
        '[Service]' \
        'Type=oneshot' \
        'ExecStartPre=/bin/sleep 5' \
        'ExecStart=/opt/etc/init.d/rc.unslung start' \
        'RemainAfterExit=yes' \
        '' \
        '[Install]' \
        'WantedBy=multi-user.target'
}

# The old body, verbatim. ensure_rc_unslung_unit_ordering only rewrites a unit byte-identical to
# this; anything else is someone's own file.
_rc_unslung_unit_body_legacy() {
    cat << 'RCOLDEOF'
[Unit]
Description=Start Entware services

[Service]
Type=oneshot
ExecStartPre=/bin/sleep 5
ExecStart=/opt/etc/init.d/rc.unslung start
RemainAfterExit=yes

[Install]
WantedBy=multi-user.target
RCOLDEOF
}

# Atomic write, same rationale as _write_dropbear_unit: temp file + rename(2), so a power loss
# mid-write never leaves a truncated unit on flash.
_write_rc_unslung_unit() {
    local _dest="$SYSTEMD_DIR/rc.unslung.service"
    local _tmp="${_dest}.new"

    mount -o remount,rw / 2>/dev/null || true

    if ! _rc_unslung_unit_body > "$_tmp" 2>/dev/null; then
        rm -f "$_tmp" 2>/dev/null
        warn "Could not stage $_tmp — rc.unslung.service left unchanged"
        return 1
    fi
    chmod 0644 "$_tmp" 2>/dev/null || true
    sync 2>/dev/null || true

    if ! mv -f "$_tmp" "$_dest" 2>/dev/null; then
        rm -f "$_tmp" 2>/dev/null
        warn "Could not install $_dest — rc.unslung.service left unchanged"
        return 1
    fi
    sync 2>/dev/null || true

    return 0
}

# Never creates a unit or rewrites one it did not write itself, and must never die() or return
# non-zero: every failure path leaves today's working unit in place.
ensure_rc_unslung_unit_ordering() {
    local _dest="$SYSTEMD_DIR/rc.unslung.service"
    local _bak="${_dest}.qmbak"
    local _current

    [ -f "$_dest" ] || return 0

    # `|| true` is load-bearing: under `set -e` a bare assignment from a failed command substitution
    # would abort the whole install.
    _current=$(cat "$_dest" 2>/dev/null) || true

    if [ "$_current" = "$(_rc_unslung_unit_body)" ]; then
        info "rc.unslung.service ordering already current"
        return 0
    fi

    if [ "$_current" != "$(_rc_unslung_unit_body_legacy)" ]; then
        warn "rc.unslung.service is not QManager's — leaving it untouched"
        return 0
    fi

    # Written only when absent, so it always holds the true original even if a later OTA reruns this.
    if [ ! -f "$_bak" ]; then
        cp "$_dest" "$_bak" 2>/dev/null || true
        chmod 0644 "$_bak" 2>/dev/null || true
    fi

    _write_rc_unslung_unit || return 0
    systemctl daemon-reload 2>/dev/null || true

    if _verify_rc_unslung_unit; then
        info "rc.unslung.service ordered after opt.mount"
        return 0
    fi

    warn "rc.unslung.service did not verify — restoring the previous unit"
    if [ -f "$_bak" ] && cp "$_bak" "$_dest" 2>/dev/null; then
        chmod 0644 "$_dest" 2>/dev/null || true
        sync 2>/dev/null || true
        systemctl daemon-reload 2>/dev/null || true
        warn "Restored the previous rc.unslung.service — ordering unchanged"
    else
        warn "Could not restore $_bak — inspect $_dest before rebooting"
    fi

    return 0
}

# Reads back what systemd parsed, as in _verify_dropbear_unit: an unknown lvalue still reads `loaded`,
# so LoadState cannot see a mis-authored directive. Requires/After are space-separated lists, hence
# the padded match.
_verify_rc_unslung_unit() {
    local _requires _after

    _requires=" $(systemctl show rc.unslung -p Requires --value 2>/dev/null) "
    _after=" $(systemctl show rc.unslung -p After --value 2>/dev/null) "

    # Requires= is only emitted when the opt.mount unit exists, so only assert it then.
    if [ -f "$SYSTEMD_DIR/opt.mount" ]; then
        case "$_requires" in *" opt.mount "*) : ;; *) return 1 ;; esac
    fi
    case "$_after" in *" opt.mount "*) : ;; *) return 1 ;; esac

    return 0
}

# Runs once, right after install_dependencies (so Entware/dropbear exist) and before the rest of the
# install. On a fresh install with no SSH, it installs dropbear, writes a systemd unit, starts it, and
# sets root's password to a random per-install value (shown once in the summary) so the user can SSH
# in at once. Web-UI onboarding, behind the one-time setup code, overwrites it later.
#
# Skips on OTA upgrades (VERSION file present) and when port 22 is already in use by another SSH server.

setup_ssh_early() {
    step "Bootstrap SSH (fresh install)"

    # 1. Fresh-install gate. /etc/qmanager/VERSION exists only after a prior successful install.
    #    VERSION.pending (written by preflight) is ignored on purpose: it marks the in-flight install.
    if [ -f "$CONF_DIR/VERSION" ]; then
        SSH_BOOTSTRAP_STATUS="skipped_ota"
        info "OTA upgrade detected — skipping SSH bootstrap"
        return 0
    fi

    # 2. Port-22 safety check. If anything is already listening, leave it alone.
    if command -v ss >/dev/null 2>&1; then
        if ss -ltn 2>/dev/null | awk '{print $4}' | grep -qE '(^|:)22$'; then
            SSH_BOOTSTRAP_STATUS="skipped_existing"
            info "SSH already running on port 22 — skipping bootstrap"
            return 0
        fi
    elif command -v netstat >/dev/null 2>&1; then
        if netstat -ltn 2>/dev/null | awk '{print $4}' | grep -qE '(^|:)22$'; then
            SSH_BOOTSTRAP_STATUS="skipped_existing"
            info "SSH already running on port 22 — skipping bootstrap"
            return 0
        fi
    fi
    if pidof dropbear >/dev/null 2>&1 || pidof sshd >/dev/null 2>&1; then
        SSH_BOOTSTRAP_STATUS="skipped_existing"
        info "SSH daemon already running — skipping bootstrap"
        return 0
    fi

    # 3. Ensure dropbear is installed. install_dependencies normally did this, so this is a fallback:
    #    try the bundled .ipk first, then Entware, in case that step failed on dropbear.
    if ! command -v dropbear >/dev/null 2>&1; then
        if [ -x "$OPKG" ]; then
            if ls "$SRC_DEPS"/dropbear*.ipk >/dev/null 2>&1; then
                "$OPKG" install "$SRC_DEPS"/dropbear*.ipk >/dev/null 2>&1 \
                    && info "dropbear installed from bundled package" \
                    || { warn "dropbear install failed (bundled .ipk)"; SSH_BOOTSTRAP_STATUS="failed_install"; return 0; }
            else
                "$OPKG" install dropbear >/dev/null 2>&1 \
                    && info "dropbear installed from Entware" \
                    || { warn "dropbear install failed (Entware)"; SSH_BOOTSTRAP_STATUS="failed_install"; return 0; }
            fi
        else
            warn "Cannot install dropbear — opkg not available"
            SSH_BOOTSTRAP_STATUS="failed_install"
            return 0
        fi
    else
        info "dropbear already installed"
    fi

    # 4. Write the systemd unit. opkg's post-install hook generates RSA/ECDSA/ED25519 host keys in
    #    /opt/etc/dropbear/ (persistent via the /usrdata/opt bind mount), and dropbear finds them.
    if [ ! -f "$SYSTEMD_DIR/dropbear.service" ]; then
        if _write_dropbear_unit; then
            info "Created dropbear.service"
        else
            SSH_BOOTSTRAP_STATUS="failed_start"
            return 0
        fi
    fi

    # systemctl enable does not work on RM520N-GL: direct symlink instead.
    ln -sf "$SYSTEMD_DIR/dropbear.service" "$WANTS_DIR/dropbear.service"
    systemctl daemon-reload 2>/dev/null || true

    # 5. Block SSH on the cellular WAN before dropbear listens. The firewall service does not exist yet
    #    on a fresh install, so run the shipped script; start_services re-applies it via the service.
    if [ -f "$SRC_SCRIPTS/usr/bin/qmanager_firewall" ]; then
        sh "$SRC_SCRIPTS/usr/bin/qmanager_firewall" start 2>/dev/null \
            || warn "Early firewall apply failed — SSH is open on the WAN until services start"
    fi

    # 6. Start dropbear and verify it's active.
    systemctl start dropbear 2>/dev/null || true
    # Poll rather than `sleep 1`: RestartSec=2s means a transient failure (a late /opt) takes longer
    # than a second to recover.
    local _tries=0
    while [ "$_tries" -lt 8 ]; do
        systemctl is-active dropbear >/dev/null 2>&1 && break
        sleep 1
        _tries=$((_tries + 1))
    done
    if ! systemctl is-active dropbear >/dev/null 2>&1; then
        warn "dropbear failed to start — check: systemctl status dropbear"
        SSH_BOOTSTRAP_STATUS="failed_start"
        return 0
    fi
    info "dropbear started on port 22"

    # 7. Set root's password to a random per-install value through the shipped helper (not installed
    #    yet). Never pass it to info()/warn(): the install log is world-readable. print_summary shows
    #    it once on the console.
    local _password _result
    _password=$(head -c 8 /dev/urandom | od -An -tx1 | tr -d ' \n')
    if [ ${#_password} -ne 16 ]; then
        warn "Could not generate a random password — root password not set"
        SSH_BOOTSTRAP_STATUS="failed_password"
        return 0
    fi

    _result=$(printf '%s\n' "$_password" | sh "$SRC_SCRIPTS/usr/bin/qmanager_set_ssh_password" 2>/dev/null)
    if [ $? -ne 0 ]; then
        warn "Root password not set: $_result"
        SSH_BOOTSTRAP_STATUS="failed_password"
        return 0
    fi

    SSH_BOOTSTRAP_PASSWORD="$_password"
    SSH_BOOTSTRAP_STATUS="installed"
    info "Root password set to a random temporary value (shown in the summary)"
}

# The first web login sets the QManager and root passwords, so an unclaimed unit
# (no auth.json) gets a one-time code that print_summary shows. Claimed units are
# left alone. Safe to run twice: an existing code is kept. Never log the code.

ensure_setup_code() {
    [ -e "$CONF_DIR/auth.json" ] && return 0
    [ -x "$BIN_DIR/qmanager_setup_code" ] || return 0
    if "$BIN_DIR/qmanager_setup_code" --quiet >/dev/null 2>&1; then
        info "Setup code created for the first login"
    else
        warn "Could not create a setup code: run qmanager_setup_code after the install"
    fi
}


print_summary() {
    # Gateway from the modem's LAN config; qm_lan_read is sourced by normalize_lan_subnet.
    local lan_ip="" lan_rest=""
    if command -v qm_lan_read >/dev/null 2>&1; then
        lan_rest=$(qm_lan_read 2>/dev/null) && lan_ip=${lan_rest%% *}
    fi
    case "$lan_ip" in ""|*[!0-9.]*) lan_ip="192.168.225.1" ;; esac
    # The saved HTTPS port, omitted when it is the default 443.
    local web_host="$lan_ip"
    if [ -f "$LIB_DIR/web_port.sh" ] && . "$LIB_DIR/web_port.sh" 2>/dev/null; then
        wp_read_file
        [ "$WP_HTTPS" = "443" ] || web_host="$lan_ip:$WP_HTTPS"
    fi

    printf "\n"
    printf "  ══════════════════════════════════════════\n"
    printf "  ${GREEN}${BOLD}  QManager — Installation Complete${NC}\n"
    printf "  ${DIM}  RM520N-GL Edition${NC}\n"
    printf "  ══════════════════════════════════════════\n\n"

    printf "  ${DIM}Frontend:  ${NC}%s\n" "$WWW_ROOT"
    printf "  ${DIM}CGI:       ${NC}%s\n" "$CGI_DIR"
    printf "  ${DIM}Libraries: ${NC}%s\n" "$LIB_DIR"
    printf "  ${DIM}Daemons:   ${NC}%s/qmanager_*\n" "$BIN_DIR"
    printf "  ${DIM}Systemd:   ${NC}%s/qmanager-*\n" "$SYSTEMD_DIR"
    printf "  ${DIM}Config:    ${NC}%s\n" "$CONF_DIR"
    printf "  ${DIM}Certs:     ${NC}%s\n" "$CERT_DIR"
    printf "  ${DIM}Log:       ${NC}%s\n" "$LOG_FILE"

    printf "\n"
    printf "  Open in browser:  ${BOLD}https://%s${NC}\n" "$web_host"
    printf "  Web console:      ${BOLD}https://%s/console${NC}\n" "$web_host"
    if grep -q "^Project Name:[[:space:]]*RG501Q" /etc/quectel-project-version 2>/dev/null; then
        printf "  ${DIM}Model:            RG501Q-EU — community-supported model${NC}\n"
    fi

    case "$SSH_BOOTSTRAP_STATUS" in
        installed)
            printf "  SSH:              ${BOLD}ssh root@%s${NC}\n" "$lan_ip"
            printf "  SSH password:     ${BOLD}%s${NC} ${DIM}(temporary — shown once, replaced on web onboarding)${NC}\n" "$SSH_BOOTSTRAP_PASSWORD"
            ;;
        failed_install|failed_start|failed_password)
            printf "  ${YELLOW}SSH bootstrap failed${NC} (${SSH_BOOTSTRAP_STATUS}). Re-run installer or set up dropbear manually.\n"
            ;;
        skipped_ota|skipped_existing|not_run)
            : # no SSH line — avoid noise on upgrades or pre-existing setups
            ;;
    esac
    printf "\n"

    if [ ! -e "$CONF_DIR/auth.json" ]; then
        # Console only, and only on a terminal: info() writes the install log, and the
        # OTA worker (qmanager_update) captures plain output into its logs.
        printf "  First login needs a one-time setup code. Show it any time with: qmanager_setup_code\n"
        if [ -t 1 ] && [ -x "$BIN_DIR/qmanager_setup_code" ] && "$BIN_DIR/qmanager_setup_code" >/dev/null 2>&1; then
            "$BIN_DIR/qmanager_setup_code" | sed 's/^/  /'
        else
            printf "  ${YELLOW}Run over SSH as root to read it:${NC} qmanager_setup_code\n"
        fi
    fi
    printf "\n"
}


usage() {
    printf "QManager Installer (RM520N-GL) v%s\n\n" "$VERSION"
    printf "Usage: bash install_rm520n.sh [OPTIONS]\n\n"
    printf "Options:\n"
    printf "  --frontend-only    Only install frontend files\n"
    printf "  --backend-only     Only install backend scripts\n"
    printf "  --no-enable        Don't enable systemd services\n"
    printf "  --no-start         Don't start services after install\n"
    printf "  --skip-packages    Skip dependency installation\n"
    printf "  --no-reboot        Don't reboot after installation\n"
    printf "  --force            Skip modem firmware detection in preflight\n"
    printf "  --help             Show this help\n\n"
}


main() {
    DO_FRONTEND=1; DO_BACKEND=1; DO_ENABLE=1; DO_START=1
    DO_PACKAGES=1; DO_REBOOT=1; DO_FORCE=0

    while [ $# -gt 0 ]; do
        case "$1" in
            --frontend-only) DO_FRONTEND=1; DO_BACKEND=0 ;;
            --backend-only)  DO_FRONTEND=0; DO_BACKEND=1 ;;
            --no-enable)     DO_ENABLE=0 ;;
            --no-start)      DO_START=0 ;;
            --skip-packages) DO_PACKAGES=0 ;;
            --no-reboot)     DO_REBOOT=0 ;;
            --force)         DO_FORCE=1 ;;
            --help|-h)       usage; exit 0 ;;
            *) error "Unknown option: $1"; usage; exit 1 ;;
        esac
        shift
    done

    # Watchcat lock cleanup on any exit: prevents Tier-4 reboot if installer aborts
    trap 'rm -f "$WATCHCAT_LOCK"' EXIT INT TERM

    # The install shell inherits umask 0000, so opkg/heredoc files landed 0666.
    umask 022

    log_init

    printf "\n"
    printf "  ══════════════════════════════════════════\n"
    printf "  ${BOLD}  QManager — RM520N-GL Installer${NC}\n"
    printf "  ${DIM}  Version: %s${NC}\n" "$VERSION"
    printf "  ══════════════════════════════════════════\n"

    # Calculate steps: preflight always runs; others are conditional
    TOTAL_STEPS=5  # preflight + install_bundled_binaries + setup_ssh_early + stop_services + cleanup_legacy_scripts
    [ "$DO_PACKAGES" = "1" ] && TOTAL_STEPS=$(( TOTAL_STEPS + 1 ))
    [ "$DO_FRONTEND" = "1" ] && TOTAL_STEPS=$(( TOTAL_STEPS + 2 ))  # backup + frontend
    [ "$DO_BACKEND" = "1" ] && TOTAL_STEPS=$(( TOTAL_STEPS + 2 ))   # backend + udev
    [ "$DO_BACKEND" = "1" ] && [ "$DO_ENABLE" = "1" ] && TOTAL_STEPS=$(( TOTAL_STEPS + 1 ))
    [ "$DO_START" = "1" ] && TOTAL_STEPS=$(( TOTAL_STEPS + 1 ))

    preflight

    # remove_conflicts runs even with --skip-packages (e.g. socat-at-bridge
    # must be gone before qcmd can open /dev/smd11)
    remove_conflicts

    # ensure_zoneinfo_packages runs even with --skip-packages: OTA passes that flag, so gating it behind
    # install_dependencies() would leave timezone-apply broken on in-app-updated devices.
    ensure_zoneinfo_packages

    # install_bundled_binaries runs even with --skip-packages; see its doc-comment above.
    install_bundled_binaries

    # install_speedtest_cli runs even with --skip-packages; see its doc-comment above.
    install_speedtest_cli

    [ "$DO_PACKAGES" = "1" ] && install_dependencies

    # neutralize_entware_lighttpd runs unconditionally (even with --skip-packages, like remove_conflicts
    # and ensure_zoneinfo_packages), so the OTA path (qmanager_update passes --force --skip-packages
    # --no-reboot) also disables S80lighttpd on installed devices. It must run AFTER
    # install_dependencies: that step's `opkg upgrade/install lighttpd` re-extracts S80lighttpd with its
    # executable bit restored, undoing an earlier disable in the same run.
    neutralize_entware_lighttpd

    # Same unconditional placement, for the same OTA-reach reason. After install_dependencies, so the
    # units exist when it chmods them on a fresh install.
    harden_entware_unit_modes
    harden_world_writable_modes

    # F11: same unconditional placement and OTA-reach reason. After install_dependencies (where opt.mount
    # is first written on a fresh install) and before setup_ssh_early, so /opt's ordering is settled
    # before anything reasons about the SSH unit.
    ensure_usrdata_wait_unit

    # Unconditional so OTA repairs a missing /opt/etc/shadow; before SSH setup.
    ensure_entware_account_links

    # SSH bootstrap runs after install_dependencies (Entware and the bundled dropbear .ipk are available)
    # and before stop_services, so it never waits on QManager teardown.
    setup_ssh_early

    # F10: must run AFTER setup_ssh_early (which creates the unit on a fresh install) and
    # unconditionally, since that function returns early on every OTA and this is the only path to an
    # installed device.
    ensure_dropbear_unit_ordering

    # Same unconditional-reach reason as ensure_dropbear_unit_ordering above. Order between the two does
    # not matter to systemd (Before=/After= need not name an existing unit), but both must run before
    # stop_services so a broken rc.unslung ordering is fixed even on a run that never reaches
    # install_dependencies.
    ensure_rc_unslung_unit_ordering

    # One-time LAN mask fix (/22 -> /24); runs on fresh install and OTA alike.
    normalize_lan_subnet || warn "LAN subnet normalization skipped"

    stop_services

    # F22: relocate the auth-backup store out of the www-data-owned /etc/qmanager. Placement is
    # load-bearing in two ways (see the function's ORDERING note):
    #   - BEFORE backup_originals, which creates the store, snapshots AND prunes to 5 in one call;
    #     migrating after leaves up to 10 files until the next OTA.
    #   - OUTSIDE the DO_FRONTEND gate below, so a --backend-only run migrates too, instead of leaving
    #     password snapshots in the swept directory.
    migrate_backup_location

    if [ "$DO_FRONTEND" = "1" ]; then
        backup_originals
        install_frontend
    fi

    if [ "$DO_BACKEND" = "1" ]; then
        install_backend
        ensure_setup_code
        cleanup_legacy_scripts
        install_udev_rules
        [ "$DO_ENABLE" = "1" ] && enable_services
    fi

    [ "$DO_START" = "1" ] && start_services

    [ "$DO_START" = "1" ] && health_check
    [ "$DO_START" = "1" ] && at_stack_check
    [ "$DO_START" = "1" ] && { retire_legacy_at_binaries || true; }

    print_summary

    finalize_version

    # Staging-dir cleanup is intentionally NOT done here. On the OTA path the worker (qmanager_update)
    # cd's into /tmp/qmanager_stage/qmanager_install and removes /tmp/qmanager_stage itself. Deleting it
    # here would race that owner and pull the CWD out from under the OTA worker or a human who ran
    # `cd /tmp/qmanager_install && sh install_rm520n.sh`, giving `getcwd: No such file or directory`.
    # /tmp is tmpfs, so leftovers clear on reboot anyway.

    if [ "$DO_REBOOT" = "1" ]; then
        printf "  Rebooting in 5 seconds — press Ctrl+C to cancel...\n\n"
        sync
        sleep 5
        reboot
    fi
}

main "$@"
