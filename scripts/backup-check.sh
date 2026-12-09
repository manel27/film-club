#!/usr/bin/env bash
# Warns when the weekly backup has silently stopped: finds the newest
# ~/film-club-backups/<YYYY-MM-DD>/ holding both schema.sql.gz and data.sql.gz and,
# if there is none or it is more than FILM_CLUB_BACKUP_MAX_AGE_DAYS old, logs it
# to backup.log, shows a Windows notification and exits 1. A fresh backup: exit 0,
# nothing logged. Read-only apart from backup.log and the .lock it shares with
# backup.sh; needs no Docker or network. Run by the Windows task
# "Film club backup check"; see README "Weekly backup".
#
# Settings (environment):
#   FILM_CLUB_BACKUP_DIR           the backup folder (default ~/film-club-backups)
#   FILM_CLUB_BACKUP_MAX_AGE_DAYS  oldest acceptable age in days (default 8, a weekly
#                                  backup plus a day); exactly that many is still fine
#   FILM_CLUB_BACKUP_DATE          today, YYYY-MM-DD (default today; tests inject it)
#   FILM_CLUB_BACKUP_POWERSHELL    powershell.exe used for the notice ("" = no notice)
set -euo pipefail
umask 077

HERE=$(cd "$(dirname "$0")" && pwd -P)
# shellcheck source=scripts/backup-lib.sh
. "$HERE/backup-lib.sh"

DIR=${FILM_CLUB_BACKUP_DIR-$HOME/film-club-backups}
MAX=${FILM_CLUB_BACKUP_MAX_AGE_DAYS:-8}
TODAY=${FILM_CLUB_BACKUP_DATE:-$(date +%F)}

NOTIFIED=
# $1 = title, $2 = text
alert() {
  NOTIFIED=1
  log "CHECK: $1: $2"
  notify "$2" "$1"
  exit 1
}
fail() { alert 'Film club backup check failed' "$1"; }
trap 'rc=$?; if [ "$rc" -ne 0 ] && [ -z "$NOTIFIED" ]; then NOTIFIED=1; log "CHECK: unexpected error (exit $rc), see the lines above"; notify "unexpected error (exit $rc)" "Film club backup check failed"; fi' EXIT

is_day() { [[ $1 =~ ^[0-9]{4}-[0-9]{2}-[0-9]{2}$ ]] && [ "$(date -d "$1" +%F 2>/dev/null)" = "$1" ]; }

# --- validate settings ---
[ -n "$DIR" ] || fail "FILM_CLUB_BACKUP_DIR is empty"
case $DIR in /*) ;; *) fail "FILM_CLUB_BACKUP_DIR must be an absolute path, not '$DIR'" ;; esac
[[ $MAX =~ ^[1-9][0-9]{0,2}$ ]] || fail "FILM_CLUB_BACKUP_MAX_AGE_DAYS must be a whole number from 1 to 999, not '$MAX'"
is_day "$TODAY" || fail "FILM_CLUB_BACKUP_DATE must be a real date as YYYY-MM-DD, not '$TODAY'"

# A missing folder is not created: the notice says so (and there is no log to write).
[ -e "$DIR" ] || alert 'Film club backup: no backup found' "$DIR does not exist. Is the weekly backup installed?"
[ -d "$DIR" ] || fail "$DIR exists but is not a folder"
LOG=$DIR/backup.log
touch -- "$LOG" 2>/dev/null || { LOG=; fail "cannot write $DIR/backup.log"; }

# Look while no backup is swapping folders. A running backup will report its own
# failure, so the check steps aside rather than wait (a backup can take an hour).
exec 9>"$DIR/.lock" || fail "cannot open $DIR/.lock"
if ! flock -n 9; then
  log "CHECK: a backup is running now, check skipped"
  exit 0
fi
newest=
for d in "$DIR"/[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]; do # sorted, oldest first
  day=${d##*/}
  # Real dates only, none after today (a wrong clock or a test run must not hide a gap).
  [ -d "$d" ] && is_day "$day" && [[ ! $day > $TODAY ]] || continue
  [ -s "$d/schema.sql.gz" ] && [ -s "$d/data.sql.gz" ] && newest=$day
done
exec 9>&- # release before the notice, which takes ~10 s

[ -n "$newest" ] || alert 'Film club backup: no backup found' "No complete backup in $DIR. See backup.log there."
age=$((($(date -u -d "$TODAY" +%s) - $(date -u -d "$newest" +%s)) / 86400))
[ "$age" -le "$MAX" ] ||
  alert "Film club backup is $age days old" "Newest complete backup: $newest in $DIR. The weekly backup may have stopped; see backup.log there."
echo "backup OK: newest $newest is $age days old (limit $MAX)"
