import { fill } from "./config.ts";
import type { FlowDeps } from "./done-flow.ts";
import { launchFinished, launchScreen } from "./launch-finished.ts";
import { statusLookup } from "./panes.ts";
import { LANE_KEY, type Lane } from "./registry.ts";
import { iso, paneCliPath } from "./run.ts";
import { doneSyntaxErrors } from "./signals.ts";

export type LaunchInput = {
  readonly key: string;
  readonly title: string;
  readonly brief: string;
  readonly done: string;
  readonly thread?: string;
  readonly model?: string;
  readonly cwd?: string;
  readonly backend?: "hc" | "herdr";
};

/** hc terminal names: 1-32 of a-z 0-9 - _ (narrower than LANE_KEY). */
const HC_NAME = /^[a-z0-9_-]{1,32}$/;

export class LaunchError extends Error {}

// adapted from dev-bokdong/dori-mode (MIT): bare failure words count only after "Error:"/"fatal" or at a line start, and
// tips, recalled-memory/Kibitzer blocks and echoes of the launch prompt ("lane brief at ...") are skipped.
const FAILURE_WORDS = /Cannot find module|All fallback models failed|No API key|model_not_available|usage limit|rate limit|quota|Session crashed|unknown provider/i;
const FAILURE_LINE = /^(?:Cannot find module|All fallback models failed|No API key|model_not_available|unknown provider|Session crashed|(?:you(?:'ve| have) (?:hit|reached|exceeded) (?:your |the )?)?(?:(?:usage|rate) limit|quota)\s+(?:reached|exceeded|hit|exhausted|error))/i;
const LEAD_IN = /^[\s│|>•*✗✖×!⚠❌-]*/;

export const startupFailure = (screen: string): string | undefined => {
  let skipping = false;
  for (const raw of screen.split("\n")) {
    const line = raw.replace(LEAD_IN, "");
    if (!line.trim()) { skipping = false; continue; }
    if (/^Tip:|^Want the full story on any tip/i.test(line)) { skipping = true; continue; }
    if (/<recalled-memory|Kibitzer/i.test(raw)) skipping = true;
    if (/<\/recalled-memory>/i.test(raw)) { skipping = false; continue; }
    if (skipping || /lane brief at /i.test(raw)) continue;
    const error = /^(?:error|fatal)\b[:\s-]*/i.exec(line);
    const hit = error ? FAILURE_WORDS.exec(line.slice(error[0].length)) : FAILURE_LINE.exec(line);
    if (hit) return hit[0];
  }
  return undefined;
};

export const validateLaunch = async (deps: FlowDeps, input: LaunchInput): Promise<void> => {
  if (!LANE_KEY.test(input.key)) throw new LaunchError(`key must match ${LANE_KEY}`);
  if (await deps.registry.read(input.key)) throw new LaunchError(`lane ${input.key} is already registered`);
  const errors = doneSyntaxErrors(input.done);
  if (errors.length) throw new LaunchError(`Done line is not checkable: ${errors.join("; ")}`);
};

export const footer = (lane: Lane, leadPane: string): string => [
  "",
  "## Lane footer (written by dori launch)",
  `- Key: ${lane.key}. Work thread: ${lane.thread}.`,
  `- Done = ${lane.done}. The lane closes only when every signal reads back live.`,
  leadPane.startsWith("hc:")
    ? `- Report to the lead at each milestone: [REPORT] ${lane.key} | <milestone|blocker|question|done> | <what, with links>, sent with \`bun ${paneCliPath()} pane run ${leadPane} "<that line>"\` as an argv array, never a shell string.`
    : `- Report to the lead at each milestone: [REPORT] ${lane.key} | <milestone|blocker|question|done> | <what, with links>, sent to pane ${leadPane || "(lead pane)"} as an argv array, never a shell string.`,
  `- When done: dori claim-done ${lane.key} --evidence "<merge SHA, closed issue, version>". See references/done-protocol.md.`,
  "",
].join("\n");

export const adoptLane = async (deps: FlowDeps, input: LaunchInput & { readonly pane: string }): Promise<Lane> => {
  await validateLaunch(deps, input);
  const lane: Lane = { key: input.key, title: input.title, thread: input.thread ?? "none", pane: input.pane, brief: input.brief, done: input.done, cwd: input.cwd ?? deps.config.defaultCwd, openedAt: iso(deps.clock) };
  await deps.registry.update(lane.key, (cur) => {
    if (cur) throw new LaunchError(`lane ${lane.key} is already registered`);
    return lane;
  });
  return lane;
};

export const launchLane = async (deps: FlowDeps, input: LaunchInput): Promise<{ readonly lane: Lane; readonly startup: string }> => {
  await validateLaunch(deps, input);
  const model = input.model ?? deps.config.defaultModel;
  const cwd = input.cwd ?? deps.config.defaultCwd;
  const briefFile = Bun.file(input.brief);
  if (!(await briefFile.exists())) throw new LaunchError(`brief not found: ${input.brief}`);
  const draft: Lane = { key: input.key, title: input.title, thread: input.thread ?? "none", brief: input.brief, done: input.done, cwd, model, openedAt: iso(deps.clock) };
  const backend = input.backend ?? deps.config.laneBackend;
  if (backend === "hc" && !HC_NAME.test(input.key)) throw new LaunchError(`key ${input.key} is not a valid hc terminal name (1-32 of a-z 0-9 - _); shorten it or use --backend herdr`);
  await Bun.write(input.brief, `${(await briefFile.text()).replace(/\s*$/, "")}\n${footer(draft, deps.config.leadPane)}`);
  const prompt = `${deps.config.launchKeywords}. Read and execute the lane brief at ${input.brief} in full. You are the ${input.key} lane; report as the brief's footer says.`;
  const command = fill(deps.config.agentCommand, { model, prompt }).map(quoteForPane).join(" ");
  let pane: string;
  let tab: string | undefined;
  if (backend === "hc") {
    const opened = await deps.run(["bun", paneCliPath(), "hc-open", input.key, cwd, command]);
    if (opened.code !== 0) throw new LaunchError(`hc terminal ${input.key} not started: ${opened.err || opened.out}`);
    pane = (JSON.parse(opened.out) as { pane: string }).pane;
    tab = pane;
  } else {
    const created = await deps.run(["herdr", "tab", "create", ...(deps.config.laneWorkspace ? ["--workspace", deps.config.laneWorkspace] : []), "--cwd", cwd, "--label", input.key, "--no-focus"]);
    if (created.code !== 0) throw new LaunchError(`herdr tab create failed: ${created.err || created.out}`);
    const made = (JSON.parse(created.out) as { result: { root_pane: { pane_id: string; tab_id?: string }; tab_id?: string } }).result;
    pane = made.root_pane.pane_id;
    tab = made.tab_id ?? made.root_pane.tab_id;
    await deps.run(["herdr", "pane", "run", pane, command]);
  }
  const lane: Lane = { ...draft, pane, ...(tab ? { tab } : {}) };
  await deps.registry.update(lane.key, (cur) => {
    if (cur) throw new LaunchError(`lane ${lane.key} is already registered`);
    return lane;
  });
  await deps.clock.sleep(20_000);
  // Concept from sisyphuslabs/dori-superagent@49fba4d skills/dori-mode/scripts/src/launch-finished.ts; reimplemented by dip-con.
  const screen = await launchScreen(deps, lane, 40);
  if (screen === null) return { lane, startup: `STARTUP_DONE ${input.key}` };
  const bad = startupFailure(screen);
  if (bad) return { lane, startup: `STARTUP_ERROR ${input.key} ${pane}: ${bad}` };
  const { status, error } = await statusLookup(deps.run, pane);
  if (!status && (!error || /\b(?:pane[_ -])?not[_ -]found\b/i.test(error)) && launchFinished((await deps.registry.read(lane.key)) ?? lane))
    return { lane, startup: `STARTUP_DONE ${input.key}` };
  if (status === "idle" || status === "working") return { lane, startup: `STARTUP_OK ${input.key} ${pane}` };
  const why = error ? `status lookup failed: ${error}` : `no ready agent status (${status ?? "none"})`;
  return { lane, startup: `STARTUP_UNCONFIRMED ${input.key} ${pane}: ${why}; last lines: ${lastLines(screen)}` };
};

const lastLines = (screen: string): string =>
  screen.split("\n").map((s) => s.trim()).filter(Boolean).slice(-3).join(" / ").replace(/\/(Users|home|Volumes|private)\/\S+/g, "(local path)").slice(0, 240) || "(blank)";

export const quoteForPane = (arg: string): string => (/^[\w./:@=-]+$/.test(arg) ? arg : `'${arg.replace(/'/g, `'\\''`)}'`);
