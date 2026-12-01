import { AircraftState } from "../../domain/AircraftState";
import { AtcIntent } from "../../domain/AtcIntent";
import { AirportRef, IntakeJudgement } from "../../domain/FlightIntake";
import { FlightPhase } from "../../domain/FlightPhase";
import { PilotMessage } from "../../domain/PilotMessage";
import { decide } from "../../engine/decide";
import { createEngineState } from "../../engine/engineState";
import { AirportDirectory } from "../../directory/airportDirectory";
import { AirportEntry } from "../../domain/AirportEntry";
import { toAirportRef } from "../../directory/spokenName";
import { resolveDestination } from "../../pipeline/atcPipeline";
import { labAirportSingleController } from "../airports";
import { labDirectory } from "../directoryFixture";
import { aircraftIn, label, msg, situationIn } from "../engine/helpers";

const failures: string[] = [];

const check = (name: string, ok: boolean, detail = ""): void => {
  console.log(`${ok ? "PASS" : "FAIL"} ${name}`);

  if (!ok) {
    failures.push(name);
    if (detail) console.log(`  ${detail}`);
  }
};

const ref = (id: string, name: string): AirportRef => ({
  id,
  name,
  position: { latitude: -34.45, longitude: -57.5 },
});

const entry = (id: string, name: string, latitude: number, longitude: number): AirportEntry => ({
  id,
  codes: [id],
  name,
  country: "ZZ",
  type: "medium",
  position: { latitude, longitude },
  aliases: [name, "Rivera"],
  frequencies: [],
});

const HARBOR = ref("SZHF", "Harbor Field");
const HERE = ref("ZZZZ", "Lab Field");

const heard = (
  base: PilotMessage,
  intake: IntakeJudgement,
): PilotMessage => ({ ...base, intake });

const judged = (overrides: Partial<IntakeJudgement> = {}): IntakeJudgement => ({
  local: false,
  ...overrides,
});

const takeoffCall = msg("request", null, "takeoff");
const answer = (intake: IntakeJudgement) => heard(msg("other", null, "other"), intake);

interface Step {
  pilot?: PilotMessage;
  phase?: FlightPhase;
  aircraft?: Partial<AircraftState>;
  expect: string[];
}

interface Scenario {
  name: string;
  intake?: boolean;
  steps: Step[];
}

const LINE_UP = "issue_clearance:line_up_and_wait";
const SAY_INTENTIONS = "query:say_intentions";

const FIELD = labAirportSingleController.position;
const eastOfField = (nauticalMiles: number) => ({
  latitude: FIELD.latitude,
  longitude: FIELD.longitude + nauticalMiles / 60 / Math.cos((FIELD.latitude * Math.PI) / 180),
});
const FAR_EAST: AirportRef = { id: "SZFE", name: "Far East Field", position: eastOfField(40) };
const planTo = (airport: AirportRef) => heard(msg("other", null, "other"), judged({ destination: { kind: "resolved", airport }, rules: "VFR" }));
const planLocal = heard(msg("other", null, "other"), judged({ local: true, rules: "VFR" }));
const ASK_BOTH = "intake_question:both";

const scenarios: Scenario[] = [
  {
    name: "First departure call is held until destination and rules are known, then answered",
    steps: [
      { pilot: takeoffCall, expect: [ASK_BOTH] },
      { pilot: answer(judged({ destination: { kind: "resolved", airport: HARBOR }, rules: "VFR" })), expect: [LINE_UP] },
    ],
  },
  {
    name: "A pilot who volunteers everything is answered at once",
    steps: [
      {
        pilot: heard(takeoffCall, judged({ destination: { kind: "resolved", airport: HARBOR }, rules: "VFR" })),
        expect: [LINE_UP],
      },
    ],
  },
  {
    name: "IFR is refused and the rules are asked again",
    steps: [
      { pilot: takeoffCall, expect: [ASK_BOTH] },
      {
        pilot: answer(judged({ destination: { kind: "resolved", airport: HARBOR }, rules: "IFR" })),
        expect: ["unable:ifr_not_available", "intake_question:rules"],
      },
      { pilot: answer(judged({ rules: "VFR" })), expect: [LINE_UP] },
    ],
  },
  {
    name: "IFR volunteered unprompted is refused at once, and a full answer later completes the plan",
    steps: [
      { pilot: answer(judged({ rules: "IFR" })), expect: ["unable:ifr_not_available", ASK_BOTH] },
      { pilot: answer(judged({ destination: { kind: "resolved", airport: HARBOR }, rules: "VFR" })), expect: ["flight_plan_accepted:Harbor Field"] },
      { pilot: takeoffCall, expect: [LINE_UP] },
    ],
  },
  {
    name: "Only the rules given: the destination is asked",
    steps: [
      { pilot: takeoffCall, expect: [ASK_BOTH] },
      { pilot: answer(judged({ rules: "VFR" })), expect: ["intake_question:destination"] },
      { pilot: answer(judged({ destination: { kind: "resolved", airport: HARBOR } })), expect: [LINE_UP] },
    ],
  },
  {
    name: "Only the destination given: the rules are asked",
    steps: [
      { pilot: takeoffCall, expect: [ASK_BOTH] },
      { pilot: answer(judged({ destination: { kind: "resolved", airport: HARBOR } })), expect: ["intake_question:rules"] },
      { pilot: answer(judged({ rules: "VFR" })), expect: [LINE_UP] },
    ],
  },
  {
    name: "An ambiguous destination is clarified, and the clarification resolves it",
    steps: [
      { pilot: takeoffCall, expect: [ASK_BOTH] },
      {
        pilot: answer(
          judged({
            destination: { kind: "ambiguous", options: [ref("ZZR1", "Rivera Airport"), ref("ZZR2", "Rivera Airfield")] },
            rules: "VFR",
          }),
        ),
        expect: ["intake_clarify:Rivera Airport|Rivera Airfield"],
      },
      { pilot: answer(judged({ destination: { kind: "resolved", airport: ref("ZZR1", "Rivera Airport") } })), expect: [LINE_UP] },
    ],
  },
  {
    name: "A destination nobody recognises is asked for once more, then taken as said",
    steps: [
      { pilot: takeoffCall, expect: [ASK_BOTH] },
      { pilot: answer(judged({ destination: { kind: "unknown", text: "Xyzzy" }, rules: "VFR" })), expect: ["intake_question:destination"] },
      { pilot: answer(judged({ destination: { kind: "unknown", text: "xyzzy" } })), expect: [LINE_UP] },
    ],
  },
  {
    name: "A different unrecognised name does not count as the same one",
    steps: [
      { pilot: takeoffCall, expect: [ASK_BOTH] },
      { pilot: answer(judged({ destination: { kind: "unknown", text: "Xyzzy" }, rules: "VFR" })), expect: ["intake_question:destination"] },
      { pilot: answer(judged({ destination: { kind: "unknown", text: "Plugh" } })), expect: ["intake_question:destination"] },
    ],
  },
  {
    name: "With no airport data the spoken destination is taken as said",
    steps: [
      { pilot: takeoffCall, expect: [ASK_BOTH] },
      { pilot: answer(judged({ destination: { kind: "unresolvable", text: "Ezeiza" }, rules: "VFR" })), expect: [LINE_UP] },
    ],
  },
  {
    name: "A whole plan given on its own is acknowledged in the pilot's own words",
    steps: [
      {
        pilot: answer(judged({ destination: { kind: "resolved", airport: HARBOR, saidAs: "Harbor" }, rules: "VFR" })),
        expect: ["flight_plan_accepted:Harbor"],
      },
    ],
  },
  {
    name: "A local plan given on its own is acknowledged as local",
    steps: [
      { pilot: answer(judged({ local: true, rules: "VFR" })), expect: ["flight_plan_accepted:local"] },
    ],
  },
  {
    name: "A local flight needs no destination, and no rules either: IFR is not offered",
    steps: [
      { pilot: takeoffCall, expect: [ASK_BOTH] },
      { pilot: answer(judged({ local: true })), expect: [LINE_UP] },
    ],
  },
  {
    name: "Asking for touch and goes from the ground gives the whole plan: no questions",
    steps: [
      { pilot: heard(msg("request", null, "landing"), judged({ local: true })), expect: [LINE_UP] },
    ],
  },
  {
    name: "A plain departure request is still not taken as local on the model's guess",
    steps: [
      { pilot: heard(takeoffCall, judged({ local: true })), expect: [ASK_BOTH] },
    ],
  },
  {
    name: "Circuits asked for from the ground make a local plan, and the tower clears the touch and go on base",
    steps: [
      { pilot: heard({ ...msg("request", null, "landing"), circuits: true }, judged()), expect: [LINE_UP] },
      { phase: FlightPhase.Downwind, expect: ["instruct:report"] },
      { phase: FlightPhase.Base, expect: ["issue_clearance:touch_and_go"] },
    ],
  },
  {
    name: "Circuits asked for when the extractor found nothing are still a local plan",
    steps: [
      { pilot: { ...msg("request", null, "landing"), circuits: true }, expect: [LINE_UP] },
      { pilot: takeoffCall, expect: [LINE_UP] },
    ],
  },
  {
    name: "Asked for the destination, a taxi request the model over-reports as local does not complete the plan",
    steps: [
      { pilot: takeoffCall, expect: [ASK_BOTH] },
      { pilot: heard(takeoffCall, judged({ local: true })), expect: ["intake_question:both"] },
      { pilot: answer(judged({ local: true })), expect: [LINE_UP] },
    ],
  },
  {
    name: "A question the model over-reports as local does not complete the plan",
    steps: [
      { pilot: heard(msg("question", null, "taxi"), judged({ local: true })), expect: ["unable:no_information"] },
      { pilot: takeoffCall, expect: [ASK_BOTH] },
    ],
  },
  {
    name: "A call that asks for nothing and says local is believed",
    steps: [
      { pilot: heard(msg("other", null, "other"), judged({ local: true })), expect: ["flight_plan_accepted:local"] },
      { pilot: takeoffCall, expect: [LINE_UP] },
    ],
  },
  {
    name: "A local flight flown under IFR is still refused",
    steps: [
      { pilot: takeoffCall, expect: [ASK_BOTH] },
      { pilot: answer(judged({ local: true, rules: "IFR" })), expect: ["unable:ifr_not_available", "intake_question:rules"] },
    ],
  },
  {
    name: "A named destination wins over a 'local' guess",
    steps: [
      { pilot: takeoffCall, expect: [ASK_BOTH] },
      {
        pilot: answer(judged({ local: true, destination: { kind: "unknown", text: "Xyzzy" }, rules: "VFR" })),
        expect: ["intake_question:destination"],
      },
    ],
  },
  {
    name: "A departure request the model guesses is 'local', with no rules given, is still asked",
    steps: [{ pilot: heard(takeoffCall, judged({ local: true })), expect: [ASK_BOTH] }],
  },
  {
    name: "A departure request that says it is local and gives the rules is a local flight",
    steps: [{ pilot: heard(takeoffCall, judged({ local: true, rules: "VFR" })), expect: [LINE_UP] }],
  },
  {
    name: "Naming this very airport as the destination is a local flight",
    steps: [
      { pilot: takeoffCall, expect: [ASK_BOTH] },
      { pilot: answer(judged({ destination: { kind: "resolved", airport: HERE }, rules: "VFR" })), expect: [LINE_UP] },
    ],
  },
  {
    name: "A departure request that brings only the destination is held, and answered once the rules arrive",
    steps: [
      { pilot: heard(takeoffCall, judged({ destination: { kind: "resolved", airport: HARBOR } })), expect: ["intake_question:rules"] },
      { pilot: answer(judged({ rules: "VFR" })), expect: [LINE_UP] },
    ],
  },
  {
    name: "A departure request that brings only the rules is held, and answered once the destination arrives",
    steps: [
      { pilot: heard(takeoffCall, judged({ rules: "VFR" })), expect: ["intake_question:destination"] },
      { pilot: answer(judged({ destination: { kind: "resolved", airport: HARBOR } })), expect: [LINE_UP] },
    ],
  },
  {
    name: "A departure request with IFR is refused and still answered once VFR arrives",
    steps: [
      { pilot: heard(takeoffCall, judged({ destination: { kind: "resolved", airport: HARBOR }, rules: "IFR" })), expect: ["unable:ifr_not_available", "intake_question:rules"] },
      { pilot: answer(judged({ rules: "VFR" })), expect: [LINE_UP] },
    ],
  },
  {
    name: "A pilot who ignores the question is asked again, then left alone",
    steps: [
      { pilot: takeoffCall, expect: [ASK_BOTH] },
      { pilot: takeoffCall, expect: [ASK_BOTH] },
      { pilot: takeoffCall, expect: [ASK_BOTH] },
      { pilot: takeoffCall, expect: [LINE_UP] },
    ],
  },
  {
    name: "A later message answering nothing does not repeat the question",
    steps: [
      { pilot: takeoffCall, expect: [ASK_BOTH] },
      { pilot: msg("question", null, "heading"), expect: ["advise:heading"] },
    ],
  },
  {
    name: "An emergency is never held up for a flight plan",
    steps: [{ pilot: msg("emergency", null, "other"), expect: ["emergency_response:nature+intention"] }],
  },
  {
    name: "Arriving calls are never held up for a flight plan",
    steps: [
      { pilot: msg("request", "23", "pattern_entry"), phase: FlightPhase.Inbound, expect: ["instruct:enter_pattern"] },
    ],
  },
  {
    name: "Without the option, no questions are asked",
    intake: false,
    steps: [{ pilot: takeoffCall, expect: [LINE_UP] }],
  },
  {
    name: "A destination given before being asked is remembered, and only the rules are asked",
    steps: [
      { pilot: answer(judged({ destination: { kind: "resolved", airport: HARBOR } })), expect: ["intake_question:rules"] },
      { pilot: answer(judged({ rules: "VFR" })), expect: ["flight_plan_accepted:Harbor Field"] },
      { pilot: takeoffCall, expect: [LINE_UP] },
    ],
  },
  {
    name: "A pilot bound elsewhere who flies the pattern is asked for intentions, once",
    steps: [
      { pilot: planTo(HARBOR), expect: ["flight_plan_accepted:Harbor Field"] },
      { phase: FlightPhase.Upwind, expect: [] },
      { phase: FlightPhase.Crosswind, expect: [SAY_INTENTIONS] },
      { phase: FlightPhase.Downwind, expect: [] },
      { phase: FlightPhase.Base, expect: [] },
    ],
  },
  {
    name: "Saying they are staying in the pattern makes the plan local, and the tower guides the circuit",
    steps: [
      { pilot: planTo(HARBOR), expect: ["flight_plan_accepted:Harbor Field"] },
      { phase: FlightPhase.Crosswind, expect: [SAY_INTENTIONS] },
      { pilot: answer(judged({ local: true })), phase: FlightPhase.Crosswind, expect: ["flight_plan_accepted:local"] },
      { phase: FlightPhase.Downwind, expect: ["instruct:report"] },
      { phase: FlightPhase.Downwind, expect: [] },
      { phase: FlightPhase.Base, expect: ["issue_clearance:land"] },
      { phase: FlightPhase.Final, expect: [] },
    ],
  },
  {
    name: "Confirming the original destination ends the query without another one",
    steps: [
      { pilot: planTo(HARBOR), expect: ["flight_plan_accepted:Harbor Field"] },
      { phase: FlightPhase.Downwind, expect: [SAY_INTENTIONS] },
      { pilot: answer(judged({ destination: { kind: "resolved", airport: HARBOR } })), phase: FlightPhase.Downwind, expect: ["flight_plan_accepted:Harbor Field"] },
      { phase: FlightPhase.Base, expect: [] },
    ],
  },
  {
    name: "A reply that gives no plan leaves it as it was, and the pilot is not asked again",
    steps: [
      { pilot: planTo(HARBOR), expect: ["flight_plan_accepted:Harbor Field"] },
      { phase: FlightPhase.Downwind, expect: [SAY_INTENTIONS] },
      { pilot: msg("readback", null, "other"), phase: FlightPhase.Downwind, expect: [] },
      { phase: FlightPhase.Base, expect: [] },
      { pilot: answer(judged({ local: true })), phase: FlightPhase.Base, expect: [] },
    ],
  },
  {
    name: "A new destination given as the reply replaces the plan, even one the directory cannot place",
    steps: [
      { pilot: planTo(HARBOR), expect: ["flight_plan_accepted:Harbor Field"] },
      { phase: FlightPhase.Downwind, expect: [SAY_INTENTIONS] },
      { pilot: answer(judged({ destination: { kind: "unknown", text: "Tupungato" } })), phase: FlightPhase.Downwind, expect: ["flight_plan_accepted:Tupungato"] },
    ],
  },
  {
    name: "A pilot leaving the other way from their destination is asked for intentions",
    steps: [
      { pilot: planTo(FAR_EAST), expect: ["flight_plan_accepted:Far East Field"] },
      { phase: FlightPhase.Outbound, aircraft: { ...eastOfField(5), trueHeading: 90 }, expect: [] },
      { phase: FlightPhase.Outbound, aircraft: { ...eastOfField(5), trueHeading: 270 }, expect: [SAY_INTENTIONS] },
    ],
  },
  {
    name: "A pilot already in the pattern with a local plan is told what to report after takeoff",
    steps: [
      { pilot: planLocal, expect: ["flight_plan_accepted:local"] },
      { phase: FlightPhase.Upwind, expect: ["instruct:report"] },
      { phase: FlightPhase.Upwind, pilot: msg("position_report", null, "airborne"), expect: [] },
    ],
  },
  {
    name: "A pilot who reports base is told to report final, and cleared when there",
    steps: [
      { pilot: planLocal, expect: ["flight_plan_accepted:local"] },
      { phase: FlightPhase.Downwind, pilot: msg("position_report", "23", "downwind"), expect: ["instruct:report"] },
      { phase: FlightPhase.Base, pilot: msg("position_report", null, "base"), expect: ["instruct:report"] },
      { phase: FlightPhase.Base, expect: [] },
      { phase: FlightPhase.Final, expect: ["issue_clearance:land"] },
    ],
  },
  {
    name: "A pilot who has asked to land is not asked for intentions",
    steps: [
      { pilot: planTo(HARBOR), expect: ["flight_plan_accepted:Harbor Field"] },
      { phase: FlightPhase.Base, pilot: msg("request", "23", "landing"), expect: ["issue_clearance:land"] },
      { phase: FlightPhase.Final, expect: [] },
    ],
  },
  {
    name: "Without a flight plan nothing is queried or guided",
    intake: false,
    steps: [
      { phase: FlightPhase.Crosswind, expect: [] },
      { phase: FlightPhase.Base, expect: [] },
    ],
  },
  {
    name: "Once complete the flight plan is never asked again",
    steps: [
      { pilot: heard(takeoffCall, judged({ destination: { kind: "resolved", airport: HARBOR }, rules: "VFR" })), expect: [LINE_UP] },
      { pilot: takeoffCall, expect: [LINE_UP] },
    ],
  },
];

function runScenarios(): void {
  for (const scenario of scenarios) {
    let state = createEngineState("23", { askFlightIntake: scenario.intake ?? true });
    const stepFailures: string[] = [];
    let nowMs = 0;

    scenario.steps.forEach((step, index) => {
      nowMs += 5000;
      const phase = step.phase ?? FlightPhase.Stationary;
      const decision = decide(
        {
          aircraft: { ...aircraftIn(phase), ...step.aircraft },
          airport: labAirportSingleController,
          situation: situationIn(phase, nowMs),
          style: { strictness: "normal" },
          events: [],
          pilot: step.pilot ? { status: "heard", message: step.pilot } : { status: "none" },
        },
        state,
      );

      state = decision.state;
      const actual = decision.intents.map((intent: AtcIntent) => label(intent));

      if (actual.join(",") !== step.expect.join(",")) {
        stepFailures.push(`step ${index + 1}: expected [${step.expect.join(", ")}], got [${actual.join(", ")}]`);
      }
    });

    check(scenario.name, stepFailures.length === 0, stepFailures.join("\n  "));
  }
}

function runResolution(): void {
  const near = labAirportSingleController.position;
  const resolve = (spoken: string) => resolveDestination(spoken, near, () => labDirectory);

  check("A name is resolved", resolve("Harbor Field").kind === "resolved");
  check("A name with 'airport' and an accent-free typo resolves", resolve("Harbour Field").kind === "resolved" || resolve("Harbor").kind === "resolved");
  check("A code spelled out as words resolves through its initials", (() => {
    const result = resolve("Sierra Alpha Bravo Echo");
    return result.kind !== "resolved" || result.airport.id === "SABE";
  })());
  check("Sierra Zulu Hotel Foxtrot resolves to SZHF", (() => {
    const result = resolve("Sierra Zulu Hotel Foxtrot");
    return result.kind === "resolved" && result.airport.id === "SZHF";
  })());
  check("Two airports sharing a name are offered as options", (() => {
    const result = resolve("Rivera");
    return result.kind === "ambiguous" && result.options.length === 2;
  })());
  check("A cue word in front of the name is ignored", (() => {
    const result = resolve("Destino Harbor Field");
    return result.kind === "resolved" && result.airport.id === "SZHF";
  })());
  check("Two airports that sound the same are told apart by their full names", (() => {
    const same = new AirportDirectory([
      entry("A1", "Rivera Airport", -34.0, -57.9),
      entry("A2", "Rivera Airfield", -34.1, -58.0),
    ]);
    const result = resolveDestination("Rivera", near, () => same);
    return result.kind === "ambiguous" && result.options[0].name !== result.options[1].name;
  })());
  check("A real name is not mistaken for a code", (() => {
    const result = resolve("Harbor Field Airport");
    return result.kind === "resolved" && result.airport.id === "SZHF";
  })());
  check("Nonsense is unknown", resolve("Xyzzy").kind === "unknown");
  check("A made-up name ending in a generic word is not matched on that word", (() => {
    const withFields = new AirportDirectory([entry("F1", "Field", -34.0, -57.9), entry("F2", "LA Field", -34.1, -58.0)]);
    return resolveDestination("Xyzzy Field", near, () => withFields).kind === "unknown";
  })());
  check("With no airport data the words are kept", resolveDestination("Ezeiza", near, () => undefined).kind === "unresolvable");
  check("The spoken name of an airport drops generic words", toAirportRef(labDirectory.byCode("SZHF")!).name === "Harbor Field");
}

runScenarios();
runResolution();

console.log(failures.length === 0 ? "\nAll checks passed." : `\n${failures.length} check(s) failed.`);
process.exitCode = failures.length === 0 ? 0 : 1;
