# Private family settings (encrypted)

- `config.json.age`: trips, birthdays, chores and school settings, encrypted
  so only the screen's server can read them. This is the only form that is
  ever committed.
- `recipient.txt`: the server's public age key, used to encrypt. It is safe
  to publish.
- `config.json`: the plain version, gitignored. Encrypt it with
  `npm run private:lock`.

See `deploy/SETUP.md`.
