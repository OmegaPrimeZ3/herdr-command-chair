# Orrery

A sci-fi layout for the [Herdr](https://herdr.dev) app. Your coding agents become
glowing bodies on a live star map, with the helpers they launch in orbit around them.

![Orrery](layouts/orrery.png)

- **Every space is a sector** and every agent a body in it. Helpers started with
  `hc run` are linked to the agent that launched them.
- **Status is color and motion.** Working is cyan and turning, needs you is red and
  pulsing, finished is green, idle is grey.
- **Light means something happened.** A pulse travels out when an agent launches a
  helper and back when the helper finishes or exits. Nothing else makes one.
- **Status panes around the map:** the agent roster, the selected agent, and a log.
- **An alert in the title bar** takes you to the agent that has waited longest.
- **Click a body** to go to its terminal. A helper without a pane opens as a peek.

## Install

```sh
git clone https://github.com/OmegaPrimeZ3/herdr-orrery
cd herdr-orrery
tools/install.sh
herdr-app do layout.switch --name orrery
```

Run `tools/install.sh` again after pulling or editing: Herdr only reloads real files
inside its own folder, so the script copies them there.

To remove it, switch to another layout, then delete `layouts/orrery.json` and
`mods/orrery/` from `~/.config/herdr-app`.

## Controls

These are in the title bar and the command palette (search "Orrery"):

| Command | What it does |
|---|---|
| `orrery.expand` | Fills the window with the map, or brings the terminals back |
| `orrery.motion` | Turns animation off or on |
| `orrery.demo` | Runs a labelled simulation, to see the map without agents. It clears the log |

They have no keys by default. To add some, put this in `~/.config/herdr-app/keys.json`:

```json
"layout:orrery": { "cmd-shift-m": "orrery.expand" }
```

## Limits

- Herdr reports who launched a helper, but not messages between agents, so the map
  doesn't show messages.
- The title bar leaves room for the macOS window buttons. It draws none of its own, so
  Linux and Windows have no minimize, maximize or close buttons in this layout.

- Animation costs some CPU. With one agent on the map, Herdr used about 9 to 16% of a
  core with motion on and 6 to 8% with it off, on the author's Mac.

## Working on it

```sh
npm test       # the fleet and map logic, in Node
npm run art    # redraws mods/orrery/art from tools/build-art.mjs
```

| File in `mods/orrery` | Its job |
|---|---|
| `fleet.js` | Who the agents are, who launched whom, what changed. Pure |
| `chart.js` | Where everything sits on the map. Pure |
| `state.js` | Reads Herdr and runs its commands for every pane |
| `map.js`, `roster.js`, `vitals.js`, `log.js`, `bar.js` | One pane each |
| `kit.js` | Shared drawing pieces |
| `demo.js` | The simulation's script |

The mod runs no programs and makes no network calls.
