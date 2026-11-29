#!/usr/bin/env bash
# Installs (or with --uninstall removes) the weekly backup timer for this user.
# Safe to run again. See README "Weekly backup".
#   bash ~/film-club/scripts/install-backup.sh
#   bash ~/film-club/scripts/install-backup.sh --uninstall
set -euo pipefail

SRC=$(cd "$(dirname "$0")/systemd" && pwd -P)
UNITS=$HOME/.config/systemd/user

case ${1-} in
  '')
    [ "$(cd "$SRC/../.." && pwd -P)" = "$(cd "$HOME/film-club" 2>/dev/null && pwd -P)" ] || {
      echo "The units run ~/film-club/scripts/backup.sh: run this from the ~/film-club checkout." >&2
      exit 1
    }
    mkdir -p "$UNITS"
    install -m 644 "$SRC/film-club-backup.service" "$SRC/film-club-backup.timer" "$UNITS/"
    systemctl --user daemon-reload
    systemctl --user enable --now film-club-backup.timer
    # Lets the timer run while you're not logged in to WSL.
    loginctl enable-linger "$USER"
    ;;
  --uninstall)
    systemctl --user disable --now film-club-backup.timer 2>/dev/null || true
    systemctl --user stop film-club-backup.service 2>/dev/null || true
    systemctl --user reset-failed film-club-backup.service film-club-backup.timer 2>/dev/null || true
    rm -f "$UNITS/film-club-backup.service" "$UNITS/film-club-backup.timer"
    systemctl --user daemon-reload
    echo "Removed. Backups in ~/film-club-backups are kept. Linger is left on" \
      "(other user services may need it): 'loginctl disable-linger' turns it off."
    ;;
  *)
    echo "usage: $0 [--uninstall]" >&2
    exit 2
    ;;
esac
systemctl --user list-timers --all film-club-backup.timer
