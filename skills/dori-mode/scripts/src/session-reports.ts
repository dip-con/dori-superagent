import { existsSync, readFileSync } from "node:fs";

import type { Lane } from "./registry.ts";
import type { Runner } from "./run.ts";
import { findSessionFile, procTable, readSessionTail, resolveSession } from "./session-id.ts";

const KINDS = "milestone|blocker|question|done";

/**
 * A report quoted inside code ends where its string literal closes: at a backtick or a (literal or escaped) newline, or
 * at a quote followed by `;` `)` `,` `+` `|` `&&` or the end. A quote inside the text ("don't") stays.
 */
export const cutCodeTail = (text: string): string =>
  text.split(/\\n|\n|`/)[0]!.replace(/["']\s*(?:[;),+|]|&&|$).*$/, "").replace(/['"\])\s,\\]+$/, "").trim();

/** omodori pane-cli.ts writes each `[REPORT]` the lead actually received here, one JSON line `{at, text}` per report. */
export const laneReportLog = (key: string): string => `${process.env.OMOCAT_HOME ?? `${process.env.HOME}/.omocat`}/state/lane-reports/${key}.ndjson`;

/** The newest report the lead received from this lane since `sinceMs` (its launch), or null. */
export const lastLoggedReport = (key: string, sinceMs: number, file = laneReportLog(key)): string | null => {
  if (!existsSync(file)) return null;
  const grammar = new RegExp(`^\\[REPORT\\] ${key.replace(/[.]/g, "\\.")} \\| (${KINDS}) \\| \\S`);
  let last: string | null = null;
  for (const line of readFileSync(file, "utf8").split("\n").slice(-200)) {
    try {
      const e = JSON.parse(line) as { at?: string; text?: string };
      if (typeof e.text === "string" && grammar.test(e.text) && Date.parse(e.at ?? "") >= sinceMs) last = e.text.split("\n")[0]!.trim();
    } catch { /* a torn last line */ }
  }
  return last;
};

const strings = (v: unknown, out: string[] = []): string[] => {
  if (typeof v === "string") out.push(v);
  else if (Array.isArray(v)) for (const x of v) strings(x, out);
  else if (v && typeof v === "object") for (const x of Object.values(v)) strings(x, out);
  return out;
};

/**
 * The last `[REPORT] <key> | <kind> | <text>` the lane sent, read from its own tool calls in the session file (the
 * argv it passed to send the report), so pane width, wrapping and shell quoting never cut or invent a report. The text
 * ends at the end of its string literal: a quote, a backtick, a newline or an escaped newline.
 */
export const lastSessionReport = (entries: readonly Record<string, unknown>[], key: string): string | null => {
  const grammar = new RegExp(`\\[REPORT\\] ${key.replace(/[.]/g, "\\.")} \\| (${KINDS}) \\| (?!<what)([^\\n"\`]+)`, "g");
  let last: string | null = null;
  for (const e of entries) {
    const m = e.message as { role?: string; content?: unknown } | undefined;
    if (e.type !== "message" || m?.role !== "assistant" || !Array.isArray(m.content)) continue;
    for (const part of m.content as { type?: string; arguments?: unknown }[]) {
      if (part.type !== "toolCall") continue;
      for (const s of strings(part.arguments)) {
        for (const hit of s.matchAll(grammar)) {
          const text = cutCodeTail(hit[2] ?? "");
          if (text) last = `[REPORT] ${key} | ${hit[1]} | ${text}`;
        }
      }
    }
  }
  return last;
};

/** Most registry rows carry no session id, so one is resolved from the lane's pane the way `dori sync` does. A failed lookup falls back to the screen. */
export const laneSessionProgress = async (run: Runner, sessionsDir: string, lane: Lane): Promise<{ readonly report: string | null; readonly activity: string } | null> => {
  let id = lane.session;
  if (!id && lane.pane && lane.cwd) {
    try {
      id = (await resolveSession(lane.pane, lane.cwd, await procTable(run), { run, sessionsDir })).id;
    } catch (e) {
      console.error(`SESSION_REPORT_LOOKUP_FAILED ${lane.key}: ${e instanceof Error ? e.message : String(e)}`.slice(0, 300));
    }
  }
  const file = id ? findSessionFile(sessionsDir, id, lane.cwd) : undefined;
  if (!file) return null;
  const entries = readSessionTail(file);
  // Actual output only: prompts and tool-call arguments may quote an old failure or the detection regex.
  const activity: string[] = [];
  for (const entry of entries) {
    const message = entry.message;
    if (entry.type !== "message" || typeof message !== "object" || message === null ||
      !("role" in message) || !["assistant", "toolResult"].includes(String(message.role))) continue;
    if ("errorMessage" in message && typeof message.errorMessage === "string") activity.push(message.errorMessage);
    if (!("content" in message)) continue;
    if (typeof message.content === "string") activity.push(message.content);
    else if (Array.isArray(message.content)) {
      for (const part of message.content) {
        if (typeof part === "object" && part !== null && "type" in part && part.type === "text" && "text" in part && typeof part.text === "string") activity.push(part.text);
      }
    }
  }
  return { report: lastSessionReport(entries, lane.key), activity: activity.join("\n") };
};

// Adapted from sisyphuslabs/dori-superagent@49fba4d skills/dori-mode/scripts/src/reports.ts (Sustainable Use License 1.0, see THIRD_PARTY/dori-superagent-LICENSE in dip-con/dori-superagent). Modified by dip-con: Share ordered failure detection between session tails and freshness screens without writing a journal.
export const compactionFailed = (text: string): boolean => {
  const visible = Bun.stripANSI(text);
  const lastAt = (pattern: RegExp): number => {
    let at = -1;
    for (const match of visible.matchAll(pattern)) at = match.index;
    return at;
  };
  return lastAt(/compaction (?:failed|failure|error)|failed to compact|error (?:during|in) compaction|auto-?compaction failed/gi) >
    lastAt(/^\s*[^\w\n]*(?:Working|Running)\b/gim);
};
