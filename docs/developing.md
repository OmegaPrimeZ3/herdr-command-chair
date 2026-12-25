# Working on it

Read [AGENTS.md](../AGENTS.md) first: the rules, and what must never happen.

```sh
npm test       # the logic, in Node, with real Git repositories
node tools/drill.mjs   # presses buttons in the simulation, to check screens
npm run art    # redraws mods/command-chair/art from tools/build-art.mjs
```

| File in `mods/command-chair` | Its job |
|---|---|
| `words.js` | Wording that more than one module needs. Pure |
| `fleet.js` | Who the agents are, who launched whom, what changed. Pure |
| `chart.js` | Where everything sits on the map. Pure |
| `state.js` | Reads Herdr and runs its commands for every pane |
| `mapkeys.js` | The map's keyboard |
| `map.js`, `roster.js`, `vitals.js`, `log.js`, `bar.js` | One pane each |
| `viewheader.js` | The first row of the map, board, timeline and wall: the switch between them, their tools and expand |
| `barmenu.js` | The small menus: Settings and keys, the other tabs, the views, the timeline's ranges |
| `barfit.js` | What the title bar and view header have room for. Pure |
| `measured.js` | How big an element is drawn |
| `welcome.js` | What the map says before there's an agent |
| `readiness.js`, `readinessmodel.js` | Finding which tools are there; what to say about missing ones. The second is pure |
| `settings.js` | The **Settings** dialog and its list of sections |
| `looksettings.js` | Its section for the look, motion and agents at once |
| `keyslist.js`, `keysmodel.js` | **Commands and keys**; its rows and the line to copy. The second is pure |
| `panelframe.js` | The frame around Git and around Issues |
| `repofinder.js` | Which repository the panels and the board are about |
| `board.js`, `boardread.js` | The board; reading its worktrees |
| `boardmodel.js` | Which column each card is in and which cards match the filters. Pure |
| `stage.js` | Whether the map, the board, the timeline or the wall is shown |
| `commands.js` | The commands all four answer |
| `timeline.js` | The timeline |
| `timelinemodel.js` | Who was in what state when, and what a range of it shows. Pure |
| `summarygit.js` | Reading local branches and worktrees for the summary, excluding published commits |
| `summary.js`, `summarymodel.js` | Reading the work and showing the summary dialog, then choosing the dates and writing Markdown. The second is pure |
| `timelinelog.js` | Recording it, and keeping it in a file |
| `demotimeline.js` | The simulation's past hour. Pure |
| `issuefocus.js` | The issue the board or Find anything asks Issues to show |
| `finder.js` | The **Find anything** dialog |
| `findmodel.js` | What matches what's typed, in what order. Pure |
| `findsources.js`, `findrefresh.js` | What can be found and what each does; the read that opening it starts |
| `known.js` | What the panels last read, kept for Find anything |
| `wall.js`, `wallread.js` | The wall; reading agents' screens for it |
| `wallmodel.js` | The wall's order and grid, what of a screen goes in a tile, when to read it. Pure |
| `demoscreens.js` | The simulation's screens. Pure |
| `gitpanel.js`, `issuespanel.js`, `panel.js` | Git, issues, and what they share |
| `folding.js`, `layouttree.js` | Folding panels |
| `awaycard.js`, `away.js` | What happened while you were away: its card in the log; what to say. The second is pure |
| `logbook.js`, `issuesearch.js` | What the log keeps; narrowing issues. Pure |
| `diff.js`, `stagehunk.js` | The diff dialog; staging one hunk |
| `difftext.js` | Reads a diff, writes a patch of one hunk. Pure |
| `notesbar.js`, `notesend.js` | Comments on a diff's lines: writing and listing them; checking and sending them |
| `diffnotes.js` | Which line a comment is on, finding it again, and what the agent is told. Pure |
| `trackers/` | One module per issue tracker. `index.js` says what one must have |
| `trackersetup.js` | The tracker settings |
| `checks.js`, `checkview.js` | Running and following local checks, their settings, controls and output |
| `checkmodel.js` | The checks queue, limits, stale results and what to tell the agent. Pure |
| `reposettings.js` | Keeping a setting for each repository |
| `handoff.js`, `handofftext.js` | Giving an agent an issue or a job |
| `repo.js`, `github.js` | `git` commands; `gh` and pull requests |
| `staging.js` | Staging and unstaging, and what can't be while conflicts or a merge are open |
| `operation.js` | Whether a merge, rebase, cherry-pick or revert is under way, and what to call its sides |
| `merge.js`, `mergeform.js` | Merging, and its form |
| `conflict.js`, `conflictfile.js` | The dialog for a conflicted file; reading and settling one |
| `conflicttext.js` | Finds the conflicts in a text, and puts it back together. Pure |
| `checkpoint.js`, `checkpoints.js` | Saving and restoring a checkout with Git, and when to save it |
| `checkpointguard.js` | What going back may write and delete, and doing it |
| `checkpointfiles.js` | Looking at real files and replacing them one by one, in Perl |
| `checkpointlist.js`, `checkpointmodel.js` | The checkpoint dialog and its rules for keeping and restoring snapshots. The second is pure |
| `stash.js` | Putting work aside |
| `branchpicker.js` | The list of branches to switch to or merge |
| `pullrequest.js`, `prmerge.js` | The branch's pull request with its checks; merging it |
| `prform.js`, `messagefields.js` | The form for a new one |
| `drafts.js` | Text typed and not sent yet, and bringing its commits up to date. Pure |
| `gitreader.js` | Reads what the Git panel shows, with few processes |
| `propose.js` | What goes into a new one, and creating it |
| `prmodel.js` | What a pull request's fields mean, and what blocks it. Pure |
| `prfeedback.js`, `feedbackdialog.js` | Its review comments and failed checks in the card; the dialog for one |
| `feedbackmodel.js` | What the card says of them, what an agent is told, the end of a log. Pure |
| `avatars.js` | Authors' pictures |
| `forecastmodel.js` | Which branches to compare and what a merge result means. Pure |
| `forecast.js`, `forecastview.js` | Trying merges in temporary storage, remembering results and showing conflicts |
| `collisions.js` | Agents changing the same files |
| `usage.js`, `usagescripts.js` | Finding and reading agents' logs; the programs that pick the numbers out |
| `usagemodel.js` | From those numbers to what's shown. Pure |
| `usageview.js` | The line under the selected agent, and the mark in the list |
| `startseveral.js`, `agentlimit.js` | Ticking issues to start agents on; how many may run at once |
| `queue.js`, `queuemodel.js` | Keeping and starting queued issues, their order, what counts towards the limit and when to skip one. The second is pure |
| `startplan.js` | Which issues can start now, and what to say about it. Pure |
| `worktreesetup.js`, `setupscript.js` | What a new worktree gets |
| `worktrees.js`, `issuebranch.js` | Worktrees for tasks and issues, and issue branch names |
| `worktreeoverview.js`, `worktreestate.js` | The list of worktrees; reading how each stands |
| `worktreemodel.js` | Telling merged branches from new ones; the order of worktrees. Pure |
| `prlookup.js` | Pull requests of worktree branches, not asked for too often |
| `launch.js`, `launcher.js` | The Start an agent dialog and opening its tab or space |
| `launchplan.js` | Agent and template choices, task branches, checks and preview. Pure |
| `instructionpicker.js`, `instructions.js` | The Saved menu in both dialogs and its Markdown files |
| `instructionsmodel.js` | Starter instructions, file names, parsing, search, order and insertion. Pure |
| `review.js`, `reviewview.js` | A second agent's review: starting and following it; its dialog and the line in Git |
| `reviewmodel.js` | What the reviewer is told and may write back, whom to suggest, what's old. Pure |
| `pipeline.js`, `pipelineruns.js` | Moving an issue on to ready; the runs, their settings, pausing and stopping |
| `pipelinemodel.js` | What to do next with a run, and what to say about it. Pure |
| `pipelineview.js` | The line about a run, its settings, and the note where agents start |
| `reviewers.js` | Which terminals hold reviewers, so none is given work |
| `fingerprint.js` | A checkout's commit, branch and uncommitted work, to tell whether it has moved |
| `outbox.js` | The map's queue of sends to each agent and notices for failures after closing |
| `message.js`, `messaging.js` | The message box; who can be sent one and who got it. The second is pure |
| `reply.js` | The bar over a waiting agent's terminal, and going on to the next |
| `gitmodel.js` | Reads what they print. Pure |
| `waitinglist.js` | Pull requests waiting for your review: reading and listing them |
| `prdiff.js`, `finishreview.js` | One's diff and its comments; the last look before the review is sent |
| `prreviewview.js`, `prreview.js` | An agent's review of one: choosing and showing it; fetching its commits and starting it |
| `prsending.js` | Which reviews are on their way or unanswered, so none is sent again unasked |
| `prreviewmodel.js` | What's said of one, whether a review can be sent and what goes in it. Pure |
| `looks.js` | The four looks' colors, and putting one on the layout. Pure |
| `looksmenu.js` | The looks to pick from, and putting one on the layout |
| `kit.js` | Shared drawing pieces |
| `demo.js`, `demorepo.js`, `demoswitch.js` | The simulation's agents, its repository, and whether it's on |
| `forges/` | One module per place pull requests live. `index.js` says what one must have |
| `changestab.js`, `history.js`, `stashtab.js` | The Git panel's tabs |

The mod runs `git`, `gh`, `hc`, `find`, `mkdir`, `sh`, `grep`, `curl`, `security`, `wc` and `bash`, and for
context and tokens `sed`, `awk`, `ls`, `tail`, `head` and `lsof`. Merge forecasts use `env`. Forecasts and
reviews use `mktemp` and `rm`. Reviews also use `rmdir`, `xargs` and `readlink`, and checkpoints `perl`, `ln`,
`cat`, `cp`, `chmod`, `mv`, `touch`, `date`, `paste`, `basename`, `sort`, `stat`, `tr` and `pwd`. It reaches the
network through `git` and `gh`, and calls the API of the tracker you choose. For a repository
on GitLab it also calls GitLab's.
