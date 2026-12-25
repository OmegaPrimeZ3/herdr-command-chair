import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { GROUPS, keyText, listed, snippet } from "../mods/command-chair/keysmodel.js";

const mod = JSON.parse(readFileSync(new URL("../mods/command-chair/mod.json", import.meta.url), "utf8"));
const bind = (section, keys, action) => ({ section, keys, action });
const rows = (groups) => groups.flatMap((g) => g.rows);
const row = (groups, command) => rows(groups).find((r) => r.command === command);

test("every command in mod.json is listed once, and nothing else", () => {
  const commands = GROUPS.flatMap((g) => g.commands.map((c) => c.command));
  assert.deepEqual([...commands].sort(), mod.palette.map((p) => p.command).sort());
});

test("a command shows the keys that work in this layout", () => {
  const groups = listed([
    bind("global", "cmd-shift-m", "command-chair.expand"),
    bind("layout:command-chair", "ctrl-e", "command-chair.expand"),
    bind("layout:terminals", "cmd-shift-g", "command-chair.git"),
    bind("terminal", "cmd-shift-i", "command-chair.issues"),
  ], "", true);
  assert.deepEqual(row(groups, "command-chair.expand").keys, ["⇧⌘M", "⌃E"]);
  assert.deepEqual(row(groups, "command-chair.git").keys, []);
  assert.deepEqual(row(groups, "command-chair.issues").keys, []);
});

test("keys read as the machine writes them", () => {
  assert.equal(keyText("cmd-shift-/", true), "⇧⌘/");
  assert.equal(keyText("cmd--", true), "⌘-");
  assert.equal(keyText("ctrl-shift-enter", false), "Ctrl Shift Enter");
});

test("the line offered never takes a key that's in use, in any spelling", () => {
  const groups = listed([bind("global", "shift-cmd-m", "tab.new")], "", true);
  const offered = rows(groups).filter((r) => r.command).map((r) => r.offer);
  assert.ok(!offered.includes("cmd-shift-m"));
  assert.ok(offered.every(Boolean));
  assert.equal(new Set(offered).size, offered.length);
});

test("the line fits what keys.json already has for this layout", () => {
  const has = [bind("layout:command-chair", "cmd-shift-m", "command-chair.expand")];
  assert.equal(snippet(has, "cmd-shift-g", "command-chair.git").text, '"cmd-shift-g": "command-chair.git",');
  const none = snippet([], "cmd-shift-g", "command-chair.git");
  assert.equal(none.text, '"layout:command-chair": { "cmd-shift-g": "command-chair.git" },');
  assert.notEqual(none.where, snippet(has, "a", "b").where);
});

test("searching narrows by words, command or key, and drops empty groups", () => {
  const keys = [bind("global", "cmd-shift-m", "command-chair.expand")];
  assert.deepEqual(rows(listed(keys, "simulation", true)).map((r) => r.command), ["command-chair.demo"]);
  assert.ok(row(listed(keys, "⇧⌘M", true), "command-chair.expand"));
  assert.ok(row(listed(keys, "shift-m", true), "command-chair.expand"));
  assert.equal(listed(keys, "zzzz", true).length, 0);
  assert.ok(rows(listed(keys, "move between", true)).some((r) => !r.command));
});

test("a key this layout binds is no longer the global one's", () => {
  const groups = listed([
    bind("global", "cmd-shift-m", "command-chair.expand"),
    bind("layout:command-chair", "shift-cmd-m", "command-chair.git"),
    bind("global", "cmd-shift-i", "command-chair.issues"),
    bind("layout:command-chair", "cmd-shift-i", "command-chair.issues"),
  ], "", true);
  assert.deepEqual(row(groups, "command-chair.expand").keys, []);
  assert.deepEqual(row(groups, "command-chair.git").keys, ["⇧⌘M"]);
  assert.deepEqual(row(groups, "command-chair.issues").keys, ["⇧⌘I"]);
});

test("with no key left to suggest, the rows are still listed", () => {
  const offers = GROUPS.flatMap((g) => g.commands.map((c) => c.offer));
  const all = [...offers, ...[..."abcdefghijklmnopqrstuvwxyz"].map((l) => `ctrl-cmd-${l}`)];
  const groups = listed(all.map((k) => bind("global", k, "tab.new")), "", true);
  assert.equal(row(groups, "command-chair.git").offer, undefined);
  assert.deepEqual(row(groups, "command-chair.git").keys, []);
});
