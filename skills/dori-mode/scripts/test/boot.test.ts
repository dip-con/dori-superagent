// Adapted from sisyphuslabs/dori-superagent@49fba4d skills/dori-mode/scripts/test/boot.test.ts (Sustainable Use License 1.0, see THIRD_PARTY/dori-superagent-LICENSE in dip-con/dori-superagent). Modified by dip-con: Cover fork read-only inventory and herdr CLI without Slack, worklog or journals.
import { afterEach, beforeEach, expect, test } from "bun:test";
import { chmodSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { bootCheck } from "../src/boot.ts";
import type { Lane } from "../src/registry.ts";
import { depsFor, fakeClock, newWorld, withState } from "./fakes.ts";

const T0 = Date.parse("2026-01-01T12:00:00Z");
const SID = "0b1c2d3e-0000-4000-8000-00000000abcd";
const lane: Lane = { key: "active", title: "active", pane: "w:p9", thread: "none", session: SID, brief: "/b.md", done: "closed a/b#1", openedAt: new Date(T0).toISOString() };
let state: ReturnType<typeof withState>;
beforeEach(() => { state = withState(); });
afterEach(() => state.done());
const setup = () => {
  const world = newWorld();
  const deps = depsFor(world, fakeClock(T0), state.dir, { sessionsDir: join(state.dir, "sessions"), leadPane: "w:p1" });
  return { world, deps };
};
const snapshot = (dir: string) => readdirSync(dir, { recursive: true, withFileTypes: true }).map((e) => {
  const path = join(e.parentPath, e.name);
  return [path, statSync(path).mtimeMs, e.isFile() ? readFileSync(path, "utf8") : "<dir>"];
});

test("boot lists vanished open lanes with restart hints and preserves all state", async () => {
  const { deps, world } = setup();
  world.panes = [{ pane_id: "w:p1", workspace_id: "w" }, { pane_id: "w:p2", workspace_id: "w", agent_status: "working" }];
  await deps.registry.write(lane);
  await deps.registry.write({ ...lane, key: "live", pane: "w:p2", session: undefined });
  const before = snapshot(state.dir);
  const result = await bootCheck(deps);
  expect(result.exitCode).toBe(0);
  expect(result.lines).toContain(`VANISHED active pane=w:p9 status=working; registry and worktrees preserved; no relaunch; restart hint: omo --session ${SID}`);
  expect(result.lines).toContain("DRIFT n=1 active");
  expect(result.lines).toContain("OPEN n=2");
  expect(result.lines).toContain("UNREGISTERED w:p1");
  expect(result.lines.at(-1)).toBe("BOOT checked read-only; nothing restarted, written or stopped");
  expect(snapshot(state.dir)).toEqual(before);
  expect(world.calls).toEqual([["herdr", "pane", "list"]]);
});

test("boot with no lanes directory creates nothing", async () => {
  const { deps } = setup();
  writeFileSync(join(state.dir, "messenger.json"), "{}");
  const before = snapshot(state.dir);
  const result = await bootCheck(deps);
  expect(result.exitCode).toBe(0);
  expect(result.lines).toContain("OPEN n=0");
  expect(snapshot(state.dir)).toEqual(before);
});

test("finished missing launches are informational while a claim still awaits settlement", async () => {
  const { deps } = setup();
  for (const status of ["closed", "done-claimed", "verified-done"] as const) await deps.registry.write({ ...lane, key: status, status });
  const result = await bootCheck(deps);
  expect(result.lines.filter((l) => l.startsWith("INFO"))).toEqual([
    "INFO closed finished (closed); pane/session absent",
    "INFO done-claimed finished (done-claimed); pane/session absent",
    "INFO verified-done finished (verified-done); pane/session absent",
  ]);
  expect(result.lines).toContain("DRIFT n=0");
  expect(result.lines).toContain("OPEN n=1");
  expect(result.lines.some((l) => l.startsWith("OPEN done-claimed status=done-claimed"))).toBe(true);
});

test("a failed pane list stays unknown and boot completes its remaining checks", async () => {
  const { deps } = setup();
  await deps.registry.write(lane);
  const result = await bootCheck({ ...deps, run: async () => ({ code: 1, out: "", err: "server unavailable" }) });
  expect(result.exitCode).toBe(1);
  expect(result.lines).toContain("PANES unavailable (pane list failed)");
  expect(result.lines.filter((l) => l.startsWith("VANISHED"))).toEqual([]);
  expect(result.lines).toContain("OPEN n=1");
  expect(result.lines.at(-1)).toBe("BOOT incomplete read-only; nothing restarted, written or stopped");
});

test("malformed lane files are named while healthy lanes are still inspected", async () => {
  const { deps } = setup();
  await deps.registry.write(lane);
  writeFileSync(deps.registry.path("broken"), "{partial");
  writeFileSync(deps.registry.path("null"), "null");
  const result = await bootCheck(deps);
  expect(result.exitCode).toBe(1);
  expect(result.lines.filter((l) => l.startsWith("REGISTRY"))).toEqual([
    `REGISTRY unreadable ${JSON.stringify(deps.registry.path("broken"))}`,
    `REGISTRY unreadable ${JSON.stringify(deps.registry.path("null"))}`,
  ]);
  expect(result.lines).toContain("DRIFT n=1 active");
});

test("an unlistable lanes path is incomplete without aborting monitor inspection", async () => {
  const { deps } = setup();
  writeFileSync(deps.registry.dir, "not a directory");
  const result = await bootCheck(deps);
  expect(result.exitCode).toBe(1);
  expect(result.lines).toContain(`REGISTRY unreadable ${JSON.stringify(deps.registry.dir)}`);
  expect(result.lines).toContain("MONITORS cleanupCandidates=0 deliveryPaused=0 expired=0 (from metadata; liveness unverified)");
});

test("the real boot CLI reads current-session watch metadata and runs only read commands", async () => {
  const { deps } = setup();
  await deps.registry.write({ ...lane, status: "closed" });
  const bin = join(state.dir, "bin");
  const current = join(state.dir, "current", "extensions", "terminal");
  const other = join(state.dir, "other", "extensions", "terminal");
  for (const dir of [bin, current, other]) mkdirSync(dir, { recursive: true });
  // A wire fake rejects every herdr action except the read-only pane list.
  writeFileSync(join(bin, "herdr"), '#!/bin/sh\nif [ "$*" = "pane list" ]; then printf \'%s\\n\' \'{"result":{"panes":[]}}\'; else exit 99; fi\n');
  chmodSync(join(bin, "herdr"), 0o700);
  for (const [dir, id] of [[current, "mon_CURRENT"], [other, "mon_OTHER"]]) {
    if (!dir || !id) throw new Error("invalid fixture");
    writeFileSync(join(dir, "owner.json"), JSON.stringify({ version: 1, sessionId: "owner", monitors: [{ monitorId: id, sessionId: "owner", persistent: true, command: "dori watch active" }] }));
  }
  const configFile = join(state.dir, "config.json");
  writeFileSync(configFile, JSON.stringify(deps.config));
  const before = snapshot(state.dir);
  const child = Bun.spawn([process.execPath, join(import.meta.dir, "../src/cli.ts"), "boot"], {
    env: { ...process.env, BUN_RUNTIME_TRANSPILER_CACHE_PATH: "0", PATH: bin, HOME: state.dir, DORI_CONFIG: configFile, DORI_STATE_DIR: state.dir, DORI_LEAD_PANE: "", PI_SESSION_DIR: join(state.dir, "current"), PI_SESSION_FILE: join(state.dir, "other/session.jsonl") },
    stdout: "pipe", stderr: "pipe",
  });
  const [out, err, code] = await Promise.all([new Response(child.stdout).text(), new Response(child.stderr).text(), child.exited]);
  expect({ code, err }).toEqual({ code: 0, err: "" });
  expect(out).toContain('STOP in the owner session only: kill_bash({"bash_id":"mon_CURRENT"})');
  expect(out).toContain('STOP in the owner session only: kill_bash({"bash_id":"mon_OTHER"})');
  expect(out).toEndWith("BOOT checked read-only; nothing restarted, written or stopped\n");
  expect(snapshot(state.dir)).toEqual(before);
});
