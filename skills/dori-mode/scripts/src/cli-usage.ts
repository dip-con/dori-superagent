export const USAGE = `dori <command> [options]

  launch <key> --title T --brief FILE --done "merged o/r#N; closed o/r#M" [--thread REF] [--model M] [--cwd DIR] [--backend hc|herdr]
  adopt  <key> --pane ID --title T --brief FILE --done "..." [--thread REF]
  boot                                read-only recovery inventory; nothing restarted
  sync   [--write]                     registry vs live panes; read-only unless --write
  claim-done [<key>] --evidence TEXT  key defaults to the lane registered for $HERDR_PANE_ID (hc lanes: $DORI_PANE)
  object-done <key> --reason TEXT [--reason TEXT ...]
  close  <key> [--note TEXT]           close now (Done signals must read back live)
  pause  <key> [--note TEXT]           the owner said wait: goal paused (read back), running turn stopped, no nudges; exit 3 if unconfirmed
  resume <key> [--note TEXT]           undo pause: goal resumed (read back), lane back to its earlier status
  watch                                long-running: emits LANE_* lines every 30 s
  freshness [--loop MIN] [--once] [--no-nudge] [--lane KEY]
                                       nudge silent lanes (--no-nudge: print NO-NUDGE proposals, send nothing),
                                       post their last report via hooks.threadReply; DORI_NUDGE_AFTER_MIN overrides
                                       nudgeAfterMin only together with --lane
  dead-panes [--loop MIN]              print DEAD_PANE <id> for stopped agent panes
  guard [--loop MIN]                   host load, memory, disk and pane-count alerts
  heavy <label> -- <command ...>       run a heavy command when a slot is free and load is low
  can-launch                           exit 0 if the host has room for a new lane, else print why and exit 4
  send <slack|telegram|discord> --to TARGET --text TEXT [--thread ID] [--edit ID]
                                       post or edit a message (tokens from DORI_SLACK_TOKEN, DORI_TELEGRAM_TOKEN, DORI_DISCORD_TOKEN)
  presence <slack|discord>             keep the account shown as online until stopped
  transcribe <audio-file>              run hooks.transcribe and print the text
  inbound slack [--loop MIN]           print INBOUND lines: unread thread replies (threads view), replies in threads
                                       the Dori posted in (any helper), DMs and channels with unread mentions
  track <channel> <messageId> [--source NAME] [--text T]
                                       register a received Discord message (owner message, or an external card with
                                       --source) as an obligation; puts the hourglass on it (features.hourglass)
  ack <channel> <messageId>            the lead's read receipt: hourglass off, eyes on, ack recorded
  handled <channel> <messageId> [--lane KEY ...] [--reply] [--note T]
                                       link what handled a tracked message; closes its obligation
  obligations [--loop MIN] [--once]    print UNACKED (ackTimeoutSec) / UNHANDLED (handledTimeoutMin), once per message
  lead-watch [--loop MIN] [--once] [--session-file FILE]
                                       print LEAD_PAUSED / LEAD_UNREAD from the lead session file and run hooks.leadAlert;
                                       leadWatch.autoResume types /resume, leadWatch.restartProposeMin proposes a restart`;
