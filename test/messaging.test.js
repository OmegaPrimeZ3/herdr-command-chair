import test from "node:test";
import assert from "node:assert/strict";
import { deliver, nextSends, hcError, listed, messageKey, missed, summary, whyNot } from "../mods/command-chair/messaging.js";

const body = (id, status = "idle", hasPane = true) => ({ id, status, hasPane });

test("only an agent that can't be asking something is sent a message", () => {
  for (const status of ["working", "idle", "done"]) {
    assert.equal(whyNot(body("a", status)), null);
    assert.equal(whyNot(body("a", status, false)), null);
  }
  assert.equal(whyNot(body("a", "blocked")), "Needs an answer first");
  assert.equal(whyNot(body("a", "unknown")), null);
  assert.match(whyNot(body("a", "unknown", false)), /Doesn't say/);
});

test("one that runs inside another isn't offered", () => {
  const inner = { ...body("a#1"), inside: true };
  assert.match(whyNot(inner), /message that one/);
  assert.deepEqual(listed([body("a"), inner], "a", []).map((b) => b.id), ["a"]);
});

test("one failing doesn't stop the others, and a blocked one is never typed at", async () => {
  const typed = [];
  let kept;
  const post = async ({ work, onDone }) => {
    let error = null;
    try { await work(); } catch (e) { error = e.message; }
    onDone(error);
    return error;
  };
  const results = await deliver([body("gone"), body("asking", "blocked"), body("ok")], async (id) => {
    typed.push(id);
    if (id === "gone") throw new Error("no terminal");
  }, post, results => { kept = results; });
  assert.deepEqual(kept, results);
  assert.deepEqual(typed, ["gone", "ok"]);
  assert.deepEqual(results.map((r) => [r.body.id, r.error]), [["gone", "no terminal"], ["asking", "Needs an answer first"], ["ok", null]]);
  assert.deepEqual(missed(results).map((r) => r.body.id), ["gone", "asking"]);
  assert.match(summary(results), /^1 of 3 got it\./);
});

test("what hc prints becomes a reason, without its hint to force", () => {
  const said = (kind, message) => hcError(JSON.stringify({ error: { hint: "use --force", kind, message } }));
  assert.equal(said("not_found", "no terminal \"t9\""), "no terminal \"t9\"");
  assert.equal(said("blocked", "t9 is blocked"), "Needs an answer first");
  assert.equal(hcError("core is down\n"), "core is down");
  assert.ok(hcError(""));
});

test("the opened agent is listed first, and one that exited keeps its result", () => {
  const fleet = [body("a"), body("b")];
  const results = [{ body: body("x"), error: "no terminal" }, { body: body("a"), error: null }];
  assert.deepEqual(listed(fleet, "b", results).map((b) => b.id), ["b", "a", "x"]);
  assert.deepEqual(listed(fleet, null, []).map((b) => b.id), ["a", "b"]);
});

test("an earlier send reserves each possible recipient until Git identifies its agent", () => {
  const first = { to: "t1", running: true };
  const diff = { to: ["t1", "t2"] };
  const message = { to: "t2" };
  const other = { to: "t3" };
  assert.deepEqual(nextSends([first, diff, message, other]), [other]);
  assert.deepEqual(nextSends([diff, message, other]), [diff, other]);
  assert.deepEqual(nextSends([message]), [message]);
});

test("a message is the same only with the same text and recipients in any order", () => {
  const key = messageKey("Continue", ["a", "b"]);
  assert.equal(key, messageKey("Continue", new Set(["b", "a"])));
  assert.notEqual(key, messageKey("Continue", ["a"]));
  assert.notEqual(key, messageKey("Continue", ["a", "c"]));
  assert.notEqual(key, messageKey("Stop", ["a", "b"]));
});
