#!/bin/sh
# CGI endpoint for checking, staging, installing, rolling back, and configuring
# QManager software updates via GitHub Releases.
. /usr/lib/qmanager/cgi_base.sh
. /usr/lib/qmanager/config.sh
. /usr/lib/qmanager/semver.sh
. /usr/lib/qmanager/downloader.sh
. /usr/lib/qmanager/system_validate.sh

qlog_init "cgi_system_update"
cgi_headers
cgi_handle_options

GITHUB_REPO="dr-dolomite/QManager-RM520N"
VERSION_FILE="/etc/qmanager/VERSION"
VERSION_PENDING="/etc/qmanager/VERSION.pending"
UPDATES_DIR="/etc/qmanager/updates"
STATUS_FILE="/tmp/qmanager_update.json"
PID_FILE="/tmp/qmanager_update.pid"
UPDATER="/usr/bin/qmanager_update"

get_current_version() {
    if [ -f "$VERSION_FILE" ]; then
        tr -d '[:space:]' < "$VERSION_FILE"
    else
        echo "0.0.0"
    fi
}

uci_update_get() {
    qm_config_get update "$1" "$2"
}

ensure_update_config() {
    qm_config_init
}

check_lock() {
    if [ -f "$PID_FILE" ]; then
        local pid
        pid=$(cat "$PID_FILE" 2>/dev/null)
        if pid_alive "$pid"; then
            cgi_error "update_in_progress" "An update is already in progress"
            exit 0
        fi
        rm -f "$PID_FILE"
    fi
    # The install stops lighttpd, which would kill a running config restore.
    if pid_is "$(cat /tmp/qmanager_config_restore.pid 2>/dev/null)" qmanager_config_restore; then
        cgi_error "restore_in_progress" "A configuration restore is running"
        exit 0
    fi
}

# Transport is curl or wget (see downloader.sh); rate-limit parsing below uses
# case-insensitive grep to handle both header formats.
http_api_fetch() {
    local url="$1" out_file="$2" header_file="$3" timeout="${4:-15}"
    qm_download_headers "$url" "$out_file" "$header_file" "$timeout"
}

if [ "$REQUEST_METHOD" = "GET" ]; then
    action=$(echo "$QUERY_STRING" | sed -n 's/.*action=\([^&]*\).*/\1/p')

    if [ "$action" = "status" ]; then
        if [ -f "$STATUS_FILE" ]; then
            cat "$STATUS_FILE"
        else
            jq -n '{"status":"idle"}'
        fi
        exit 0
    fi

    # The /reboot/ page calls reboot_ack once loaded so the OTA worker waits until
    # the page is in browser memory before rebooting.
    if [ "$action" = "reboot_ack" ]; then
        touch /tmp/qmanager_reboot_ack 2>/dev/null
        jq -n '{"success":true}'
        exit 0
    fi

    qlog_info "Checking for updates"
    ensure_update_config

    current_version=$(get_current_version)
    include_prerelease=$(uci_update_get include_prerelease "1")
    auto_enabled=$(uci_update_get auto_update_enabled "0")
    auto_time=$(uci_update_get auto_update_time "03:00")

    api_url="https://api.github.com/repos/$GITHUB_REPO/releases"
    tmp_body="/tmp/qm_update_api_body.json"
    tmp_headers="/tmp/qm_update_api_headers.txt"
    rm -f "$tmp_body" "$tmp_headers"

    # A leftover VERSION.pending means a previous install was interrupted before reboot.
    pending_version=""
    if [ -f "$VERSION_PENDING" ]; then
        pending_version=$(tr -d '[:space:]' < "$VERSION_PENDING" 2>/dev/null)
    fi

    if ! http_api_fetch "$api_url" "$tmp_body" "$tmp_headers"; then
        rm -f "$tmp_body" "$tmp_headers"
        jq -n \
            --arg cv "$current_version" \
            --argjson prerelease "$include_prerelease" \
            --arg auto_en "$auto_enabled" \
            --arg auto_time "$auto_time" \
            --argjson pif "$([ -n "$pending_version" ] && echo true || echo false)" \
            --arg pv "$pending_version" \
            '{
                success: true, current_version: $cv,
                latest_version: null, update_available: false,
                changelog: null, current_changelog: null,
                download_url: null, download_size: null,
                available_versions: [], download_state: null,
                include_prerelease: ($prerelease == 1),
                auto_update_enabled: ($auto_en == "1"),
                auto_update_time: $auto_time,
                previous_install_failed: $pif,
                pending_version: (if $pv == "" then null else $pv end),
                check_error: "Unable to check for updates. Check your internet connection.",
                check_error_code: "ota_check_failed"
            }'
        exit 0
    fi

    if grep -qi "403 Forbidden\|HTTP/[0-9.]* 403" "$tmp_headers" 2>/dev/null; then
        reset_ts=$(grep -i 'x-ratelimit-reset' "$tmp_headers" | sed 's/.*: *//;s/\r//' | head -1)
        wait_msg="Rate limit reached. Try again later."
        if [ -n "$reset_ts" ]; then
            now_ts=$(date +%s 2>/dev/null)
            if [ -n "$now_ts" ] && [ -n "$reset_ts" ] && [ "$reset_ts" -gt "$now_ts" ] 2>/dev/null; then
                wait_mins=$(( (reset_ts - now_ts + 59) / 60 ))
                wait_msg="Rate limit reached. Try again in ${wait_mins} minute(s)."
            fi
        fi
        rm -f "$tmp_body" "$tmp_headers"
        jq -n \
            --arg cv "$current_version" \
            --argjson prerelease "$include_prerelease" \
            --arg err "$wait_msg" \
            --arg auto_en "$auto_enabled" \
            --arg auto_time "$auto_time" \
            --argjson pif "$([ -n "$pending_version" ] && echo true || echo false)" \
            --arg pv "$pending_version" \
            '{
                success: true, current_version: $cv,
                latest_version: null, update_available: false,
                changelog: null, current_changelog: null,
                download_url: null, download_size: null,
                available_versions: [], download_state: null,
                include_prerelease: ($prerelease == 1),
                auto_update_enabled: ($auto_en == "1"),
                auto_update_time: $auto_time,
                previous_install_failed: $pif,
                pending_version: (if $pv == "" then null else $pv end),
                check_error: $err,
                check_error_code: "ota_rate_limited"
            }'
        exit 0
    fi

    api_response=$(cat "$tmp_body" 2>/dev/null)
    rm -f "$tmp_body" "$tmp_headers"

    # Ignore non-version releases (such as language-packs); avoid regex for jq builds without oniguruma.
    if [ "$include_prerelease" = "1" ]; then
        release_filter='[ .[] | select(((.tag_name // "") | startswith("v"))) ] | .[0]'
    else
        release_filter='[ .[] | select(.prerelease == false and ((.tag_name // "") | startswith("v"))) ] | .[0]'
    fi

    latest_tag=$(echo "$api_response" | jq -r "$release_filter | .tag_name // empty")
    changelog=$(echo "$api_response" | jq -r "$release_filter | .body // empty")

    current_changelog=""
    if [ -n "$current_version" ] && [ "$current_version" != "0.0.0" ]; then
        current_changelog=$(echo "$api_response" | jq -r \
            --arg cv "$current_version" \
            '[ .[] | select(.tag_name == $cv) ] | .[0].body // empty')
    fi

    download_state="null"
    staged_tarball="/tmp/qmanager_stage/qmanager.tar.gz"
    staged_version_file="/tmp/qmanager_stage/version"

    if [ -f "$PID_FILE" ]; then
        pid=$(cat "$PID_FILE" 2>/dev/null)
        if pid_alive "$pid" && [ -f "$STATUS_FILE" ]; then
            download_state=$(cat "$STATUS_FILE" 2>/dev/null)
        fi
    elif [ -f "$staged_tarball" ] && [ -f "$staged_version_file" ]; then
        staged_ver=$(cat "$staged_version_file" 2>/dev/null)
        staged_size=$(du -k "$staged_tarball" 2>/dev/null | awk '{printf "%.1f MB", $1/1024}')
        download_state=$(jq -n \
            --arg status "ready" \
            --arg version "$staged_ver" \
            --arg message "Download verified ($staged_size)" \
            --arg size "$staged_size" \
            '{status: $status, version: $version, message: $message, size: $size}')
    fi

    available_versions=$(echo "$api_response" | jq \
        --arg cv "$current_version" \
        '[ .[] | select(((.tag_name // "") | startswith("v"))) | {
            tag: .tag_name,
            has_assets: ((.assets | length) > 0),
            asset_size: (if (.assets | length) > 0 then
                (.assets[0].size / 1048576 * 10 | floor / 10 | tostring + " MB")
            else null end),
            is_current: (.tag_name == $cv)
        }]')

    download_url=""
    if [ -n "$latest_tag" ]; then
        download_url="https://github.com/${GITHUB_REPO}/releases/download/${latest_tag}/qmanager.tar.gz"
    fi
    download_size=""

    update_available="false"
    if [ -n "$latest_tag" ]; then
        semver_compare "$latest_tag" "$current_version"
        case $? in
            0) update_available="true" ;;
        esac
    fi

    jq -n \
        --arg cv "$current_version" \
        --arg lv "${latest_tag:-}" \
        --argjson ua "$update_available" \
        --arg cl "$changelog" \
        --arg ccl "$current_changelog" \
        --arg dl "${download_url:-}" \
        --arg ds "$download_size" \
        --argjson av "$available_versions" \
        --argjson ds_obj "$download_state" \
        --argjson prerelease "$include_prerelease" \
        --arg auto_en "$auto_enabled" \
        --arg auto_time "$auto_time" \
        --argjson pif "$([ -n "$pending_version" ] && echo true || echo false)" \
        --arg pv "$pending_version" \
        '{
            success: true,
            current_version: $cv,
            latest_version: (if $lv == "" then null else $lv end),
            update_available: $ua,
            changelog: (if $cl == "" then null else $cl end),
            current_changelog: (if $ccl == "" then null else $ccl end),
            download_url: (if $dl == "" then null else $dl end),
            download_size: (if $ds == "" then null else $ds end),
            available_versions: $av,
            download_state: $ds_obj,
            include_prerelease: ($prerelease == 1),
            auto_update_enabled: ($auto_en == "1"),
            auto_update_time: $auto_time,
            previous_install_failed: $pif,
            pending_version: (if $pv == "" then null else $pv end),
            check_error: null,
            check_error_code: null
        }'
    exit 0
fi

if [ "$REQUEST_METHOD" = "POST" ]; then
    cgi_read_post

    ACTION=$(printf '%s' "$POST_DATA" | jq -r '.action // empty')
    if [ -z "$ACTION" ]; then
        cgi_error "missing_action" "action field is required"
        exit 0
    fi

    # Reject path traversal and odd characters before interpolating tags into release URLs.
    is_safe_tag() {
        case "$1" in
            ""|.*|-*|*..*|*[!A-Za-z0-9._-]*) return 1 ;;
        esac
        return 0
    }

    if [ "$ACTION" = "save_prerelease" ]; then
        ensure_update_config
        enabled=$(printf '%s' "$POST_DATA" | jq -r '(.enabled) | if . == null then empty else tostring end')
        qm_update_save_prerelease "$enabled" || { cgi_error "invalid_value" "enabled must be true or false"; exit 0; }
        cgi_success
        exit 0
    fi

    if [ "$ACTION" = "save_auto_update" ]; then
        ensure_update_config
        enabled=$(printf '%s' "$POST_DATA" | jq -r '(.enabled) | if . == null then empty else tostring end')
        auto_time=$(printf '%s' "$POST_DATA" | jq -r '.time // empty')

        case "$enabled" in
            true|false) ;;
            *) cgi_error "invalid_value" "enabled must be true or false"; exit 0 ;;
        esac
        qm_valid_hhmm "$auto_time" || { cgi_error "invalid_value" "time must be HH:MM format"; exit 0; }

        # Writes config and arms/disarms the live timer (system_validate.sh); a timer
        # hiccup logs but never fails the save.
        qm_update_save_auto "$enabled" "$auto_time"

        cgi_success
        exit 0
    fi

    if [ "$ACTION" = "download" ]; then
        check_lock

        version=$(printf '%s' "$POST_DATA" | jq -r '.version // empty')
        if [ -z "$version" ]; then
            cgi_error "missing_version" "version is required"; exit 0
        fi
        if ! is_safe_tag "$version"; then
            cgi_error "invalid_version" "version is not a valid release tag"; exit 0
        fi

        download_url="https://github.com/${GITHUB_REPO}/releases/download/${version}/qmanager.tar.gz"
        checksum_url="https://github.com/${GITHUB_REPO}/releases/download/${version}/sha256sum.txt"

        jq -n '{"success":true,"status":"starting"}'
        ( sudo -n "$UPDATER" download "$download_url" "$checksum_url" "$version" </dev/null >/dev/null 2>&1 & )
        exit 0
    fi

    if [ "$ACTION" = "install_staged" ]; then
        check_lock

        if [ ! -f "/tmp/qmanager_stage/qmanager.tar.gz" ]; then
            cgi_error "no_staged" "No staged download found. Download first."
            exit 0
        fi

        jq -n '{"success":true,"status":"starting"}'
        ( sudo -n "$UPDATER" install_staged </dev/null >/dev/null 2>&1 & )
        exit 0
    fi

    if [ "$ACTION" = "install" ]; then
        check_lock

        download_url=$(printf '%s' "$POST_DATA" | jq -r '.download_url // empty')
        version=$(printf '%s' "$POST_DATA" | jq -r '.version // empty')
        download_size=$(printf '%s' "$POST_DATA" | jq -r '.download_size // empty')

        if [ -z "$download_url" ]; then
            cgi_error "missing_url" "download_url is required"; exit 0
        fi

        # Double-fork so the CGI response returns immediately while the updater runs.
        jq -n '{"success":true,"status":"starting"}'
        ( sudo -n "$UPDATER" install "$download_url" "$version" "$download_size" </dev/null >/dev/null 2>&1 & )
        exit 0
    fi

    if [ "$ACTION" = "rollback" ]; then
        check_lock

        if [ ! -f "$UPDATES_DIR/previous_version" ]; then
            cgi_error "no_rollback" "No previous version available for rollback"
            exit 0
        fi

        rollback_version=$(cat "$UPDATES_DIR/previous_version" 2>/dev/null)
        if ! is_safe_tag "$rollback_version"; then
            cgi_error "invalid_rollback" "Saved previous version is not a valid release tag"
            exit 0
        fi
        rollback_url="https://github.com/${GITHUB_REPO}/releases/download/${rollback_version}/qmanager.tar.gz"
        jq -n --arg v "$rollback_version" '{"success":true,"status":"starting","version":$v}'
        ( sudo -n "$UPDATER" rollback "$rollback_url" "$rollback_version" </dev/null >/dev/null 2>&1 & )
        exit 0
    fi

    cgi_error "unknown_action" "Unknown action: $ACTION"
    exit 0
fi

cgi_method_not_allowed
