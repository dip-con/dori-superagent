// The sweep over tracked owner messages: what is still unacked or unhandled, and the UNACKED / UNHANDLED lines.
import { readdirSync, readFileSync, rmSync, statSync } from "node:fs";
import { join } from "node:path";

import { DAY, type Event, EVENTS, FILE, fileOf, KEEP_MS, obligationsDir, writeOnce } from "./ack.ts";

export type Obligation = {
  readonly channel: string;
  readonly message: string;
  readonly source: string;
  readonly text: string;
  readonly at: number;
  readonly ackedAt?: number;
  readonly handledAt?: number;
  readonly unackedSent: boolean;
  readonly unhandledSent: boolean;
};

const readAt = (path: string): { at: number; source?: string; text?: string } | undefined => {
  try {
    const j = JSON.parse(readFileSync(path, "utf8")) as { at?: unknown; source?: unknown; text?: unknown };
    return typeof j.at === "number"
      ? {
          at: j.at,
          ...(typeof j.source === "string" ? { source: j.source } : {}),
          ...(typeof j.text === "string" ? { text: j.text } : {}),
        }
      : undefined;
  } catch {
    return undefined;
  }
};

export const listObligations = (stateDir: string): Obligation[] => {
  let names: string[];
  try {
    names = readdirSync(obligationsDir(stateDir));
  } catch {
    return [];
  }
  const groups = new Map<string, Set<Event>>();
  for (const name of names) {
    const m = FILE.exec(name);
    if (!m) continue;
    const id = `${m[1]}-${m[2]}`;
    groups.set(id, (groups.get(id) ?? new Set()).add(m[3] as Event));
  }
  return [...groups].flatMap(([id, events]) => {
    if (!events.has("track")) return [];
    const [channel = "", message = ""] = id.split("-");
    const path = (e: Event) => fileOf(stateDir, channel, message, e);
    const t = readAt(path("track"));
    if (!t) return [];
    const ackedAt = events.has("ack") ? readAt(path("ack"))?.at : undefined;
    const handledAt = events.has("handled") ? readAt(path("handled"))?.at : undefined;
    return [
      {
        channel,
        message,
        source: t.source ?? "owner",
        text: t.text ?? "",
        at: t.at,
        ...(ackedAt !== undefined ? { ackedAt } : {}),
        ...(handledAt !== undefined ? { handledAt } : {}),
        unackedSent: events.has("unacked"),
        unhandledSent: events.has("unhandled"),
      },
    ];
  });
};

export const unacked = (stateDir: string): Obligation[] =>
  listObligations(stateDir)
    .filter((o) => o.ackedAt === undefined && o.handledAt === undefined)
    .sort((a, b) => a.at - b.at);

export type ObligationTimers = { readonly ackTimeoutSec: number; readonly handledTimeoutMin: number };

/** An ack or handled for a message nobody tracked has no group to expire with; it goes a day after it was written. */
const pruneUntracked = (stateDir: string, now: number): void => {
  let names: string[];
  try {
    names = readdirSync(obligationsDir(stateDir));
  } catch {
    return;
  }
  const tracked = new Set(
    names.flatMap((n) => {
      const m = FILE.exec(n);
      return m?.[3] === "track" ? [`${m[1]}-${m[2]}`] : [];
    }),
  );
  for (const name of names) {
    const m = FILE.exec(name);
    if (!m || tracked.has(`${m[1]}-${m[2]}`)) continue;
    const path = join(obligationsDir(stateDir), name);
    if (now - statSync(path).mtimeMs > DAY) rmSync(path, { force: true });
  }
};

const quote = (text: string): string => JSON.stringify(text.replace(/\s+/g, " ").slice(0, 80));

/**
 * One sweep: UNACKED once a tracked message waits past ackTimeoutSec without an ack, UNHANDLED once it waits past
 * handledTimeoutMin from its ack (or its receipt, when it was never acked) without `dori handled`. Each fires once
 * per message. Old groups are pruned.
 */
export const obligationsTick = (stateDir: string, timers: ObligationTimers, now: number): string[] => {
  const out: string[] = [];
  pruneUntracked(stateDir, now);
  for (const o of listObligations(stateDir)) {
    const path = (e: Event) => fileOf(stateDir, o.channel, o.message, e);
    if ((o.handledAt !== undefined && now - o.handledAt > DAY) || now - o.at > KEEP_MS) {
      for (const e of EVENTS) rmSync(path(e), { force: true });
      continue;
    }
    if (o.handledAt !== undefined) continue;
    if (o.ackedAt === undefined && !o.unackedSent && now - o.at >= timers.ackTimeoutSec * 1000) {
      if (writeOnce(path("unacked"), { at: now }))
        out.push(
          `UNACKED ${o.channel} ${o.message} ${o.source} ${Math.round((now - o.at) / 1000)}s ${quote(o.text)} -> dori ack ${o.channel} ${o.message}`,
        );
    }
    const from = o.ackedAt ?? o.at;
    if (!o.unhandledSent && now - from >= timers.handledTimeoutMin * 60_000) {
      if (writeOnce(path("unhandled"), { at: now }))
        out.push(
          `UNHANDLED ${o.channel} ${o.message} ${o.source} ${Math.round((now - from) / 60_000)}m ${o.ackedAt === undefined ? "unacked" : "acked"} ${quote(o.text)} -> dori handled ${o.channel} ${o.message} --reply|--lane KEY`,
        );
    }
  }
  return out;
};
