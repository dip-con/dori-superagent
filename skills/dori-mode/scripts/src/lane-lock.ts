import { mkdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs";
import { uptime } from "node:os";
import { join } from "node:path";

/**
 * Per-key lock `<lanesDir>/<key>.lock/` holding owner.json = {pid, bootAtMs, processStartedAtMs, at, nonce}. The same
 * protocol is implemented in ~/.omocat/registry.ts (acquireDirLock); registry.test.ts in both repos runs the two against
 * one lane file. A lock is reclaimed only when its process is gone (dead pid, other boot, reused pid); a live holder
 * makes the caller wait up to 30 s and then fail with lock_wait.
 */
export class LockWaitError extends Error {}
const OWN_START = Math.floor((Date.now() - process.uptime() * 1000) / 1000) * 1000;
const bootAtMs = (): number => Math.round((Date.now() - uptime() * 1000) / 1000) * 1000;
const readText = (p: string): string | undefined => {
  try {
    return readFileSync(p, "utf8");
  } catch {
    return undefined;
  }
};
const startOf = async (pid: number): Promise<number | undefined> => {
  const p = Bun.spawn(["ps", "-o", "etime=", "-p", String(pid)], { stdout: "pipe", stderr: "ignore" });
  const [out] = await Promise.all([new Response(p.stdout).text(), p.exited]);
  const m = /^\s*(?:(\d+)-)?(?:(\d+):)?(\d+):(\d+)\s*$/.exec(out);
  if (!m) return undefined;
  const secs = ((Number(m[1] ?? 0) * 24 + Number(m[2] ?? 0)) * 60 + Number(m[3])) * 60 + Number(m[4]);
  return Math.floor(Date.now() / 1000) * 1000 - secs * 1000;
};
const ownerLive = async (o: { pid?: unknown; bootAtMs?: unknown; processStartedAtMs?: unknown }): Promise<boolean> => {
  if (typeof o.pid !== "number") return false;
  if (typeof o.bootAtMs === "number" && Math.abs(o.bootAtMs - bootAtMs()) > 120_000) return false;
  if (o.pid === process.pid)
    return typeof o.processStartedAtMs !== "number" || Math.abs(o.processStartedAtMs - OWN_START) <= 3_000;
  try {
    process.kill(o.pid, 0);
  } catch (e) {
    if ((e as { code?: string }).code !== "EPERM") return false;
  }
  if (typeof o.processStartedAtMs !== "number") return true;
  const seen = await startOf(o.pid);
  return seen === undefined || Math.abs(seen - o.processStartedAtMs) <= 3_000;
};

export const acquireKeyLock = async (dir: string, waitMs = 30_000): Promise<() => void> => {
  const owner = join(dir, "owner.json");
  const mine = JSON.stringify({
    pid: process.pid,
    bootAtMs: bootAtMs(),
    processStartedAtMs: OWN_START,
    at: new Date().toISOString(),
    nonce: crypto.randomUUID(),
  });
  const deadline = Date.now() + waitMs;
  for (;;) {
    try {
      mkdirSync(dir, { mode: 0o700 });
      writeFileSync(owner, mine);
      return () => {
        if (readText(owner) === mine) rmSync(dir, { recursive: true, force: true });
      };
    } catch (e) {
      if ((e as { code?: string }).code !== "EEXIST") throw e;
    }
    const raw = readText(owner);
    let parsed: Record<string, unknown> | null = null;
    try {
      parsed = raw === undefined ? null : (JSON.parse(raw) as Record<string, unknown>);
    } catch {
      parsed = null;
    }
    let stale: boolean;
    if (parsed) stale = !(await ownerLive(parsed));
    else {
      let age = 0;
      try {
        age = Date.now() - statSync(dir).mtimeMs;
      } catch {
        continue;
      }
      stale = age > 30_000;
    }
    if (stale) {
      const aside = `${dir}.${process.pid}.${crypto.randomUUID().slice(0, 8)}.broken`;
      try {
        renameSync(dir, aside);
      } catch {
        continue;
      }
      if (readText(join(aside, "owner.json")) !== raw) {
        try {
          renameSync(aside, dir);
          continue;
        } catch {
          // a fresh lock took the name meanwhile; the displaced one cannot be restored
        }
      }
      rmSync(aside, { recursive: true, force: true });
      continue;
    }
    if (Date.now() >= deadline)
      throw new LockWaitError(`lock_wait ${dir} held by pid ${String(parsed?.["pid"] ?? "?")}`);
    await Bun.sleep(50);
  }
};
