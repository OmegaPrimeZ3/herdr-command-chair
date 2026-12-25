// One mod, several blocks: the layout's `props.role` picks which one this is.

import { View } from "gpui-kit";
import { props } from "herdr";
import { BarRole } from "./bar.js";
import { MenuRole } from "./barmenu.js";
import { CheckpointList } from "./checkpointlist.js";
import { ChecksRole } from "./checkview.js";
import { BoardRole } from "./board.js";
import { ConflictRole } from "./conflict.js";
import { DiffRole } from "./diff.js";
import { FeedbackRole } from "./feedbackdialog.js";
import { FindRole } from "./finder.js";
import { GitPanel } from "./gitpanel.js";
import { IssuesPanel } from "./issuespanel.js";
import { KeysRole } from "./keyslist.js";
import { LogRole } from "./log.js";
import { MapRole } from "./map.js";
import { LaunchRole } from "./launch.js";
import { MessageRole } from "./message.js";
import { PanelFrame } from "./panelframe.js";
import { PrDiffRole } from "./prdiff.js";
import { ReplyRole } from "./reply.js";
import { ReviewRole } from "./reviewview.js";
import { RosterRole } from "./roster.js";
import { SettingsRole } from "./settings.js";
import { SummaryRole } from "./summary.js";
import { TimelineRole } from "./timeline.js";
import { VitalsRole } from "./vitals.js";
import { WallRole } from "./wall.js";

const ROLES = {
  bar: () => new BarRole(),
  checkpoints: () => new CheckpointList(),
  checks: () => new ChecksRole(),
  board: () => new BoardRole(),
  conflict: () => new ConflictRole(),
  diff: () => new DiffRole(),
  feedback: () => new FeedbackRole(),
  find: () => new FindRole(),
  git: () => new PanelFrame("git", "Git", new GitPanel()),
  issues: () => new PanelFrame("issues", "Issues", new IssuesPanel()),
  keys: () => new KeysRole(),
  log: () => new LogRole(),
  map: () => new MapRole(),
  menu: () => new MenuRole(),
  launch: () => new LaunchRole(),
  message: () => new MessageRole(),
  prdiff: () => new PrDiffRole(),
  reply: () => new ReplyRole(),
  review: () => new ReviewRole(),
  roster: () => new RosterRole(),
  settings: () => new SettingsRole(),
  summary: () => new SummaryRole(),
  timeline: () => new TimelineRole(),
  vitals: () => new VitalsRole(),
  wall: () => new WallRole(),
};

export default class CommandChair extends View {
  init(_props, cx) {
    this.role = (ROLES[props()?.role] ?? ROLES.map)();
    this.role.init?.(cx);
  }

  render(cx) {
    return this.role.render(cx);
  }

  async close() {
    await this.role.close?.();
  }
}
