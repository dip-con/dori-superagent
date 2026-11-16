// Adapted from sisyphuslabs/dori-superagent@49fba4d skills/dori-mode/scripts/test/boot-checks.test.ts (Sustainable Use License 1.0, see THIRD_PARTY/dori-superagent-LICENSE in dip-con/dori-superagent). Modified by dip-con: Exercise herdr workspace and process/session drift without hc probes.
import { afterEach, beforeEach, expect, test } from "bun:test";
import { join } from "node:path";
import { bootCheck } from "../src/boot.ts";
import type { Lane } from "../src/registry.ts";
import { depsFor, fakeClock, newWorld, withState } from "./fakes.ts";

const T0 = Date.parse("2026-01-01T12:00:00Z");
let state: ReturnType<typeof withState>;
beforeEach(() => { state = withState(); });
afterEach(() => state.done());

test.each([
  { workspaces: ["old"], laneWorkspace: "new", expected: "CONFIG_WARN workspaces=[old] does not include laneWorkspace=new" },
  { workspaces: ["old"], laneWorkspace: "", expected: "CONFIG_WARN workspaces=[old] match none of the 1 live agent sessions on herdr" },
  { workspaces: ["new"], laneWorkspace: "new", expected: undefined },
  { workspaces: [], laneWorkspace: "", expected: undefined },
])("workspace filter diagnostics: $workspaces / $laneWorkspace", async ({ workspaces, laneWorkspace, expected }) => {
  const world = newWorld();
  world.panes = [{ pane_id: "w:p2", workspace_id: "new", agent_status: "working" }];
  const deps = depsFor(world, fakeClock(T0), state.dir, { workspaces, laneWorkspace, sessionsDir: join(state.dir, "sessions") });
  const result = await bootCheck(deps);
  expect(result.lines.filter((l) => l.startsWith("CONFIG_WARN"))).toEqual(expected ? [expected] : []);
});

test.each(["gone", "replaced", "unreadable", "process-error", "probe-error"] as const)("boot diagnoses a live pane whose session is %s", async (mode) => {
  const world = newWorld();
  const session = "0b1c2d3e-0000-4000-8000-00000000abcd";
  const other = "0b1c2d3e-0000-4000-8000-00000000abce";
  world.panes = [{ pane_id: "w:p2", workspace_id: "w" }];
  const base = depsFor(world, fakeClock(T0), state.dir, { sessionsDir: join(state.dir, "sessions") });
  const lane: Lane = { key: "active", title: "active", thread: "none", pane: "w:p2", session, cwd: "/repo", brief: "/b.md", done: "closed a/b#1", openedAt: new Date(T0).toISOString() };
  await base.registry.write(lane);
  const run: typeof base.run = async (argv, opts) => {
    if ((mode === "process-error" && argv[0] === "ps") || (mode === "probe-error" && argv[2] === "process-info")) return { code: 1, out: "", err: "unavailable" };
    if (argv[0] === "ps") return { code: 0, out: mode === "gone" ? "10 1 zsh" : `10 1 zsh\n11 10 omo --session ${other}`, err: "" };
    if (argv[0] === "herdr" && argv[2] === "process-info") return { code: 0, out: mode === "unreadable" ? "{partial" : '{"result":{"process_info":{"shell_pid":10}}}', err: "" };
    return base.run(argv, opts);
  };
  const result = await bootCheck({ ...base, run });
  switch (mode) {
    case "gone":
      expect(result.lines).toContain("DRIFT n=1 active");
      expect(result.lines.some((l) => l.startsWith("VANISHED active"))).toBe(true);
      break;
    case "replaced":
      expect(result.lines).toContain(`DRIFT active pane now runs session ${other} (registry has ${session})`);
      break;
    case "unreadable":
    case "process-error":
    case "probe-error":
      expect(result.exitCode).toBe(1);
      expect(result.lines.filter((l) => l.startsWith("VANISHED"))).toEqual([]);
      expect(result.lines.some((l) => l.startsWith("DRIFT lookup-failed active"))).toBe(true);
      break;
    default:
      mode satisfies never;
  }
});
