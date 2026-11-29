# Automatic deploys to the OVH apps box

Every push to `main` runs the tests in GitHub Actions and then deploys to
`fc-terminal` on the OVH apps box. Nobody copies files by hand.

## How it works

- `.github/workflows/deploy.yml` runs `npm test`, then connects as
  `apps@<box>` with a **deploy-only SSH key** stored as a GitHub secret.
- On the box, that key is locked in `~apps/.ssh/authorized_keys` with
  `restrict,command="/usr/local/bin/fc-terminal-deploy"`. It cannot open a
  shell, forward ports or run anything else.
- `fc-terminal-deploy` only accepts `deploy <sha>`, `rollback` or `status`.
  For a deploy it:
  1. checks that the commit is on `main` of the public GitHub repo,
  2. builds it in a fresh folder (`git archive`, then `npm ci --omit=dev`),
  3. switches the `current` symlink and restarts `fc-terminal`,
  4. waits for `/health` to report the new version, and switches back to
     the previous release if it doesn't within 40 seconds.
- The only root power `apps` gets is `sudo systemctl restart fc-terminal`.
- Releases live in `/srv/apps/terminal-deploy/releases/<sha>` (the last 5 are
  kept). `/srv/apps/terminal` becomes a symlink to the live one. The env file
  `/etc/fc-apps/terminal.env` is not touched.

Manual runs: in the **Actions** tab, open "Test and deploy" and click **Run
workflow**. Choose `deploy` (current main), `rollback` or `status`.

## One-time setup (about five minutes)

1. **Make the deploy key** somewhere other than the box, e.g. on a Mac:

   ```sh
   ssh-keygen -t ed25519 -N "" -C terminal-deploy -f terminal_deploy
   ```

   This gives `terminal_deploy` (private) and `terminal_deploy.pub` (public).

2. **On the box**, as `ubuntu`:

   ```sh
   cd /tmp && rm -rf terminal-setup
   git clone https://github.com/mattipihlainen/terminal.git terminal-setup
   sudo bash terminal-setup/deploy/install-deploy-access.sh "$(cat terminal_deploy.pub)"
   ```

   (Or paste the public key line in quotes instead of `$(cat ...)`.) The
   script is safe to run again. It ends by printing the values for step 3.

3. **GitHub secrets**: in mattipihlainen/terminal, go to Settings → Secrets and
   variables → Actions → New repository secret and add:

   | Secret | Value |
   | --- | --- |
   | `DEPLOY_HOST` | the box's IP, as printed |
   | `DEPLOY_KNOWN_HOSTS` | the `IP ssh-ed25519 AAAA…` line, as printed |
   | `DEPLOY_SSH_KEY` | the whole contents of the private `terminal_deploy` file |

   Then delete the private key file from the Mac. GitHub keeps the only copy.

4. **Test it**: Actions → Test and deploy → Run workflow → `status`.

Until the secrets exist, the workflow still runs the tests and skips the
deploy with a warning.

## Revoking

Delete the `restrict,command=...terminal-deploy` line from
`~apps/.ssh/authorized_keys` and remove the GitHub secrets.
