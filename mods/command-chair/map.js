// The map: spaces are sectors, leads are bodies, helpers orbit them. Light
// travels out along a link on a launch and back on a finish, and at no other
// time. This role also watches for events and writes the log.

import { Background, PathBuilder, div, image, svg } from "gpui-kit";
import { h_flex, v_flex } from "gpui-base";
import { nextCommand, theme, window as win } from "herdr";
import { LABEL_AT, chart, clashLeft, fitHeight } from "./chart.js";
import { watchStarts } from "./checkpoints.js";
import { CheckWatcher, onFinished } from "./checks.js";
import { collisions, readCollisions } from "./collisions.js";
import { runCommand } from "./commands.js";
import { STEP_MS } from "./demo.js";
import { demoStep, isDemo, setDemoStep } from "./demoswitch.js";
import { runOutbox } from "./outbox.js";
import { collisionLabel, diffFleet, tripFor } from "./fleet.js";
import { runPending } from "./launcher.js";
import { currentLook, tint } from "./looks.js";
import { MapKeys } from "./mapkeys.js";
import { measured } from "./measured.js";
import { followQueue, releaseOwned } from "./queue.js";
import { followRuns } from "./pipeline.js";
import { followReviews } from "./review.js";
import { HEADER_PX, MONO, art, programIcon, stateMark, statusColor } from "./kit.js";
import { shownView, takeAsked } from "./stage.js";
import {
  currentFleet, currentSpaces, fitMap, focusedId, isExpanded, motionOn, openBody, openMessage, openReply,
  openSpace, panelShows, record, startFitting,
} from "./state.js";
import { timelineLog } from "./timelinelog.js";
import { viewHeader } from "./viewheader.js";
import { Welcome } from "./welcome.js";

const WATCH_MS = 300;
const COLLISIONS_MS = 10000;
// It grows at once and shrinks late: each change resizes the terminals below.
const SHRINK_MS = 120000;
const FLIGHT_MS = 900;
const TRAIL = [0, 70, 140];
const GLIDE = { response: 520, damping: 0.86 };
const SKY = { w: 2560, h: 1440 };

export class MapRole {
  init(cx) {
    this.size = null;
    this.keys = new MapKeys(cx);
    this.expanded = isExpanded();
    this.flights = [];
    this.flightCount = 0;
    this.lastSpots = new Map();
    this.seen = currentFleet();
    const checks = new CheckWatcher();
    cx.timer.every(2000, (cx) => {
      if (!isDemo()) cx.spawn(() => checks.poll());
    });
    cx.timer.every(500, (cx) => {
      if (isDemo()) cx.spawn(() => checks.poll());
    });
    cx.timer.every(6000, (cx) => cx.spawn(() => checks.refresh(this.seen, panelShows("git"))));
    this.seenDemo = isDemo();
    this.welcome = new Welcome(() => this.command("demo"));
    cx.timer.every(WATCH_MS, (cx) => this.watch(cx));
    cx.timer.every(1000, (cx) => followReviews(cx));
    cx.timer.every(3000, (cx) => followRuns(cx));
    cx.timer.every(5000, (cx) => followQueue(cx, this));
    cx.timer.every(STEP_MS, () => {
      if (isDemo()) setDemoStep(demoStep() + 1);
    });
    let reading = false;
    cx.timer.every(COLLISIONS_MS, (cx) => {
      if (reading || win()?.active === false) return;
      reading = true;
      cx.spawn(async () => {
        await readCollisions().catch(() => {}); // Tried again next time.
        reading = false;
      });
    });
    cx.spawn(async (cx) => {
      for (;;) {
        this.command(await nextCommand());
        cx.notify();
      }
    });
  }

  close() {
    releaseOwned(this);
    return timelineLog.flush(Date.now());
  }

  /** The commands that need this map; the views in its place ask for them here too. */
  command(name) {
    if (name === "keys") this.keys.start(currentFleet());
    else if (name === "fit") {
      if (this.size) startFitting(this.heightFor(currentFleet()));
    } else runCommand(name);
  }

  /** The view's height for these agents, its header included. */
  heightFor(fleet) {
    return fitHeight(currentSpaces(), fleet, this.size.w) + HEADER_PX;
  }

  /** Sizes the map to its agents, if it's being fitted to them. */
  fit(fleet) {
    if (!this.size) return;
    const px = this.heightFor(fleet);
    if (px >= this.fitted || !this.fitted) this.roomyAt = Date.now();
    if (px < this.fitted && Date.now() - this.roomyAt < SHRINK_MS) return;
    this.fitted = px;
    fitMap(px);
  }

  watch(cx) {
    runPending(cx);
    runOutbox(cx);
    const fleet = currentFleet();
    this.fit(fleet);
    this.welcome.watch(cx, fleet);
    timelineLog.watch(cx, fleet, Date.now());
    const hidden = shownView() !== "map"; // Another view is in its place.
    if (!hidden) for (const name of takeAsked()) this.command(name);
    // With the terminals away, the keyboard has nowhere better to be.
    if (isExpanded() && !this.expanded && !hidden) {
      this.keys.start(fleet);
      cx.notify();
    }
    if (hidden || (!isExpanded() && this.expanded)) this.keys.giveBack();
    this.expanded = isExpanded();
    const before = this.seen;
    // Entering or leaving the simulation swaps the fleet; nothing happened to it.
    const swapped = this.seenDemo !== isDemo();
    this.seen = fleet;
    this.seenDemo = isDemo();
    if (swapped) return;
    const events = diffFleet(before, fleet);
    if (events.length === 0) return;
    onFinished(cx, before, fleet);
    record(events, fleet);
    if (motionOn()) this.launchFlights(events, cx);
    for (const { kind, body } of events) if (kind === "leave") this.lastSpots.delete(body.id);
  }

  launchFlights(events, cx) {
    const flights = events.flatMap((event) => {
      const trip = tripFor(event);
      if (!trip) return [];
      return [{
        ...trip,
        key: `flight-${(this.flightCount += 1)}`,
        // A helper that exited is off the map by now: leave from its last spot.
        lastSpot: this.lastSpots.get(event.body.id),
        status: { launch: "working", error: "error" }[event.kind] ?? "done",
        moving: false,
      }];
    });
    if (flights.length === 0) return;
    this.flights.push(...flights);
    cx.notify();
    // Drawn once at the start, then given its target so the move animates.
    cx.timer.after(60, (cx) => {
      for (const f of flights) f.moving = true;
      cx.notify();
    });
    cx.timer.after(FLIGHT_MS + 260, (cx) => {
      this.flights = this.flights.filter((f) => !flights.includes(f));
      cx.notify();
    });
  }

  render() {
    const t = theme();
    this.look = currentLook(t);
    const root = v_flex().size_full().overflow_hidden()
      .child(viewHeader(t, { view: "map", width: this.size?.w }).border_b(1).border_color(t.border));
    // Measured below the header, so the chart has this to itself.
    const area = measured(div().id("command-chair-map").relative().flex_1().min_h(0).overflow_hidden(), (size) => { this.size = size; });
    if (!this.size) return root.child(area);

    const { w, h } = this.size;
    const fleet = currentFleet();
    const { sectors, places } = chart(currentSpaces(), fleet, w, h);
    // Kept after a body goes: the map redraws before watch() sees it leave.
    for (const [id, place] of places) this.lastSpots.set(id, place);
    const here = focusedId(fleet);
    const selected = this.keys.selected();
    const greeting = this.welcome.shows(fleet);
    return root.child(area
      .track_focus(this.keys.handle)
      .on_key_down((e, cx) => this.keys.press(e, cx, currentFleet(), places))
      .child(image(art(this.look.sky.art)).absolute().left((w - SKY.w) / 2).top((h - SKY.h) / 2).w(SKY.w).h(SKY.h))
      // Sectors have nothing in them then, and would cross the welcome's words.
      .children(greeting ? [this.welcome.render(t, h)] : sectors.map((s) => this.sector(t, s, fleet)))
      .children(fleet.filter((b) => b.parent).map((b) => this.link(t, b, places, w, h)))
      .children(collisions().flatMap((c) => this.collision(t, c, places, w, h)))
      .children(fleet.map((b) => this.body(t, b, places.get(b.id), b.id === here, b.id === selected)).filter(Boolean))
      .children(this.flights.flatMap((f) => this.flight(t, f, places)))
      .children(selected ? [this.keyHint(t, fleet.find((b) => b.id === selected))] : []));
  }

  keyHint(t, body) {
    const keys = ["↑↓←→ move", "↵ open", ...(body?.status === "blocked" ? ["R answer"] : []), "M message", isExpanded() ? "esc show terminals" : "esc back to the terminal"];
    return div().absolute().left(12).bottom(10).px(9).py(4).rounded(5).bg(tint(t.canvas, "cc")).text_size(11).text_color(t.muted).child(keys.join("    "));
  }

  sector(t, { space, box }, fleet) {
    const empty = !fleet.some((b) => b.space === space.id);
    return div()
      .id(`sector-${space.id}`)
      .absolute()
      .left(box.x)
      .top(box.y)
      .w(box.w)
      .h(box.h)
      .rounded(8)
      .border(this.look.border)
      .border_color(space.active ? tint(t.accent, "55") : this.look.map.sector)
      .cursor_pointer()
      .hover((s) => s.bg(this.look.map.sectorHover))
      .on_click(() => openSpace(space))
      .child(
        div().absolute().left(10).top(7).max_w(Math.max(0, box.w - 20)).truncate().text_size(12).font_semibold()
          .text_color(space.active ? t.foreground : t.muted).child(space.name),
      )
      .children(empty
        ? [div().absolute().left(0).top(box.h / 2 - 8).w(box.w).text_center().text_size(12).text_color(t.dim).child("No agents here")]
        : []);
  }

  link(t, body, places, w, h) {
    const from = places.get(body.parent);
    const to = places.get(body.id);
    if (!from || !to) return div();
    const live = body.status === "working" || body.status === "blocked";
    return this.line(from, to, w, h, live ? 1.5 : 1, statusColor(t, body.status), this.look.map.link[live ? "live" : "quiet"]);
  }

  line(from, to, w, h, width, color, opacity) {
    // Percentages keep the line on its bodies at any zoom.
    const at = (p) => [`${(p.x / w) * 100}%`, `${(p.y / h) * 100}%`];
    const path = PathBuilder.stroke(width).move_to(...at(from)).line_to(...at(to)).build();
    return window.paint_path(path, Background.solid(color).opacity(opacity)).absolute().left(0).top(0).size_full();
  }

  /** A red line between two agents changing the same files, naming them. */
  collision(t, c, places, w, h) {
    const from = places.get(c.a);
    const to = places.get(c.b);
    if (!from || !to) return [];
    const width = 130;
    const left = clashLeft(from, to, width, w);
    const middle = (from.x + to.x) / 2;
    const all = c.files ? c.files.slice(0, 12).join("\n") + (c.files.length > 12 ? `\nand ${c.files.length - 12} more` : "") : "Both are working in this checkout";
    return [
      this.line(from, to, w, h, 2, t.blocked, 0.7),
      h_flex().absolute().left(left).top((from.y + to.y) / 2 - 11).w(width)[left > middle ? "justify_start" : left + width < middle ? "justify_end" : "justify_center"]()
        .child(div().id(`collision-${c.a}-${c.b}`).max_w(width).truncate().px(8).py(3).rounded(5).bg(t.popover).border(1).border_color(t.blocked)
          .text_size(11).text_color(t.blocked).tooltip(all).child(collisionLabel(c))),
    ];
  }

  body(t, b, place, isHere, isSelected) {
    if (!place) return null;
    const { x, y, r, label } = place;
    const color = statusColor(t, b.status);
    const { map } = this.look;
    const motion = motionOn();
    const live = b.status === "working" || b.status === "blocked";
    const box = r * 5;
    const centered = (el, size) => el.absolute().left((box - size) / 2).top((box - size) / 2).w(size).h(size);

    const glow = centered(svg(art("glow")), box).text_color(color).opacity(map.glow[live ? "live" : "quiet"]);
    // It turns because spin() costs Herdr next to nothing; a pulse with loop() took
    // a third of all its work.
    const beam = motion && live ? [centered(svg(art("beam")), box).text_color(color).spin(b.status === "blocked" ? 1300 : 5200).opacity(map.beam)] : [];
    let ring = centered(svg(art("ring")), r * 2.7).text_color(color).opacity(map.ring[live ? "live" : "quiet"]);
    if (motion && b.status === "working") ring = ring.spin(b.depth ? 3600 : 6000);

    const orb = centered(div(), r * 2)
      .id(`body-${b.id}`)
      .rounded_full()
      .bg(map.orb)
      .border(b.depth ? this.look.border : 2)
      .border_color(color)
      .flex()
      .items_center()
      .justify_center()
      .cursor_pointer()
      .hover((s) => s.bg(map.orbHover))
      .on_click((_e, cx) => {
        cx.stop_propagation();
        if (b.status === "blocked") openReply(b);
        else openBody(b);
      })
      .on_mouse_down("right", (_e, cx) => {
        cx.stop_propagation();
        openMessage(b.terminal);
      })
      .child(programIcon(b.program, r * 0.95, color));

    let node = div().id(`node-${b.id}`).absolute().left(x - box / 2).top(y - box / 2).w(box).h(box);
    if (motion) node = node.spring("left", GLIDE).spring("top", GLIDE);
    return node
      .child(glow)
      .children(beam)
      .child(ring)
      .children(isSelected ? [centered(div(), r * 2.9).rounded_full().border(2).border_color(t.foreground).bg(tint(t.foreground, "14"))] : [])
      .children(isHere ? [centered(svg(art("reticle")), r * 3.3).text_color(t.foreground)] : [])
      .child(orb)
      // With motion on, turning says "working". Every other state has a mark.
      .children(motion && b.status === "working" ? [] : [this.mark(t, b.status, box, r, color)])
      .child(this.label(t, b, box, r, label));
  }

  /** A small badge on the body's upper right that says its state by shape. */
  mark(t, status, box, r, color) {
    const size = Math.max(11, r * 0.75);
    const at = box / 2 + r * 0.72;
    return div().absolute().left(at - size / 2).top(box - at - size / 2).w(size).h(size).rounded_full()
      .bg(this.look.map.orb).flex().items_center().justify_center()
      .child(stateMark(t, status, { size: size * 0.7, color }));
  }

  /** Under a lead, over a helper: the link leaves a helper from below. */
  label(t, b, box, r, { width, lines }) {
    const top = b.depth ? box / 2 - r * 1.5 - 16 : box / 2 + r * LABEL_AT;
    const line = (text) => div().max_w(width).truncate().text_size(11).child(text);
    const under = [
      ...(b.issue ? [line(b.issue).font_family(MONO).text_color(t.accent)] : []),
      ...(!b.depth && b.activity ? [line(b.activity).text_color(statusColor(t, b.status))] : []),
    ];
    return v_flex()
      .absolute()
      .left((box - width) / 2)
      .top(top)
      .w(width)
      .items_center()
      .child(div().max_w(width).truncate().text_size(b.depth ? 11 : 13).font_semibold().text_color(t.foreground).child(b.name))
      .children(under.slice(0, lines - 1));
  }

  flight(t, f, places) {
    const from = places.get(f.from) ?? f.lastSpot;
    const to = places.get(f.to);
    if (!from || !to) return [];
    const at = f.moving ? to : from;
    return TRAIL.map((delay, i) => {
      const size = 26 - i * 7;
      const policy = { duration: FLIGHT_MS, delay, easing: "ease-in-out" };
      return svg(art("glow"))
        .id(`${f.key}-${i}`)
        .absolute()
        .left(at.x - size / 2)
        .top(at.y - size / 2)
        .w(size)
        .h(size)
        .text_color(i === 0 ? t.foreground : statusColor(t, f.status))
        .transition("left", policy)
        .transition("top", policy);
    });
  }
}
