import { Strictness } from "../domain/ControllerStyle";
import { EngineState } from "../domain/EngineState";
import { Decision, DecisionContext } from "./decisionTypes";
import { say } from "./intentBuilders";

// How long after the release, or after the last reminder, a controller lets a
// wrong code stand before saying something. A second reminder waits twice as
// long, and there are no more after that: a pilot who has not set it by then
// is not going to be nagged into it.
const WAIT_SECONDS: Record<Strictness, number> = { strict: 20, normal: 40, relaxed: 60 };
const MAX_REMINDERS = 2;

export const codeText = (code: number): string => String(code).padStart(4, "0");

// What the transponder says is checked against what was assigned. With no
// transponder reading the controller cannot tell, so says nothing.
export const watchSquawk = (ctx: DecisionContext, state: EngineState): Decision | undefined => {
  const watch = state.squawk;
  const set = ctx.aircraft.transponderCode;

  if (!watch || watch.contact || set === undefined) {
    return undefined;
  }

  const { observedAtMs } = ctx.situation;

  if (codeText(set) === watch.code) {
    return say({ type: "radar_contact" }, { ...state, squawk: { ...watch, contact: true } });
  }

  const wait = WAIT_SECONDS[ctx.style.strictness] * 1000 * (watch.reminders + 1);

  if (watch.reminders >= MAX_REMINDERS || observedAtMs - watch.sinceMs < wait) {
    return undefined;
  }

  return say(
    { type: "check_squawk", squawk: watch.code },
    { ...state, squawk: { ...watch, reminders: watch.reminders + 1, sinceMs: observedAtMs } },
  );
};
