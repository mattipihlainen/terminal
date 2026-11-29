# Automatic deploys to the OVH apps box

After a one-time setup, every merge to `main` is tested and deployed to
`fc-terminal` by GitHub Actions. That includes the family's private settings
(trips, birthdays, chores), which travel encrypted. Claude can then make any
change by opening and merging a pull request, with no shell on the box.

## One-time setup (one command, three secrets)

On the box, as `ubuntu`:

```sh
cd /tmp && rm -rf terminal-setup
git clone https://github.com/mattipihlainen/terminal.git terminal-setup
sudo bash terminal-setup/deploy/install-deploy-access.sh
```

The script installs `git`/`age` if missing and makes the box's private
settings key and a deploy key. It locks everything down and deploys the
current `main`. At the end it prints three values. Add each one in
github.com/mattipihlainen/terminal → Settings → Secrets and variables →
Actions → **New repository secret**:

| Secret | Value |
| --- | --- |
| `DEPLOY_HOST` | the IP it prints |
| `DEPLOY_KNOWN_HOSTS` | the `IP ssh-ed25519 AAAA…` line it prints |
| `DEPLOY_SSH_KEY` | the private key block it prints (all lines, including BEGIN/END) |

The private deploy key is printed once and is not kept on the box. After
pasting it into GitHub, clear the terminal.

That is all. Tell Claude it's done.

## What the setup allows, and nothing more

- The deploy key logs in as `apps` and can only run
  `/usr/local/bin/fc-terminal-deploy` (`restrict,command=…`). It gets no
  shell and no port forwarding.
- That script accepts only `deploy <sha>` (a commit on `main`), `rollback`
  and `status`.
- `apps` gets one sudo rule: `systemctl restart fc-terminal`.
- A deploy builds the commit in a fresh folder and decrypts the private
  settings into it (mode 600). It then switches `/srv/apps/terminal` to it,
  restarts, and checks `/health` for the new version. If the check fails, it
  switches back to the previous release.

## Private settings

- `private/config.json.age` in the repo is encrypted to the box's age key
  (`/srv/apps/terminal-deploy/private/age.key`, which never leaves the box).
  Only the box can read it. Anyone with the public recipient in
  `private/recipient.txt` can write a new one.
- To change trips, birthdays, chores or school settings: write the plain
  JSON to the gitignored `private/config.json`, run `npm run private:lock`,
  and commit only `private/config.json.age`. Merging deploys it.
- The plain file is never committed. The repo holds only the encrypted copy.

## Day to day

- Merge to `main` → tests → deploy → health check (or automatic rollback).
- Actions → "Test and deploy" → **Run workflow** gives `deploy`, `rollback`
  or `status`.

## Revoking

Delete the `restrict,command=…fc-terminal-deploy` line from
`~apps/.ssh/authorized_keys` and remove the GitHub secrets. To stop private
settings being readable, delete `/srv/apps/terminal-deploy/private/age.key`.
