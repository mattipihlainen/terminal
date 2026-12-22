#!/usr/bin/env bash
# Encrypt the private family settings for the box:
#   private/config.json (plain, gitignored, never committed)
#   -> private/config.json.age (committed; only the box can decrypt it)
#
#   npm run private:lock [path/to/plain-config.json]
#
# The recipient (the box's PUBLIC age key) is in private/recipient.txt; it
# comes from the deploy `status` output. Anyone can encrypt with it, nobody
# but the box can decrypt.

set -euo pipefail
cd "$(dirname "$0")/.."

plain="${1:-private/config.json}"
recipient_file=private/recipient.txt

command -v age >/dev/null || { echo "age is not installed (apt-get install age)"; exit 1; }
[ -f "$recipient_file" ] || { echo "missing $recipient_file (the box's public age key)"; exit 1; }
[ -f "$plain" ] || { echo "missing $plain"; exit 1; }

node -e '
  const allowed = ["TRIPS", "BIRTHDAYS", "CHORES", "SCHOOL_BUS_SCHOOLS", "SCHOOL_BUS_RUNS", "COUNTDOWN_KEYWORDS", "POLL_TOKEN", "LEGACY_WEATHER"];
  const config = JSON.parse(require("fs").readFileSync(process.argv[1], "utf8"));
  const unknown = Object.keys(config).filter((k) => !allowed.includes(k));
  if (unknown.length) { console.error("unknown keys: " + unknown.join(", ")); process.exit(1); }
  if (config.TRIPS && !Array.isArray(config.TRIPS)) { console.error("TRIPS must be a list"); process.exit(1); }
  console.log("ok: " + Object.keys(config).join(", "));
' "$plain"

recipient="$(grep -v '^#' "$recipient_file" | grep -m1 '^age1')"
age -r "$recipient" -o private/config.json.age "$plain"
echo "wrote private/config.json.age for $recipient"
