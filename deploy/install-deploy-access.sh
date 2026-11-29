#!/usr/bin/env bash
# One-time setup on the OVH apps box so GitHub Actions can deploy fc-terminal.
# Run as root (sudo), from a checkout of this repo:
#
#   sudo bash deploy/install-deploy-access.sh 'ssh-ed25519 AAAA... terminal-deploy'
#
# It is safe to run again. What it does:
#   1. clones the public repo to /srv/apps/terminal-deploy/repo (owned by apps)
#   2. moves the current /srv/apps/terminal into releases/initial and replaces
#      it with a symlink, so releases can be switched atomically
#   3. installs deploy/fc-terminal-deploy to /usr/local/bin (root-owned)
#   4. lets apps run exactly `systemctl restart fc-terminal` via sudo
#   5. adds the deploy PUBLIC key to ~apps/.ssh/authorized_keys, locked to
#      the deploy script with `restrict,command=...` (no shell, no forwarding)
#   6. restarts fc-terminal, checks /health, and prints the known_hosts line
#      for the DEPLOY_KNOWN_HOSTS GitHub secret

set -euo pipefail

APP_USER=apps
SERVICE=fc-terminal
LIVE=/srv/apps/terminal
BASE=/srv/apps/terminal-deploy
REPO_URL=https://github.com/mattipihlainen/terminal.git
SCRIPT_SRC="$(cd "$(dirname "$0")" && pwd)/fc-terminal-deploy"
PUBKEY="${1:-}"

say() { printf '\n== %s\n' "$*"; }
die() { printf 'ERROR: %s\n' "$*" >&2; exit 1; }

[ "$(id -u)" = 0 ] || die "run with sudo"
[[ "$PUBKEY" =~ ^ssh-(ed25519|rsa)\ [A-Za-z0-9+/=]+(\ .*)?$ ]] || die "pass the deploy PUBLIC key (one line starting ssh-ed25519) as the first argument"
id "$APP_USER" >/dev/null 2>&1 || die "user $APP_USER does not exist"
systemctl cat "$SERVICE" >/dev/null 2>&1 || die "service $SERVICE not found"
[ -f "$SCRIPT_SRC" ] || die "cannot find $SCRIPT_SRC"
SYSTEMCTL="$(command -v systemctl)"
[ "$SYSTEMCTL" = /usr/bin/systemctl ] || [ -x /usr/bin/systemctl ] || die "expected /usr/bin/systemctl"

say "1. repo clone and release folders"
install -d -o "$APP_USER" -g "$APP_USER" -m 755 "$BASE" "$BASE/releases"
if [ ! -d "$BASE/repo/.git" ]; then
  sudo -u "$APP_USER" git clone --quiet "$REPO_URL" "$BASE/repo"
fi
sudo -u "$APP_USER" git -C "$BASE/repo" fetch --quiet origin main

say "2. switch $LIVE to a symlink"
if [ -L "$LIVE" ]; then
  echo "already a symlink -> $(readlink "$LIVE")"
else
  [ -d "$LIVE" ] || die "$LIVE is missing"
  [ -e "$BASE/releases/initial" ] && die "$BASE/releases/initial already exists; check by hand"
  mv "$LIVE" "$BASE/releases/initial"
  chown -R "$APP_USER:$APP_USER" "$BASE/releases/initial"
  touch "$BASE/releases/initial/.ready"
  sudo -u "$APP_USER" ln -sfn "$BASE/releases/initial" "$BASE/current"
  ln -s "$BASE/current" "$LIVE"
  echo "$LIVE -> $BASE/current -> releases/initial"
fi

say "3. deploy script"
install -o root -g root -m 755 "$SCRIPT_SRC" /usr/local/bin/fc-terminal-deploy
echo "installed /usr/local/bin/fc-terminal-deploy"

say "4. sudo rule (restart $SERVICE only)"
SUDOERS=/etc/sudoers.d/fc-terminal-deploy
printf '%s ALL=(root) NOPASSWD: /usr/bin/systemctl restart %s\n' "$APP_USER" "$SERVICE" > "$SUDOERS.tmp"
chmod 440 "$SUDOERS.tmp"
visudo -cf "$SUDOERS.tmp" >/dev/null || die "sudoers rule failed validation"
mv "$SUDOERS.tmp" "$SUDOERS"
echo "installed $SUDOERS"

say "5. deploy key for $APP_USER"
APP_HOME="$(getent passwd "$APP_USER" | cut -d: -f6)"
APP_SHELL="$(getent passwd "$APP_USER" | cut -d: -f7)"
case "$APP_SHELL" in
  */nologin|*/false)
    # sshd runs forced commands through the user's shell.
    usermod -s /bin/bash "$APP_USER"
    echo "changed $APP_USER shell from $APP_SHELL to /bin/bash (key login stays limited to the deploy script)"
    ;;
esac
install -d -o "$APP_USER" -g "$APP_USER" -m 700 "$APP_HOME/.ssh"
AK="$APP_HOME/.ssh/authorized_keys"
touch "$AK"
KEYBODY="$(echo "$PUBKEY" | awk '{print $2}')"
if grep -q "$KEYBODY" "$AK"; then
  echo "key already present"
else
  printf 'restrict,command="/usr/local/bin/fc-terminal-deploy" %s\n' "$PUBKEY" >> "$AK"
  echo "key added"
fi
chown "$APP_USER:$APP_USER" "$AK"
chmod 600 "$AK"

say "6. restart and check"
systemctl restart "$SERVICE"
sleep 3
sudo -u "$APP_USER" env SSH_ORIGINAL_COMMAND=status /usr/local/bin/fc-terminal-deploy
sudo -u "$APP_USER" sudo -n -l /usr/bin/systemctl restart "$SERVICE" >/dev/null && echo "sudo rule works for $APP_USER"

say "Done. Add these two GitHub secrets to mattipihlainen/terminal (Settings > Secrets and variables > Actions):"
echo "DEPLOY_HOST        = $(hostname -I | awk '{print $1}')"
echo "DEPLOY_KNOWN_HOSTS = (the line below)"
for f in /etc/ssh/ssh_host_ed25519_key.pub; do
  [ -f "$f" ] && echo "$(hostname -I | awk '{print $1}') $(cut -d' ' -f1,2 "$f")"
done
echo "DEPLOY_SSH_KEY     = the PRIVATE half of the deploy key (never put it on this box)"
