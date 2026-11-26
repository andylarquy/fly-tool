import { FlightPhase } from "../domain/FlightPhase";
import { EngineState } from "../domain/EngineState";
import { angleDifferenceDegrees, bearingDegrees } from "../utils/geo";
import { findActive, landingClearanceFor, withStatus } from "./clearances";
import { Decision, DecisionContext } from "./decisionTypes";
import { isIntakeComplete } from "./decideIntake";
import { clear, instructReport, say } from "./intentBuilders";
import { nextReportForPhase } from "./pattern";
import { watchSquawk } from "./decideSquawk";
import { assignSquawk } from "./squawk";

const WRONG_WAY_DEGREES = 100;
const ARRIVAL_KINDS = ["pattern_entry" as const, "land" as const, "touch_and_go" as const];
const PATTERN_LEGS = [FlightPhase.Crosswind, FlightPhase.Downwind, FlightPhase.Base, FlightPhase.Final];
const BEYOND_PATTERN = [FlightPhase.Inbound, FlightPhase.Outbound, FlightPhase.Transiting];

const wrongWay = (ctx: DecisionContext, destination: { latitude: number; longitude: number }): boolean =>
  BEYOND_PATTERN.includes(ctx.situation.phase) &&
  Math.abs(
    angleDifferenceDegrees(ctx.aircraft.trueHeading, bearingDegrees(ctx.aircraft, destination)),
  ) > WRONG_WAY_DEGREES;

// A pilot who said they were going somewhere else and is now flying circuits,
// or leaving the other way, gets one call: a controller who sees something odd
// asks. The reply is read as a change to the flight plan (`awaitingIntentions`).
const queryOddFlying = (ctx: DecisionContext, state: EngineState): Decision | undefined => {
  const destination = state.intake?.destination;

  if (
    state.intentionsQueried ||
    !destination ||
    findActive(state, ARRIVAL_KINDS) ||
    !(PATTERN_LEGS.includes(ctx.situation.phase) || (destination.position && wrongWay(ctx, destination.position)))
  ) {
    return undefined;
  }

  return say(
    { type: "query", query: "say_intentions" },
    { ...state, intentionsQueried: true, awaitingIntentions: true },
  );
};

const RELEASE_PHASES = [FlightPhase.Outbound, FlightPhase.Transiting];
const NEXT_CONTROLLERS = ["departure" as const, "approach" as const];

// A pilot bound elsewhere who has taken off from here and is now clear of the
// pattern is let go: a squawk for the flight and, if the airport has one, the
// frequency of whoever takes them next.
const releaseDeparture = (ctx: DecisionContext, state: EngineState): Decision | undefined => {
  const tookOffHere = state.clearances.some((c) => c.kind === "takeoff" && c.status === "completed");

  // A pilot just asked what they intend to do is let go once they have said.
  if (
    state.released ||
    state.awaitingIntentions ||
    ctx.situation.onGround ||
    !RELEASE_PHASES.includes(ctx.situation.phase) ||
    !tookOffHere ||
    findActive(state, ARRIVAL_KINDS)
  ) {
    return undefined;
  }

  const next = NEXT_CONTROLLERS.map((type) => ctx.airport.frequencies?.find((f) => f.type === type)).find(
    (frequency) => frequency !== undefined,
  );

  const squawk = assignSquawk(ctx.memory?.epochMs ?? ctx.situation.observedAtMs);

  return say(
    {
      type: "release",
      squawk,
      ...(next && (next.type === "departure" || next.type === "approach")
        ? { contact: { type: next.type, frequencyMhz: next.frequencyMhz } }
        : {}),
    },
    {
      ...state,
      released: true,
      squawk: { code: squawk, sinceMs: ctx.situation.observedAtMs, reminders: 0 },
    },
  );
};

// With nothing else to do, a tower with a pilot flying circuits tells them
// what to report and clears them to land, without waiting to be asked.
const guidePatternWork = (ctx: DecisionContext, state: EngineState): Decision | undefined => {
  const { phase, observedAtMs } = ctx.situation;

  if (phase === FlightPhase.Base || phase === FlightPhase.Final) {
    // A pilot told to report final is cleared when they get there.
    return findActive(state, ["land", "touch_and_go"]) || (phase === FlightPhase.Base && state.expectedReport === "final")
      ? undefined
      : clear(state, landingClearanceFor(state), observedAtMs);
  }

  const next = nextReportForPhase(phase);

  if (!next || state.expectedReport !== undefined) {
    return undefined;
  }

  return instructReport(
    phase === FlightPhase.Upwind ? withStatus(state, ["takeoff"], "completed") : state,
    next,
  );
};

export const decideFlightIntent = (ctx: DecisionContext, state: EngineState): Decision | undefined => {
  const plan = state.intake;

  if (!plan || !plan.destination || !isIntakeComplete(plan) || state.emergency) {
    return undefined;
  }

  return plan.destination.local
    ? guidePatternWork(ctx, state)
    : (queryOddFlying(ctx, state) ?? releaseDeparture(ctx, state) ?? watchSquawk(ctx, state));
};
