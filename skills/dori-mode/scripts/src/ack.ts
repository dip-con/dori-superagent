import { mkdirSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import { MessengerError } from "./messenger/http.ts";

/**
 * Owner-message obligations, named after dev-bokdong/dori-mode (`dori ack`, `dori handled`, `ackTimeoutSec`,
 * `handledTimeoutMin`), without its supervisor: whatever receives a message (a Discord listener, a card watcher)
 * registers it with `dori track`, the lead confirms with `dori ack` / `dori handled`, and `dori obligations` prints
 * UNACKED / UNHANDLED once each. Nothing is posted to the owner.
 *
 * State: one directory, one file per message and event (`<channel>-<message>.<event>.json`), each written once by a
 * single writer (tmp + rename), so the receiver, the lead and the sweep never rewrite each other's file.
 */
export const HOURGLASS = "\u23F3";
export const EYES = "\u{1F440}";

export type Reactions = {
  readonly react: (channel: string, message: string, emoji: string) => Promise<void>;
  readonly unreact: (channel: string, message: string, emoji: string) => Promise<void>;
};

export class AckError extends Error {}

const ID = /^\d+$/;
const SOURCE = /^[\w.-]{1,40}$/;
const LANE = /^[\w.-]+$/;
export const EVENTS = ["track", "ack", "handled", "unacked", "unhandled"] as const;
export type Event = (typeof EVENTS)[number];
export const FILE = /^(\d+)-(\d+)\.(track|ack|handled|unacked|unhandled)\.json$/;
export const DAY = 86_400_000;
/** Groups older than this are pruned whatever their state; a handled one goes a day after it was handled. */
export const KEEP_MS = 7 * DAY;

export const obligationsDir = (stateDir: string): string => join(stateDir, "owner-messages");

const check = (channel: string, message: string): void => {
  if (!ID.test(channel) || !ID.test(message))
    throw new AckError("channel and message must be Discord ids (digits only)");
};

export const fileOf = (stateDir: string, channel: string, message: string, event: Event): string =>
  join(obligationsDir(stateDir), `${channel}-${message}.${event}.json`);

/** Writes the event once; an existing file wins (the first ack is the ack). Returns false when it was already there. */
export const writeOnce = (path: string, body: Record<string, unknown>): boolean => {
  mkdirSync(join(path, ".."), { recursive: true });
  try {
    writeFileSync(path, JSON.stringify(body), { flag: "wx", mode: 0o600 });
    return true;
  } catch (e) {
    if (e instanceof Error && "code" in e && e.code === "EEXIST") return false;
    throw e;
  }
};

const writeAtomic = (path: string, body: Record<string, unknown>): void => {
  mkdirSync(join(path, ".."), { recursive: true });
  const tmp = `${path}.${process.pid}.tmp`;
  writeFileSync(tmp, JSON.stringify(body), { mode: 0o600 });
  renameSync(tmp, path);
};

const notThere = (e: unknown): boolean => e instanceof MessengerError && e.status === 404;

export type TrackInput = {
  readonly channel: string;
  readonly message: string;
  readonly source?: string;
  readonly text?: string;
};

/**
 * Registers a received message as an obligation and, with `hourglass`, puts the hourglass on it. A failed reaction
 * is reported but the obligation is still recorded: the timer matters more than the emoji.
 */
export const track = async (
  stateDir: string,
  reactions: Reactions | undefined,
  input: TrackInput,
  now: number,
): Promise<string> => {
  check(input.channel, input.message);
  const source = input.source ?? "owner";
  if (!SOURCE.test(source)) throw new AckError("--source must be 1-40 of [A-Za-z0-9_.-]");
  const fresh = writeOnce(fileOf(stateDir, input.channel, input.message, "track"), {
    at: now,
    source,
    text: (input.text ?? "").slice(0, 200),
  });
  if (!fresh) return `TRACK_EXISTS ${input.channel} ${input.message}`;
  if (!reactions) return `TRACKED ${input.channel} ${input.message} ${source}`;
  try {
    await reactions.react(input.channel, input.message, HOURGLASS);
    return `TRACKED ${input.channel} ${input.message} ${source} hourglass`;
  } catch (e) {
    return `TRACKED ${input.channel} ${input.message} ${source} hourglass-failed: ${e instanceof Error ? e.message : String(e)}`.slice(
      0,
      300,
    );
  }
};

/**
 * The lead's read receipt: hourglass off, eyes on, then the ack is recorded. It is recorded only once the eyes are on,
 * so a failed reaction leaves the message unacked and the sweep keeps it due. An untracked message can be acked too.
 */
export const ack = async (
  stateDir: string,
  reactions: Reactions,
  channel: string,
  message: string,
  now: number,
): Promise<string> => {
  check(channel, message);
  try {
    await reactions.unreact(channel, message, HOURGLASS);
  } catch (e) {
    if (!notThere(e)) throw e;
  }
  await reactions.react(channel, message, EYES);
  const fresh = writeOnce(fileOf(stateDir, channel, message, "ack"), { at: now });
  return `${fresh ? "ACKED" : "ACK_EXISTS"} ${channel} ${message}`;
};

export type Handled = { readonly lanes?: readonly string[]; readonly reply?: boolean; readonly note?: string };

export const recordHandled = (
  stateDir: string,
  channel: string,
  message: string,
  now: number,
  handled: Handled,
): string => {
  check(channel, message);
  if (!handled.lanes?.length && !handled.reply) throw new AckError("handled needs --lane <key> and/or --reply");
  if (handled.lanes?.some((l) => !LANE.test(l))) throw new AckError("--lane must name a lane key");
  writeAtomic(fileOf(stateDir, channel, message, "handled"), {
    at: now,
    ...(handled.lanes?.length ? { lanes: handled.lanes } : {}),
    ...(handled.reply ? { reply: true } : {}),
    ...(handled.note ? { note: handled.note.slice(0, 200) } : {}),
  });
  return `HANDLED ${channel} ${message}`;
};
