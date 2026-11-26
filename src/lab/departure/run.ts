import { AircraftState } from "../../domain/AircraftState";
import { Airport } from "../../domain/Airport";
import { AirportRef, IntakeJudgement } from "../../domain/FlightIntake";
import { FlightEvent } from "../../domain/FlightEvent";
import { FlightPhase } from "../../domain/FlightPhase";
import { PilotMessage } from "../../domain/PilotMessage";
import { decide } from "../../engine/decide";
import { createEngineState } from "../../engine/engineState";
import { assignSquawk } from "../../engine/squawk";
import { deriveSituation } from "../../situation/deriveSituation";
import { Situation } from "../../domain/Situation";
import { SimulatedSimulator } from "../../sim/simulatedSimulator";
import { departureStage, standardFlight, startOfFlight, stageIndexOf } from "../../sim/standardFlight";
import { labAirport, labAirportSingleController } from "../airports";
import { aircraftIn, label, msg, situationIn } from "../engine/helpers";

const failures: string[] = [];

const check = (name: string, ok: boolean, detail = ""): void => {
  console.log(`${ok ? "PASS" : "FAIL"} ${name}`);

  if (!ok) {
    failures.push(name);
    if (detail) console.log(`  ${detail}`);
  }
};

// --- squawk codes ---

const codes = Array.from({ length: 2000 }, (_, i) => assignSquawk(1_700_000_000_000 + i * 1237));

check("A squawk is four octal digits", codes.every((code) => /^[0-7]{4}$/.test(code)));
check(
  "Reserved codes and the ones ending in 00 are never assigned",
  codes.every((code) => !["0000", "1200", "2000", "7000", "7500", "7600", "7700"].includes(code) && !code.endsWith("00")),
);
check("The same seed gives the same code", assignSquawk(42) === assignSquawk(42));
check("Different flights get a variety of codes", new Set(codes).size > 1000, `${new Set(codes).size} distinct of ${codes.length}`);
check("Seeds that start the same way do not all land on a reserved code (the search carries on)", (() => {
  for (let seed = 0; seed < 5000; seed++) {
    if (!/^[0-7]{4}$/.test(assignSquawk(seed))) return false;
  }

  return true;
})());

// --- the engine: who is let go, and when ---

const FIELD = labAirport.position;
const at = (eastNauticalMiles: number, northNauticalMiles = 0) => ({
  latitude: FIELD.latitude + northNauticalMiles / 60,
  longitude: FIELD.longitude + eastNauticalMiles / 60 / Math.cos((FIELD.latitude * Math.PI) / 180),
});
const ref = (id: string, name: string, east: number): AirportRef => ({ id, name, position: at(east) });
const FAR_EAST = ref("SZFE", "Far East Field", 40);
const OTHER = ref("SZOT", "Other Field", -40);
const heard = (base: PilotMessage, intake: IntakeJudgement): PilotMessage => ({ ...base, intake });
const planTo = (airport: AirportRef) =>
  heard(msg("other", null, "other"), { local: false, destination: { kind: "resolved", airport }, rules: "VFR" });
const planLocal = heard(msg("other", null, "other"), { local: true, rules: "VFR" });

interface Step {
  atMs?: number;
  phase: FlightPhase;
  pilot?: PilotMessage;
  events?: FlightEvent[];
  aircraft?: Partial<AircraftState>;
  onGround?: boolean;
  expect: string[];
}

interface Scenario {
  name: string;
  strictness?: "strict" | "normal" | "relaxed";
  airport?: Airport;
  intake?: boolean;
  steps: Step[];
}

const takeoffEvents = (atMs: number): FlightEvent[] => [
  { type: "phase_changed", atMs, from: FlightPhase.Upwind, to: FlightPhase.Outbound },
];

// The take-off itself, then a plan, so a takeoff clearance exists and is completed by leaving the pattern.
const departing: Step[] = [
  { phase: FlightPhase.Stationary, pilot: planTo(FAR_EAST), expect: ["flight_plan_accepted:Far East Field"] },
  { phase: FlightPhase.Stationary, pilot: msg("request", "23", "takeoff"), expect: ["issue_clearance:line_up_and_wait"] },
  { phase: FlightPhase.LinedUp, expect: ["issue_clearance:takeoff"] },
  { phase: FlightPhase.LinedUp, pilot: msg("readback", "23", "takeoff"), expect: [] },
  { phase: FlightPhase.Upwind, events: [{ type: "lifted_off", atMs: 0, runway: "23" }], expect: [] },
];

// A strict controller acknowledges a correct readback aloud.
const departingStrict: Step[] = departing.map((step) =>
  step.pilot?.type === "readback" ? { ...step, expect: ["acknowledge:readback_correct"] } : step,
);

const outbound = (extra: Partial<Step> = {}): Step => ({
  phase: FlightPhase.Outbound,
  aircraft: { ...at(4), trueHeading: 90, isOnGround: false },
  events: takeoffEvents(0),
  expect: ["release:-"],
  ...extra,
});

// The release comes 30 s in, so the code assigned is the one for that clock.
const RELEASED_AT = 30_000;
const CODE = assignSquawk(RELEASED_AT);

const flying = (atMs: number, transponderCode: number | undefined, expect: string[], extra: Partial<Step> = {}): Step =>
  outbound({
    atMs,
    events: [],
    aircraft: { ...at(5 + atMs / 100_000), trueHeading: 90, isOnGround: false, transponderCode },
    expect,
    ...extra,
  });

const release: Step = outbound({ atMs: RELEASED_AT, expect: ["release:-"] });
const WRONG = 1200;
const RIGHT = Number(CODE);

const scenarios: Scenario[] = [
  {
    name: "A wrong code is let stand for a while, then reminded, then reminded again, then left alone",
    steps: [
      ...departing,
      release,
      flying(60_000, WRONG, []),
      flying(70_000, WRONG, ["check_squawk"]),
      flying(100_000, WRONG, []),
      flying(112_000, WRONG, []),
      flying(150_000, WRONG, ["check_squawk"]),
      flying(200_000, WRONG, []),
      flying(400_000, WRONG, []),
    ],
  },
  {
    name: "Setting the assigned code is answered with radar contact, once",
    steps: [
      ...departing,
      release,
      flying(40_000, RIGHT, ["radar_contact"]),
      flying(50_000, RIGHT, []),
      flying(60_000, WRONG, []),
      flying(200_000, WRONG, []),
    ],
  },
  {
    name: "Setting it after a reminder is still answered with radar contact",
    steps: [
      ...departing,
      release,
      flying(70_000, WRONG, ["check_squawk"]),
      flying(75_000, RIGHT, ["radar_contact"]),
    ],
  },
  {
    name: "Setting it only after the reminders have run out is still answered",
    steps: [
      ...departing,
      release,
      flying(70_000, WRONG, ["check_squawk"]),
      flying(150_000, WRONG, ["check_squawk"]),
      flying(300_000, RIGHT, ["radar_contact"]),
    ],
  },
  {
    name: "With no transponder reading the controller says nothing",
    steps: [...departing, release, flying(70_000, undefined, []), flying(300_000, undefined, [])],
  },
  {
    name: "A strict controller reminds sooner",
    strictness: "strict",
    steps: [...departingStrict, release, flying(45_000, WRONG, []), flying(50_000, WRONG, ["check_squawk"])],
  },
  {
    name: "A relaxed controller waits longer",
    strictness: "relaxed",
    steps: [...departing, release, flying(70_000, WRONG, []), flying(90_000, WRONG, ["check_squawk"])],
  },
  {
    name: "A pilot who has not been released is not reminded of a code they were never given",
    steps: [
      ...departing,
      { phase: FlightPhase.Upwind, atMs: 100_000, aircraft: { ...at(1), trueHeading: 90, transponderCode: WRONG }, expect: [] },
    ],
  },
  {
    name: "A pilot bound elsewhere who has left the pattern is released with a squawk",
    steps: [...departing, outbound()],
  },
  {
    name: "Nothing is said while still in the pattern",
    steps: [...departing, { phase: FlightPhase.Upwind, aircraft: { ...at(1), trueHeading: 90 }, expect: [] }],
  },
  {
    name: "The release names the next frequency when the airport has one",
    airport: { ...labAirportSingleController, frequencies: [{ type: "departure", frequencyMhz: 119.5 }] },
    steps: [...departing, outbound({ expect: ["release:departure 119.5"] })],
  },
  {
    name: "An approach frequency is used when there is no departure one",
    airport: { ...labAirportSingleController, frequencies: [{ type: "approach", frequencyMhz: 120.3 }] },
    steps: [...departing, outbound({ expect: ["release:approach 120.3"] })],
  },
  {
    name: "A departure frequency is preferred to an approach one",
    airport: {
      ...labAirportSingleController,
      frequencies: [{ type: "approach", frequencyMhz: 120.3 }, { type: "departure", frequencyMhz: 119.5 }],
    },
    steps: [...departing, outbound({ expect: ["release:departure 119.5"] })],
  },
  {
    name: "A pilot who asks to come back and join the pattern is not released",
    steps: [
      ...departing,
      outbound({ pilot: msg("request", "23", "pattern_entry"), expect: ["instruct:enter_pattern"] }),
      outbound({ events: [], expect: [] }),
    ],
  },
  {
    name: "A pilot is released once",
    steps: [...departing, outbound(), outbound({ events: [], expect: [] })],
  },
  {
    name: "A pilot flying away from their destination is asked for intentions, and released once they have answered",
    steps: [
      ...departing,
      outbound({ aircraft: { ...at(-4), trueHeading: 270, isOnGround: false }, expect: ["query:say_intentions"] }),
      outbound({ aircraft: { ...at(-5), trueHeading: 270, isOnGround: false }, events: [], expect: [] }),
      outbound({ aircraft: { ...at(-6), trueHeading: 270, isOnGround: false }, events: [], pilot: planTo(FAR_EAST), expect: ["flight_plan_accepted:Far East Field"] }),
      outbound({ aircraft: { ...at(-7), trueHeading: 270, isOnGround: false }, events: [], expect: ["release:-"] }),
    ],
  },
  {
    name: "A local flight is not released",
    steps: [
      { phase: FlightPhase.Stationary, pilot: planLocal, expect: ["flight_plan_accepted:local"] },
      { phase: FlightPhase.Stationary, pilot: msg("request", "23", "takeoff"), expect: ["issue_clearance:line_up_and_wait"] },
      { phase: FlightPhase.LinedUp, expect: ["issue_clearance:takeoff"] },
      { phase: FlightPhase.Upwind, events: [{ type: "lifted_off", atMs: 0, runway: "23" }], expect: ["instruct:report"] },
      outbound({ expect: [] }),
    ],
  },
  {
    name: "A pilot who never took off from here is not released",
    steps: [
      { phase: FlightPhase.Inbound, pilot: planTo(OTHER), expect: ["flight_plan_accepted:Other Field"] },
      { phase: FlightPhase.Outbound, aircraft: { ...at(-4), trueHeading: 270, isOnGround: false }, expect: [] },
    ],
  },
  {
    name: "A pilot in an emergency is not released",
    steps: [
      ...departing,
      { phase: FlightPhase.Outbound, aircraft: { ...at(4), trueHeading: 90, isOnGround: false }, events: takeoffEvents(0), pilot: msg("emergency", null, "other", { urgency: "mayday" }), expect: ["emergency_response:nature+intention"] },
      outbound({ events: [], expect: [] }),
    ],
  },
  {
    name: "Without a flight plan nobody is released",
    intake: false,
    steps: [
      { phase: FlightPhase.Stationary, pilot: msg("request", "23", "takeoff"), expect: ["issue_clearance:line_up_and_wait"] },
      { phase: FlightPhase.LinedUp, expect: ["issue_clearance:takeoff"] },
      outbound({ expect: [] }),
    ],
  },
];

function runScenarios(): void {
  for (const scenario of scenarios) {
    const airport = scenario.airport ?? labAirportSingleController;
    let state = createEngineState("23", { askFlightIntake: scenario.intake ?? true });
    const stepFailures: string[] = [];
    let nowMs = 0;

    scenario.steps.forEach((step, index) => {
      nowMs = step.atMs ?? nowMs + 5000;
      const situation: Situation = {
        ...situationIn(step.phase, nowMs),
        onGround: step.onGround ?? step.aircraft?.isOnGround === false ? false : situationIn(step.phase, nowMs).onGround,
      };
      const decision = decide(
        {
          aircraft: { ...aircraftIn(step.phase), ...step.aircraft },
          airport,
          situation,
          style: { strictness: scenario.strictness ?? "normal" },
          events: step.events ?? [],
          pilot: step.pilot ? { status: "heard", message: step.pilot } : { status: "none" },
        },
        state,
      );

      state = decision.state;
      const actual = decision.intents.map(label);

      if (actual.join(",") !== step.expect.join(",")) {
        stepFailures.push(`step ${index + 1}: expected [${step.expect.join(", ")}], got [${actual.join(", ")}]`);
      }
    });

    check(scenario.name, stepFailures.length === 0, stepFailures.join("\n  "));
  }
}

runScenarios();

// --- the simulated departure ---

{
  const runway = labAirport.runways[0];
  const simulator = new SimulatedSimulator(runway, labAirport.elevationFeet, startOfFlight);
  const phases: string[] = [];
  const kinds: string[] = [];
  let previous: Situation | undefined;
  let now = 0;

  for (const stage of [...standardFlight.slice(0, stageIndexOf("crosswind")), departureStage]) {
    simulator.enqueue(stage.path);

    while (simulator.busy) {
      now += 1;
      simulator.advance(1);

      const derived = deriveSituation(
        { aircraft: simulator.state, airport: labAirport, runway: runway.designator, observedAtMs: now * 1000 },
        previous,
      );

      if (derived.situation.phase !== previous?.phase) {
        phases.push(derived.situation.phase);
      }

      derived.events.filter((e) => e.type !== "phase_changed").forEach((e) => kinds.push(e.type));
      previous = derived.situation;
    }
  }

  check(
    "The departure leaves the pattern outbound: upwind, then outbound, with nothing in between",
    phases.slice(phases.indexOf("upwind")).join() === "upwind,outbound",
    phases.join(" > "),
  );
  check("The departure leaves the airspace once", kinds.filter((k) => k === "left_airspace").length === 1, kinds.join(", "));
}

console.log(failures.length === 0 ? "\nAll checks passed." : `\n${failures.length} check(s) failed.`);
process.exitCode = failures.length === 0 ? 0 : 1;
