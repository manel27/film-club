# Shared by backup.sh and backup-check.sh (sourced, not run).
# Uses $LOG (the log file; empty = stderr only) and FILM_CLUB_BACKUP_POWERSHELL
# (powershell.exe for the Windows notice; "" = no notice).

if [ -z "${FILM_CLUB_BACKUP_POWERSHELL+set}" ]; then
  FILM_CLUB_BACKUP_POWERSHELL=$(command -v powershell.exe ||
    echo /mnt/c/Windows/System32/WindowsPowerShell/v1.0/powershell.exe)
fi
LOG=

log() {
  local line
  line="$(date '+%Y-%m-%d %H:%M:%S %z') $*"
  printf '%s\n' "$line" >&2
  if [ -n "$LOG" ]; then printf '%s\n' "$line" >>"$LOG"; fi
}

# Windows balloon tip (shown as a notification on Windows 11). Best effort: if
# powershell.exe isn't reachable the reason is only logged.
# $1 = text, $2 = title (default 'Film club backup failed').
notify() {
  local ps=$FILM_CLUB_BACKUP_POWERSHELL text title cmd
  if [ -z "$ps" ] || [ ! -x "$ps" ]; then
    log "(no Windows notification: powershell.exe not reachable)"
    return 0
  fi
  # Printable ASCII only (the log keeps the full text), then PowerShell '' quoting.
  text=$(printf '%s' "$1" | LC_ALL=C tr -cd '[:print:]' | cut -c1-250 | sed "s/'/''/g")
  title=$(printf '%s' "${2:-Film club backup failed}" | LC_ALL=C tr -cd '[:print:]' | cut -c1-60 | sed "s/'/''/g")
  cmd="Add-Type -AssemblyName System.Windows.Forms, System.Drawing
\$n = New-Object System.Windows.Forms.NotifyIcon
\$n.Icon = [System.Drawing.SystemIcons]::Error
\$n.Visible = \$true
\$n.ShowBalloonTip(30000, '$title', '$text', [System.Windows.Forms.ToolTipIcon]::Error)
Start-Sleep -Seconds 10
\$n.Dispose()"
  # -EncodedCommand (UTF-16LE base64) so no character in the reason can break the quoting.
  if ! timeout -k 5 60 "$ps" -NoProfile -NonInteractive -EncodedCommand \
    "$(printf '%s' "$cmd" | iconv -f UTF-8 -t UTF-16LE | base64 -w0)" </dev/null >/dev/null 2>&1; then
    log "(Windows notification failed to show)"
  fi
}
