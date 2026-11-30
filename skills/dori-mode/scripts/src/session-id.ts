import { closeSync, fstatSync, openSync, readdirSync, readSync } from "node:fs";
import { join } from "node:path";

import { AGENT_SESSION_KINDS, type SessionRef } from "../../../../src/runtime/types.ts";
import { paneRef } from "./pane-ref.ts";
import { type ChosenRuntimes, type Runner, runtimesFor } from "./run.ts";

export type Proc = { readonly pid: number; readonly ppid: number; readonly cmd: string };
export type SessionHit = {
  readonly id: string;
  readonly via: "argv" | "child-env" | "start-time" | "runtime" | "none";
  readonly pid?: number;
};

const AGENT = /senpi\/dist\/bundle\/cli\.js|(^|\/)omo(\s|$)/;
const ENV_ID = /(?:^|\s)PI_SESSION_ID=([0-9a-f-]{36})(?:\s|$)/;
const SESSION_FILE = /^(\d{4}-\d\d-\d\dT\d\d)-(\d\d)-(\d\d)-(\d{3})Z_([0-9a-f-]{36})\.jsonl$/;
const START_WINDOW_MS = 180_000;
const SESSION_UUID = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/;

export const PS_ARGV = ["ps", "-A", "-o", "pid=,ppid=,command="] as const;

export const parseProcs = (out: string): Proc[] =>
  out.split("\n").flatMap((line) => {
    const m = /^\s*(\d+)\s+(\d+)\s+(.*)$/.exec(line);
    return m ? [{ pid: Number(m[1]), ppid: Number(m[2]), cmd: m[3] ?? "" }] : [];
  });

export const procTable = async (run: Runner): Promise<Proc[]> => parseProcs((await run(PS_ARGV)).out);

export const descendants = (table: readonly Proc[], root: number): Proc[] => {
  const byParent = new Map<number, Proc[]>();
  for (const p of table) byParent.set(p.ppid, [...(byParent.get(p.ppid) ?? []), p]);
  const out: Proc[] = [];
  const queue = [...(byParent.get(root) ?? [])];
  for (let p = queue.shift(); p; p = queue.shift()) {
    out.push(p);
    queue.push(...(byParent.get(p.pid) ?? []));
  }
  return out;
};

export const sessionDirFor = (sessionsDir: string, cwd: string): string =>
  join(sessionsDir, `--${cwd.replace(/^\//, "").replace(/\//g, "-")}--`);

/** The session id and creation time a session file name carries, or undefined for any other file. */
export const sessionFileStart = (name: string): { readonly id: string; readonly at: number } | undefined => {
  const m = SESSION_FILE.exec(name);
  const at = m ? Date.parse(`${m[1]}:${m[2]}:${m[3]}.${m[4]}Z`) : Number.NaN;
  return m?.[5] && !Number.isNaN(at) ? { id: m[5], at } : undefined;
};

/** The session file for `id`: in the cwd's directory when it is known, else searched across every session directory. */
export const findSessionFile = (sessionsDir: string, id: string, cwd?: string): string | undefined => {
  if (!/^[0-9a-f-]{36}$/.test(id)) return undefined;
  const suffix = `_${id}.jsonl`;
  const list = (d: string): string[] => {
    try {
      return readdirSync(d);
    } catch {
      return [];
    }
  };
  const dirs = cwd ? [sessionDirFor(sessionsDir, cwd)] : [];
  for (const dir of [...dirs, ...list(sessionsDir).map((d) => join(sessionsDir, d))]) {
    const hit = list(dir).find((n) => n.endsWith(suffix));
    if (hit) return join(dir, hit);
  }
  return undefined;
};

/** The last `bytes` of a JSONL file as parsed entries (a cut first line and unparsable lines are skipped). Session files grow to hundreds of MB. */
export const readSessionTail = (file: string, bytes = 1 << 20): Record<string, unknown>[] => {
  let fd: number;
  try {
    fd = openSync(file, "r");
  } catch {
    return [];
  }
  try {
    const size = fstatSync(fd).size;
    const start = Math.max(0, size - bytes);
    const buf = Buffer.alloc(size - start);
    readSync(fd, buf, 0, buf.length, start);
    const lines = buf.toString("utf8").split("\n");
    if (start > 0) lines.shift();
    return lines.flatMap((l) => {
      if (!l.trim()) return [];
      try {
        return [JSON.parse(l) as Record<string, unknown>];
      } catch {
        return [];
      }
    });
  } finally {
    closeSync(fd);
  }
};

export type SessionDeps = {
  readonly run: Runner;
  /** Resolves the session's root process; built over `run` when absent (a stored ref needs no runtime choice). */
  readonly rts?: ChosenRuntimes;
  readonly sessionsDir: string;
  readonly listDir?: (dir: string) => readonly string[];
};

/** The session's root process (herdr's shell, hc's terminal program); 0 when the runtime cannot say. */
const rootPidOf = async (ref: SessionRef, deps: SessionDeps): Promise<number> => {
  const rts = deps.rts ?? runtimesFor({}, process.env, deps.run);
  try {
    return (await rts.for(ref).probe(ref)).rootPid ?? 0;
  } catch {
    return 0;
  }
};

export const resolveSession = async (
  session: SessionRef | string,
  cwd: string,
  table: readonly Proc[],
  deps: SessionDeps,
): Promise<SessionHit> => {
  // ~/.omocat/sess.ts passes its pane string (`hc:<name>`, `w1:p3`); a string naming no runtime is a herdr pane.
  const ref = typeof session === "string" ? (paneRef(session) ?? { runtime: "herdr", id: session }) : session;
  // An agent session's ref is its omo session id: no process to search.
  if (AGENT_SESSION_KINDS.has(ref.runtime)) return { id: ref.id, via: "runtime" };
  const rootPid = await rootPidOf(ref, deps);
  // The root itself is a candidate: an agent run directly as the session's program has no shell above it.
  const candidates = rootPid ? [...table.filter((p) => p.pid === rootPid), ...descendants(table, rootPid)] : [];
  const agent = candidates.find((p) => AGENT.test(p.cmd) && !/\bmcp\b/.test(p.cmd));
  if (!agent) return { id: "", via: "none" };
  const argv = agent.cmd.split(/\s+/);
  const flagAt = argv.indexOf("--session");
  const flag = flagAt >= 0 ? (argv[flagAt + 1] ?? "") : "";
  // The value may be a session file path, or end in shell syntax when the root is `zsh -lic 'omo --session <id>; ...'`.
  const fromFlag = SESSION_UUID.exec(flag)?.[0] ?? flag;
  if (fromFlag) return { id: fromFlag, via: "argv", pid: agent.pid };
  for (const child of descendants(table, agent.pid).slice(0, 40)) {
    const env = await deps.run(["ps", "eww", "-o", "command=", "-p", String(child.pid)]);
    const hit = ENV_ID.exec(env.out);
    if (hit?.[1]) return { id: hit[1], via: "child-env", pid: agent.pid };
  }
  const started = Date.parse((await deps.run(["ps", "-o", "lstart=", "-p", String(agent.pid)])).out);
  if (Number.isNaN(started)) return { id: "", via: "none", pid: agent.pid };
  const list =
    deps.listDir ??
    ((d: string) => {
      try {
        return readdirSync(d);
      } catch {
        return [];
      }
    });
  const near = list(sessionDirFor(deps.sessionsDir, cwd))
    .flatMap((name) => {
      const hit = sessionFileStart(name);
      return hit && hit.at >= started - 5_000 && hit.at <= started + START_WINDOW_MS ? [hit] : [];
    })
    .sort((a, b) => a.at - b.at);
  return near[0] ? { id: near[0].id, via: "start-time", pid: agent.pid } : { id: "", via: "none", pid: agent.pid };
};
