import { AircraftState } from "../../domain/AircraftState";
import { createEngineState } from "../../engine/engineState";
import { decide } from "../../engine/decide";
import { Strictness } from "../../domain/ControllerStyle";
import { FlightEvent } from "../../domain/FlightEvent";
import { FlightPhase } from "../../domain/FlightPhase";
import { PilotMessage } from "../../domain/PilotMessage";
import { RunwayRelativePosition } from "../../domain/Situation";
import { labAirportSingleController } from "../airports";
import { aircraftIn, label, msg, situationIn } from "./helpers";

type Heard = PilotMessage | "unintelligible";

interface Step {
  atMs: number;
  phase: FlightPhase;
  holdingShortRunway?: string;
  pendingPhase?: FlightPhase;
  geometry?: Partial<RunwayRelativePosition>;
  aircraft?: Partial<AircraftState>;
  pilot?: Heard;
  events?: FlightEvent[];
  expect: string[];
}

interface EngineScenario {
  name: string;
  strictness?: Strictness;
  steps: Step[];
}

const P = FlightPhase;
const LINE_UP = "issue_clearance:line_up_and_wait";

const scenarios: EngineScenario[] = [
  {
    name: "Full pattern circuit",
    steps: [
      { atMs: 0, phase: P.Stationary, pilot: msg("request", "23", "takeoff"), expect: ["issue_clearance:line_up_and_wait"] },
      { atMs: 2000, phase: P.Stationary, pilot: msg("readback", "23", "line_up"), expect: [] },
      { atMs: 10000, phase: P.LinedUp, expect: ["issue_clearance:takeoff"] },
      { atMs: 12000, phase: P.LinedUp, pilot: msg("readback", "23", "takeoff"), expect: [] },
      { atMs: 40000, phase: P.Upwind, events: [{ type: "lifted_off", atMs: 40000, runway: "23" }], expect: [] },
      { atMs: 45000, phase: P.Upwind, pilot: msg("position_report", null, "airborne"), expect: ["instruct:report"] },
      { atMs: 60000, phase: P.Crosswind, pilot: msg("position_report", null, "crosswind"), expect: [] },
      { atMs: 80000, phase: P.Downwind, pilot: msg("position_report", "23", "downwind"), expect: ["instruct:report"] },
      { atMs: 100000, phase: P.Base, pilot: msg("position_report", null, "base"), expect: ["instruct:report"] },
      { atMs: 120000, phase: P.Final, pilot: msg("position_report", "23", "final"), expect: ["issue_clearance:land"] },
      { atMs: 122000, phase: P.Final, pilot: msg("readback", "23", "landing"), expect: [] },
      { atMs: 130000, phase: P.Final, pilot: msg("position_report", null, "final"), expect: [] },
      { atMs: 140000, phase: P.LandingRoll, events: [{ type: "touchdown", atMs: 140000, runway: "23", verticalSpeedFeetPerMinute: -300 }], expect: ["instruct:vacate_runway"] },
    ],
  },
  {
    name: "Circuits asked for from the ground: the landing is a touch and go, with nothing to vacate, and the circuit goes on",
    steps: [
      { atMs: 0, phase: P.Stationary, pilot: { ...msg("request", null, "landing"), circuits: true }, expect: [LINE_UP] },
      { atMs: 2000, phase: P.Stationary, pilot: msg("readback", "23", "line_up"), expect: [] },
      { atMs: 10000, phase: P.LinedUp, expect: ["issue_clearance:takeoff"] },
      { atMs: 12000, phase: P.LinedUp, pilot: msg("readback", "23", "takeoff"), expect: [] },
      { atMs: 40000, phase: P.Upwind, events: [{ type: "lifted_off", atMs: 40000, runway: "23" }], expect: [] },
      { atMs: 45000, phase: P.Upwind, pilot: msg("position_report", null, "airborne"), expect: ["instruct:report"] },
      { atMs: 80000, phase: P.Downwind, pilot: msg("position_report", "23", "downwind"), expect: ["instruct:report"] },
      { atMs: 100000, phase: P.Base, pilot: msg("position_report", null, "base"), expect: ["instruct:report"] },
      { atMs: 120000, phase: P.Final, pilot: msg("position_report", "23", "final"), expect: ["issue_clearance:touch_and_go"] },
      { atMs: 122000, phase: P.Final, pilot: msg("readback", "23", "landing"), expect: [] },
      { atMs: 140000, phase: P.LandingRoll, events: [{ type: "touchdown", atMs: 140000, runway: "23", verticalSpeedFeetPerMinute: -300 }], expect: [] },
      { atMs: 150000, phase: P.Upwind, events: [{ type: "lifted_off", atMs: 150000, runway: "23" }], expect: [] },
      { atMs: 180000, phase: P.Downwind, pilot: msg("position_report", "23", "downwind"), expect: [] },
      { atMs: 200000, phase: P.Final, pilot: msg("position_report", "23", "final"), expect: ["issue_clearance:touch_and_go"] },
    ],
  },
  {
    name: "A pilot who did not ask for circuits is cleared to land and told to vacate",
    steps: [
      { atMs: 0, phase: P.Final, pilot: msg("position_report", "23", "final"), expect: ["issue_clearance:land"] },
      { atMs: 20000, phase: P.LandingRoll, events: [{ type: "touchdown", atMs: 20000, runway: "23", verticalSpeedFeetPerMinute: -300 }], expect: ["instruct:vacate_runway"] },
    ],
  },
  {
    name: "Asking for the clearance again during circuits hears the touch and go repeated",
    steps: [
      { atMs: 0, phase: P.Stationary, pilot: { ...msg("request", null, "landing"), circuits: true }, expect: [LINE_UP] },
      { atMs: 100000, phase: P.Final, pilot: msg("position_report", "23", "final"), expect: ["issue_clearance:touch_and_go"] },
      { atMs: 105000, phase: P.Final, pilot: msg("request", "23", "landing"), expect: ["issue_clearance:touch_and_go"] },
    ],
  },
  {
    name: "Pilot already lined up asks for takeoff, and asking again hears the clearance repeated",
    steps: [
      { atMs: 0, phase: P.LinedUp, pilot: msg("request", "23", "takeoff"), expect: ["issue_clearance:takeoff"] },
      { atMs: 2000, phase: P.LinedUp, pilot: msg("request", "23", "takeoff"), expect: ["issue_clearance:takeoff"] },
    ],
  },
  {
    name: "A clearance that was read back is repeated when asked for again",
    steps: [
      { atMs: 0, phase: P.LinedUp, pilot: msg("request", "23", "takeoff"), expect: ["issue_clearance:takeoff"] },
      { atMs: 2000, phase: P.LinedUp, pilot: msg("readback", "23", "takeoff"), expect: [] },
      { atMs: 9000, phase: P.LinedUp, pilot: msg("request", "23", "takeoff"), expect: ["issue_clearance:takeoff"] },
    ],
  },
  {
    name: "Asking about a takeoff already cleared repeats the clearance; asking when nothing is cleared is unable",
    steps: [
      { atMs: 0, phase: P.Stationary, pilot: msg("question", null, "takeoff"), expect: ["unable:no_information"] },
      { atMs: 2000, phase: P.LinedUp, pilot: msg("request", "23", "takeoff"), expect: ["issue_clearance:takeoff"] },
      { atMs: 4000, phase: P.LinedUp, pilot: msg("question", null, "takeoff"), expect: ["issue_clearance:takeoff"] },
    ],
  },
  {
    name: "Going on about being lined up without having read the takeoff clearance back repeats it",
    steps: [
      { atMs: 0, phase: P.LinedUp, pilot: msg("request", "23", "takeoff"), expect: ["issue_clearance:takeoff"] },
      { atMs: 3000, phase: P.LinedUp, pilot: msg("position_report", "23", "line_up"), expect: ["issue_clearance:takeoff"] },
    ],
  },
  {
    name: "A 'lined up' statement the classifier filed as a readback repeats the takeoff clearance, without a Negative",
    steps: [
      { atMs: 0, phase: P.LinedUp, pilot: msg("request", "23", "takeoff"), expect: ["issue_clearance:takeoff"] },
      { atMs: 3000, phase: P.LinedUp, pilot: msg("readback", "23", "line_up"), expect: ["issue_clearance:takeoff"] },
    ],
  },
  {
    name: "A real readback of the wrong clearance is still corrected",
    steps: [
      { atMs: 0, phase: P.LinedUp, pilot: msg("request", "23", "takeoff"), expect: ["issue_clearance:takeoff"] },
      { atMs: 3000, phase: P.LinedUp, pilot: msg("readback", "23", "landing"), expect: ["correct_readback"] },
    ],
  },
  {
    name: "Once the takeoff clearance is read back, a position report is left alone",
    steps: [
      { atMs: 0, phase: P.LinedUp, pilot: msg("request", "23", "takeoff"), expect: ["issue_clearance:takeoff"] },
      { atMs: 2000, phase: P.LinedUp, pilot: msg("readback", "23", "takeoff"), expect: [] },
      { atMs: 5000, phase: P.LinedUp, pilot: msg("position_report", "23", "line_up"), expect: [] },
    ],
  },
  {
    name: "Reporting final after the landing clearance is not repeated back at the pilot",
    steps: [
      { atMs: 0, phase: P.Final, pilot: msg("position_report", null, "final"), expect: ["issue_clearance:land"] },
      { atMs: 8000, phase: P.Final, pilot: msg("position_report", null, "final"), expect: [] },
    ],
  },
  {
    name: "A request for landing already cleared repeats the clearance",
    steps: [
      { atMs: 0, phase: P.Final, pilot: msg("position_report", null, "final"), expect: ["issue_clearance:land"] },
      { atMs: 8000, phase: P.Final, pilot: msg("request", "23", "landing"), expect: ["issue_clearance:land"] },
    ],
  },
  {
    name: "Position report with nothing expected stays silent",
    steps: [
      { atMs: 0, phase: P.Downwind, pilot: msg("position_report", null, "downwind"), expect: [] },
      { atMs: 2000, phase: P.Crosswind, pilot: msg("position_report", null, "crosswind"), expect: [] },
    ],
  },
  {
    name: "Position report contradicting telemetry is queried",
    steps: [
      { atMs: 0, phase: P.Base, pilot: msg("position_report", null, "downwind"), expect: ["query:confirm_position"] },
      { atMs: 2000, phase: P.Downwind, pilot: msg("position_report", null, "base"), expect: [] },
    ],
  },
  {
    name: "Wrong runway readback is corrected",
    steps: [
      { atMs: 0, phase: P.LinedUp, pilot: msg("request", "23", "takeoff"), expect: ["issue_clearance:takeoff"] },
      { atMs: 2000, phase: P.LinedUp, pilot: msg("readback", "05", "takeoff"), expect: ["correct_readback"] },
    ],
  },
  {
    name: "A readback with a runway this airport does not have is corrected",
    steps: [
      { atMs: 0, phase: P.LinedUp, pilot: msg("request", "23", "takeoff"), expect: ["issue_clearance:takeoff"] },
      { atMs: 2000, phase: P.LinedUp, pilot: msg("readback", "other", "takeoff"), expect: ["correct_readback"] },
    ],
  },
  {
    name: "Wrong clearance in readback is corrected",
    steps: [
      { atMs: 0, phase: P.LinedUp, pilot: msg("request", "23", "takeoff"), expect: ["issue_clearance:takeoff"] },
      { atMs: 2000, phase: P.LinedUp, pilot: msg("readback", "23", "landing"), expect: ["correct_readback"] },
    ],
  },
  {
    name: "Readback without runway: tolerated when normal",
    strictness: "normal",
    steps: [
      { atMs: 0, phase: P.LinedUp, pilot: msg("request", "23", "takeoff"), expect: ["issue_clearance:takeoff"] },
      { atMs: 2000, phase: P.LinedUp, pilot: msg("readback", null, "takeoff"), expect: [] },
    ],
  },
  {
    name: "Readback without runway: full readback requested when strict",
    strictness: "strict",
    steps: [
      { atMs: 0, phase: P.LinedUp, pilot: msg("request", "23", "takeoff"), expect: ["issue_clearance:takeoff"] },
      { atMs: 2000, phase: P.LinedUp, pilot: msg("readback", null, "takeoff"), expect: ["query:full_readback"] },
      { atMs: 4000, phase: P.LinedUp, pilot: msg("readback", "23", "takeoff"), expect: ["acknowledge:readback_correct"] },
    ],
  },
  {
    name: "Pilot asks for a different runway than the active one",
    steps: [
      { atMs: 0, phase: P.LinedUp, pilot: msg("request", "05", "takeoff"), expect: ["issue_clearance:takeoff"] },
    ],
  },
  {
    name: "Go-around announced by the pilot, then detected",
    steps: [
      { atMs: 0, phase: P.Final, pilot: msg("position_report", null, "final"), expect: ["issue_clearance:land"] },
      { atMs: 5000, phase: P.Final, pilot: msg("position_report", null, "go_around"), expect: ["instruct:go_around"] },
      { atMs: 9000, phase: P.Upwind, events: [{ type: "go_around", atMs: 9000 }], expect: [] },
    ],
  },
  {
    name: "Go-around detected without a call",
    steps: [
      { atMs: 0, phase: P.Final, pilot: msg("position_report", null, "final"), expect: ["issue_clearance:land"] },
      { atMs: 9000, phase: P.Upwind, events: [{ type: "go_around", atMs: 9000 }], expect: ["instruct:go_around"] },
    ],
  },
  {
    name: "A downwind call the model labeled a readback is still a position report",
    steps: [
      { atMs: 0, phase: P.Inbound, pilot: msg("request", "23", "pattern_entry"), expect: ["instruct:enter_pattern"] },
      { atMs: 30000, phase: P.Downwind, pilot: msg("readback", "23", "downwind"), expect: ["instruct:report"] },
    ],
  },
  {
    name: "A readback of 'report base' while still on downwind stays a readback",
    steps: [
      { atMs: 0, phase: P.Inbound, pilot: msg("request", "23", "pattern_entry"), expect: ["instruct:enter_pattern"] },
      { atMs: 30000, phase: P.Downwind, pilot: msg("position_report", "23", "downwind"), expect: ["instruct:report"] },
      { atMs: 32000, phase: P.Downwind, pilot: msg("readback", null, "base"), expect: [] },
    ],
  },
  {
    name: "An 'airborne' call labeled a readback on the climb-out is a position report",
    steps: [
      { atMs: 0, phase: P.LinedUp, pilot: msg("request", "23", "takeoff"), expect: ["issue_clearance:takeoff"] },
      { atMs: 40000, phase: P.Upwind, pilot: msg("readback", null, "airborne"), expect: ["instruct:report"] },
    ],
  },
  {
    name: "Lined up with nothing cleared, a call that asks nothing gets the takeoff clearance",
    steps: [
      { atMs: 0, phase: P.LinedUp, pilot: msg("other", null, "other"), expect: ["issue_clearance:takeoff"] },
      { atMs: 4000, phase: P.LinedUp, pilot: msg("other", null, "other"), expect: [] },
    ],
  },
  {
    name: "Lined up with nothing cleared, a claim of holding short gets the takeoff clearance too",
    steps: [
      { atMs: 0, phase: P.LinedUp, pilot: msg("readback", "23", "hold_short"), expect: ["issue_clearance:takeoff"] },
    ],
  },
  {
    name: "Lined up, a question is answered as a question",
    steps: [
      { atMs: 0, phase: P.LinedUp, pilot: msg("question", null, "heading"), expect: ["advise:heading"] },
    ],
  },
  {
    name: "Holding short at the active runway's line, said to a single controller, is a call for the departure clearance",
    steps: [
      { atMs: 0, phase: P.HoldingShort, holdingShortRunway: "23", pilot: msg("position_report", "23", "hold_short"), expect: [LINE_UP] },
    ],
  },
  {
    name: "Holding short claimed while still taxiing is queried, not ignored",
    steps: [
      { atMs: 0, phase: P.Taxiing, pilot: msg("readback", "23", "hold_short"), expect: ["query:confirm_position"] },
    ],
  },
  {
    name: "Holding short claimed on the ramp is queried too",
    steps: [
      { atMs: 0, phase: P.Stationary, pilot: msg("position_report", "23", "hold_short"), expect: ["query:confirm_position"] },
    ],
  },
  {
    name: "A readback of an instruction still waiting for it is not taken for a position claim",
    steps: [
      { atMs: 0, phase: P.LinedUp, pilot: msg("request", "23", "takeoff"), expect: ["issue_clearance:takeoff"] },
      { atMs: 2000, phase: P.Taxiing, pilot: msg("readback", "23", "hold_short"), expect: [] },
    ],
  },
  {
    name: "A landing request from an aircraft stationary on the ground is a departure request",
    steps: [{ atMs: 0, phase: P.Stationary, pilot: msg("request", null, "landing"), expect: [LINE_UP] }],
  },
  {
    name: "So is a pattern entry request from the ground",
    steps: [{ atMs: 0, phase: P.Taxiing, pilot: msg("request", null, "pattern_entry"), expect: [LINE_UP] }],
  },
  {
    name: "A landing request on the landing roll is still about landing",
    steps: [{ atMs: 0, phase: P.LandingRoll, pilot: msg("request", "23", "landing"), expect: ["query:say_again"] }],
  },
  {
    name: "Saying 'lined up' from the hold line, with no clearance, is queried even when filed as a readback",
    steps: [
      { atMs: 0, phase: P.HoldingShort, holdingShortRunway: "23", pilot: msg("readback", "23", "line_up"), expect: ["query:confirm_position"] },
    ],
  },
  {
    name: "Saying 'lined up' while cleared to line up is not queried",
    steps: [
      { atMs: 0, phase: P.HoldingShort, holdingShortRunway: "23", pilot: msg("request", "23", "hold_short"), expect: [LINE_UP] },
      { atMs: 2000, phase: P.HoldingShort, holdingShortRunway: "23", pilot: msg("readback", "23", "line_up"), expect: [] },
      { atMs: 4000, phase: P.HoldingShort, holdingShortRunway: "23", pilot: msg("position_report", "23", "line_up"), expect: [] },
    ],
  },
  {
    name: "Saying 'lined up' when really lined up is not queried",
    steps: [
      { atMs: 0, phase: P.LinedUp, pilot: msg("position_report", "23", "line_up"), expect: ["issue_clearance:takeoff"] },
    ],
  },
  {
    name: "Repeating 'report downwind' back while still far from the turn is not a report; the real one is",
    steps: [
      { atMs: -2000, phase: P.LinedUp, pilot: msg("request", "23", "takeoff"), expect: ["issue_clearance:takeoff"] },
      { atMs: 0, phase: P.Upwind, pilot: msg("position_report", null, "airborne"), expect: ["instruct:report"] },
      { atMs: 10000, phase: P.Upwind, geometry: { aglFeet: 300, alongFeet: 4000 }, pilot: msg("position_report", null, "downwind"), expect: [] },
      { atMs: 20000, phase: P.Crosswind, geometry: { aglFeet: 500, alongFeet: 7000 }, pilot: msg("position_report", null, "downwind"), expect: [] },
      { atMs: 40000, phase: P.Downwind, geometry: { aglFeet: 1000, alongFeet: 5000 }, pilot: msg("position_report", "23", "downwind"), expect: ["instruct:report"] },
      { atMs: 60000, phase: P.Downwind, geometry: { aglFeet: 1000, alongFeet: 5000 }, pilot: msg("position_report", null, "base"), expect: [] },
      { atMs: 70000, phase: P.Base, geometry: { aglFeet: 800, alongFeet: -3000 }, pilot: msg("position_report", null, "base"), expect: ["instruct:report"] },
    ],
  },
  {
    name: "A leg reported a little early, within reach of the turn, is believed",
    steps: [
      { atMs: -2000, phase: P.LinedUp, pilot: msg("request", "23", "takeoff"), expect: ["issue_clearance:takeoff"] },
      { atMs: 0, phase: P.Upwind, pilot: msg("position_report", null, "airborne"), expect: ["instruct:report"] },
      { atMs: 20000, phase: P.Crosswind, geometry: { aglFeet: 900, alongFeet: 7300, crossFeet: -2800 }, pilot: msg("position_report", null, "downwind"), expect: ["instruct:report"] },
      { atMs: 40000, phase: P.Downwind, geometry: { aglFeet: 1000, alongFeet: 0, crossFeet: -5000 }, pilot: msg("position_report", null, "base"), expect: ["instruct:report"] },
    ],
  },
  ...(["strict", "normal", "relaxed"] as const).map((strictness): EngineScenario => ({
    name: `The same early report is ${strictness === "strict" ? "not " : ""}believed by a ${strictness} controller`,
    strictness,
    steps: [
      { atMs: -2000, phase: P.LinedUp, pilot: msg("request", "23", "takeoff"), expect: ["issue_clearance:takeoff"] },
      { atMs: 0, phase: P.Upwind, pilot: msg("position_report", null, "airborne"), expect: ["instruct:report"] },
      { atMs: 20000, phase: P.Crosswind, geometry: { aglFeet: 1000, alongFeet: 7300, crossFeet: -2300 }, pilot: msg("position_report", null, "downwind"), expect: strictness === "strict" ? [] : ["instruct:report"] },
    ],
  })),
  {
    name: "A faster aircraft is believed from farther away than a slow one",
    steps: [
      { atMs: -2000, phase: P.LinedUp, pilot: msg("request", "23", "takeoff"), expect: ["issue_clearance:takeoff"] },
      { atMs: 0, phase: P.Upwind, pilot: msg("position_report", null, "airborne"), expect: ["instruct:report"] },
      { atMs: 20000, phase: P.Crosswind, geometry: { aglFeet: 1000, alongFeet: 7300, crossFeet: -800 }, pilot: msg("position_report", null, "downwind"), expect: [] },
      { atMs: 21000, phase: P.Crosswind, geometry: { aglFeet: 1000, alongFeet: 7300, crossFeet: -800 }, aircraft: { groundSpeed: 150 }, pilot: msg("position_report", null, "downwind"), expect: ["instruct:report"] },
    ],
  },
  {
    name: "A bigger aircraft is believed from farther away than a small one",
    steps: [
      { atMs: -2000, phase: P.LinedUp, pilot: msg("request", "23", "takeoff"), expect: ["issue_clearance:takeoff"] },
      { atMs: 0, phase: P.Upwind, pilot: msg("position_report", null, "airborne"), expect: ["instruct:report"] },
      { atMs: 20000, phase: P.Crosswind, geometry: { aglFeet: 1000, alongFeet: 7300, crossFeet: -1500 }, pilot: msg("position_report", null, "downwind"), expect: [] },
      { atMs: 21000, phase: P.Crosswind, geometry: { aglFeet: 1000, alongFeet: 7300, crossFeet: -1500 }, aircraft: { wingspanFeet: 200 }, pilot: msg("position_report", null, "downwind"), expect: ["instruct:report"] },
    ],
  },
  {
    name: "Being right beside the turn but far below the altitude of the leg is not being there",
    steps: [
      { atMs: -2000, phase: P.LinedUp, pilot: msg("request", "23", "takeoff"), expect: ["issue_clearance:takeoff"] },
      { atMs: 0, phase: P.Upwind, pilot: msg("position_report", null, "airborne"), expect: ["instruct:report"] },
      { atMs: 20000, phase: P.Crosswind, geometry: { aglFeet: 400, alongFeet: 6500, crossFeet: -4300 }, pilot: msg("position_report", null, "downwind"), expect: [] },
      { atMs: 21000, phase: P.Crosswind, geometry: { aglFeet: 900, alongFeet: 6500, crossFeet: -4300 }, pilot: msg("position_report", null, "downwind"), expect: ["instruct:report"] },
    ],
  },
  {
    name: "Closeness to a turn does not make a claim two legs ahead a report",
    steps: [
      { atMs: -2000, phase: P.LinedUp, pilot: msg("request", "23", "takeoff"), expect: ["issue_clearance:takeoff"] },
      { atMs: 0, phase: P.Upwind, pilot: msg("position_report", null, "airborne"), expect: ["instruct:report"] },
      { atMs: 10000, phase: P.Upwind, geometry: { aglFeet: 950, alongFeet: 3000 }, pilot: msg("position_report", null, "downwind"), expect: [] },
    ],
  },
  {
    name: "A pilot already turning onto the next leg who reports it is taken at their word",
    steps: [
      { atMs: -2000, phase: P.LinedUp, pilot: msg("request", "23", "takeoff"), expect: ["issue_clearance:takeoff"] },
      { atMs: 0, phase: P.Upwind, pilot: msg("position_report", null, "airborne"), expect: ["instruct:report"] },
      { atMs: 20000, phase: P.Crosswind, geometry: { aglFeet: 400, alongFeet: 7300 }, pendingPhase: P.Downwind, pilot: msg("position_report", null, "downwind"), expect: ["instruct:report"] },
    ],
  },
  {
    name: "Asking to land, lined up with the runway from far out, is told to report final",
    steps: [
      { atMs: 0, phase: P.Inbound, geometry: { alongFeet: -60000, crossFeet: 300, headingOffsetDegrees: 5 }, pilot: msg("request", null, "landing"), expect: ["instruct:report"] },
      { atMs: 20000, phase: P.Inbound, geometry: { alongFeet: -40000, crossFeet: 200, headingOffsetDegrees: 3 }, pilot: msg("position_report", null, "final"), expect: ["query:confirm_position"] },
      { atMs: 40000, phase: P.Final, geometry: { alongFeet: -20000, crossFeet: 100, headingOffsetDegrees: 2 }, pilot: msg("position_report", "23", "final"), expect: ["issue_clearance:land"] },
    ],
  },
  {
    name: "Asking to land from the side, or to join the pattern, is still sent to the pattern",
    steps: [
      { atMs: 0, phase: P.Inbound, geometry: { alongFeet: 8000, crossFeet: -6000, headingOffsetDegrees: 60 }, pilot: msg("request", null, "landing"), expect: ["instruct:enter_pattern"] },
    ],
  },
  {
    name: "Asking to land is sent to the pattern when the aircraft is already beside the runway, not before it",
    steps: [
      { atMs: 0, phase: P.Inbound, geometry: { alongFeet: 8000, crossFeet: 0, headingOffsetDegrees: 0 }, pilot: msg("request", null, "landing"), expect: ["instruct:enter_pattern"] },
    ],
  },
  {
    name: "Asking to land is sent to the pattern when it is far off to one side of the extended centerline",
    steps: [
      { atMs: 0, phase: P.Inbound, geometry: { alongFeet: -60000, crossFeet: 4000, headingOffsetDegrees: 0 }, pilot: msg("request", null, "landing"), expect: ["instruct:enter_pattern"] },
    ],
  },
  {
    name: "Asking to land is sent to the pattern when it is pointing well away from the runway",
    steps: [
      { atMs: 0, phase: P.Inbound, geometry: { alongFeet: -60000, crossFeet: 0, headingOffsetDegrees: 60 }, pilot: msg("request", null, "landing"), expect: ["instruct:enter_pattern"] },
    ],
  },
  {
    name: "Lined up from far out but asking for the pattern is still sent to the pattern",
    steps: [
      { atMs: 0, phase: P.Inbound, geometry: { alongFeet: -60000, crossFeet: 300, headingOffsetDegrees: 5 }, pilot: msg("request", null, "pattern_entry"), expect: ["instruct:enter_pattern"] },
    ],
  },
  {
    name: "A request is never second-guessed by the hold-short report rule",
    steps: [
      { atMs: 0, phase: P.Taxiing, pilot: msg("request", "23", "hold_short"), expect: [LINE_UP] },
    ],
  },
  {
    name: "Pattern entry from outside",
    steps: [
      { atMs: 0, phase: P.Inbound, pilot: msg("request", "23", "pattern_entry"), expect: ["instruct:enter_pattern"] },
      { atMs: 2000, phase: P.Inbound, pilot: msg("request", "23", "pattern_entry"), expect: [] },
    ],
  },
  {
    name: "Landing request in the pattern",
    steps: [
      { atMs: 0, phase: P.Downwind, pilot: msg("request", "23", "landing"), expect: ["instruct:report"] },
      { atMs: 2000, phase: P.Final, pilot: msg("request", "23", "landing"), expect: ["issue_clearance:land"] },
    ],
  },
  {
    name: "Questions are answered from telemetry or declined",
    steps: [
      { atMs: 0, phase: P.Downwind, pilot: msg("question", null, "heading"), expect: ["advise:heading"] },
      { atMs: 2000, phase: P.Downwind, pilot: msg("question", null, "airborne"), expect: ["advise:airborne"] },
      { atMs: 4000, phase: P.Downwind, pilot: msg("question", null, "other"), expect: ["unable:no_information"] },
    ],
  },
  {
    name: "Unintelligible input",
    steps: [
      { atMs: 0, phase: P.Upwind, pilot: "unintelligible", expect: ["query:say_again"] },
    ],
  },
  {
    name: "Mayday without details asks for nature and intentions",
    steps: [
      { atMs: 0, phase: P.Upwind, pilot: msg("emergency", null, "other"), expect: ["emergency_response:nature+intention"] },
      { atMs: 2000, phase: P.Upwind, pilot: msg("emergency", null, "other"), expect: ["emergency_response"] },
    ],
  },
  {
    name: "Emergency: stated details are remembered and the rest asked when it fits",
    steps: [
      { atMs: 0, phase: P.Upwind, pilot: msg("emergency", null, "other", { urgency: "mayday", nature: "engine_failure" }), expect: ["emergency_response:intention"] },
      { atMs: 4000, phase: P.Upwind, pilot: msg("other", null, "other", { intention: "land_at_airport" }), expect: ["emergency_response"] },
      { atMs: 30000, phase: P.Downwind, pilot: msg("other", null, "other", { soulsOnBoard: 3 }), expect: ["emergency_response:fuel"] },
      { atMs: 50000, phase: P.Base, pilot: msg("other", null, "other", { fuelEnduranceMinutes: 40 }), expect: ["emergency_response", "issue_clearance:land"] },
      { atMs: 52000, phase: P.Base, pilot: msg("readback", "23", "landing"), expect: [] },
    ],
  },
  {
    name: "Emergency: souls and fuel are asked once the pilot is not busy",
    steps: [
      { atMs: 0, phase: P.Downwind, pilot: msg("emergency", null, "other", { nature: "medical", intention: "land_at_airport" }), expect: ["emergency_response:souls+fuel"] },
      { atMs: 4000, phase: P.Downwind, pilot: msg("position_report", null, "downwind"), expect: [] },
    ],
  },
  {
    name: "Pan-pan keeps its urgency",
    steps: [
      { atMs: 0, phase: P.Downwind, pilot: msg("emergency", null, "other", { urgency: "pan_pan", nature: "fire" }), expect: ["emergency_response:intention"] },
    ],
  },
  {
    name: "Chatter depends on strictness",
    strictness: "relaxed",
    steps: [
      { atMs: 0, phase: P.Stationary, pilot: msg("other", null, "other"), expect: ["acknowledge:courtesy"] },
    ],
  },
  {
    name: "Entering the airspace without contact",
    steps: [
      { atMs: 0, phase: P.Inbound, events: [{ type: "entered_airspace", atMs: 0 }], expect: [] },
      { atMs: 10000, phase: P.Inbound, expect: [] },
      { atMs: 31000, phase: P.Inbound, expect: ["query:say_intentions"] },
      { atMs: 40000, phase: P.Inbound, expect: [] },
    ],
  },
  {
    name: "Entering the airspace after making contact",
    steps: [
      { atMs: 0, phase: P.Inbound, pilot: msg("request", "23", "pattern_entry"), expect: ["instruct:enter_pattern"] },
      { atMs: 1000, phase: P.Inbound, events: [{ type: "entered_airspace", atMs: 1000 }], expect: [] },
      { atMs: 40000, phase: P.Inbound, expect: [] },
    ],
  },
];

function runEngineReplay(): void {
  let failedSteps = 0;

  for (const scenario of scenarios) {
    let state = createEngineState("23");
    const failures: string[] = [];

    for (const step of scenario.steps) {
      const decision = decide(
        {
          aircraft: { ...aircraftIn(step.phase), ...step.aircraft },
          airport: labAirportSingleController,
          situation: {
            ...situationIn(step.phase, step.atMs, step.holdingShortRunway),
            ...(step.geometry
              ? { geometry: { ...situationIn(step.phase, step.atMs).geometry, ...step.geometry } }
              : {}),
            ...(step.pendingPhase ? { pendingPhase: { phase: step.pendingPhase, sinceMs: step.atMs - 1000 } } : {}),
          },
          style: { strictness: scenario.strictness ?? "normal" },
          events: step.events ?? [],
          pilot:
            step.pilot === undefined
              ? { status: "none" }
              : step.pilot === "unintelligible"
                ? { status: "unintelligible" }
                : { status: "heard", message: step.pilot },
        },
        state,
      );

      state = decision.state;

      const actual = decision.intents.map(label);

      if (actual.join(",") !== step.expect.join(",")) {
        failures.push(
          `  t=${step.atMs}ms ${step.phase}: expected [${step.expect.join(", ")}], got [${actual.join(", ")}]`,
        );
      }
    }

    failedSteps += failures.length;
    console.log(`${failures.length === 0 ? "PASS" : "FAIL"} ${scenario.name}`);
    failures.forEach((failure) => console.log(failure));
  }

  console.log(
    failedSteps === 0 ? "\nAll scenarios passed." : `\n${failedSteps} step(s) failed.`,
  );
  process.exitCode = failedSteps === 0 ? 0 : 1;
}

runEngineReplay();
