// A pane as config and older records write it: a session ref (`hc:t7`, `herdr:w1:p3`, bare `w1:p3`), or an hc
// terminal by its fixed name (`hc:dandori`), the form ~/.omocat writes for leadPane, ignorePanes and lane panes.
import { parseRef, type SessionInfo, type SessionRef } from "../../../../src/runtime/types.ts";

const HC_NAME = /^hc:([a-z0-9][a-z0-9._-]{0,31})$/;

/** The session a pane string names, or undefined when it names none (a bare id: the caller picks the runtime). */
export const paneRef = (pane: string): SessionRef | undefined => {
  const ref = parseRef(pane);
  if (ref) return ref;
  const name = HC_NAME.exec(pane)?.[1];
  return name ? { runtime: "hc", id: name } : undefined;
};

/** Whether a configured pane (`leadPane`, an `ignorePanes` entry) is this listed session, by its id or its hc name. */
export const namesSession = (pane: string, session: Pick<SessionInfo, "ref" | "name">): boolean => {
  if (pane === session.ref.id) return true;
  const ref = paneRef(pane);
  return (
    ref !== undefined && ref.runtime === session.ref.runtime && (ref.id === session.ref.id || ref.id === session.name)
  );
};
