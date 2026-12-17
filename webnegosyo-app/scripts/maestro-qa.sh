#!/usr/bin/env bash
# Run the merchant app's Maestro flows against a QA store (npm run qa:store -- create), once per login.
#
#   webnegosyo-app/scripts/maestro-qa.sh                    # newest QA store, owner then cashier
#   QA_STORE=<slug> ACCOUNTS="owner kitchen" webnegosyo-app/scripts/maestro-qa.sh
#
# Needs: Java (brew install openjdk), Maestro (~/.maestro/bin/maestro), a booted iOS simulator (or Android
# emulator) with the merchant app installed. Writes screens + JUnit into $EVIDENCE/app/<login>/.
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/../.." && pwd)"
APP="$ROOT/webnegosyo-app"
MAESTRO="${MAESTRO:-$HOME/.maestro/bin/maestro}"
EVIDENCE="${EVIDENCE:-$ROOT/test-results/verify/app-$(date +%Y%m%d-%H%M%S)}"
ACCOUNTS="${ACCOUNTS:-owner cashier}"

# Homebrew's openjdk is keg-only: use it when the system java is the macOS stub.
for jdk in /opt/homebrew/opt/openjdk /usr/local/opt/openjdk; do [[ -x "$jdk/bin/java" ]] && export PATH="$jdk/bin:$PATH" && break; done
command -v java >/dev/null 2>&1 && java -version >/dev/null 2>&1 || { echo "maestro-qa: Java is missing (brew install openjdk) — app pass INCONCLUSIVE" >&2; exit 3; }
[[ -x "$MAESTRO" ]] || { echo "maestro-qa: Maestro is missing (curl -Ls https://get.maestro.mobile.dev | bash) — app pass INCONCLUSIVE" >&2; exit 3; }
if ! xcrun simctl list devices booted 2>/dev/null | grep -q Booted && ! (command -v adb >/dev/null && adb devices | grep -q 'device$'); then
  echo "maestro-qa: no booted simulator/emulator — app pass INCONCLUSIVE" >&2; exit 3
fi

MANIFEST="$(cd "$ROOT" && node -e '
const fs=require("fs"),p=require("path");const dir="scripts/qa-store/.stores";
const want=process.env.QA_STORE;const files=fs.existsSync(dir)?fs.readdirSync(dir).filter(f=>f.endsWith(".json")):[];
const all=files.map(f=>JSON.parse(fs.readFileSync(p.join(dir,f),"utf8"))).sort((a,b)=>b.createdAt.localeCompare(a.createdAt));
const m=want?all.find(x=>x.slug===want):all[0]; if(!m){process.exit(1)} console.log(p.resolve(dir, m.slug+".json"))')" || { echo "maestro-qa: no QA store manifest (npm run qa:store -- create)" >&2; exit 1; }

status=0
for key in $ACCOUNTS; do
  read -r EMAIL PASSWORD < <(node -e 'const m=require(process.argv[1]);const a=m.accounts.find(x=>x.key===process.argv[2]);if(!a)process.exit(1);console.log(a.email+" "+a.password)' "$MANIFEST" "$key")
  out="$EVIDENCE/app/$key"; mkdir -p "$out"
  echo "── $key ($EMAIL)"
  "$MAESTRO" test -e EMAIL="$EMAIL" -e PASSWORD="$PASSWORD" "$APP/.maestro/helpers/sign-in-qa-store.yaml" --format junit --output "$out/sign-in.xml" || { status=1; continue; }
  "$MAESTRO" test "$APP/.maestro" --format junit --output "$out/flows.xml" --test-output-dir "$out" || status=1
done
echo "app evidence: $EVIDENCE/app"
exit $status
