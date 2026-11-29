#!/usr/bin/env bash
# One-time setup on the OVH apps box: after this, the box deploys the family
# TRMNL screen by itself whenever main changes and GitHub's tests pass.
# No SSH keys, no GitHub secrets, nothing pushed to the box.
#
# Run as root from a fresh checkout of this repo:
#
#   cd /tmp && rm -rf terminal-setup && git clone https://github.com/mattipihlainen/terminal.git terminal-setup
#   sudo bash terminal-setup/deploy/install-deploy-access.sh
#
# Safe to run again. Steps:
#   1. installs git/age if missing, clones the public repo (owned by apps)
#   2. makes /srv/apps/terminal a symlink to the live release
#   3. makes the box's age key for private settings (never leaves the box)
#      and publishes its public half for /health
#   4. installs /usr/local/bin/fc-terminal-deploy (root-owned)
#   5. one sudo rule: apps may run `systemctl restart fc-terminal`
#   6. systemd timer fc-terminal-autodeploy: `fc-terminal-deploy auto` every 2 minutes as apps
#   7. deploys the current main now and prints the status

set -euo pipefail

APP_USER=apps
SERVICE=fc-terminal
LIVE=/srv/apps/terminal
BASE=/srv/apps/terminal-deploy
REPO_URL=https://github.com/mattipihlainen/terminal.git
SCRIPT_SRC="$(cd "$(dirname "$0")" && pwd)/fc-terminal-deploy"

say() { printf '\n== %s\n' "$*"; }
die() { printf 'ERROR: %s\n' "$*" >&2; exit 1; }
as_app() { sudo -u "$APP_USER" -H "$@"; }

[ "$(id -u)" = 0 ] || die "run with sudo"
id "$APP_USER" >/dev/null 2>&1 || die "user $APP_USER does not exist"
systemctl cat "$SERVICE" >/dev/null 2>&1 || die "service $SERVICE not found"
[ -f "$SCRIPT_SRC" ] || die "cannot find $SCRIPT_SRC"
[ -x /usr/bin/systemctl ] || die "expected /usr/bin/systemctl"
command -v node >/dev/null || die "node is not installed"

say "1. tools and repo clone"
missing=""
command -v git >/dev/null || missing="$missing git"
command -v age >/dev/null || missing="$missing age"
command -v flock >/dev/null || missing="$missing util-linux"
if [ -n "$missing" ]; then
  apt-get update -qq && DEBIAN_FRONTEND=noninteractive apt-get install -y -qq $missing
fi
install -d -o "$APP_USER" -g "$APP_USER" -m 755 "$BASE" "$BASE/releases"
if [ ! -d "$BASE/repo/.git" ]; then
  as_app git clone --quiet "$REPO_URL" "$BASE/repo"
fi
as_app git -C "$BASE/repo" fetch --quiet origin main
echo "repo ready at $BASE/repo"

say "2. switch $LIVE to a symlink"
if [ -L "$LIVE" ]; then
  echo "already a symlink -> $(readlink "$LIVE")"
else
  [ -d "$LIVE" ] || die "$LIVE is missing"
  [ -e "$BASE/releases/initial" ] && die "$BASE/releases/initial already exists; check by hand"
  mv "$LIVE" "$BASE/releases/initial"
  chown -R "$APP_USER:$APP_USER" "$BASE/releases/initial"
  touch "$BASE/releases/initial/.ready"
  as_app ln -sfn "$BASE/releases/initial" "$BASE/current"
  ln -s "$BASE/current" "$LIVE"
  echo "$LIVE -> $BASE/current -> releases/initial"
fi

say "3. age key for private settings"
install -d -o "$APP_USER" -g "$APP_USER" -m 700 "$BASE/private"
if [ ! -f "$BASE/private/age.key" ]; then
  as_app sh -c "umask 077 && age-keygen -o '$BASE/private/age.key' 2>/dev/null"
  echo "made $BASE/private/age.key"
else
  echo "already present"
fi
as_app sh -c "age-keygen -y '$BASE/private/age.key' > '$BASE/private/recipient.txt'"
chmod 644 "$BASE/private/recipient.txt"
echo "public recipient: $(cat "$BASE/private/recipient.txt")"

say "4. deploy script"
install -o root -g root -m 755 "$SCRIPT_SRC" /usr/local/bin/fc-terminal-deploy
echo "installed /usr/local/bin/fc-terminal-deploy"

say "5. sudo rule (restart $SERVICE only)"
SUDOERS=/etc/sudoers.d/fc-terminal-deploy
printf '%s ALL=(root) NOPASSWD: /usr/bin/systemctl restart %s\n' "$APP_USER" "$SERVICE" > "$SUDOERS.tmp"
chmod 440 "$SUDOERS.tmp"
visudo -cf "$SUDOERS.tmp" >/dev/null || die "sudoers rule failed validation"
mv "$SUDOERS.tmp" "$SUDOERS"
echo "installed $SUDOERS"

say "6. auto-deploy timer"
cat > /etc/systemd/system/fc-terminal-autodeploy.service <<EOF
[Unit]
Description=Deploy the family TRMNL screen when main changes and tests pass
After=network-online.target

[Service]
Type=oneshot
User=$APP_USER
Group=$APP_USER
ExecStart=/usr/local/bin/fc-terminal-deploy auto
TimeoutStartSec=600
EOF
cat > /etc/systemd/system/fc-terminal-autodeploy.timer <<'EOF'
[Unit]
Description=Check for a new family TRMNL screen release every 2 minutes

[Timer]
OnBootSec=1min
OnUnitActiveSec=2min
RandomizedDelaySec=15s

[Install]
WantedBy=timers.target
EOF
systemctl daemon-reload
systemctl enable --now fc-terminal-autodeploy.timer
systemctl list-timers fc-terminal-autodeploy.timer --no-pager | head -3

say "7. deploy current main now"
MAIN_SHA="$(as_app git -C "$BASE/repo" rev-parse origin/main)"
as_app /usr/local/bin/fc-terminal-deploy deploy "$MAIN_SHA"
as_app /usr/local/bin/fc-terminal-deploy status

say "Done. From now on the box deploys main by itself (checks every 2 minutes)."
echo "Check: curl -s https://terminal.51-255-45-141.sslip.io/health (see \"deploy\")"
echo "Logs:  journalctl -u fc-terminal-autodeploy -n 50"
echo "Stop:  sudo systemctl disable --now fc-terminal-autodeploy.timer"
