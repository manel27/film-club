#!/usr/bin/env bash
# Weekly backup of the hosted Supabase database (schema + data, gzipped) into
# ~/film-club-backups/<YYYY-MM-DD>/, keeping the newest 8 dated folders.
# Run by the film-club-backup user timer (scripts/systemd/); see README "Weekly backup".
#
# Settings (environment; the defaults are the production backup):
#   FILM_CLUB_BACKUP_TARGET      remote (the linked project) | local (the local stack, for drills/tests)
#   FILM_CLUB_BACKUP_DIR         where the dated folders go (default ~/film-club-backups,
#                                or ~/film-club-backups-local for TARGET=local)
#   FILM_CLUB_BACKUP_KEEP        how many dated folders to keep (default 8)
#   FILM_CLUB_BACKUP_DATE        folder name, YYYY-MM-DD (default today; tests inject it)
#   FILM_CLUB_BACKUP_WAIT        seconds to wait for Docker and DNS (default 600)
#   FILM_CLUB_BACKUP_TRIES       dump attempts before giving up (default 3)
#   FILM_CLUB_BACKUP_RETRY_DELAY seconds between attempts (default 60)
#   FILM_CLUB_BACKUP_POWERSHELL  powershell.exe used for the failure notice ("" = no notice)
set -euo pipefail
umask 077

REPO=$(cd "$(dirname "$0")/.." && pwd -P)
cd "$REPO"

TARGET=${FILM_CLUB_BACKUP_TARGET:-remote}
REAL_DIR=$HOME/film-club-backups
if [ "$TARGET" = local ]; then DEFAULT_DIR=$REAL_DIR-local; else DEFAULT_DIR=$REAL_DIR; fi
DIR=${FILM_CLUB_BACKUP_DIR-$DEFAULT_DIR}
KEEP=${FILM_CLUB_BACKUP_KEEP:-8}
DAY=${FILM_CLUB_BACKUP_DATE:-$(date +%F)}
WAIT=${FILM_CLUB_BACKUP_WAIT:-600}
TRIES=${FILM_CLUB_BACKUP_TRIES:-3}
RETRY_DELAY=${FILM_CLUB_BACKUP_RETRY_DELAY:-60}
if [ -z "${FILM_CLUB_BACKUP_POWERSHELL+set}" ]; then
  FILM_CLUB_BACKUP_POWERSHELL=$(command -v powershell.exe ||
    echo /mnt/c/Windows/System32/WindowsPowerShell/v1.0/powershell.exe)
fi
MARKER='-- PostgreSQL database dump complete'
LOG=
WORK=
OLD=

log() {
  local line
  line="$(date '+%Y-%m-%d %H:%M:%S %z') $*"
  printf '%s\n' "$line" >&2
  if [ -n "$LOG" ]; then printf '%s\n' "$line" >>"$LOG"; fi
}

# Windows balloon tip (shown as a notification on Windows 11). Best effort: if
# powershell.exe isn't reachable the reason is only logged.
notify() {
  local ps=$FILM_CLUB_BACKUP_POWERSHELL text cmd
  if [ -z "$ps" ] || [ ! -x "$ps" ]; then
    log "(no Windows notification: powershell.exe not reachable)"
    return 0
  fi
  # Printable ASCII only (the log keeps the full text), then PowerShell '' quoting.
  text=$(printf '%s' "$1" | LC_ALL=C tr -cd '[:print:]' | cut -c1-250 | sed "s/'/''/g")
  cmd="Add-Type -AssemblyName System.Windows.Forms, System.Drawing
\$n = New-Object System.Windows.Forms.NotifyIcon
\$n.Icon = [System.Drawing.SystemIcons]::Error
\$n.Visible = \$true
\$n.ShowBalloonTip(30000, 'Film club backup failed', '$text', [System.Windows.Forms.ToolTipIcon]::Error)
Start-Sleep -Seconds 10
\$n.Dispose()"
  # -EncodedCommand (UTF-16LE base64) so no character in the reason can break the quoting.
  if ! timeout 60 "$ps" -NoProfile -NonInteractive -EncodedCommand \
    "$(printf '%s' "$cmd" | iconv -f UTF-8 -t UTF-16LE | base64 -w0)" </dev/null >/dev/null 2>&1; then
    log "(Windows notification failed to show)"
  fi
}

FAILED=
fail() {
  FAILED=1
  log "FAILED: $1"
  notify "$1"
  exit 1
}

cleanup() {
  local rc=$?
  if [ -n "$WORK" ]; then rm -rf -- "$WORK"; fi
  if [ "$rc" -ne 0 ] && [ -z "$FAILED" ]; then
    FAILED=1
    log "FAILED: unexpected error (exit $rc), see the lines above"
    notify "unexpected error (exit $rc), see ${LOG:-the service log}"
  fi
}
trap cleanup EXIT
# A timeout or shutdown kill leaves a trace (systemd sends SIGTERM).
trap 'fail "stopped by a signal (timeout or shutdown) before finishing"' TERM INT HUP

# Never echo a connection string or password from the CLI's error output.
scrub() {
  sed -E 's#(postgres(ql)?://)[^@[:space:]]*@#\1***@#g; s#(password=)[^[:space:]&]*#\1***#gI; s#sbp_[A-Za-z0-9_]+#sbp_***#g'
}

# --- validate settings (before anything is written) ---
case $TARGET in
  remote) TARGET_ARGS=(--remote) ;; # = the deprecated --linked: the project in supabase/.temp
  local) TARGET_ARGS=() ;;          # the CLI's default target is the local stack
  *) fail "FILM_CLUB_BACKUP_TARGET must be remote or local, not '$TARGET'" ;;
esac
[ -n "$DIR" ] || fail "FILM_CLUB_BACKUP_DIR is empty"
case $DIR in /*) ;; *) fail "FILM_CLUB_BACKUP_DIR must be an absolute path, not '$DIR'" ;; esac
RDIR=$(realpath -m -- "$DIR")
[ "$RDIR" != / ] || fail "FILM_CLUB_BACKUP_DIR must not be /"
[ "$RDIR" != "$(realpath -m -- "$HOME")" ] || fail "FILM_CLUB_BACKUP_DIR must not be your home folder itself"
# This checkout and, for a git worktree, the main checkout it belongs to.
MAIN=$(git -C "$REPO" rev-parse --path-format=absolute --git-common-dir 2>/dev/null) && MAIN=$(dirname "$MAIN") || MAIN=$REPO
for r in "$REPO" "$MAIN"; do
  case $RDIR/ in "$r"/*) fail "FILM_CLUB_BACKUP_DIR must be outside the repository ($r)" ;; esac
done
if [ "$TARGET" = local ]; then
  case $RDIR/ in "$(realpath -m -- "$REAL_DIR")"/*)
    fail "a local-stack backup must not go into $REAL_DIR (the real backups)" ;;
  esac
fi
DIR=$RDIR
[[ $KEEP =~ ^[1-9][0-9]{0,2}$ ]] || fail "FILM_CLUB_BACKUP_KEEP must be a whole number from 1 to 999, not '$KEEP'"
[[ $DAY =~ ^[0-9]{4}-[0-9]{2}-[0-9]{2}$ ]] && [ "$(date -d "$DAY" +%F 2>/dev/null)" = "$DAY" ] ||
  fail "FILM_CLUB_BACKUP_DATE must be a real date as YYYY-MM-DD, not '$DAY'"
for v in WAIT TRIES RETRY_DELAY; do
  [[ ${!v} =~ ^[0-9]+$ ]] || fail "FILM_CLUB_BACKUP_$v must be a whole number, not '${!v}'"
done
[ "$TRIES" -ge 1 ] || fail "FILM_CLUB_BACKUP_TRIES must be at least 1"

# Only make private a folder we created, or one holding nothing but backups.
if [ -e "$DIR" ] || [ -L "$DIR" ]; then
  [ -d "$DIR" ] && [ ! -L "$DIR" ] || fail "$DIR exists but is not a folder"
  [ -O "$DIR" ] || fail "$DIR belongs to another user"
  if [ "$(stat -c %a -- "$DIR")" != 700 ]; then
    other=$(find "$DIR" -mindepth 1 -maxdepth 1 ! -name backup.log ! -name .lock \
      ! -name '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]' ! -name '.incomplete-*' ! -name '.replaced-*' |
      head -n 1)
    [ -z "$other" ] || fail "$DIR is not private (mode $(stat -c %a -- "$DIR")) and holds other files ($(basename "$other")): run chmod 700 on it yourself or choose another folder"
  fi
fi
# --- all settings are valid: from here on, write ---
mkdir -p -- "$DIR" || fail "cannot create $DIR"
chmod 700 -- "$DIR"
LOG=$DIR/backup.log
touch -- "$LOG" && chmod 600 -- "$LOG" || fail "cannot write $LOG"
exec 9>"$DIR/.lock"
flock -n 9 || fail "another backup is already running"
log "backup $DAY started (target: $TARGET)"

# Leftovers of a run that was killed: put back a folder caught mid-swap, drop the rest.
for d in "$DIR"/.replaced-*; do
  [ -d "$d" ] || continue
  for day in "$d"/*; do
    if [ -d "$day" ] && [ ! -e "$DIR/$(basename "$day")" ]; then
      mv -- "$day" "$DIR/" && log "restored $(basename "$day") from an interrupted run"
    fi
  done
  rm -rf -- "$d"
done
for d in "$DIR"/.incomplete-*; do
  if [ -d "$d" ]; then rm -rf -- "$d"; fi
done

# nvm's Node isn't on a systemd service's PATH: load it from .nvmrc.
if ! command -v npx >/dev/null; then
  export NVM_DIR=${NVM_DIR:-$HOME/.nvm}
  # shellcheck disable=SC1091
  [ -s "$NVM_DIR/nvm.sh" ] && . "$NVM_DIR/nvm.sh" --no-use && nvm use --silent >/dev/null ||
    fail "npx not found and nvm could not load the Node version in .nvmrc"
fi

# --- wait for Docker (the CLI runs pg_dump in a container) and, for remote, DNS ---
waited=0
until docker info >/dev/null 2>&1 && { [ "$TARGET" = local ] || getent hosts api.supabase.com >/dev/null; }; do
  if [ "$waited" -ge "$WAIT" ]; then
    docker info >/dev/null 2>&1 || fail "Docker is not running (waited ${WAIT}s)"
    fail "no network: cannot resolve api.supabase.com (waited ${WAIT}s)"
  fi
  sleep 10
  waited=$((waited + 10))
done

# --- dump into a temp folder next to the backups (same filesystem, so mv is a rename) ---
WORK=$(mktemp -d "$DIR/.incomplete-$DAY.XXXXXX")

# $1 = file name, rest = extra dump flags. Leaves $WORK/$1.gz or sets $ERR.
dump() {
  local name=$1 out=$WORK/$1
  shift
  rm -f -- "$out" "$out.gz"
  if ! npx --no-install supabase db dump "${TARGET_ARGS[@]}" "$@" -f "$out" >"$WORK/cli.log" 2>&1; then
    ERR="dump of $name failed: $(grep -v -i -e 'new version' -e 'recommend updating' "$WORK/cli.log" | grep -v '^[[:space:]]*$' | scrub | tail -n 5 | tr '\n' ' ')"
    return 1
  fi
  [ -s "$out" ] || { ERR="$name is empty"; return 1; }
  gzip -n "$out" || { ERR="gzip of $name failed"; return 1; }
  verify "$out.gz" || return 1
}

# Non-empty, valid gzip, and pg_dump's completion marker near the end (the CLI adds a
# few lines after it: "--", "-- \unrestrict ...", "RESET ALL;").
verify() {
  local f=$1
  [ -s "$f" ] || { ERR="$(basename "$f") is empty"; return 1; }
  gzip -t "$f" 2>/dev/null || { ERR="$(basename "$f") is not a valid gzip file"; return 1; }
  # No grep -q in these pipes: an early exit would SIGPIPE gzip and fail under pipefail.
  gzip -dc "$f" | tail -n 10 | grep -xF -- "$MARKER" >/dev/null ||
    { ERR="$(basename "$f") is incomplete (no '$MARKER' at the end)"; return 1; }
}

attempt=1
while :; do
  ERR=
  # --keep-comments: without it the CLI strips every "--" line, including the marker.
  if dump schema.sql --keep-comments && dump data.sql --data-only; then
    # The data dump covers every non-platform schema; a restore needs auth (logins) too.
    missing=
    for t in users identities; do
      gzip -dc "$WORK/data.sql.gz" | grep -F "INSERT INTO \"auth\".\"$t\"" >/dev/null || missing="$missing auth.$t"
    done
    [ -n "$missing" ] || break
    ERR="data.sql has no rows for$missing"
  fi
  log "attempt $attempt of $TRIES: $ERR"
  [ "$attempt" -lt "$TRIES" ] || fail "$ERR"
  attempt=$((attempt + 1))
  sleep "$RETRY_DELAY"
done
rm -f -- "$WORK/cli.log"
chmod 600 -- "$WORK"/*.gz
chmod 700 -- "$WORK"

# --- swap in the new folder; a same-day rerun replaces the old one only now ---
DEST=$DIR/$DAY
if [ -e "$DEST" ]; then
  OLD=$(mktemp -d "$DIR/.replaced-$DAY.XXXXXX")
  mv -- "$DEST" "$OLD/" || fail "cannot move the old $DAY folder aside"
fi
if ! mv -- "$WORK" "$DEST"; then
  if [ -n "$OLD" ]; then mv -- "$OLD/$DAY" "$DEST"; fi
  fail "cannot move the new backup into $DEST (the old one is kept)"
fi
WORK=
if [ -n "$OLD" ]; then rm -rf -- "$OLD"; fi

# --- keep $DAY plus the newest KEEP-1 other dated folders; nothing else is touched ---
mapfile -t olds < <(find "$DIR" -mindepth 1 -maxdepth 1 -type d \
  -name '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]' ! -name "$DAY" -printf '%f\n' | sort -r | tail -n +"$KEEP")
for old in "${olds[@]}"; do
  rm -rf -- "${DIR:?}/$old" || fail "new backup $DAY is saved, but deleting old backup $old failed"
  log "deleted old backup $old"
done
log "backup $DAY done: $(du -h "$DEST"/schema.sql.gz | cut -f1) schema, $(du -h "$DEST"/data.sql.gz | cut -f1) data"
