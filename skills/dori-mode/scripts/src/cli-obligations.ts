/** dori track, ack, handled, obligations and lead-watch: owner-message obligations and the lead's own watch. */
import { AckError, ack, recordHandled, track } from "./ack.ts";
import { obligationsTick } from "./obligations.ts";
import { type Cli, type Command, die, every } from "./cli-context.ts";
import { leadSessionFile, leadStateOf, leadWatchTick } from "./lead-watch.ts";
import { Discord } from "./messenger/discord.ts";
import { fetchHttp } from "./messenger/http.ts";
import { realClock, run } from "./run.ts";

export const obligationErrors = [AckError] as const;

const discordReactions = (): Discord | undefined => {
  const token = process.env["DORI_DISCORD_TOKEN"];
  return token ? new Discord(fetchHttp, realClock, token) : undefined;
};

const pair = ({ command, positionals }: Cli): [string, string] => {
  const [channel, message, ...extra] = positionals;
  if (!channel || !message || extra.length) return die(`usage: dori ${command} <channel> <messageId>`);
  return [channel, message];
};

const defined = <K extends string>(key: K, value: string | undefined): { [P in K]?: string } =>
  (value === undefined ? {} : { [key]: value }) as { [P in K]?: string };

const loopOf = (cli: Cli): number => (cli.values["once"] ? 0 : cli.loopMinutes());

export const obligationCommands: Readonly<Record<string, Command>> = {
  track: async (cli) => {
    const [channel, message] = pair(cli);
    const { config, opt } = cli;
    const reactions = config.features.hourglass ? discordReactions() : undefined;
    if (config.features.hourglass && !reactions)
      console.error("TRACK_NO_TOKEN DORI_DISCORD_TOKEN is not set; tracked without the hourglass");
    console.log(
      await track(
        config.stateDir,
        reactions,
        { channel, message, ...defined("source", opt("source")), ...defined("text", opt("text")) },
        realClock.now(),
      ),
    );
  },
  ack: async (cli) => {
    const [channel, message] = pair(cli);
    const reactions = discordReactions() ?? die("DORI_DISCORD_TOKEN is not set");
    console.log(await ack(cli.config.stateDir, reactions, channel, message, realClock.now()));
  },
  handled: async (cli) => {
    const [channel, message] = pair(cli);
    const lanes = cli
      .strings("lane")
      .map((l) => l.trim())
      .filter(Boolean);
    console.log(
      recordHandled(cli.config.stateDir, channel, message, realClock.now(), {
        lanes,
        reply: cli.values["reply"] === true,
        ...defined("note", cli.opt("note")),
      }),
    );
  },
  obligations: async (cli) => {
    const { config } = cli;
    if (!config.features.obligations) die("OBLIGATIONS_OFF features.obligations is false", 0);
    await every(loopOf(cli), async () => {
      for (const line of obligationsTick(config.stateDir, config, realClock.now())) console.log(line);
    });
  },
  "lead-watch": async (cli) => {
    const { config, opt } = cli;
    if (!config.features.leadWatch) die("LEAD_WATCH_OFF features.leadWatch is false", 0);
    const sessionFile = opt("session-file");
    const deps = { config: sessionFile ? { ...config, leadSessionFile: sessionFile } : config, run, clock: realClock };
    let warned = "";
    await every(loopOf(cli), async () => {
      const file = await leadSessionFile(deps);
      if (!file) {
        const why = `LEAD_WATCH_NO_SESSION lead pane ${config.leadPane || "(unset)"}: no session file found; set leadSessionFile or leadPane`;
        if (why !== warned) console.log(why);
        warned = why;
        return;
      }
      warned = "";
      for (const line of await leadWatchTick(deps, leadStateOf(file))) console.log(line);
    });
  },
};
