// This fork's config keys: owner-message obligations, the lead watch, and the hosts of the local Done signals.

/** Each event improvement can be switched off on its own. */
export type Features = {
  /** `track` puts the hourglass on a received message (`ack` swaps it for the eyes). */
  readonly hourglass: boolean;
  /** `obligations` prints UNACKED / UNHANDLED for tracked messages. */
  readonly obligations: boolean;
  /** `lead-watch` reads the lead session and prints LEAD_PAUSED / LEAD_UNREAD. */
  readonly leadWatch: boolean;
};

export type LeadWatch = {
  /** A paused or interrupted lead is reported once it has stayed so this long. */
  readonly pausedMin: number;
  /** Type `/resume` (once per pause, only into an empty input line) when a paused lead leaves owner messages unread. */
  readonly autoResume: boolean;
  /** Print LEAD_RESTART_PROPOSED when an unread owner message is this old and the lead is still not running; 0 = off. Never restarts. */
  readonly restartProposeMin: number;
};

export type LocalConfig = {
  /** Seconds a tracked message may wait for `dori ack` before UNACKED. */
  readonly ackTimeoutSec: number;
  /** Minutes from the ack (or receipt, when never acked) until UNHANDLED without `dori handled`. */
  readonly handledTimeoutMin: number;
  /** Minutes an owner message may stay unacked while the lead is not running before LEAD_UNREAD (alerts, never restarts). */
  readonly leadUnreadRestartMin: number;
  /** The lead's session file; blank resolves it from leadPane. */
  readonly leadSessionFile: string;
  readonly leadWatch: LeadWatch;
  readonly features: Features;
  /** Self-hosted GitLab host for `merged|closed gitlab:` signals; blank leaves those signals unconfigured. */
  readonly gitlabHost: string;
  /** SSH host whose deployStateDir holds `<app>.sha` for `deployed <app>@<sha>`; blank leaves that signal unconfigured. */
  readonly deployHost: string;
  readonly deployStateDir: string;
};

export const localDefaults = (): LocalConfig => ({
  ackTimeoutSec: 120,
  handledTimeoutMin: 30,
  leadUnreadRestartMin: 5,
  leadSessionFile: "",
  leadWatch: { pausedMin: 2, autoResume: false, restartProposeMin: 0 },
  features: { hourglass: true, obligations: true, leadWatch: true },
  gitlabHost: "",
  deployHost: "",
  deployStateDir: "",
});

/** The file's keys over the defaults (nested objects merged key by key), then the DORI_* overrides and `~` paths. */
export const resolveLocal = (
  merged: LocalConfig,
  raw: Partial<LocalConfig>,
  expandHome: (path: string) => string,
): LocalConfig => {
  const base = localDefaults();
  const env = process.env;
  return {
    ...merged,
    leadWatch: { ...base.leadWatch, ...raw.leadWatch },
    features: { ...base.features, ...raw.features },
    leadSessionFile: merged.leadSessionFile ? expandHome(merged.leadSessionFile) : "",
    gitlabHost: env["DORI_GITLAB_HOST"] ?? merged.gitlabHost,
    deployHost: env["DORI_DEPLOY_HOST"] ?? merged.deployHost,
    deployStateDir: env["DORI_DEPLOY_STATE_DIR"] ?? merged.deployStateDir,
  };
};
