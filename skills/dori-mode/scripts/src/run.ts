import { existsSync } from "node:fs";

export type Ran = { readonly code: number; readonly out: string; readonly err: string };
export type RunOptions = { readonly cwd?: string; readonly timeoutMs?: number };
export type Runner = (argv: readonly string[], opts?: RunOptions) => Promise<Ran>;

/** ~/.omocat/pane-cli.ts: herdr CLI calls for herdr pane ids and `hc:<name>` Doriterm terminals (lane addresses). */
export const paneCliPath = (): string => `${process.env.OMOCAT_HOME ?? `${process.env.HOME}/.omocat`}/pane-cli.ts`;
type PaneRun = (args: string[], opts?: { timeoutMs?: number }) => Promise<Ran>;
let paneRun: PaneRun | null | undefined;
const herdrRoute = async (): Promise<PaneRun | null> =>
  paneRun !== undefined ? paneRun : (paneRun = existsSync(paneCliPath()) ? ((await import(paneCliPath())) as { paneRun: PaneRun }).paneRun : null);

export const run: Runner = async (argv, opts = {}) => {
  const route = argv[0] === "herdr" && !opts.cwd ? await herdrRoute() : null;
  if (route) {
    const r = await route(argv.slice(1), opts.timeoutMs ? { timeoutMs: opts.timeoutMs } : {});
    return { code: r.code, out: r.out.trim(), err: r.err.trim() };
  }
  let p: ReturnType<typeof Bun.spawn>;
  try {
    p = Bun.spawn([...argv], { stdout: "pipe", stderr: "pipe", ...(opts.cwd ? { cwd: opts.cwd } : {}), ...(opts.timeoutMs ? { timeout: opts.timeoutMs, killSignal: "SIGKILL" } : {}) });
  } catch (e) {
    return { code: 127, out: "", err: e instanceof Error ? e.message : String(e) };
  }
  const [out, err, code] = await Promise.all([new Response(p.stdout as ReadableStream).text(), new Response(p.stderr as ReadableStream).text(), p.exited]);
  return { code: p.signalCode ? 124 : code, out: out.trim(), err: (p.signalCode ? `killed by ${p.signalCode} (timeout)` : err).trim() };
};

export type Clock = { readonly now: () => number; readonly sleep: (ms: number) => Promise<void> };
export const realClock: Clock = { now: () => Date.now(), sleep: (ms) => Bun.sleep(ms) };

export const iso = (clock: Clock): string => new Date(clock.now()).toISOString();
