#!/usr/bin/env bash
# One-time setup on the OVH apps box so GitHub Actions (and Claude, by
# merging pull requests) can deploy fc-terminal with no shell access.
#
# Run as root from a fresh checkout of this repo:
#
#   cd /tmp && rm -rf terminal-setup && git clone https://github.com/mattipihlainen/terminal.git terminal-setup
#   sudo bash terminal-setup/deploy/install-deploy-access.sh
#
# Optional argument: an existing deploy PUBLIC key ('ssh-ed25519 AAAA...').
# Without it, a deploy key pair is made here, the public half is installed,
# and the private half is printed ONCE for the DEPLOY_SSH_KEY GitHub secret
# and then deleted from the box.
#
# Safe to run again. Steps:
#   1. installs git/age if missing, clones the public repo (owned by apps)
#   2. makes /srv/apps/terminal a symlink to the live release
#   3. makes the box's age key for private settings (never leaves the box)
#   4. installs /usr/local/bin/fc-terminal-deploy (root-owned)
#   5. one sudo rule: apps may run `systemctl restart fc-terminal`
#   6. deploy key for apps, locked with restrict,command=... (no shell)
#   7. deploys the current main, then prints the three GitHub secrets

set -euo pipefail

APP_USER=apps
SERVICE=fc-terminal
LIVE=/srv/apps/terminal
BASE=/srv/apps/terminal-deploy
REPO_URL=https://github.com/mattipihlainen/terminal.git
SCRIPT_SRC="$(cd "$(dirname "$0")" && pwd)/fc-terminal-deploy"
PUBKEY="${1:-}"
PRIVATE_TO_PRINT=""

say() { printf '\n== %s\n' "$*"; }
die() { printf 'ERROR: %s\n' "$*" >&2; exit 1; }
as_app() { sudo -u "$APP_USER" -H "$@"; }

[ "$(id -u)" = 0 ] || die "run with sudo"
id "$APP_USER" >/dev/null 2>&1 || die "user $APP_USER does not exist"
systemctl cat "$SERVICE" >/dev/null 2>&1 || die "service $SERVICE not found"
[ -f "$SCRIPT_SRC" ] || die "cannot find $SCRIPT_SRC"
[ -x /usr/bin/systemctl ] || die "expected /usr/bin/systemctl"
if [ -n "$PUBKEY" ]; then
  [[ "$PUBKEY" =~ ^ssh-(ed25519|rsa)\ [A-Za-z0-9+/=]+(\ .*)?$ ]] || die "the argument must be a PUBLIC key line starting ssh-ed25519"
fi

say "1. tools and repo clone"
missing=""
command -v git >/dev/null || missing="$missing git"
command -v age >/dev/null || missing="$missing age"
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
RECIPIENT="$(age-keygen -y "$BASE/private/age.key")"
echo "public recipient: $RECIPIENT"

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

say "6. deploy key for $APP_USER"
if [ -z "$PUBKEY" ]; then
  tmp="$(mktemp -d)"
  ssh-keygen -q -t ed25519 -N "" -C terminal-deploy -f "$tmp/terminal_deploy"
  PUBKEY="$(cat "$tmp/terminal_deploy.pub")"
  PRIVATE_TO_PRINT="$(cat "$tmp/terminal_deploy")"
  shred -u "$tmp/terminal_deploy" 2>/dev/null || rm -f "$tmp/terminal_deploy"
  rm -rf "$tmp"
  echo "made a new deploy key pair (private half printed at the end, not kept here)"
fi
APP_HOME="$(getent passwd "$APP_USER" | cut -d: -f6)"
APP_SHELL="$(getent passwd "$APP_USER" | cut -d: -f7)"
case "$APP_SHELL" in
  */nologin|*/false)
    # sshd runs forced commands through the user's shell.
    usermod -s /bin/bash "$APP_USER"
    echo "changed $APP_USER shell from $APP_SHELL to /bin/bash (its only key is locked to the deploy script)"
    ;;
esac
install -d -o "$APP_USER" -g "$APP_USER" -m 700 "$APP_HOME/.ssh"
AK="$APP_HOME/.ssh/authorized_keys"
touch "$AK"
KEYBODY="$(echo "$PUBKEY" | awk '{print $2}')"
if grep -qF "$KEYBODY" "$AK"; then
  echo "key already present"
else
  printf 'restrict,command="/usr/local/bin/fc-terminal-deploy" %s\n' "$PUBKEY" >> "$AK"
  echo "key added"
fi
chown "$APP_USER:$APP_USER" "$AK"
chmod 600 "$AK"

say "7. deploy current main"
MAIN_SHA="$(as_app git -C "$BASE/repo" rev-parse origin/main)"
as_app env SSH_ORIGINAL_COMMAND="deploy $MAIN_SHA" /usr/local/bin/fc-terminal-deploy
as_app env SSH_ORIGINAL_COMMAND=status /usr/local/bin/fc-terminal-deploy

HOST_IP="$(hostname -I | awk '{print $1}')"
say "Done. Add these three secrets to github.com/mattipihlainen/terminal"
echo "   (Settings > Secrets and variables > Actions > New repository secret)"
echo
echo "DEPLOY_HOST:"
echo "$HOST_IP"
echo
echo "DEPLOY_KNOWN_HOSTS:"
echo "$HOST_IP $(cut -d' ' -f1,2 /etc/ssh/ssh_host_ed25519_key.pub)"
echo
if [ -n "$PRIVATE_TO_PRINT" ]; then
  echo "DEPLOY_SSH_KEY (copy all lines including BEGIN/END; it is not stored on this box):"
  echo "$PRIVATE_TO_PRINT"
else
  echo "DEPLOY_SSH_KEY: the private half of the key you passed in"
fi
echo
echo "Then tell Claude it is done. Claude runs 'status' from GitHub Actions,"
echo "reads the public recipient ($RECIPIENT), and takes it from there."
