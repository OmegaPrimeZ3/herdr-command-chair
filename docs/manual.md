# The manual

[Command Chair](../README.md) in full. New here? Start there.

- [Needs](#needs)
- [Install](#install)
- [Controls](#controls)
  - [Find anything](#find-anything)
  - [Settings](#settings)
  - [Looks](#looks)
  - [Saved instructions](#saved-instructions)
  - [On the map with the keyboard](#on-the-map-with-the-keyboard)
  - [Context and tokens](#context-and-tokens)
  - [Making room](#making-room)
- [The board](#the-board)
- [The timeline](#the-timeline)
  - [Copy a work summary](#copy-a-work-summary)
- [The wall](#the-wall)
- [Git and issues](#git-and-issues)
  - [Local checks](#local-checks)
  - [Which branches conflict](#which-branches-conflict)
  - [Merging](#merging)
  - [One worktree per issue](#one-worktree-per-issue)
  - [Every worktree in one place](#every-worktree-in-one-place)
  - [From issue to ready](#from-issue-to-ready)
  - [A second opinion](#a-second-opinion)
  - [Reviewing other people's pull requests](#reviewing-other-peoples-pull-requests)
  - [Finishing a branch](#finishing-a-branch)
  - [Agents in each other's way](#agents-in-each-others-way)
  - [Choosing a tracker](#choosing-a-tracker)
- [Limits](#limits)

## At a glance

![The map expanded, with command-chair.expand](expanded.png)

- **Every space is a sector** and every agent a body in it. Helpers started with
  `hc run`, and sub-agents an agent runs inside itself, are linked to the agent that launched them.
- **Status is color, motion and shape.** Working turns, needs you is a red beacon with a "!",
  hit an error has a cross, finished a check, idle an open ring. Lists show the same shapes.
- **Four looks** to choose from: Deep space, Ember, Daylight and High contrast.
- **Find anything** with the magnifier in the title bar: agents, spaces, issues, worktrees,
  branches, changed files, commands and saved instructions, in one box as you type.
- **Light means something happened.** A pulse travels out when an agent launches a
  helper and back when the helper finishes or exits. Nothing else makes one.
- **A board in place of the map** shows the work: each issue moves from To do to Merged by itself.
- **A timeline in place of the map** shows who worked when, who waited for you and for how long.
- **A wall in place of the map** shows the end of every agent's screen, side by side.
- **Status panes beside the map:** the agent roster, a log, and the selected agent.
- **See who's running out of room.** How full an agent's context is and the tokens it has used,
  for Claude Code and Codex.
- **Come back to a summary.** After 3 minutes or more in another app, the log says who needs you, who hit
  an error, who finished and who exited meanwhile. Click a line to go there.
- **Answer from the map.** Click a red beacon, or the alert in the title bar, and that agent's
  live terminal opens over whatever you're doing. It closes once the agent has its answer. With
  others waiting, the bar says how many, and **Next** goes to the next, in the order they've waited.
  After an answer it offers **Next** for 4 seconds before closing, and never moves on by itself. Keys
  typed then reach no agent; if the same one asks again, click its terminal to answer.
- **Start an agent** with the button of that name in the title bar. Search installed agents and
  `hc` templates, enter a task, and choose a new tab here or a new space with its own
  worktree. The branch takes its name from the task, such as `task/fix-login`, with a
  number if needed. It starts from the same base and gets the same setup as an issue
  worktree. Templates start independently with their instructions followed by your task.
  The box remembers your choices and keeps the draft until you start.
- **Message one agent or several.** Right-click a body, or press the bubble on an agent's row. The box
  says who got it and who didn't. An agent waiting for an answer can't be sent one.
- **You can close the box after pressing Send.** The map finishes messages, diff comments, review findings
  and requests from Git and Issues in order for each agent. If a send fails after you close the
  box, a notice says why. A successful send clears only the draft or comments you sent.
  Reopen a message while it's sending to follow it. You can edit it again if it fails.
  After 90 seconds without a result, a notice asks you to check the agent. Nothing retries by itself.
- **Git beside the terminals.** Stage, commit, stash, switch or create a branch, fetch,
  pull, push and merge, read any diff, send an agent comments on its lines, and follow the branch's pull request from its checks to its merge.
- **Issues beside the terminals,** from GitHub, GitLab, Jira or Shortcut. Read, write, comment, close, and start an agent
  on one in its own worktree, or send it to the selected agent. The map shows each agent's issue.
- **Have another agent review the branch.** Its findings come back as a list, and the ones you tick
  go to the agent that did the work.
- **See who's waiting for your review,** read a pull request's diff, comment on its lines, have an
  agent read it first, and send it all as one review.
- **Or let an issue carry itself** from its agent through your checks, a review and the fixes, to
  ready for you. Off until you turn it on.
- **The first time, the map explains itself.** With no agent running it offers to start one or to
  watch the simulation, and names what's missing (`git`, `gh` and its login, a coding agent) with the
  command that gets it, on the machine of the space you're in. It goes once an agent runs, or with **Don't show again**.
- **A red line joins two agents changing the same files.** Point at its label to see which.
- **Click any other body** to go to its terminal. A helper without a pane opens as a peek.

## Needs

`git`. For GitHub issues and pull requests, the [`gh`](https://cli.github.com) command line
logged in (`gh auth login`). GitLab, Jira and Shortcut need an API token, and macOS to keep it.

## Install

```sh
git clone https://github.com/OmegaPrimeZ3/herdr-command-chair
cd herdr-command-chair
tools/install.sh
herdr-app do layout.switch --name command-chair
```

Run `tools/install.sh` again after pulling or editing: Herdr only reloads real files
inside its own folder, so the script copies them there.

To remove it, switch to another layout, then run `tools/install.sh --remove`. Your settings stay.

## Controls

The title bar has the shown space's tabs, the alert when an agent waits, how many agents are in each
state, **Find anything**, **Start an agent**, the **Git** and **Issues** switches and **⋯**, which opens
**Settings** and **Commands and keys**. A filled switch is an open panel.

- Tabs that don't fit are behind **more**, which has the most urgent mark of those it holds.
- Only counts above zero show. Errors are counted by themselves, apart from **done**.
- A narrow bar drops words before anything else: first the count words (point at the counts to read
  them), then the name and button labels, and under 900px the counts. The alert stays.

The top of the map, board, timeline and wall is the view's own header: a switch between the four, what
belongs to that view, and the button that fills the window with it. In a narrow one the switch is a
single button that lists the four, the timeline's ranges are one button too, and a very narrow board
puts its filters on a row below.

These are in the command palette (search "Command Chair"), and most have a button in one of those two:

| Command | What it does |
|---|---|
| `command-chair.expand` | Fills the window with the view, or brings the terminals back |
| `command-chair.board` | Shows the board with the issue queue and merge warnings, or the map again |
| `command-chair.timeline` | Shows the timeline in place of the map, or the map again |
| `command-chair.summary` | Opens a summary of this repository’s work to copy as Markdown |
| `command-chair.wall` | Shows the wall in place of the map, or the map again |
| `command-chair.reply` | Opens the agent that has waited longest, to answer it |
| `command-chair.keys` | Gives the map the keyboard. Expanding the map does too |
| `command-chair.launch` | Starts an agent or template here or in a new worktree, with **Saved** for reusable instructions |
| `command-chair.message` | Opens the message box with the selected agent ticked and **Saved** beside the draft. Sending continues after you close it |
| `command-chair.half` | Splits the height evenly between the map and the terminals |
| `command-chair.fit` | Keeps the map only as tall as its agents need |
| `command-chair.git` | Shows or hides Git, including local checks and merge warnings under the branch, and **Checkpoints…** in its **…** menu |
| `command-chair.issues` | Shows or hides Issues, where you can start or queue several agents |
| `command-chair.motion` | Turns animation off or on |
| `command-chair.settings` | Opens **Settings**, also behind **⋯** in the title bar |
| `command-chair.looks` | Opens **Settings** at **Look and agents**, also behind **Looks** in **Commands and keys** |
| `command-chair.find` | Opens **Find anything**, also behind the magnifier in the title bar. Suggested key: `cmd-k` |
| `command-chair.help` | Opens **Commands and keys**, also behind **⋯** in the title bar |
| `command-chair.demo` | Runs a labelled simulation with sample agents, Git and issues. Nothing in it is real or sent anywhere, and your log comes back after |

They have no keys by default. **Commands and keys** lists each with the key you gave it, or copies a
line that would give it one; it never writes your files. With no agent running it can also show the
welcome again. To add keys by hand, put this in `~/.config/herdr-app/keys.json`:

```json
"layout:command-chair": { "cmd-shift-m": "command-chair.expand", "cmd-shift-k": "command-chair.keys" }
```

### Find anything

Type the starts of words, part of a word, or letters in order: `rfw` finds "Refund webhooks".
Up and down pick a row, **Enter** does the first thing shown at its right, **Tab** the second
and **Escape** closes it. A click and a right-click do the same.

| Found | Enter | Tab |
|---|---|---|
| Agent | Goes to it, or opens it to answer when it waits | Message |
| Space | Goes to it | |
| Issue | Shows it in Issues | Shows it too, where **Start an agent** is |
| Worktree | Opens its space | Copy path |
| Branch | Switches to it, or opens its worktree. The one checked out shows Git | Copy name |
| Changed file | Shows its diff, or its conflict | Copy path |
| Command | Runs it | |
| Saved instruction | Opens **Message agents** with it in the draft | Copy text |

- Start with `>` for commands, `#` for issues, `@` for agents or `/` for changed files.
- With nothing typed it lists the agents, those waiting for you first, then the last five places
  you went to from here.
- Typing all of an issue's key, such as `#68`, puts that issue first.
- It answers from what's already read, and never waits for the network. Opening it reads Git and
  the saved instructions again, without moving the selected row.
- Issues are found once Issues or the board has read them, and it says how long ago. In a
  repository on another machine, Git is only known from what the panels have read there.
- It shows only what belongs where you opened it: this folder, on this machine. Before it acts on
  an issue, worktree, branch or file it looks again, and does nothing if the folder is another
  repository by then. Nothing is switched if another branch has been checked out meanwhile.

### Settings

**⋯** in the title bar, or `command-chair.settings`, opens one dialog with a section for each:

| Section | For | What's in it |
|---|---|---|
| **Issues and tracker** | This repository | Which tracker, where, and its token |
| **New worktrees** | This repository | Files to copy and a command to run first |
| **Checks** | This repository | The check command, and whether to run it by itself |
| **Pipeline** | This repository | Whether issues carry themselves through, and by which steps |
| **Checkpoints** | This repository | Whether to keep one before each agent's turn |
| **Look and agents** | Everything | The look, **Motion**, and **Agents at once** |

- It's about the repository Git and Issues show when you open it, named on top, and stays about it
  while open. Without one, only **Look and agents** has anything to set.
- **Look and agents** applies as you press. The other sections are kept when you press **Save**. Until then a
  section says **Not saved yet** and has a dot, and what you typed stays while you look at others.
- Closing with the **×** then asks first. **Escape** closes without asking, and what you typed is
  there when you open **Settings** for that repository again, until the app restarts.

### Looks

**Look and agents** shows a small map in each, and clicking one changes the whole layout at once:

- **Deep space**, the one it ships with, **Ember**, a warm dark one, **Daylight**, a light one,
  and **High contrast**, black with white text and wider borders.
- The choice is written into this layout only, by Herdr, so your other layouts and your own
  theme stay as they are. It survives restarts and updates.
- Text keeps a contrast of at least 4.5:1 in all four, and the states differ in lightness as well as
  hue, for red-green color blindness.

### Saved instructions

In **Message agents** or **Start an agent**, open **Saved** and type to search names and text.
Click a name to add its text after a blank line at the end of your draft. Read and edit it
before pressing **Send** or **Start**. Repository instructions come first, marked with the
repository's name. **Message agents** uses the original recipient's checkout when available.
Otherwise both dialogs use the current repository. Edit repository instructions there.

- **Save what's typed…** keeps the whole draft under a name. **Manage** shows what can be done with
  each: to change a personal instruction,
  start with an empty box, press **Edit**, change the text and press **Save changes**.
  **Rename** changes the heading in place. **Delete** asks first.
- Personal instructions live in `data/command-chair/instructions/` under Herdr's home.
  Six are added on first use. Delete any you don't want and they stay gone.
- To share instructions, put them in `.command-chair/instructions/` in the checkout.
  Each file starts with `# Name` on its own line, followed by the instruction.
  Reopen **Saved** to see changes. Each folder supplies up to 100 `.md` files of at most
  20 KB each. Links are skipped. The simulation uses samples and saves no files.

### On the map with the keyboard

Arrows move between agents by where they are, Enter opens one, R answers one that waits, and M
writes to it. Escape gives the keyboard back to the terminal, or brings the terminals back when
the map is expanded.

### Context and tokens

**Selected agent** shows the tokens in its context and those used in its session. The numbers
come from the logs Claude Code and Codex keep on this computer, at most every 15 seconds while
the window is active. Only numbers, ids and folders are read out of them, no conversation text.

- **How full** is shown for Codex, with a bar. At 80% the agent's row in **Agents** gets a mark.
  Claude Code's logs don't say how big its context window is, so it has neither.
- **Used** counts everything sent and written, including what was read from the cache, so it's
  far more than the context. Sub-agents with a log of their own aren't counted. Contexts show
  first; adding up big logs takes a minute or so more the first time.
- Nothing is shown for other programs, agents on other computers, or a Codex agent whose
  process doesn't hold its log open, as when a background service writes it.

### Making room

- **The map and the terminals share the height evenly.** Drag the line between them to change
  it, and run `command-chair.half` to go back. With `command-chair.fit` the map is a strip that
  grows as agents start or launch helpers, and shrinks back after two quiet minutes.
- **Click a panel's title to fold it.** Git and Issues share a column, so folding one opens
  the other. Agents always stays open.
- **Agents** are listed by who needs you: blocked, hit an error, finished, working, then idle.
- **The log** has one row per agent. The number on the right opens what it did before.

## The board

Every view's header has a switch for the map, the board, the timeline and the wall, with the shown one filled.
**Board** there, or `command-chair.board`, shows the board where the map was.
The choice is kept over restarts, and making room works the same for both. It's about the same
repository as Git and Issues. Each open issue is a card, in the first column that fits:

| Column | A card is here when | Clicking it |
|---|---|---|
| Merged | Its worktree or pull request is merged | Opens Herdr's **Remove worktree** dialog |
| In review | It has an open pull request | Opens its page |
| Needs you | Its agent is waiting for an answer or hit an error | Opens the agent to answer it |
| Working | Its agent is working, or was started under a minute ago | Goes to the agent |
| Ready to review | Its worktree has commits or uncommitted changes | Shows everything changed since the default branch |
| To do | None of those | Starts an agent, or goes to the one it has |

- Type in **Find a card** to narrow the cards already loaded. Each word must match part of the
  key, title, a label, the branch or the agent's name. **Only with work** hides **To do** cards
  without an agent, a worktree or a place in the queue. The board remembers the tick and clears
  the words when you change repositories.
- While narrowed, each column shows how many cards match out of its total. If a hidden
  card needs you, in any column, click the warning at the top to clear the words and see it.
- A card shows its key, title, labels, its agent and what that is doing, changed files and commits, and its
  pull request. Click the title to read the issue in Issues.
- Queued issues sit at the top of **To do** in order. If one gets a worktree or agent, its card
  shows the work and keeps **Out** until it leaves the queue.
- **Up** and **Down** move a queued issue one place. **Out** takes it off the queue.
  **Pause** stops new starts from this queue. Press **Resume** to carry on, including after a restart.
- Worktrees that aren't for a listed issue have cards too: an issue's branch always, any other
  once it has an agent or changes. So a merged one stays until you remove it.
- A diff to review doesn't list files Git doesn't track yet.
- The board is read only while it's shown and the window is active: issues every minute,
  worktrees every 15 seconds. A column draws 100 cards at most. A tracker lists 50 issues at most,
  Shortcut 25, and To do says when the list was cut.

## The timeline

**Timeline** in the view's header, or `command-chair.timeline`, shows a row for each agent over the
last 15 minutes, hour, 4 hours or day, with helpers under who launched them.

- Each stretch is in its status color. Point at one for what it was, how long and since when.
- The line on top says how long you were waited for in all, and the longest single wait, both
  within the time shown.
- Click a name to go to that agent. One that has exited is dimmed.
- A faint stretch wasn't recorded: the app was closed or the computer asleep. After a restart it
  can start up to a minute early.
- It's kept for a day, 2,000 stretches at most, in
  `~/.config/herdr-app/data/command-chair/timeline.json`. It holds agents' names, programs,
  statuses and times. It only records while this layout is the one shown.

### Copy a work summary

Press **Summary** on the timeline or run `command-chair.summary`. Choose **Today**, **Yesterday**
or **7 days** (including today), by this computer's calendar. **Copy** puts exactly the Markdown
shown on the clipboard. **Detailed** adds branches, commit subjects and recorded times for agents
in their current state.

- Merges and commits cover the chosen days. Reviews, work in progress and agents waiting for you
  show where things stand now. Issue branches link to their issues when available.
- **Other commits** counts by commit date across the default branch, local branches and detached
  worktrees. Each commit appears once. Branches without a checkout are read when their latest
  commit is at least as recent as the start of the range.
- New work after a pull request's last commit still appears. If that commit isn't available here,
  the branch is left out with a warning. Rebasing can give commits new IDs, so some may still
  appear alongside their merged request.
- Opening or changing days reads up to 100 open and 100 merged requests (on GitLab, recently
  updated merges), skipping forks, and up to the tracker's issue limit. A line in the copy says
  what couldn't be read. Switching detail reads nothing more.

## The wall

**Wall** in the view's header, or `command-chair.wall`, shows a tile for each agent: its name,
state, how long, what it's doing, and the last lines of its screen.

- Those waiting for you come first, with a red border, then errors, working, finished and idle.
  A tile only moves when its agent goes from one of those to another.
- Click a tile to go to the agent, or to answer it when it's waiting. The tiles are text, so typing
  never goes into one, and no agent's terminal is resized.
- **Hide finished** leaves out finished and idle agents.
- Tiles grow to fill the space and are at least 260 x 120. When they don't all fit, the wall scrolls.
- Screens are read only while the wall can be seen and the window is active, one after another, and only
  for tiles in view: every 3 seconds, or 15 for a finished, idle or errored agent. What's on them is
  drawn as plain text and never saved or logged. An empty input box at the bottom is left out, with
  the hints under it.
- A sub-agent running inside another has no screen of its own. Its tile says which one to look at.

## Git and issues

Git and Issues are separate panels, one above the other on the right. Drag the line between
them to resize, or hide either one. Both follow the focused terminal's repository. When that
terminal isn't in one, they list the repositories under its folder; the one you pick applies
to both and is kept for the space. Click its name to pick another. A repository made or cloned
there later shows up within about 10 seconds. Answering an agent in its window doesn't move them.

- What you've typed and not sent stays when you go to another repository, and is there when you're
  back: commit, merge and pull request messages, new issues and comments. **Cancel** drops a merge
  or pull request message. The commits listed in one are brought up to date when you open it again.
- An action goes on when you leave its repository. If it fails there, a notification says so.
- The arrows beside the branch pull and push. The **…** menu has the rest: fetch, merge,
  review, having another agent review it, pull requests waiting for your review, pull request,
  worktrees, checkpoints and stash.
- The tabs are **Changes**, to stage and commit, and **History**, the last 100 commits
  and who wrote them. Click a file or a commit to read its diff.
- A diff of several files lists them on the left, with lines added and removed. Click one to
  jump to it.
- In the diff of a changed file, click a hunk's `@@` line to **Stage** or **Unstage** just that
  hunk. If the file has changed since, nothing is staged and the new diff is shown. New files Git
  doesn't track yet, conflicted files, binary files and changed permissions only go as a whole.
- To say what's wrong with a line, click it in any diff, type, and press Enter. Escape drops it.
  Lines with a comment are marked, and the comments are listed below the diff, each with
  **Jump**, **Edit** and **Remove**. **Send** gives them all to the agent on the branch checked
  out, or to a new one, with each file, line number, the line and your words. It's told to
  commit nothing for uncommitted changes or a stash, and otherwise to commit but not push.
- Comments stay until they're sent, also through a restart. Each checkout keeps its own, for each
  file's changes (staged and unstaged apart) and branch comparison on each branch, and each commit
  and stash, and sends only those of the diff you're looking at. A comment over 2,000 characters,
  or a 201st waiting one, is refused and stays typed. Text left in the box is put back when you
  open that diff again, for the latest 20 diffs.
- A comment whose line has changed says so, as does one that moved if its file has another line
  like it with the same neighbours. If the diff or the branch has changed since you read
  it, nothing is sent and you see how it is now. Combined diffs, as of conflicts, take no
  comments on removed lines, and lines past the first 5,000 none at all.
- Authors' pictures come from GitHub, for repositories there, by asking which account wrote
  each commit. No email is sent anywhere. Everyone else gets a plain icon.
- Click the branch to switch, find one or create one. Picking a remote's branch makes a local
  one that follows it.
- **Stash changes** puts everything uncommitted aside, new files too, under the name typed in
  the message box. A **Stashes** tab then lists them, to read, **Restore** or **Delete**. A
  repository's worktrees share them. Edits come back unstaged. None is restored while there are conflicts.
- Pull only fast-forwards. When you and the remote both have new commits, it opens a merge.
- A branch is only ever pushed to its own name, whatever `push.default` says. It goes where
  Git is set to push (`branch.<name>.pushRemote`, then `remote.pushDefault`), else to the remote it
  follows, else to `origin`. One made from `origin/main` still pulls
  from there, and the up arrow publishes it under its own name.
- Nothing force-pushes. Only aborting a merge and deleting a stash discard anything, and both
  ask first.
- Typing in **Find an issue** narrows the ones loaded. Enter searches the whole tracker, inside
  issues too.
- An agent is told where to read the issue, not sent its text. For GitHub that's a `gh`
  command. For the others it's a copy in `~/.config/herdr-app/data/command-chair/issues`.

### Checkpoints

When the map sees an agent or helper start working in a known folder, it saves the files
and staged changes in that checkout, including new files. It skips repeats. Answering a
question continues the same turn. This runs in the background, so a quick edit
can arrive before the snapshot. A slow one stops after 20 seconds and the log says so once.
It is **off** until you turn it on for a repository, in **Settings**, **Checkpoints**. A
checkpoint stores copies of your tracked files, your new files that aren't ignored, and what
is staged, as Git objects in the repository.

- Open **… → Checkpoints…** in Git. Click a time or agent to see what changed since then.
  **Refresh** compares again. **Go back to this** asks before replacing files, removing later
  additions and restoring what was staged. To undo, go back to **Before restore**.
- A checkpoint holds the exact bytes and permissions of every tracked file, and of every new
  file Git doesn't ignore at that moment. Line ending settings, attributes and filters are not
  applied, so none of your filter programs run. LFS files are saved whole, not as pointers.
- A new file that only you can read, or in a folder only you can enter, is never stored. It's
  named with those left out. Listing and comparing store nothing.
- Going back only touches files that differ. It deletes a file only if it was just saved in
  **Before restore**, and never one that is ignored now or was when the checkpoint was made. If
  a file that isn't saved is in the way, it names it and changes nothing. A file that is
  ignored now and wasn't just saved is left as it is.
- If older ignore rules would show Git files it ignores now, it names them and asks again before
  doing anything. Files unchanged since the checkpoint, when Git could see them too, aren't named.
- It refuses if a file you have since stopped tracking would be tracked again with content that
  isn't saved. Move that file aside first.
- What's staged, the commit and the branch are checked again once Git's index is locked. If
  something was staged in the meantime, nothing is touched.
- Looking stops after 20 seconds. Going back has 10 minutes, since stopping halfway would leave
  some files as they were. If the app is killed meanwhile, `.git/index.lock` can stay behind: delete it
  once no Git command is running, then go back again.
- Each file is replaced by a new one, never written in place, so its other hard links keep the
  old content. If a file changes while going back, it stops there and names it: what was put
  back stays, and **Before restore** holds the rest.
- It refuses while an agent in that checkout works or waits for an answer (a helper with no
  known folder counts), during a merge or other Git operation, on another branch or commit, and
  if it would have to change a submodule, another repository inside the folder, or a file over
  20 MB. Such large files are left out and named, unless the last commit already has them.
  A checkpoint made during a Git operation can only be compared.
- Folders made again get the mode they had. Ownership, extended attributes and empty folders
  are not saved.
- Command Chair keeps the newest 20 per checkout for up to seven days. It checks for old
  entries and removed worktrees when saving or listing checkpoints. A small
  `command-chair-id` file in each checkout's Git directory identifies it, even if another
  checkout later uses the same path. The commits are unsigned, run no hooks and leave
  branches and stashes alone.
- The local refs under `refs/command-chair/checkpoints/` can include uncommitted work.
  Ordinary `git push`, `git push --all` and `git push --tags` leave them here.
  **`git push --mirror` would send them**, as would a custom push that includes those refs.

### Local checks

In **Settings**, under **Checks**, enter a command such as `npm test`. Save it
once for all the repository's checkouts on this computer. Checks use your interactive login
shell (`$SHELL -ilc`, falling back to `/bin/sh`) so tools set up in your shell's startup files
are available. Use trusted code and keep secrets
out of the command and its output. In Git, press **Run** under the branch or **Stop** to cancel.
With no command yet, Git has **Set up checks** there instead; its **✕** hides it for that repository.

- Tick **Run them when an agent finishes an issue** to run checks when a lead on an issue
  branch goes from working to done or idle. It's off by default. If the agent finishes again
  during a run and files have changed, the checks run once more.
- Git shows the result and its age. In Agents, point at the turning mark, green check or red
  cross to see the same thing. A change to the commit or files after checks finish marks the result **Old**.
  Files written during the run, such as a test report, count as part of the result.
  Edits that leave Git's status unchanged are noticed by content, or by time in files of 100 MB or more.
- **Show output** opens the last 400 lines. After a failure, **Ask its agent to fix** sends the
  command, exit code and last 60 lines to the branch's agent. Review the output first.
- One check runs per checkout and two in all. The rest wait. Quitting cancels waiting
  checks. Checks already running stay in background
  terminals if you quit. Command Chair finds them when you return and stops any still
  running after 30 minutes. While it's closed it can't enforce that limit.
- In the simulation the first run fails. Stage a file and run again, or ask the simulated agent to fix it.

### Which branches conflict

With Git 2.38 or later, **Conflicts with main** means Git found a conflict between the
branch as committed and the default branch as last fetched. Point at the warning for
the files. Uncommitted changes are left out.

- The board and **Worktrees** also show **Conflicts with #12** on the other branch and
  the matching warning on #12. When each branch has an agent, uncommitted changes or
  an open pull request, Git checks for changes to the same files, files in the way of
  folders and changes inside folders that may have moved.
- Under the checked out branch, Git shows conflicts with the default branch and any
  conflicts already found with other worktrees. **Ask its agent to bring main in**
  asks it to merge the default branch, settle the conflicts, test and commit without
  pushing. If there's no agent, the button offers to start one. Nothing is sent until you click.
- Git tries the merges in temporary storage while a view is open and the window active.
  It uses Git's defaults, so a real merge with custom rules or drivers can turn out
  differently. It checks up to 60 pairs, default branch first, and remembers results by commit.
  A missing warning can also mean a pair hasn't been checked or took over 10 seconds.

### Merging

**Merge a branch…** in the **…** menu merges the branch you pick into the one you're on. A remote's branch is fetched first.

- **Write the message for me** fills in "Merge `feat/x` into `main`" and a list of the commits
  coming in: those since the branch was split off or last merged. You can edit it before
  merging. The setting is remembered for every repository.
- With a message there is always a merge commit. Without one, Git just moves the branch
  forward when it can.
- During a rebase, cherry-pick or revert the panel says so, and how to go on or back in a terminal.
- It won't start with uncommitted changes, since aborting could lose them.
- On a conflict, click each file under **Conflicts** to fix it, or press **Ask its agent to fix**. Then press
  **Finish merge**. **Abort** goes back to before.
- A conflicted file shows each conflict with both sides next to each other, under their branches' names. Take one,
  the other or both, and change your mind until you press **Save and mark resolved**. **Save** writes only what
  you've chosen, and leaves the rest for later. If the file has changed since it was read, nothing is written.
- **Settle the whole file…** keeps one side's version, or deletes it. That's also what you get when one side deleted
  the file, or it's an image or other binary.
- Single conflicts can't be saved in a repository on another machine, or in a file that isn't UTF-8 or is over 1 MB.
- For files fixed in a terminal, press **+** on each. One that still has conflict markers can't be marked resolved.
- What a merge staged can't be unstaged until it's finished or aborted, since finishing would leave the other branch's
  work out. Files you staged that it didn't touch can. If a file was unstaged in a terminal, **Finish merge** says
  which. Until then no file with conflict markers can be staged. The same goes for a rebase, cherry-pick or revert.
- If a hook refuses the merge, you see what it said. **Finish merge** runs the hooks again.

### One worktree per issue

**Start an agent** makes a worktree and a branch named `issue/<key>/<title>`, and opens a
space there with the agent you pick most often. Agents on different issues don't touch each
other's files or yours.

- The branch starts from the remote's default branch, fetched then. Commits you haven't
  pushed aren't in it. Without an `origin` remote, it starts from the main checkout's commit.
- **Tick several issues** in the list to start an agent on each, one after another. Their spaces
  open in the background. One that doesn't start says why and stays ticked.
- At most 3 agents run at once this way. **Agents at once** in **Settings**, under **Look and agents**,
  goes from 1 to 10 for every repository. It counts agents working or waiting in the repository's issue
  worktrees, including the first minute after starting. An issue being carried through checks
  and review keeps one place. **Start an agent** on a single issue doesn't count them.
- When only some fit, the button says how many will wait, such as **Start 2, queue 3**.
  When none fit it says **Queue 3**. Only pressing it adds issues, in tick order, up to 50
  per repository. See the board to change the order, take one out or pause.
- Every five seconds while this layout is open, even with the board hidden, the queue checks
  for room and starts the next agent in the background. It skips an issue that closed or got
  an agent or a branch, and says why in the log. While full, it checks Git every 30 seconds.
  A failure pauses the queue and tells you why. If the queue made a branch before a pause, it
  can finish starting there once you resume, provided the branch and files are unchanged.
  After a restart the queue waits for **Resume** on the board.
- In the simulation two issues are queued. After about 20 seconds the first moves to Working.
  No agent starts.
- No issue gets a second agent this way: one that has an agent, or had one started under a
  minute ago, is refused.
- Starting again on the same issue goes back to its worktree. If you removed the worktree,
  its branch is still there and is checked out again, even if the issue has been renamed. If it's
  only on `origin`, it's fetched from there.
- The branch name is the only link between an issue and its agent. An agent that switches
  branches loses its issue key on the map.
- **Remove worktree** opens Herdr's own dialog, which warns about uncommitted changes. The
  branch stays.
- **New worktrees** in **Settings** says, for each repository, which files to copy
  from the main checkout, and a command to run before the agent starts, such as `npm install`.
  In a bare repository they come from the default branch's worktree.
  Only files Git ignores can be copied, so none ends up in a commit. If the command fails, the
  agent turns red and waits for you.
- Worktrees go in `~/.herdr/worktrees/<repository>`, or the folder set in Herdr's
  `settings.json` under `worktrees`.

### Every worktree in one place

**Worktrees** in the **…** menu lists the repository's checkouts: the main one, then merged ones,
then the rest by latest commit. Each shows its agent, uncommitted files, commits on no remote
and the age of its last commit.

- **Merged** means the default branch, as last fetched, has all its commits, or its latest pull
  request was merged with every commit you have here. That covers squash merges.
  A new branch without commits isn't marked.
- **Open** goes to its space, or makes one. **Remove…** opens Herdr's own dialog. The main
  checkout and locked worktrees have no **Remove…**.

### From issue to ready

In **Settings**, under **Pipeline**, tick **Carry issues through by themselves**, then **Save**. It's
off by default and set for each repository. Pick the steps (checks need a command under **Checks**, a
review needs who reviews), how many rounds are allowed (1 to 5, 3 at first), and what goes back from
a review: blockers, or blockers and should-fix.

An agent you then start on an issue from Command Chair goes on by itself:

1. It builds. When it's finished, the checks run. A failure goes back to it.
2. Once they pass, another agent reviews the branch. The findings you chose go back to it.
3. After a fix the checks and the review run again, until there's nothing to send: **Ready to review**.

A round is one time something goes back to the agent. The board's card, **Agents** and Git show the
step and round, such as "Reviewing, round 2 of 3". The card and Git have **Pause**, **Resume** and
**Stop**, and **Clear** once it's over.

- Only new issue branches are carried. A branch that was already there, here or on `origin`, isn't,
  nor is one on another machine.
- It waits while its agent, or the reviewer, asks you something, and goes on once you've answered.
- With a review, nothing uncommitted is ever called ready: the agent is asked once to commit it,
  wherever it came from. Findings you send yourself count as sent.
- "Checks passed" means they ran on the files as they are. If the files moved meanwhile they run
  again, three times at most, so have Git ignore what your checks write, such as test reports.
- **Ready to review** goes away once the branch or the files change, or the agent goes back to work.
- It waits for a review you asked for yourself, then stops: yours is never replaced.
- It stops, says why in the log, and with a notice if you're elsewhere, when: the rounds are used
  up; a finding it sent comes up again; the agent hits an error or exits; a second agent works in
  the worktree; the branch changes; the agent changed nothing; work is still uncommitted after it was
  asked once to commit; the files keep changing; the checks are stopped
  or can't run; a review can't be read, another takes its place, or the reviewer writes nothing in
  its first 3 minutes and sits idle; or nothing has moved for 60 minutes.
- It types only at the agent it started, and only while that one is idle or finished. If you're
  typing there, it gives up after a few seconds and tries again a minute later. It never commits,
  pushes, merges, opens a pull request, resets, answers for you or starts a second builder.
- No more are carried at once in a repository than **Agents at once**. The rest wait their turn.
- What's saved applies to agents started after. Pause and Stop don't stop checks or a review
  already running.
- In the simulation, the agent on #128 goes through every step in about 40 seconds. Nothing starts.

### A second opinion

**Have it reviewed…** in the **…** menu starts another agent on the branch checked out.

- Pick an installed agent or an `hc` template. One that runs a different program than the agent on
  the branch is suggested first, and review templates before the rest.
- Have it look at the branch's commits since the default branch, or at the uncommitted changes, and
  say what to look for if you like. It starts in a new tab in this checkout, and you stay where you are.
- It's told to change nothing and commit nothing, and to write its findings to one file in a new
  temporary folder outside the repository. While it's at it, that file is looked for every 5 seconds.
  It's deleted once read, with the folder. One that isn't in the set form, is over 200 KB or has over
  50 findings is refused and left where it is.
- A line under the branch says who is reviewing, or how many findings there are. It opens the list,
  worst first, blockers ticked. Click a finding's file to see its diff.
- **Send** gives the ticked ones to the agent on the branch, or to a new one, as opinions to check.
  Nothing is sent otherwise. The reviewer is never taken for the agent on the branch.
- A review says which commit it was about, and that it's **old** once the branch moves, or the
  uncommitted changes it looked at do. If that happens while you read it, nothing is sent.
- If the reviewer stops or its terminal closes without findings, you're told. **Open its terminal**
  goes there. Only you close it.
- Each checkout keeps its latest review, also through a restart, for the newest 20 checkouts.
  Starting another stops waiting for the one before.

### Reviewing other people's pull requests

**Waiting for your review** in the **…** menu shows how many of the repository's open pull requests
ask for you, and lists them: title, author, how long it's been open, lines added and removed,
and the state of its checks. With more than 50 it says **50+** and lists the first 50. The list is read at most every 5 minutes, while Git is shown and the
window is active. **Refresh** reads it now.

- Click one to read its diff, at the commit it had when you clicked. Comment on its lines as in any
  diff. The comments are kept, also through a restart, until they've been sent. They, the summary and
  an agent's review belong to the repository on GitHub, so they don't follow a checkout whose
  `origin` changes.
- **Finish the review…** shows every comment, a box for a summary and the verdict: **Comment**,
  **Ask for changes** or **Approve**. None is chosen for you. **Send** posts it all as one review,
  public under your name. While it's being sent, also after closing and reopening, nothing else
  can be. If GitHub's answer doesn't say whether it arrived (no answer, the app quit, or 2 minutes
  passed), look at the pull request and say **It was sent** or **It wasn't, send again**. Until then
  nothing is sent. Nor can a window that was already open when another sent one: close it and open it again. A summary is needed unless you approve. It's handed to `gh` in a file
  in `data/command-chair/`, removed right after.
- If it, or the branch it goes into, has changed since you opened it, nothing is sent. Close it and open it again. A comment
  whose line has changed says so, and has to be edited or removed before sending.
- **Have an agent review it first…** starts an agent in your checkout. Its commits are fetched and
  **not checked out**, so the author's files, instructions and hooks don't run or become the agent's
  own. It's told that everything in them is other people's words. Tick the findings you agree with
  and press **Add as comments**. They're ordinary comments, to edit or remove. Nothing is sent by
  itself. A finding about a line the diff doesn't show can't be a comment.
- A pull request's title and diff are only ever shown as plain text.
- GitHub takes reviews from here. On GitLab, with a token, merge requests that name you as reviewer
  are listed and their diffs shown, without size or checks, and you review them on their pages.
- The simulation has two waiting, and sends nothing.

### Finishing a branch

- **Review what's new** shows everything the branch's commits change, against the remote's default branch.
- **Create a pull request…** is in the **…** menu too, on GitHub and GitLab, where it says merge
  request. It fills in the title and the commits, and "Closes #12" on an issue's branch. Edit it, then **Push and create**.
  If the branch has new commits by then, or another is checked out, nothing is pushed and the form reads again.
- If pull requests can't be read, such as when `gh` is logged out, a line under the branch says why.
- Click the arrow or the state on the pull request's card to list its checks, and a check to open
  its page. The title opens the pull request's own page.
- **Merge…** shows the ways the repository allows, and asks first. When it can't be merged, there is
  no button and the opened card says why, such as conflicts, a required check or a missing review.
  If someone has pushed since the card was read, nothing is merged. No rule is ever bypassed, and
  the branch isn't deleted unless GitHub is set to do that.
- The opened card also has a line such as "3 comments, 1 failed check": the unresolved review comments
  and the failed checks. Click it to list them. A comment opens in full, and a failed check shows the
  last 200 lines of its log. Tick what you want dealt with and press **Send 2 to its agent**. The agent is
  told where to read each one, not sent what it says. If another branch is checked out by then, or the
  pull request has changed, or a different agent would get it than the button named, nothing is sent.
- On GitHub the first 100 threads are looked at, and 50 comments of each. On GitLab, the first 500
  discussions. The card says when there were more.
- On GitLab the comments need the token. A check from outside GitHub Actions or GitLab's jobs has no log
  here, so clicking it opens its page.
- They're read when you open the card, and again only when the pull request's updated time or checks change.
  A thread resolved on the site can stay listed until then.
- When checks fail or a reviewer comments, **Ask its agent to fix** tells the agent on that
  branch what failed and where to read it. If there is none, it starts one. The agent commits
  but doesn't push.
- Once it's merged with every commit you have here, **Remove this worktree…** cleans up.

### Agents in each other's way

Every 10 seconds the map compares agents working in one repository. With more than four
worktrees they take turns, four at a time. Two in different
worktrees are joined by a red line when both their branches change a file. Two in the same
checkout are joined while both are working, since there's no telling whose change is whose.
A helper without a pane, as `hc run` starts, counts by the folder it was started in. Several in one
checkout work there together: the first stands for them all, and they aren't warned of each other.

### Choosing a tracker

A GitHub or GitLab remote sets its own tracker. To use another, press the sliders icon in Issues,
which opens **Settings** at **Issues and tracker**. With no tracker yet, Issues and the board have
**Set up a tracker** for it. The choice is kept for that repository; **Follow the remote** undoes it.

| Tracker | Asks for | Token |
|---|---|---|
| GitHub | Repository | None: uses `gh` |
| GitLab | Host, project | Personal access token with the `api` scope. Public projects can be read without one |
| Jira Cloud | Site, email, project key, type of new issues | API token |
| Shortcut | A search filter and a workflow, both optional | API token |

**Save token** opens a terminal that asks for the token and puts it in your macOS Keychain,
under `herdr-command-chair`. Herdr's own files never hold it. GitLab and Jira tokens are kept
per host, and sent only to that host.

Merge requests use the same GitLab token, even when the issues are in another tracker. Without
one, those of public projects can be read, but not created or merged. For a GitLab whose address
doesn't start with `gitlab.`, save its token here once so it's known to be one.

"Close" in Jira takes the first step of the project's workflow that ends in a done status,
and in Shortcut the first done state.

## Limits

- Jira Data Center isn't supported, nor two Shortcut workspaces at once.
- Pull requests work on github.com and GitLab, not on GitHub Enterprise Server or Bitbucket.
- Pull requests from a fork aren't shown or made, not even your own.
- GitLab names one thing at a time that blocks a merge request, so another can follow it.
- Herdr reports who launched a helper, but not messages between agents, so the map
  doesn't show messages.
- It's made and used on macOS. On Linux and Windows the title bar draws the window's buttons, but nobody
  has tried the layout there yet: please open an issue if something is off.
- Animation costs a little CPU: about 1% of a core on the author's Mac, with an agent and
  three helpers working. Everything else in the window takes about 11%.
