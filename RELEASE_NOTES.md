# 🚀 QManager RM520N BETA v0.1.20

This release fixes the Watchdog's last-resort reboot, which never happened and left the modem offline.

> One-click OTA from **System Settings → Software Update** if you're on v0.1.5 or newer.

## 🛠️ Improvements

- **First login needs a setup code** — A new modem can no longer be claimed by whoever opens the web page first. The installer prints a one-time setup code and a link that fills it in, and the setup page asks for it before the first password. Lost it? Run `qmanager_setup_code` on the modem; `qmanager_reset_password` prints a fresh one. Modems that already have a password are unchanged. (`/etc/qmanager/setup_code`, deleted after use; wrong codes count toward the login lockout.)
- **Look and feel** — Fields, selects and buttons now share one 40px height (44px on touch screens) with rounder 12px corners, and menus, dialogs and cards follow one shared corner scale. The Italian firmware label, the weekday pills and the carrier-aggregation labels now fit. (Page controls and the shared UI components moved to one control family, and the field radius is 12px.)

## 🐛 Fixes

- **Watchdog reboot works again** — When **Monitoring → Watchdog** reached its last step, it logged "Rebooting system" but the modem never rebooted, and the Watchdog then stopped watching until you rebooted by hand. The reboot now happens, and if it ever fails the Watchdog logs "Reboot failed" and keeps watching. (The reboot ran in the background and was stopped together with the `qmanager-watchcat` service when it exited.)
- **Radio restart waits for the modem** — The Watchdog's radio restart step no longer fails at once when the modem is still busy after the network re-register step; it waits about a minute for the modem to answer, and skips the restart if the internet came back meanwhile.
- **Uninstall removes everything** — Uninstalling no longer leaves `/usrdata/qmanager` behind. The Traffic Engine binary folder now goes on every uninstall, and `--purge` also removes the data usage counters. The uninstall log at `/tmp/qmanager_uninstall.log` now keeps every step; it used to delete itself partway through. It also clears the Discord alert spool folder and counts its steps right. Reinstalling or updating now restores the `speedtest` command when the Speed Test binary is still on the modem and matches the expected file, without downloading it again.
- **Software Update offers only real releases** — **System Settings → Software Update** could list the `language-packs` release as the newest version, although it cannot be installed. It is now skipped, so only QManager releases are offered. (Only `vX.Y.Z` tags count, in the update check and in automatic updates.)

## 📥 Installation

### Upgrading from v0.1.19

**System Settings → Software Update** → Download → Install. No SSH/ADB needed. All settings preserved.

### Fresh Install

> **No SimpleAdmin required.** QManager installs completely standalone — you do **not** need to install (or uninstall) SimpleAdmin or the RGMII toolkit first. The installer bootstraps everything itself (Entware, web server, users, services).

SSH or ADB into the modem and run:

```sh
curl -fsSL -o /tmp/qmanager-installer.sh \
  https://github.com/dr-dolomite/QManager-RM520N/raw/refs/heads/main/qmanager-installer.sh && \
  bash /tmp/qmanager-installer.sh
```

No `curl`? Use `wget` — the installer works either way:

```sh
wget -O /tmp/qmanager-installer.sh \
  https://github.com/dr-dolomite/QManager-RM520N/raw/refs/heads/main/qmanager-installer.sh && \
  bash /tmp/qmanager-installer.sh
```

## 💙 Thank You!

Bug reports and feature requests welcome on [GitHub Issues](https://github.com/dr-dolomite/QManager-RM520N/issues).

Like what's new? QManager is built and maintained for free — if these updates have made your setup a little better, you can show your support via [Wise](https://wise.com/pay/business/blackcatdev?currency=USD) or [PayPal](https://paypal.me/iamrusss). Every bit helps keep this project alive. [GitHub Sponsors](https://github.com/sponsors/dr-dolomite) works too.

**License:** MIT + Commons Clause — **Happy connecting!**
