// Made-up screens for the simulation's agents, fitting what each is doing. Pure.

const WORKING = {
  "lead-1": ["● Split the checkout redesign into four jobs.", "● designer, implementer, reviewer and qa are on them.", "  Waiting for their reports."],
  designer: ["● Read(src/checkout/PaymentStep.tsx)", "● Sketching the payment step: card, address, review.", "  Card fields first, saved cards above them."],
  implementer: ["• Edited src/checkout/cart.tsx (+42 -9)", "• Ran npm test -- cart", "  12 passed", "• Wiring the new total into the summary."],
  reviewer: ["● Bash(git diff main...HEAD)", "  9 files changed, 214 insertions, 61 deletions", "● Checking how the total is rounded."],
  qa: ["• Ran npm test", "  184 passed, 0 failed so far", "• Running the checkout flow tests."],
  "lead-2": ["• Reading logs for refund rf_1042.", "  webhook refund.updated arrived twice", "• Tracing where the second one is handled."],
  migrator: ["● Write(migrations/007_refund_events.sql)", "  create unique index on refund_events (event_id);", "● Checking it against a copy of the schema."],
  "lead-3": ["● Read(docs/api/refunds.md)", "● Documenting the refund endpoints."],
  "lead-4": ["● Update(src/cart.js)", "  Keeping the cart when a guest signs in.", "● Editing src/cart.js"],
  links: ["$ check-links docs/", "  Following 214 links.", "  137 of 214 checked, all reachable so far."],
};
const BLOCKED = ["● The fix needs the failed events sent again.", "", "  Bash command", "    ./scripts/replay-webhooks.sh --since 1h", "", "  Do you want to proceed?", "  ❯ 1. Yes", "    2. No, and say what to do instead"];
const DONE = ["● Finished. Tests pass and the branch is committed.", "  Nothing else is left to do."];
const IDLE = ["Ready for a task."];
const ERRORS = { links: ["$ check-links docs/", "  Following 214 links.", "  ✗ 404 docs/guides/webhooks.md", "  Stopped with an error."] };
// For an agent the simulation added without writing it a screen.
const ANY = ["● Working."];
const ANY_ERROR = ["✗ It stopped with an error."];

export function demoScreen(id, status) {
  const name = id.replace("demo-", "");
  const own = (screens, other) => (Object.hasOwn(screens, name) ? screens[name] : other);
  const stopped = { blocked: BLOCKED, done: DONE, idle: IDLE }[status];
  return (stopped ?? (status === "error" ? own(ERRORS, ANY_ERROR) : own(WORKING, ANY))).join("\n");
}
