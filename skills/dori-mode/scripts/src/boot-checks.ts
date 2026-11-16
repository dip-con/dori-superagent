// Adapted from sisyphuslabs/dori-superagent@49fba4d skills/dori-mode/scripts/src/boot-checks.ts (Sustainable Use License 1.0, see THIRD_PARTY/dori-superagent-LICENSE in dip-con/dori-superagent). Modified by dip-con: Use herdr pane status and fork session resolution without runtime probes.
import type { DoriConfig } from "./config.ts";
import type { FlowDeps } from "./done-flow.ts";
import { launchFinished } from "./launch-finished.ts";
import { ALIVE_STATUSES, type Pane } from "./panes.ts";
import type { Lane } from "./registry.ts";
import { procTable, resolveSession } from "./session-id.ts";

export const workspaceCheck = (config: DoriConfig, panes: readonly Pane[] | null): string[] => {
  if (!config.workspaces.length) return [];
  const filter = `workspaces=[${config.workspaces.join(",")}]`;
  if (config.laneWorkspace && !config.workspaces.includes(config.laneWorkspace))
    return [`CONFIG_WARN ${filter} does not include laneWorkspace=${config.laneWorkspace}`];
  if (!panes) return [];
  const skip = new Set([config.leadPane, ...config.ignorePanes]);
  const agents = panes.filter((p) => !skip.has(p.pane_id) && ALIVE_STATUSES.has(p.agent_status ?? "") && (!config.laneWorkspace || p.workspace_id === config.laneWorkspace));
  if (!agents.length || agents.some((p) => config.workspaces.includes(p.workspace_id))) return [];
  return [`CONFIG_WARN ${filter} match none of the ${agents.length} live agent sessions ${config.laneWorkspace ? `in laneWorkspace=${config.laneWorkspace}` : "on herdr"}`];
};

export const driftCheck = async (deps: Pick<FlowDeps, "run" | "config">, lanes: readonly Lane[], panes: readonly Pane[]) => {
  const live = new Map(panes.map((p) => [p.pane_id, p]));
  const gone: string[] = [];
  const lines: string[] = [];
  let table: Awaited<ReturnType<typeof procTable>> | undefined;
  for (const lane of lanes) {
    if (launchFinished(lane)) continue;
    const pane = lane.pane ? live.get(lane.pane) : undefined;
    if (!pane) {
      gone.push(lane.key);
      continue;
    }
    if (!lane.session && ALIVE_STATUSES.has(pane.agent_status ?? "")) continue;
    try {
      table ??= await procTable(deps.run);
      const hit = await resolveSession(pane.pane_id, pane.cwd ?? lane.cwd ?? deps.config.defaultCwd, table, { run: deps.run, sessionsDir: deps.config.sessionsDir });
      if (!hit.pid && !hit.id && !ALIVE_STATUSES.has(pane.agent_status ?? "")) {
        gone.push(lane.key);
        lines.push(`DRIFT ${lane.key} pane=${pane.pane_id} has no agent session`);
      } else if (lane.session && hit.id && lane.session !== hit.id) {
        lines.push(`DRIFT ${lane.key} pane now runs session ${hit.id} (registry has ${lane.session})`);
      }
    } catch (e) {
      if (!(e instanceof Error)) throw e;
      lines.push(`DRIFT lookup-failed ${lane.key}: ${e.message.slice(0, 160)}`);
    }
  }
  return { gone, lines: [`DRIFT n=${gone.length}${gone.length ? ` ${gone.join(" ")}` : ""}`, ...lines], failed: lines.some((l) => l.startsWith("DRIFT lookup-failed")) };
};
