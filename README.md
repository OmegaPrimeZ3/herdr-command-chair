# Mothership

A sci-fi layout for the [Herdr](https://herdr.dev) app. Your coding agents become
glowing bodies on a live star map, with the helpers they launch in orbit around them.

![Mothership](layouts/mothership.png)

- **Every space is a sector** and every agent a body in it. Helpers started with
  `hc run` are linked to the agent that launched them.
- **Status is color and motion.** Working is cyan and turning, needs you is red and
  pulsing, finished is green, idle is grey.
- **Light means something happened.** A pulse travels out when an agent launches a
  helper and back when the helper finishes or exits. Nothing else makes one.
- **Status panes around the map:** the agent roster, the selected agent, and a log.
- **An alert in the title bar** takes you to the agent that has waited longest.
- **Git beside the terminals.** Stage, commit, switch or create a branch, fetch, pull and
  push, read any diff, and see the branch's pull request with its checks.
- **GitHub issues beside the terminals.** Read, write, comment, close, and start an agent
  on one, or send it to the selected agent.
- **Click a body** to go to its terminal. A helper without a pane opens as a peek.

## Needs

`git`, and the [`gh`](https://cli.github.com) command line logged in (`gh auth login`) for
issues and pull requests.

## Install

```sh
git clone https://github.com/OmegaPrimeZ3/herdr-mothership
cd herdr-mothership
tools/install.sh
herdr-app do layout.switch --name mothership
```

Run `tools/install.sh` again after pulling or editing: Herdr only reloads real files
inside its own folder, so the script copies them there.

To remove it, switch to another layout, then delete `layouts/mothership.json` and
`mods/mothership/` from `~/.config/herdr-app`.

## Controls

These are in the title bar and the command palette (search "Mothership"):

| Command | What it does |
|---|---|
| `mothership.expand` | Fills the window with the map, or brings the terminals back |
| `mothership.git` | Shows or hides Git |
| `mothership.issues` | Shows or hides issues |
| `mothership.motion` | Turns animation off or on |
| `mothership.demo` | Runs a labelled simulation, to see the map without agents. It clears the log |

They have no keys by default. To add some, put this in `~/.config/herdr-app/keys.json`:

```json
"layout:mothership": { "cmd-shift-m": "mothership.expand" }
```

## Git and issues

The dock on the right follows the focused terminal's repository. When that terminal isn't
in one, it lists the repositories under its folder; the one you pick is kept for the space.
Click its name to pick another.

- Pull only fast-forwards, and nothing force-pushes or discards changes.
- "Open a pull request" opens GitHub's form; you send it from there.
- An agent is given the issue's number and address, not its text, and reads it with `gh`.
- A started agent works in the repository's own folder. For a separate checkout, make a
  worktree from Herdr's + menu first and start it from there.

## Limits

- Issues come from github.com only. Another tracker is another module with the functions
  in `github.js`.

- Herdr reports who launched a helper, but not messages between agents, so the map
  doesn't show messages.
- The title bar leaves room for the macOS window buttons. It draws none of its own, so
  Linux and Windows have no minimize, maximize or close buttons in this layout.
- Animation costs some CPU. With one agent on the map, Herdr used about 9 to 16% of a
  core with motion on and 6 to 8% with it off, on the author's Mac.

## Working on it

```sh
npm test       # the fleet and map logic, in Node
npm run art    # redraws mods/mothership/art from tools/build-art.mjs
```

| File in `mods/mothership` | Its job |
|---|---|
| `fleet.js` | Who the agents are, who launched whom, what changed. Pure |
| `chart.js` | Where everything sits on the map. Pure |
| `state.js` | Reads Herdr and runs its commands for every pane |
| `map.js`, `roster.js`, `vitals.js`, `log.js`, `bar.js` | One pane each |
| `dock.js` | Finds the repository and holds the two panels |
| `gitpanel.js`, `issuespanel.js`, `panel.js` | Git, issues, and what they share |
| `diff.js` | The diff dialog |
| `repo.js`, `github.js` | Every `git` and `gh` command |
| `gitmodel.js` | Reads what they print. Pure |
| `kit.js` | Shared drawing pieces |
| `demo.js` | The simulation's script |

The mod runs `git`, `gh`, `hc` and `find`. It reaches the network only through `git` and
`gh`, with your own login.
