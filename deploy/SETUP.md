# Automatic deploys to the OVH apps box

The box deploys the family TRMNL screen by itself. Every 2 minutes it checks
`main` on GitHub. When `main` has a new commit whose **test** check has
passed, the box builds it, switches to it, restarts `fc-terminal` and checks
`/health`. If the check fails, it rolls back. So a change goes live by
merging a pull request. Nothing pushes to the box, and there are no SSH keys
or GitHub secrets.

## One-time setup (one command, as `ubuntu`)

```sh
cd /tmp && rm -rf terminal-setup
git clone https://github.com/mattipihlainen/terminal.git terminal-setup
sudo bash terminal-setup/deploy/install-deploy-access.sh
```

It installs `git`/`age` if missing and moves `/srv/apps/terminal` into a
release folder behind a symlink. It makes the box's private settings key,
installs the deploy script, one sudo rule and the timer, and deploys the
current `main`. It is safe to run again.

## What the box can do, and nothing more

- The timer runs `/usr/local/bin/fc-terminal-deploy auto` as `apps` every 2 minutes.
- It deploys only commits on `main` of the public repo, and only after GitHub's
  `test` check passed on that exact commit.
- `apps` gets one sudo rule: `systemctl restart fc-terminal`.
- A commit that fails the health check is rolled back and not tried again.
  Merging a fix moves `main` and deploys that instead.
- Each release is built in a fresh folder: `git archive`, `npm ci --omit=dev`,
  and the private settings decrypted to mode 600. The env file
  `/etc/fc-apps/terminal.env` is not touched.

## Checking a deploy (no shell needed)

`https://terminal.51-255-45-141.sslip.io/health` → `deploy`:

- `release`: the commit that is live
- `last`: the last deploy result (`deployed`, `failed`, `skipped`), with the
  commit and time
- `private_recipient`: the box's public age key, used to encrypt private settings

On the box: `sudo -u apps fc-terminal-deploy status`, and
`journalctl -u fc-terminal-autodeploy -n 50`.

## Private settings

- `private/config.json.age` in the repo is encrypted to the box's age key
  (`/srv/apps/terminal-deploy/private/age.key`, which never leaves the box).
  Only the box can read it.
- To change trips, birthdays, chores or school settings: put the public
  recipient from `/health` in `private/recipient.txt`, and write the plain
  JSON to the gitignored `private/config.json`. Then run
  `npm run private:lock` and commit only the `.age` file. Merging deploys it.

## Manual control (on the box)

- Roll back: `sudo -u apps fc-terminal-deploy rollback`
- Pause auto-deploys: `sudo systemctl disable --now fc-terminal-autodeploy.timer`
- Remove everything: also delete `/etc/sudoers.d/fc-terminal-deploy` and
  `/usr/local/bin/fc-terminal-deploy`. To keep the current release, replace
  the `/srv/apps/terminal` symlink with a copy of its target.
