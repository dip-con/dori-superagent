import { afterEach, beforeEach, expect, test } from "bun:test";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import { freshnessTick } from "../src/freshness.ts";
import type { Lane } from "../src/registry.ts";
import { sessionDirFor } from "../src/session-id.ts";
import { lastLoggedReport, lastSessionReport } from "../src/session-reports.ts";
import { depsFor, fakeClock, newWorld, withState, type World } from "./fakes.ts";

const T0 = Date.parse("2026-01-01T12:00:00.000Z");
const MIN = 60_000;
const SID = "0b1c2d3e-0000-4000-8000-00000000abcd";
let state: ReturnType<typeof withState>;
let world: World;
beforeEach(() => {
  state = withState();
  world = newWorld();
});
afterEach(() => state.done());

const call = (args: unknown) => ({ type: "message", message: { role: "assistant", content: [{ type: "toolCall", name: "eval", arguments: args }] } });

test("the last report is the one the lane sent in a tool call; brief echoes and other lanes are ignored", () => {
  const entries = [
    { type: "message", message: { role: "user", content: [{ type: "text", text: "[REPORT] demo | milestone | from the brief" }] } },
    call({ code: 'await run(["herdr","pane","send-text","w:p1","[REPORT] demo | milestone | first step done"])' }),
    call({ code: 'tool.bash({ command: "herdr pane send-text w:p1 \\"[REPORT] demo | blocker | waiting on CI\\" && echo ok" })' }),
    call({ code: '["herdr","pane","send-text","w:p1","[REPORT] other | done | not mine"]' }),
    call({ code: "x = '[REPORT] demo | <milestone|blocker> | <what>'" }),
  ];
  expect(lastSessionReport(entries, "demo")).toBe("[REPORT] demo | blocker | waiting on CI");
  expect(lastSessionReport([], "demo")).toBeNull();
});

// The line th-content1 leaked into its Discord thread on 2026-11-29: an hc lane sends its report from eval code.
const LEAKED_REPORT = "[REPORT] th-content1 | milestone | 공용 근거·사업분아4쪽·홈·회사소개·IR 구현. 타입 검사 및 QA36 8/8 PASS. 390/1440 직접 확인, IR 200% 확대 넘치0. 제품5쪽 병렬 구현 뒤 production 전체 QA·dev MR·dev2 배포 진행. 증거 ~/.omodori/reports/th-content1/evidence.md";
const LEAKED_CODE = `const msg='${LEAKED_REPORT}'; print((await Bun.$\`bun /Users/descode/.omocat/pane-cli.ts pane run hc:dandori \${msg}\`.nothrow().quiet()).text());`;

test("a report sent from eval code ends at its closing quote, not at the next backtick", () => {
  expect(lastSessionReport([call({ language: "js", code: LEAKED_CODE })], "th-content1")).toBe(LEAKED_REPORT);
  expect(lastSessionReport([call({ code: "tool.bash({ command: \"herdr pane run w:p1 '[REPORT] demo | done | it's live'\" })" })], "demo")).toBe("[REPORT] demo | done | it's live");
});

test("the report log holds what the lead received: newest since the launch wins, older generations are ignored", () => {
  const file = join(state.dir, "th-content1.ndjson");
  writeFileSync(file, [
    JSON.stringify({ at: new Date(T0 - MIN).toISOString(), text: "[REPORT] th-content1 | done | an earlier launch" }),
    JSON.stringify({ at: new Date(T0 + MIN).toISOString(), text: "[REPORT] th-content1 | milestone | first" }),
    JSON.stringify({ at: new Date(T0 + 2 * MIN).toISOString(), text: LEAKED_REPORT }),
    '{"at":"torn',
  ].join("\n"));
  expect(lastLoggedReport("th-content1", T0, file)).toBe(LEAKED_REPORT);
  expect(lastLoggedReport("th-content1", T0 + 3 * MIN, file)).toBeNull();
  expect(lastLoggedReport("th-content1", T0, join(state.dir, "missing.ndjson"))).toBeNull();
});

const lane: Lane = { key: "demo", title: "demo", thread: "chat:team/9", pane: "w:p7", session: SID, cwd: "/repo", brief: "/b.md", done: "merged acme/app#1", openedAt: new Date(T0).toISOString(), lastReplyAt: T0 };

test("freshness posts the session-file report on the first due tick, wrapped screen or not", async () => {
  const sessionsDir = join(state.dir, "sessions");
  const dir = sessionDirFor(sessionsDir, "/repo");
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, `2026-01-01T11-00-00-000Z_${SID}.jsonl`), `{"type":"session"}\n${JSON.stringify(call({ code: '["herdr","pane","send-text","w:p1","[REPORT] demo | milestone | PR open, CI green"]' }))}\n`);
  world.screen = "[REPORT] demo | milestone | a wrapped screen line that is cut";
  const deps = (ms: number) => depsFor(world, fakeClock(ms), state.dir, { sessionsDir, hooks: { threadReply: ["notify", "{thread}", "{text}"] }, nudgeAfterMin: 999 });
  await deps(T0).registry.write(lane);
  const acts = await freshnessTick(deps(T0 + 21 * MIN), "/home/test");
  expect(acts.map((a) => a.kind)).toEqual(["posted"]);
  expect(world.calls.find((c) => c[0] === "notify")?.[2]).toContain("PR open, CI green");
  expect(world.calls.some((c) => c[0] === "herdr" && c[2] === "read")).toBe(false);
});

test("freshness posts the report the lead received before anything parsed from the lane's session or screen", async () => {
  const home = process.env.OMOCAT_HOME;
  process.env.OMOCAT_HOME = state.dir;
  try {
    mkdirSync(join(state.dir, "state", "lane-reports"), { recursive: true });
    writeFileSync(join(state.dir, "state", "lane-reports", "demo.ndjson"), `${JSON.stringify({ at: new Date(T0 + MIN).toISOString(), text: "[REPORT] demo | milestone | received by the lead" })}\n`);
    world.screen = "x = '[REPORT] demo | milestone | code on the screen'; print((await Bun.$`";
    const deps = depsFor(world, fakeClock(T0 + 21 * MIN), state.dir, { sessionsDir: join(state.dir, "none"), hooks: { threadReply: ["notify", "{thread}", "{text}"] }, nudgeAfterMin: 999 });
    await deps.registry.write(lane);
    expect((await freshnessTick(deps, "/home/test")).map((a) => a.kind)).toEqual(["posted"]);
    expect(world.calls.find((c) => c[0] === "notify")?.[2]).toBe("Progress (from the lane's last report): received by the lead");
  } finally {
    if (home === undefined) delete process.env.OMOCAT_HOME; else process.env.OMOCAT_HOME = home;
  }
});

test("a lane with no session id in the registry is resolved from its pane, as dori sync does", async () => {
  const sessionsDir = join(state.dir, "sessions");
  const dir = sessionDirFor(sessionsDir, "/repo");
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, `2026-01-01T11-00-00-000Z_${SID}.jsonl`), `${JSON.stringify(call({ code: '["herdr","pane","send-text","w:p1","[REPORT] demo | done | merged and deployed"]' }))}\n`);
  const base = depsFor(world, fakeClock(T0 + 21 * MIN), state.dir, { sessionsDir, hooks: { threadReply: ["notify", "{thread}", "{text}"] }, nudgeAfterMin: 999 });
  const run: typeof base.run = async (argv, opts) => {
    if (argv[0] === "herdr" && argv[2] === "process-info") return { code: 0, out: JSON.stringify({ result: { process_info: { shell_pid: 100 } } }), err: "" };
    if (argv[0] === "ps" && argv[1] === "-A") return { code: 0, out: `  100     1 -zsh\n  200   100 omo --session ${SID} --model m`, err: "" };
    return base.run(argv, opts);
  };
  const { session: _drop, ...unrecorded } = lane;
  await base.registry.write(unrecorded as Lane);
  expect((await freshnessTick({ ...base, run }, "/home/test")).map((a) => a.kind)).toEqual(["posted"]);
  expect(world.calls.find((c) => c[0] === "notify")?.[2]).toContain("merged and deployed");
});

test("without a session report (or with sessionReports off) freshness falls back to the screen", async () => {
  world.screen = "[REPORT] demo | milestone | from the screen\n❯ ";
  const deps = (ms: number, on: boolean) => {
    const d = depsFor(world, fakeClock(ms), state.dir, { sessionsDir: join(state.dir, "none"), hooks: { threadReply: ["notify", "{thread}", "{text}"] }, nudgeAfterMin: 999 });
    return { ...d, config: { ...d.config, features: { ...d.config.features, sessionReports: on } } };
  };
  await deps(T0, true).registry.write(lane);
  expect((await freshnessTick(deps(T0 + 21 * MIN, true), "/home/test")).map((a) => a.kind)).toEqual(["pending-report"]);
  expect((await freshnessTick(deps(T0 + 26 * MIN, false), "/home/test")).map((a) => a.kind)).toEqual(["posted"]);
  expect(world.calls.find((c) => c[0] === "notify")?.[2]).toContain("from the screen");
});
