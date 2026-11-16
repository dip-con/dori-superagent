// Adapted from sisyphuslabs/dori-superagent@49fba4d skills/dori-mode/scripts/test/launch-finished.test.ts (Sustainable Use License 1.0, see THIRD_PARTY/dori-superagent-LICENSE in dip-con/dori-superagent). Modified by dip-con: Exercise fork herdr startup races and finished-pane consumers using fakes.
import { afterEach, beforeEach, expect, test } from "bun:test";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { deadPaneTick, newDeadPaneState } from "../src/dead-panes.ts";
import { closeLane } from "../src/done-flow.ts";
import { launchLane } from "../src/launch.ts";
import type { Lane, LaneStatus } from "../src/registry.ts";
import { depsFor, fakeClock, newWorld, withState } from "./fakes.ts";

const T0 = Date.parse("2026-01-01T12:00:00Z");
let state: ReturnType<typeof withState>;
beforeEach(() => { state = withState(); });
afterEach(() => state.done());
const lane: Lane = { key: "fast", title: "fast", pane: "w:p9", thread: "none", brief: "/b.md", done: "closed a/b#1", openedAt: new Date(T0).toISOString() };

for (const status of ["closed", "done-claimed", "verified-done", "working"] satisfies LaneStatus[]) {
  for (const disappearance of ["read", "list", "missing"] as const) {
    test(`startup classifies ${disappearance} disappearance after ${status}`, async () => {
      const world = newWorld();
      const brief = join(state.dir, "brief.md");
      writeFileSync(brief, "brief");
      const base = depsFor(world, fakeClock(T0), state.dir);
      const clock = { ...base.clock, sleep: async () => { await base.registry.update("fast", (l) => l ? { ...l, status } : null); } };
      const run: typeof base.run = async (argv, opts) => {
        if (argv[0] === "herdr" && argv[1] === "tab" && argv[2] === "create") return { code: 0, out: '{"result":{"root_pane":{"pane_id":"w:p9"}}}', err: "" };
        if (argv[0] === "herdr" && argv[2] === disappearance) return { code: 1, out: "", err: "pane_not_found" };
        return base.run(argv, opts);
      };
      const startup = await launchLane({ ...base, run, clock }, { key: "fast", title: "fast", brief, done: lane.done }).then((r) => r.startup, (e: unknown) => `THREW ${String(e)}`);
      if (status === "working") expect(startup).toStartWith(disappearance === "read" ? "THREW Error: herdr pane read" : "STARTUP_UNCONFIRMED fast");
      else expect(startup).toBe("STARTUP_DONE fast");
    });
  }
}

test("a finished pane with no agent is informational instead of dead or unrecognised", async () => {
  const world = newWorld();
  world.panes = [{ pane_id: "w:p9", workspace_id: "w" }];
  world.screen = "omo has stopped";
  const deps = depsFor(world, fakeClock(T0), state.dir);
  await deps.registry.write({ ...lane, status: "done-claimed" });
  const memory = newDeadPaneState();
  const seen = new Set<string>();
  const lines = [];
  for (let i = 0; i < 3; i++) lines.push(...await deadPaneTick(deps.run, deps.config, seen, "hour", memory));
  expect(lines).toEqual(["INFO fast finished (done-claimed); pane/session absent"]);
});

test("an active lane on a reused pane takes precedence over a closed historical owner", async () => {
  const world = newWorld();
  world.panes = [{ pane_id: "w:p9", workspace_id: "w" }];
  world.screen = "omo has stopped";
  const deps = depsFor(world, fakeClock(T0), state.dir);
  await deps.registry.write({ ...lane, key: "archived", status: "closed" });
  await deps.registry.write({ ...lane, key: "current", status: "working" });
  const memory = newDeadPaneState();
  const seen = new Set<string>();
  await deadPaneTick(deps.run, deps.config, seen, "hour", memory);
  expect(await deadPaneTick(deps.run, deps.config, seen, "hour", memory)).toEqual(["DEAD_PANE w:p9"]);
});

test("closing a verified lane treats an already missing pane as informational", async () => {
  const world = newWorld();
  const base = depsFor(world, fakeClock(T0), state.dir);
  const run: typeof base.run = async (argv, opts) => argv[0] === "herdr" && argv[2] === "close"
    ? { code: 1, out: "", err: "pane_not_found" } : base.run(argv, opts);
  const result = await closeLane({ ...base, run }, { ...lane, status: "verified-done" }, "done");
  expect(result.closed).toBe(true);
  expect(result.lines.at(-1)).toContain("already gone (finished)");
});
