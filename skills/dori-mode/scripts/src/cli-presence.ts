import { realClock } from "./run.ts";
import { every } from "./cli-loop.ts";
import { fetchHttp } from "./messenger/http.ts";
import { Slack } from "./messenger/slack.ts";
import { slackPresence } from "./messenger/slack-presence.ts";
import { discordPresence } from "./messenger/discord.ts";
import { realTimers } from "./messenger/typing.ts";

export const runPresence = async (key: string | undefined, die: (message: string, code?: number) => never): Promise<void> => {
  if (key === "slack") {
    const auth = { token: process.env.DORI_SLACK_TOKEN ?? die("DORI_SLACK_TOKEN is not set"), cookie: process.env.DORI_SLACK_COOKIE ?? die("DORI_SLACK_COOKIE is not set (user-token presence needs the d cookie)") };
    const p = slackPresence(new Slack(fetchHttp, realClock, auth), (url, headers) => {
      const options: Bun.WebSocketOptions = { headers: { ...headers } };
      const ws = new WebSocket(url, options);
      return { isOpen: () => ws.readyState === WebSocket.OPEN, send: (f) => ws.send(f), close: () => ws.close() };
    }, auth);
    console.log("PRESENCE_READY slack");
    await every(1, async () => console.log(`PRESENCE slack ${await p.hold()}`));
  } else if (key === "discord") {
    const token = process.env.DORI_DISCORD_TOKEN ?? die("DORI_DISCORD_TOKEN is not set");
    discordPresence(() => {
      const ws = new WebSocket("wss://gateway.discord.gg/?v=10&encoding=json");
      let handler: (d: string) => void = () => {};
      ws.addEventListener("message", (e) => handler(String(e.data)));
      return { send: (d) => ws.send(d), close: () => ws.close(), onMessage: (cb) => { handler = cb; } };
    }, token, realTimers);
    console.log("PRESENCE_READY discord");
    await new Promise(() => {});
  } else die("presence needs slack or discord");
};
