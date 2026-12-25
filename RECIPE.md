# Command Chair

An all-in-one command chair for your agents, their sub-agents, Git and issue tracking. A live map shows
who's working, who's stuck and which sub-agents belong to whom. Start an agent on a GitHub, GitLab, Jira or
Shortcut issue, answer its questions, read the diff, run your tests, then commit, open the pull request and
merge, all in the same window. Swap the map for a board, a timeline or a wall of every agent's screen.

![Command Chair](preview.png)

## Key features

- **Agents and sub-agents**: each agent is on the map with its sub-agents in orbit. One that needs you turns
  red; click it, answer in its terminal, and carry on. Message several at once.
- **Four views**: map, board, timeline, and a wall of every agent's screen.
- **Git**: stage, commit, stash, switch, pull, push and merge. Comment on a line of a diff and the comment goes to
  the agent. A red line on the map joins two agents changing the same file.
- **Issues**: GitHub, GitLab, Jira and Shortcut. Start an agent on an issue in its own worktree and branch, or
  queue several.
- **Checks and reviews**: run your tests on an agent's branch, have a second agent review it, and send back the
  findings you pick.
- **Pull requests**: open one, follow its checks and comments, merge it, or review someone else's.

## What you see

- **Title bar**, 44px, drawn by the layout and dragging the window: the logo and "Command Chair", a pill
  for each tab (those that don't fit behind "n more"), a filled red "1 agent needs you" when one waits,
  counts by state above zero with errors by themselves, Find, a framed "Start an agent", "Git" and
  "Issues" switches filled while their panel shows, and "⋯" for settings and help. A narrow bar drops
  count words, then the name and labels, then the counts. Where the system draws no window buttons,
  they come last.
- **View header**, 34px on the map, board, timeline and wall: a framed switch between the four (all
  labelled from 800px, the shown one from 640, one button with a menu below), the view's own tools, the
  "Simulation" badge ("Sim" where tight) and expand, which reads "Show terminals" while expanded. Where
  narrow, the timeline's ranges are one button with a menu, and under 400px the board's filters take a row below.
- **Left column**, 252px (200 to 420): **Agents** (by space, helpers indented, each with its state, what
  it's doing and for how long), **Log** (220px), **Selected agent** (204px).
- **Middle**, two halves of equal weight with 8px between: the view on top (at least 174px high, 11px
  corners), the active tab's panes below, each with a 30px header.
- **Right column**, 312px (260 to 620): **Git** over **Issues**. Either can be hidden. Panels in both
  side columns fold to their 36px header.
- **Panels** have an `#0a101e` surface, a 1px `#1a2742` border and 10px corners on `#050914`. Text is
  `#e6eeff`, 11 to 14px. Numbers, keys and code are in the terminal's font.
- **The map** gives each space a sector with a hairline border over a night sky of two soft clouds and
  a few still stars. A lead agent is a disc with its program's icon, sized to the sector, with a turning double ring and a
  glow; helpers are half as big on an orbit, joined to it by a line. Under each: its name, its issue's key and
  what it's doing. White corner brackets mark the selected one.
- Four looks: Deep space (above), Ember (warm), Daylight (light) and High contrast.

## How it behaves

- **Working**: cyan `#4cc9ff`, rings and a beam of light turning. **Needs you**: red `#ff5470`, a faster
  beam and a "!". **Error**: red with a cross and no beam. **Finished**: green `#5ff0b0` with a check.
  **Idle**: grey `#7f8fb5`, an open ring, still. A state is always told by a mark too, never by color only.
- A pulse travels out along the line when an agent launches a helper, and back when the helper finishes.
- Clicking a body goes to its terminal. If it waits for the person, its live terminal opens over the
  window under a bar with the question's owner, and closes by itself once it's answered.
- Right-clicking one opens a message box: one text to one or several agents. One that waits for an
  answer can't be sent any, since text could approve something.
- **The board** has To do, Working, Needs you, Ready to review, In review and Merged. Cards move by
  themselves, from the agent's state, its worktree and its pull request. Each has one button: the next step.
  An issue can carry itself: its agent, the repository's checks, a second agent's review, and the fixes,
  until it's ready. Issues past the number allowed at once wait in a queue at the top of To do.
- **The timeline** has a row for each agent and colors its time by state. The waits stand out.
- **The wall** has a tile of read-only text for each agent, those waiting first.
- **Git** stages, commits, stashes, switches, fetches, pulls, pushes and merges, reads any diff and takes
  comments on its lines, and follows the pull request to its merge. Anything that could lose work checks
  the state again right before and refuses with a sentence.
- **Issues** lists them from GitHub, GitLab, Jira or Shortcut, and starts an agent on one in a worktree
  of its own.
- With no agents, the map says what it is and offers to start one or to run a simulation, in which every
  screen works on sample data and nothing real is started or sent.

## Built from

- `layouts/command-chair.json`: a column of the bar, a `deck` row and an 8px foot. The deck holds
  `sidebar` (roster, log, vitals), `center` and `side` (git, issues). In `center`, the row `strip` clips
  the corners of a `stack` named `stage` with the views as children, over the block `main` with the active tab.
- One mod, `command-chair`, drawing every block by its `role` prop: `bar`, `roster`, `log`, `vitals`,
  `map`, `board`, `timeline`, `wall`, `git`, `issues`; and in overlays `menu`, `reply`, `message`, `launch`, `find`,
  `settings`, `diff`, `conflict`, `review`, `prdiff`, `checks`, `feedback`, `summary`, `keys`. The shipped `pane` mod draws pane headers.
- From `herdr`: `agents()`, `terminals()` (helpers, and the true state of one with an error), `panes()`,
  `spaces()`, `focused()`, `layout()`, `shared()`/`setShared()`, `run()`, `openOverlay()`, `exec()`, `hc()`,
  `fetch()`, `nextCommand()`.
- Programs: `git`, `gh`, `hc`, and small ones every Mac and Linux has. Tokens of other trackers are kept
  in the macOS Keychain.
- Art: SVGs from `tools/build-art.mjs`, tinted by the colors of the look. The canvas draws only lines and stars.

## Watch out

- `agents()` calls an error "blocked". Only `terminals()` tells them apart, and only the latter has helpers.
- `loop()` animations redraw the window and cost a third of the app's work. Turn things with `spin()`,
  and fade a beam along its own length instead of pulsing it.
- `setShared()` redraws every block of every mod. Never on a key press or a tick.
- `props()` is about the block that asks. A dialog has to keep its own when it opens.
- Commands reach only blocks that are shown, so every view in the stack listens for them.
- A block starts when it's first shown. The map writes the log, so it's shown for a moment at the start
  even if another view was left open.
- Type into an agent only through `hc send`, never forced. A closed dialog's unfinished work is dropped,
  so the map, which is never closed, does the sending and the starting.
- A helper started with `hc run` has no pane: only its folder in `terminals()` says where it works.
- An issue's or a reviewer's words aren't given to an agent as its orders. It's told where to read them.
- Where `window().buttons` is true the bar has to draw them. Not tested on Linux and Windows. Trackers other than GitHub need macOS for their tokens.

## Done when

- The simulation (`command-chair.demo`) shows all five states on the map, a pulse for each launch and
  finish, a card in most columns of the board, and changes, a pull request and issues in the panels.
- A real agent appears on the map within a second of starting, and its helper beside it.
- Clicking one that asks something opens its terminal, and the window closes after the answer.
- An agent started on an issue works in a new worktree on `issue/<key>/<title>`.
- With the window idle and motion on, the app uses about a tenth of a processor core.
- `npm test` passes, and `herdr-app check` for the mod.
