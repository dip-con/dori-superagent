// Adapted from sisyphuslabs/dori-superagent@49fba4d skills/dori-mode/scripts/test/reports-freshness.test.ts (Sustainable Use License 1.0, see THIRD_PARTY/dori-superagent-LICENSE in dip-con/dori-superagent). Modified by dip-con: Assert fork freshness emits STALLED and suppresses both sends and nudge proposals.
import { afterEach, beforeEach, expect, test } from "bun:test";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { freshnessTick } from "../src/freshness.ts";
import type { Lane } from "../src/registry.ts";
import { sessionDirFor } from "../src/session-id.ts";
import { depsFor, fakeClock, newWorld, withState } from "./fakes.ts";

const T0 = Date.parse("2026-01-01T12:00:00Z");
const SID = "0b1c2d3e-0000-4000-8000-00000000abcd";
const lane: Lane = { key: "stuck", title: "stuck", thread: "chat:team/9", pane: "w:p7", cwd: "/repo", session: SID, brief: "/b.md", done: "closed a/b#1", openedAt: new Date(T0).toISOString() };
let state: ReturnType<typeof withState>;
beforeEach(() => { state = withState(); });
afterEach(() => state.done());

for (const source of ["screen", "session"] as const) {
  for (const noNudge of [false, true]) {
    test(`${source} compaction failure stalls with no nudge (proposal mode ${noNudge})`, async () => {
      const world = newWorld();
      const sessionsDir = join(state.dir, "sessions");
      if (source === "screen") world.screen = "\u001b[31mWorking (3s)\nauto-compaction failed\u001b[0m\n> ";
      else {
        const dir = sessionDirFor(sessionsDir, "/repo");
        mkdirSync(dir, { recursive: true });
        writeFileSync(join(dir, `2026-01-01T12-00-00-000Z_${SID}.jsonl`), JSON.stringify({ type: "message", message: { role: "assistant", content: [{ type: "text", text: "Error: compaction failed" }] } }) + "\n");
      }
      const deps = depsFor(world, fakeClock(T0 + 30 * 60_000), state.dir, { sessionsDir, hooks: { threadReply: ["notify", "{thread}", "{text}"] } });
      await deps.registry.write(lane);
      const acts = await freshnessTick(deps, "/home/test", { noNudge });
      expect(acts).toEqual([{ kind: "stalled", lane: "stuck", detail: "compaction failed; no nudge sent or proposed" }]);
      expect(world.calls.filter((c) => c[0] !== "ps" && !(c[0] === "herdr" && ["read", "process-info", "list"].includes(c[2] ?? "")))).toEqual([]);
    });
  }
}

test("Working after an old compaction failure permits the normal nudge", async () => {
  const world = newWorld();
  world.screen = "compaction failed\nWorking (3s)\n> ";
  const deps = depsFor(world, fakeClock(T0 + 16 * 60_000), state.dir, { sessionsDir: join(state.dir, "none") });
  await deps.registry.write(lane);
  expect((await freshnessTick(deps, "/home/test", { noNudge: true })).map((a) => a.kind)).toEqual(["no-nudge"]);
});
