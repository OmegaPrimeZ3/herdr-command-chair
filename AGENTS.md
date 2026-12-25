# Working on Command Chair

A layout and a mod for the [Herdr](https://herdr.dev) desktop app. The mod is plain JavaScript
drawn with gpui-kit and run in QuickJS inside the app. `docs/manual.md` says what everything does and
`docs/developing.md` what each file is for: read both before changing anything.

## Commands

```sh
npm test                 # everything that can run in Node, with real Git repositories
herdr-app check "$PWD/mods/command-chair"   # loads and draws the mod; needs the app running
npm run art              # redraws mods/command-chair/art from tools/build-art.mjs
```

`tools/install.sh` copies the mod into the running app, and `tools/drill.mjs` presses its buttons
in the simulation. There is one app window and a person may be using it: only run these when you
were told the window is yours.

## Herdr

- Its guide and types are in the Herdr home, usually `~/.config/herdr-app`: `AGENTS.md` (long: search
  it), `herdr.d.ts` and `gpui-kit.d.ts`. Look things up there; don't guess an API.
- No Node, DOM, `setTimeout` or `btoa` in the mod. Use `cx.timer`, `cx.spawn`, `exec` and `fetch`.
- Every callback gets its own `cx`. Never keep one for later.
- `props()` is about the pane that asks. In a dialog, keep what it returned in `init`.
- `setShared` redraws every pane. Don't call it on a key press or on every tick.
- A mod's module code is shared by all its panes. Keep a pane's state in its instance.
- Don't use the `loop()` animation: it costs a third of the app's work. `spin()` is nearly free.
- Virtual lists take clicks for a whole row only.

## How the code is made

- SOLID, DRY, KISS, YAGNI. Small modules, each starting with a comment that says what it's for.
  Other comments only say what the code can't.
- Decisions go in modules without Herdr imports ("Pure" in the table of `docs/developing.md`), tested in `test/`.
  Anything that runs Git is tested on real repositories. See `test/merge.test.js` for how `herdr` is
  replaced, and `test/panelwork.test.js` for testing whole panels.
- A fix starts with a test that fails.
- No dependencies.
- Text people see is short, plain and says what to do next. No jargon, no exclamation marks.
- Trackers are in `trackers/` and places with pull requests in `forges/`. Their `index.js` holds the
  contract; nothing outside asks which one it is by name.

## What must never happen

- Losing work: check again right before writing, staging, merging, pushing or deleting that things are
  still as they were shown, and refuse with a sentence if not.
- Typing into an agent that waits for an answer: text could approve something. `hc send` refuses, and is
  never forced.
- Giving an agent other people's words as its orders. Tell it where to read them.
- A token in a file, a log, a command line, or sent to a host it isn't for.
- Anything in the simulation reaching a real agent, repository or service.
