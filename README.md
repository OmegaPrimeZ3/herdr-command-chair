# Command Chair

**An all-in-one command chair for your agents, their sub-agents, Git and issue tracking**, built for the
[Herdr](https://herdr.dev) app. See who's working, who's stuck and which sub-agents belong to whom. Start an
agent on an issue, answer its questions, read the diff, run your tests, then commit, open the pull request
and merge, all in the same window.

![The map, with Git and issues beside it](layouts/command-chair.png)

Works with any agent Herdr runs, such as Claude Code and Codex, and with GitHub, GitLab, Jira and Shortcut.

## Try it in a minute

```sh
git clone https://github.com/OmegaPrimeZ3/herdr-command-chair
cd herdr-command-chair
tools/install.sh
herdr-app do layout.switch --name command-chair
herdr-app do command-chair.demo
```

The last line starts a simulation with sample agents, Git and issues. Every screen works in it, and
nothing real is started or sent. Run it again to stop.

Or ask an agent running in Herdr: *"Add the layout at github.com/OmegaPrimeZ3/herdr-command-chair."*

It needs `git`, and the [`gh`](https://cli.github.com) command line, logged in, for GitHub. To go back,
switch to another layout (`ctrl-shift-l`), and to remove it run `tools/install.sh --remove`. To update, pull and
install again.

## One place, four views

| | |
|---|---|
| ![Map](docs/map.png) | **Map.** Every agent is a body with its helpers in orbit. A state has its own color, shape and motion, and a red line joins two agents changing the same file. |
| ![Board](docs/board.png) | **Board.** Issues move from To do to Merged by themselves, each with a button for the next step. It says which branches won't merge, before anyone tries. |
| ![Timeline](docs/timeline.png) | **Timeline.** Who worked when, who waited for you, and for how long. |
| ![Wall](docs/wall.png) | **Wall.** The end of every agent's screen side by side, those waiting for you first. |

## What you can do from the chair

**Run agents**
- Start one on a task or an issue, in this checkout or in a new worktree with a branch of its own.
- Tick several issues: as many start as you allow at once, and the rest wait in a queue.
- Answer the one that waits: its live terminal opens over what you're doing, and closes once it's answered.
- Message one or several at once. Keep instructions you use again.
- See how full an agent's context is, for Claude Code and Codex.

**Trust the work**
- Click any line of a diff to comment on it, and send all comments to the agent that wrote it.
- Run your tests on an agent's branch, by hand or each time one finishes.
- Have a second agent review the first, and send back only the findings you tick.
- Or let an issue carry itself through checks, review and fixes until it's ready for you.

**Ship it**
- Stage files or single hunks, commit, stash, switch, pull, push and merge, with conflicts settled side by side.
- Undo an agent's last turn from a checkpoint, once you turn those on.
- Open a pull request, follow its checks and comments, and merge it.
- Review the ones that wait for you: read, comment on lines, and send it as one review.
- Copy a summary of the day as Markdown.

**Find your way**
- Find anything: agents, issues, branches, files and commands, in one box.
- Four looks: Deep space, Ember, Daylight and High contrast.

![Four looks](docs/looks.png)

## What it won't do

- Type into an agent that's waiting for an answer: text could approve something.
- Give an agent other people's words as its orders. It's told where to read an issue or a comment.
- Push, merge, open a pull request, post a comment or delete anything without your press.
- Force-push, ever.
- Send anything about you or your code anywhere but to the services you use it with. It has no server
  and no tracking.

## More

- **[The manual](docs/manual.md)**: every command, view and setting, and the limits.
- **[Working on it](docs/developing.md)**: how it's built, tests, and what each file is for.
- **[The recipe](RECIPE.md)**: what an agent needs to build one like it.

## License

[MIT](LICENSE)
