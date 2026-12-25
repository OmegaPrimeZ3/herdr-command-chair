// The repository the simulation's Git and Issues panels work on. It's a real one
// in Herdr's data folder, made anew each time, with a remote and a merged
// worktree beside it.

import { appHome } from "herdr";
import { must } from "./repo.js";

/** Its remote, as far as trackers and forges know: ".invalid" is never a real host. */
export const DEMO_REMOTE = { host: "demo.invalid", path: "storefront" };
const FOLDER = "data/command-chair/demo";

export const demoRoot = () => `${appHome()}/${FOLDER}/storefront`;
export const isDemoRoot = (root) => root.endsWith(`/${FOLDER}/storefront`);

const SCRIPT = `
set -eu
rm -rf "$1"; mkdir -p "$1"; cd "$1"
export GIT_CONFIG_GLOBAL=/dev/null GIT_CONFIG_SYSTEM=/dev/null
git init -q --bare -b main origin.git
git init -q -b main storefront; cd storefront
git config user.name "Dana Reyes"; git config user.email dana@example.com; git config commit.gpgsign false
save() { git add -A; git commit -qm "$1"; }
mkdir -p src docs
printf 'export const total = (cart) =>\\n  cart.reduce((sum, item) => sum + item.price, 0);\\n' > src/cart.js
printf '# Storefront\\n\\nThe shop front.\\n' > docs/readme.md
printf 'export const tax = 0.08;\\n' > src/tax.js
save "Start the storefront"
printf 'export const refund = (order) => order.total;\\n' > src/refund.js
save "Add refunds"
git remote add origin "$1/origin.git"; git push -qu origin main
git switch -qc issue/117/refund-to-the-cent
printf 'export const refund = (order) => Math.round(order.total * 100) / 100;\\n' > src/refund.js
save "Refund to the cent"
git switch -q main; git merge -q --no-ff -m "Merge issue/117/refund-to-the-cent" issue/117/refund-to-the-cent; git push -q
git worktree add -q "$1/refund-to-the-cent" issue/117/refund-to-the-cent
git worktree add -q -b issue/126/show-tax-before-the-last-step "$1/show-tax" main
printf 'export const shown = true;\\n' > "$1/show-tax/src/total.js"
git -C "$1/show-tax" add -A; git -C "$1/show-tax" commit -qm "Show the tax early"
git switch -qc feat/tax
printf 'export const tax = 0.0825;\\nexport const rounded = (n) => Math.round(n * 100) / 100;\\n' > src/tax.js
save "Round the tax to a cent"; git push -qu origin feat/tax
git switch -q main
printf 'export const tax = 0.09;\\n' > src/tax.js
save "Raise the tax rate"; git push -q
git branch feat/checkout
printf 'export const pay = (order) => order.authorize();\\n' > src/pay.js
save "Authorize the payment"; git push -q
git switch -q feat/checkout
printf 'export const pay = async (order) => {\\n  await order.save();\\n};\\n' > src/pay.js
save "Add the payment step"
printf 'import { pay } from "./pay.js";\\n' > src/pay.test.js
save "Test the payment step"; git push -qu origin feat/checkout
printf '\\nTry a second card when the first is refused.\\n' >> docs/readme.md
git stash push -qm "Second card idea"
printf 'export const total = (cart) =>\\n  cart.reduce((sum, item) => sum + item.price * item.count, 0);\\n' > src/cart.js
printf 'export const receipt = (order) => order.id;\\n' > src/receipt.js; git add src/receipt.js
printf 'Ask about gift cards\\n' > notes.txt`;

export const makeDemoRepo = () => must("sh", ["-c", SCRIPT, "demo", `${appHome()}/${FOLDER}`]);
