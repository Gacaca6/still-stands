#!/usr/bin/env bash
# Does what the README tells a new user to do, then uses the app over HTTP. Run it on a computer that has never had Meko.
set -euo pipefail
cd "$(dirname "$0")/.."
npm start > /tmp/still-stands.log 2>&1 &
trap 'cat /tmp/still-stands.log' ERR
for _ in $(seq 1 180); do curl -fs http://localhost:8080/ -o /dev/null && break; sleep 1; done
curl -fs http://localhost:8080/ | grep -q 'The AI answer wasn'
api() { curl -fsS --max-time 60 "$@"; }
S=http://localhost:8080/api/spaces
ID=$(api -X POST $S | node -pe 'JSON.parse(require("fs").readFileSync(0)).id')
for _ in 1 2 3 4; do api -X POST "$S/$ID/next" -o /dev/null; done
api -X POST "$S/$ID/check" -d '{"text":"https://doi.org/10.1007/s00404-015-3767-1 and https://doi.org/10.1002/uog.9093"}' | node -e '
  const { answers, checks, decisions, allClear } = JSON.parse(require("fs").readFileSync(0)).state
  const got = [answers.map((a) => a.versions.length).join(), answers[0].versions.at(-1).estimate.toFixed(2), checks[0].sources.map((s) => s.status).join(), decisions.length, !!allClear].join(" | ")
  console.log(got); if (got !== "3,2,1 | 0.80 | withdrawn,clear | 31 | true") process.exit(1)'
api "$S/$ID/report" | grep -c 'Conclusion changed'
echo "A new user can start it and use it."
