import { buildFrequencies } from "../../adapters/msfs2024/frequencyFacility";
import {
  buildTaxiNetwork,
  parkingName,
  runwayNameFromFacility,
} from "../../adapters/msfs2024/taxiFacility";
import { Airport } from "../../domain/Airport";
import { Strictness } from "../../domain/ControllerStyle";
import { FlightPhase } from "../../domain/FlightPhase";
import { PilotMessage, TaxiReadbackJudgement } from "../../domain/PilotMessage";
import { Situation } from "../../domain/Situation";
import { TaxiLeg } from "../../domain/Taxi";
import { TaxiNetwork } from "../../domain/TaxiNetwork";
import { decide } from "../../engine/decide";
import { createEngineState } from "../../engine/engineState";
import { hasSeparatePositions } from "../../engine/positions";
import { deriveSituation } from "../../situation/deriveSituation";
import {
  distanceToRouteFeet,
  firstCrossingOf,
  holdingShortRunway,
  holdShortPointFor,
  isOnNetwork,
  nearestParking,
  planRoute,
  planRouteFrom,
  sameRunway,
} from "../../taxi/routing";
import { spokenFrequency } from "../../utils/frequency";
import { distanceFeet, pointFromRunwayFrame } from "../../utils/geo";
import { labAirport, labAirportSingleController, labTaxiNetwork } from "../airports";
import { positions, RunwayFrameSpec, telemetryAt } from "../benchmark/telemetry";
import { label, msg } from "../engine/helpers";
import { labFacilityData } from "./facilityFixture";

const SETTLE_TICKS = 5;
const TICK_MS = 1000;
const runway23 = labAirport.runways[0];
const failures: string[] = [];

const check = (name: string, ok: boolean, detail = ""): void => {
  console.log(`${ok ? "PASS" : "FAIL"} ${name}`);

  if (!ok) {
    failures.push(name);
    if (detail) console.log(`  ${detail}`);
  }
};

const at = (spec: RunwayFrameSpec) =>
  telemetryAt(runway23, labAirport.elevationFeet, spec);

const inFrame = (alongFeet: number, crossFeet: number) =>
  pointFromRunwayFrame(runway23.threshold, runway23.trueHeading, alongFeet, crossFeet);

const spell = (legs: TaxiLeg[] | undefined): string | undefined =>
  legs?.map((leg) => (leg.kind === "taxiway" ? leg.name : `x${leg.runway}`)).join("+");

// A second, crossing runway "13" on the way to Ramp 2, to test crossings
// that are cleared as part of the route.
const crossRunwayNetwork: TaxiNetwork = {
  ...labTaxiNetwork,
  points: [
    ...labTaxiNetwork.points,
    { id: 20, position: inFrame(2800, 700) },
    { id: 21, position: inFrame(2800, 800) },
  ],
  segments: [
    ...labTaxiNetwork.segments.filter((s) => !(s.from === 9 && s.to === 10)),
    { from: 9, to: 20, taxiway: "G" },
    { from: 20, to: 21, crossesRunway: "13" },
    { from: 21, to: 10, taxiway: "G" },
  ],
};

const crossRunwayAirport: Airport = { ...labAirportSingleController, taxi: crossRunwayNetwork };

function runRouting(): void {
  const route = (from: number, to: number) => planRoute(labTaxiNetwork, from, to);
  const names = (from: number, to: number) => spell(route(from, to)?.legs);

  check("Ramp 1 to runway 23 goes via C, A, B", names(0, 5) === "C+A+B", names(0, 5));
  check("Ramp 1 to runway 05 goes via C, A, D", names(0, 8) === "C+A+D", names(0, 8));
  check("Unnamed apron paths are not spoken", names(10, 5) === "C+A+B", names(10, 5));
  check("A route to the same point is a single point", route(5, 5)?.pointIds.length === 1);

  const island = {
    ...labTaxiNetwork,
    points: [...labTaxiNetwork.points, { id: 99, position: labTaxiNetwork.points[0].position }],
  };
  check("An unreachable point has no route", planRoute(island, 0, 99) === undefined);

  check(
    "An aircraft far from every taxi segment is not on the network",
    !isOnNetwork(labTaxiNetwork, at(positions.offTheNetwork)),
  );
  check(
    "An aircraft in the middle of a long segment is on the network",
    isOnNetwork(labTaxiNetwork, at(positions.taxiingOnAlpha)),
  );
  check(
    "The hold line of runway 23 is recognised",
    holdingShortRunway(labTaxiNetwork, at(positions.holdingShort)) === "23",
  );
  check(
    "A spot on the taxiway is not a hold line",
    holdingShortRunway(labTaxiNetwork, at(positions.taxiingOnAlpha)) === undefined,
  );
  check(
    "The nearest parking spot is chosen",
    nearestParking(labTaxiNetwork, at(positions.clearOfRunway))?.name === "Ramp 1",
  );

  const onRoute = distanceToRouteFeet(labTaxiNetwork, route(0, 5)!.pointIds, at(positions.taxiingOnAlpha));
  const offRoute = distanceToRouteFeet(labTaxiNetwork, route(0, 5)!.pointIds, at(positions.wrongWayOnAlpha));
  check("A position on the route is within a few feet of it", onRoute < 5, `${onRoute}`);
  check("A position past the route is far from it", offRoute > 1000, `${offRoute}`);

  const midSegment = planRouteFrom(labTaxiNetwork, at(positions.taxiingOnAlpha), 5);
  check(
    "Routing from the middle of a segment can head either way",
    spell(midSegment?.legs) === "A+B",
    spell(midSegment?.legs),
  );
}

function runRunways(): void {
  check("23 and 05 are the same runway", sameRunway("23", "05"));
  check("05L and 23R are the same runway", sameRunway("05L", "23R"));
  check("05L and 23L are not the same runway", !sameRunway("05L", "23L"));
  check("18 and 36 are the same runway", sameRunway("18", "36"));
  check("01 and 19 are the same runway", sameRunway("01", "19"));
  check("23 and 14 are different runways", !sameRunway("23", "14"));

  const toHold = (from: number) => planRoute(labTaxiNetwork, from, 5);

  check("Ramp 1 never crosses a runway on its way to runway 23", firstCrossingOf(labTaxiNetwork, toHold(0)!.pointIds, "23") === undefined);

  const fromRampThree = toHold(14);
  check(
    "Ramp 3 can only reach runway 23 by crossing it",
    spell(fromRampThree?.legs) === "F+E+x23+E+A+B",
    spell(fromRampThree?.legs),
  );

  const crossing = firstCrossingOf(labTaxiNetwork, fromRampThree!.pointIds, "05");
  check(
    "A crossing of runway 23 is found when asked about runway 05",
    crossing?.startIndex === 2 && crossing.endIndex === 3,
    JSON.stringify(crossing),
  );

  check(
    "The hold line nearest the runway's own threshold is the destination",
    holdShortPointFor(labTaxiNetwork, runway23)?.id === 5,
  );
}

function runFrequencyConversion(): void {
  const frequencies = buildFrequencies([
    { type: 6, frequencyHz: 118_100_000, name: "Lab Field Tower" },
    { type: 5, frequencyHz: 121_900_000, name: "Lab Field Ground" },
    { type: 5, frequencyHz: 121_900_000, name: "Lab Field Ground" },
    { type: 1, frequencyHz: 127_600_000, name: "" },
    { type: 6, frequencyHz: 118_125_000, name: "Tower (8.33)" },
    { type: 11, frequencyHz: 122_200_000, name: "FSS" },
    { type: 0, frequencyHz: 123_000_000, name: "none" },
    { type: 6, frequencyHz: 0, name: "empty" },
  ]);

  const summary = frequencies.map((f) => `${f.type}:${f.frequencyMhz}`).join(" ");

  check(
    "Frequencies are converted to megahertz, typed, and deduplicated",
    summary === "tower:118.1 ground:121.9 atis:127.6 tower:118.125 other:122.2",
    summary,
  );
  check(
    "Entries with no type or no frequency are dropped",
    !summary.includes("123") && frequencies.length === 5,
  );
  check(
    "The ground and tower frequencies of the converted data make separate positions",
    hasSeparatePositions({ ...labAirport, frequencies }),
  );
  check(
    "A tower-only airport has one controller doing everything",
    !hasSeparatePositions({ ...labAirport, frequencies: frequencies.filter((f) => f.type === "tower") }),
  );
  check("8.33 kHz channels keep their third decimal", spokenFrequency(118.125) === "118.125");
  check(
    "Frequencies are spoken with one decimal when they can",
    spokenFrequency(118.1) === "118.1" && spokenFrequency(121.9) === "121.9" && spokenFrequency(118) === "118.0",
  );
}

function runFacilityConversion(): void {
  const network = buildTaxiNetwork(labFacilityData, labAirport.runways);
  const byId = (id: number) => network.points.find((p) => p.id === id)!;

  check(
    "The parking spot that a path leads to is a point; the others are dropped",
    network.parking.length === 1 && network.parking[0].name === "Ramp 1" && network.points.length === 11,
    `${network.parking.length} parking, ${network.points.length} points`,
  );
  check(
    "Closed, vehicle, road, painted-line and invalid paths are not segments",
    network.segments.length === 10,
    `${network.segments.length} segments`,
  );

  const parkingPoint = network.parking[0].pointId;
  const toHold = planRoute(network, parkingPoint, 5);

  check(
    "A route from the parking spot ignores the shortcut paths",
    spell(toHold?.legs) === "C+A+B",
    spell(toHold?.legs),
  );
  check(
    "The parking path does not create a phantom segment to the end of taxiway A",
    !network.segments.some(
      (s) => (s.from === 0 && s.to === 6) || (s.from === 6 && s.to === 0),
    ) && Math.abs((toHold?.lengthFeet ?? 0) - 3_300) < 10,
    `${toHold?.lengthFeet}`,
  );
  check(
    "Positions survive the meters-from-reference conversion",
    distanceFeet(byId(5).position, inFrame(0, 150)) < 1 &&
      distanceFeet(byId(0).position, inFrame(2500, 900)) < 1,
    `${distanceFeet(byId(5).position, inFrame(0, 150))}`,
  );
  check(
    "Hold lines are labeled with the runway end they serve",
    byId(5).holdShortRunway === "23" && byId(7).holdShortRunway === "05",
    `${byId(5).holdShortRunway} ${byId(7).holdShortRunway}`,
  );
  check(
    "An intersection hold line is labeled with a runway too",
    byId(8).holdShortRunway !== undefined && byId(9).holdShortRunway !== undefined,
  );
  check(
    "Ordinary taxi points have no hold label",
    byId(0).holdShortRunway === undefined && byId(2).holdShortRunway === undefined,
  );
  check(
    "A runway path becomes a crossing of that runway",
    network.segments.some((s) => s.from === 8 && s.to === 9 && s.crossesRunway === "23"),
  );
  check(
    "Runway names decode like the facility numbers them",
    runwayNameFromFacility(23, 0) === "23" &&
      runwayNameFromFacility(5, 1) === "05L" &&
      runwayNameFromFacility(36, 2) === "36R" &&
      runwayNameFromFacility(38, 0) === "NE",
  );
  check(
    "Parking names combine name, number and suffix",
    parkingName({ name: "Gate", number: 12, suffix: "A", biasXMeters: 0, biasZMeters: 0 }) === "Gate 12A" &&
      parkingName({ name: "Ramp", number: 3, suffix: "", biasXMeters: 0, biasZMeters: 0 }) === "Ramp 3",
  );

  const converted: Airport = { ...labAirport, taxi: network };
  const located = planRouteFrom(network, at(positions.rampSpot), holdShortPointFor(network, runway23)!.id);

  check(
    "The converted network answers a route request like the hand-built one",
    spell(located?.legs) === "C+A+B" && converted.taxi === network,
    spell(located?.legs),
  );
}

interface Step {
  position: RunwayFrameSpec;
  com1?: number;
  pilot?: PilotMessage;
  expect: string[];
  ticks?: number;
}

interface Scenario {
  name: string;
  strictness?: Strictness;
  runway?: string;
  airport?: Airport;
  steps: Step[];
}

const A = positions;

const LINE_UP_LABEL = "issue_clearance:line_up_and_wait";
const taxiToRunway23 = "taxi_instruction:request:runway 23:C+A+B:hold 23";
const requestFromRamp: Step = {
  position: A.rampSpot,
  pilot: msg("request", "23", "taxi"),
  expect: [taxiToRunway23],
};

const judged = (overrides: Partial<TaxiReadbackJudgement> = {}): TaxiReadbackJudgement => ({
  readsBack: true,
  holdShortRepeated: true,
  taxiwaysRepeated: ["C", "A", "B"],
  mentionsOtherTaxiway: false,
  runwayMismatch: false,
  ...overrides,
});

const readback = (
  judgement: TaxiReadbackJudgement,
  expect: string[],
  runway: string | null = "23",
  subject: PilotMessage["subject"] = "taxi",
): Step => ({
  position: A.rampSpot,
  pilot: { ...msg("readback", runway, subject), taxiReadback: judgement },
  expect,
});

const COMPLETE = judged();
const NO_HOLD_SHORT = judged({ holdShortRepeated: false });
const NO_ALPHA = judged({ taxiwaysRepeated: ["C", "B"] });
const WRONG_TAXIWAY = judged({ taxiwaysRepeated: ["C", "B"], mentionsOtherTaxiway: true });
const BARE_ROGER = judged({ holdShortRepeated: false, taxiwaysRepeated: [] });
const REPEAT_ROUTE = "taxi_instruction:readback_error:runway 23:C+A+B:hold 23";

const scenarios: Scenario[] = [
  {
    name: "Request taxi from the ramp, read it back, taxi, arrive, then line up",
    steps: [
      { position: A.rampSpot, pilot: msg("request", "23", "taxi"), expect: [taxiToRunway23] },
      { position: A.rampSpot, pilot: msg("readback", "23", "taxi"), expect: [] },
      { position: A.taxiingOnAlpha, expect: [] },
      { position: A.holdingShort, expect: [] },
      { position: A.holdingShort, pilot: msg("request", "23", "takeoff"), expect: ["issue_clearance:line_up_and_wait"] },
    ],
  },
  {
    name: "Asking for touch and goes from the ramp gets a taxi instruction, not a handoff to tower",
    steps: [
      { position: A.rampSpot, pilot: msg("request", null, "landing"), expect: [taxiToRunway23] },
    ],
  },
  {
    name: "Ready for departure from the ramp gets a taxi instruction, not line up",
    steps: [
      { position: A.rampSpot, pilot: msg("request", null, "takeoff"), expect: [taxiToRunway23] },
    ],
  },
  {
    name: "A taxi readback with the wrong runway is corrected",
    steps: [
      { position: A.rampSpot, pilot: msg("request", "23", "taxi"), expect: [taxiToRunway23] },
      {
        position: A.rampSpot,
        pilot: msg("readback", "05", "taxi"),
        expect: ["taxi_instruction:readback_error:runway 23:C+A+B:hold 23"],
      },
    ],
  },
  {
    name: "A correct taxi readback the classifier filed under 'line up' is not called the wrong clearance",
    steps: [requestFromRamp, readback(COMPLETE, [], "23", "line_up")],
  },
  {
    name: "Nor when the classifier filed it under another runway: the verifier, not the guess, checks the runway",
    steps: [requestFromRamp, readback(COMPLETE, [], "other", "hold_short")],
  },
  {
    name: "Strict: a wrong runway in the readback is corrected with the route",
    strictness: "strict",
    steps: [requestFromRamp, readback(judged({ runwayMismatch: true }), [REPEAT_ROUTE])],
  },
  {
    name: "Normal: a wrong runway in the readback is corrected with the route",
    steps: [requestFromRamp, readback(judged({ runwayMismatch: true }), [REPEAT_ROUTE])],
  },
  {
    name: "Relaxed: a wrong runway in the readback is still corrected",
    strictness: "relaxed",
    steps: [requestFromRamp, readback(judged({ runwayMismatch: true }), [REPEAT_ROUTE])],
  },
  {
    name: "A readback the classifier called a position report is still checked",
    steps: [
      requestFromRamp,
      {
        position: A.rampSpot,
        pilot: { ...msg("position_report", null, "taxi"), taxiReadback: judged({ runwayMismatch: true }) },
        expect: [REPEAT_ROUTE],
      },
    ],
  },
  {
    name: "A position report that is not a readback is left alone",
    steps: [
      requestFromRamp,
      {
        position: A.rampSpot,
        pilot: { ...msg("position_report", null, "taxi"), taxiReadback: judged({ readsBack: false, holdShortRepeated: false, taxiwaysRepeated: [] }) },
        expect: [],
      },
    ],
  },
  {
    name: "Strict: a complete readback is confirmed",
    strictness: "strict",
    steps: [requestFromRamp, readback(COMPLETE, ["acknowledge:readback_correct"])],
  },
  {
    name: "Strict: a readback without hold short is sent back",
    strictness: "strict",
    steps: [requestFromRamp, readback(NO_HOLD_SHORT, ["query:full_readback"])],
  },
  {
    name: "Strict: a skipped taxiway is sent back",
    strictness: "strict",
    steps: [requestFromRamp, readback(NO_ALPHA, ["query:full_readback"])],
  },
  {
    name: "Strict: a wrong taxiway is corrected with the route",
    strictness: "strict",
    steps: [requestFromRamp, readback(WRONG_TAXIWAY, [REPEAT_ROUTE])],
  },
  {
    name: "Normal: a skipped taxiway is accepted",
    steps: [requestFromRamp, readback(NO_ALPHA, [])],
  },
  {
    name: "Normal: a readback without hold short is sent back",
    steps: [requestFromRamp, readback(NO_HOLD_SHORT, ["query:full_readback"])],
  },
  {
    name: "Normal: a bare roger to a taxi instruction is not enough",
    steps: [requestFromRamp, readback(BARE_ROGER, ["query:full_readback"], null, "other")],
  },
  {
    name: "A readback the model keeps rejecting is accepted the third time",
    steps: [
      requestFromRamp,
      readback(NO_HOLD_SHORT, ["query:full_readback"]),
      readback(NO_HOLD_SHORT, ["query:full_readback"]),
      readback(NO_HOLD_SHORT, []),
    ],
  },
  {
    name: "A fresh instruction starts the count again",
    steps: [
      requestFromRamp,
      readback(NO_HOLD_SHORT, ["query:full_readback"]),
      readback(NO_HOLD_SHORT, ["query:full_readback"]),
      { position: A.rampSpot, pilot: msg("question", null, "taxi"), expect: ["taxi_instruction:repeat:runway 23:C+A+B:hold 23"] },
    ],
  },
  {
    name: "Normal: a wrong taxiway is corrected with the route",
    steps: [requestFromRamp, readback(WRONG_TAXIWAY, [REPEAT_ROUTE])],
  },
  {
    name: "Relaxed: a sloppy readback is accepted",
    strictness: "relaxed",
    steps: [requestFromRamp, readback(BARE_ROGER, [], null, "other")],
  },
  {
    name: "Relaxed: even a wrong taxiway is left for the progress check",
    strictness: "relaxed",
    steps: [requestFromRamp, readback(WRONG_TAXIWAY, [])],
  },
  {
    name: "Relaxed: a wrong runway is still corrected",
    strictness: "relaxed",
    steps: [
      requestFromRamp,
      readback(judged({ runwayMismatch: true }), [REPEAT_ROUTE], "05"),
    ],
  },
  {
    name: "Without a judgement the readback is judged on its labels only",
    strictness: "strict",
    steps: [
      requestFromRamp,
      { position: A.rampSpot, pilot: msg("readback", "23", "taxi"), expect: ["acknowledge:readback_correct"] },
    ],
  },
  {
    name: "Relaxed: a call the model judged to be the readback is treated as one",
    strictness: "relaxed",
    steps: [
      requestFromRamp,
      {
        position: A.rampSpot,
        pilot: { ...msg("request", "23", "taxi"), taxiReadback: BARE_ROGER },
        expect: [],
      },
    ],
  },
  {
    name: "Normal: that same call is a readback without hold short, so it is sent back",
    steps: [
      requestFromRamp,
      {
        position: A.rampSpot,
        pilot: { ...msg("request", "23", "taxi"), taxiReadback: BARE_ROGER },
        expect: ["query:full_readback"],
      },
    ],
  },
  {
    name: "A call the model judged not to be a readback stays a request",
    steps: [
      requestFromRamp,
      {
        position: A.rampSpot,
        pilot: { ...msg("request", "23", "taxi"), taxiReadback: judged({ readsBack: false }) },
        expect: ["taxi_instruction:repeat:runway 23:C+A+B:hold 23"],
      },
    ],
  },
  {
    name: "The route is repeated on request",
    steps: [
      { position: A.rampSpot, pilot: msg("request", "23", "taxi"), expect: [taxiToRunway23] },
      { position: A.rampSpot, pilot: msg("question", null, "taxi"), expect: ["taxi_instruction:repeat:runway 23:C+A+B:hold 23"] },
      { position: A.rampSpot, pilot: msg("request", "23", "taxi"), expect: ["taxi_instruction:repeat:runway 23:C+A+B:hold 23"] },
    ],
  },
  {
    name: "A question about the route with no instruction is declined",
    steps: [
      { position: A.rampSpot, pilot: msg("question", null, "taxi"), expect: ["unable:no_information"] },
    ],
  },
  {
    name: "A wrong turn is corrected once, then left alone",
    steps: [
      { position: A.rampSpot, pilot: msg("request", "23", "taxi"), expect: [taxiToRunway23] },
      { position: A.wrongWayOnAlpha, expect: ["taxi_instruction:off_route:runway 23:A+B:hold 23"] },
      { position: A.wrongWayOnAlpha, expect: [] },
    ],
  },
  {
    name: "The active runway decides the route",
    runway: "05",
    steps: [
      { position: A.rampSpot, pilot: msg("request", null, "taxi"), expect: ["taxi_instruction:request:runway 05:C+A+D:hold 05"] },
    ],
  },
  {
    name: "Holding short of the wrong runway is sent to the active one",
    steps: [
      { position: A.holdingShortFarEnd, pilot: msg("request", null, "takeoff"), expect: ["taxi_instruction:request:runway 23:D+A+B:hold 23"] },
    ],
  },
  {
    name: "Entering a runway without clearance is stopped",
    steps: [
      { position: A.crossingRunway, expect: ["instruct:hold_position"] },
      { position: A.crossingRunway, expect: [] },
    ],
  },
  {
    name: "Taxi to parking after vacating the runway",
    steps: [
      { position: A.clearOfRunway, pilot: msg("request", null, "parking"), expect: ["taxi_instruction:request:Ramp 1:C"] },
    ],
  },
  {
    name: "Away from the taxi network the old behavior remains",
    steps: [
      { position: A.offTheNetwork, pilot: msg("request", null, "takeoff"), expect: ["issue_clearance:line_up_and_wait"] },
    ],
  },
  {
    name: "A taxi request in the air is not answered with a route",
    steps: [
      { position: A.upwind, pilot: msg("request", null, "taxi"), expect: ["query:say_again"] },
    ],
  },
  {
    name: "The active runway is crossed only after holding short and being cleared",
    steps: [
      {
        position: A.rampThree,
        pilot: msg("request", null, "taxi"),
        expect: ["taxi_instruction:request:runway 23:F+E:hold 23"],
      },
      { position: A.holdingShortLeftOfRunway, expect: ["taxi_instruction:continue:runway 23:E+A+B:hold 23:cross 23"] },
      { position: A.middleOfTheRunway, expect: [] },
      { position: A.holdingShortRightOfRunway, expect: [] },
      { position: A.holdingShort, expect: [] },
      { position: A.holdingShort, pilot: msg("request", null, "takeoff"), expect: ["issue_clearance:line_up_and_wait"] },
    ],
  },
  {
    name: "Waiting at the hold line does not repeat the crossing clearance",
    steps: [
      {
        position: A.rampThree,
        pilot: msg("request", null, "taxi"),
        expect: ["taxi_instruction:request:runway 23:F+E:hold 23"],
      },
      { position: A.holdingShortLeftOfRunway, expect: ["taxi_instruction:continue:runway 23:E+A+B:hold 23:cross 23"] },
      { position: A.holdingShortLeftOfRunway, expect: [] },
    ],
  },
  {
    name: "Entering the active runway at the crossing without being cleared is stopped",
    steps: [
      {
        position: A.rampThree,
        pilot: msg("request", null, "taxi"),
        expect: ["taxi_instruction:request:runway 23:F+E:hold 23"],
      },
      { position: A.middleOfTheRunway, expect: ["instruct:hold_position"] },
    ],
  },
  {
    name: "Taxi to the hold line ends with a handoff to tower, then line up",
    airport: labAirport,
    steps: [
      requestFromRamp,
      { position: A.taxiingOnAlpha, expect: [] },
      { position: A.holdingShort, expect: ["handoff:tower:118.1"] },
      { position: A.holdingShort, pilot: msg("request", "23", "takeoff"), expect: ["issue_clearance:line_up_and_wait"] },
    ],
  },
  {
    name: "The first call to tower after the handoff, asking nothing, is answered with the hold short",
    airport: labAirport,
    steps: [
      requestFromRamp,
      { position: A.holdingShort, expect: ["handoff:tower:118.1"] },
      { position: A.holdingShort, pilot: msg("other", null, "other"), expect: ["check_in_reply:tower:hold 23"] },
      { position: A.holdingShort, pilot: msg("other", null, "other"), expect: [] },
    ],
  },
  {
    name: "Reading back the handoff is silent, and the first call to the new controller is still answered",
    airport: labAirport,
    steps: [
      requestFromRamp,
      { position: A.holdingShort, expect: ["handoff:tower:118.1"] },
      { position: A.holdingShort, pilot: msg("other", null, "frequency_change"), expect: [] },
      { position: A.holdingShort, pilot: msg("other", null, "other"), expect: ["check_in_reply:tower:hold 23"] },
    ],
  },
  {
    name: "Once tuned to the new controller, a call the model took for the frequency change is a check-in",
    airport: labAirport,
    steps: [
      requestFromRamp,
      { position: A.holdingShort, expect: ["handoff:tower:118.1"] },
      { position: A.holdingShort, com1: 122.8, pilot: msg("other", null, "frequency_change"), expect: [] },
      { position: A.holdingShort, com1: 118.1, pilot: msg("request", null, "frequency_change"), expect: ["check_in_reply:tower:hold 23"] },
    ],
  },
  {
    name: "A frequency-change request that is not a call to the new controller is never a 'say again'",
    airport: labAirport,
    steps: [
      { position: A.holdingShort, pilot: msg("request", null, "frequency_change"), expect: [] },
    ],
  },
  {
    name: "Parking asked for in a call the model typed 'other' is still a request",
    airport: labAirport,
    steps: [
      { position: A.clearOfRunway, pilot: msg("other", null, "parking"), expect: ["taxi_instruction:request:Ramp 1:C"] },
    ],
  },
  {
    name: "A frequency-change call when no handoff is pending is just silent",
    airport: labAirport,
    steps: [
      { position: A.holdingShort, pilot: msg("other", null, "frequency_change"), expect: [] },
    ],
  },
  {
    name: "Reporting holding short to tower at the line is a call for the departure clearance",
    airport: labAirport,
    steps: [
      requestFromRamp,
      { position: A.holdingShort, expect: ["handoff:tower:118.1"] },
      { position: A.holdingShort, pilot: msg("position_report", "23", "hold_short"), expect: [LINE_UP_LABEL] },
    ],
  },
  {
    name: "Reporting holding short the moment the aircraft stops at the line is believed, before the phase commits",
    airport: labAirport,
    steps: [
      requestFromRamp,
      { position: A.holdingShort, expect: ["handoff:tower:118.1"], ticks: 1 },
      { position: A.holdingShort, ticks: 0, pilot: msg("position_report", "23", "hold_short"), expect: [LINE_UP_LABEL] },
    ],
  },
  {
    name: "Holding short claimed to ground while still taxiing is queried (after the readback)",
    airport: labAirport,
    steps: [
      requestFromRamp,
      readback(COMPLETE, []),
      { position: A.taxiingOnAlpha, pilot: msg("readback", "23", "hold_short"), expect: ["query:confirm_position"] },
    ],
  },
  {
    name: "A request right after the handoff is just answered, and clears the check-in",
    airport: labAirport,
    steps: [
      requestFromRamp,
      { position: A.holdingShort, expect: ["handoff:tower:118.1"] },
      { position: A.holdingShort, pilot: msg("request", "23", "takeoff"), expect: [LINE_UP_LABEL] },
      { position: A.holdingShort, pilot: msg("other", null, "other"), expect: [] },
    ],
  },
  {
    name: "After landing the first call to ground is answered",
    airport: labAirport,
    steps: [
      { position: A.final, pilot: msg("position_report", null, "final"), expect: ["issue_clearance:land"] },
      { position: A.smoothFlare, expect: [] },
      { position: A.landingRoll, expect: ["instruct:vacate_runway"] },
      { position: A.clearOfRunway, expect: ["handoff:ground:121.9"] },
      { position: A.clearOfRunway, pilot: msg("other", null, "other"), expect: ["check_in_reply:ground:-"] },
    ],
  },
  {
    name: "Taxi to parking does not hand the pilot to tower",
    airport: labAirport,
    steps: [
      { position: A.clearOfRunway, pilot: msg("request", null, "parking"), expect: ["taxi_instruction:request:Ramp 1:C"] },
    ],
  },
  {
    name: "Tower sends a pilot who needs to taxi to ground, who then gets the route",
    airport: labAirport,
    steps: [
      { position: A.holdingShortFarEnd, pilot: msg("request", null, "takeoff"), expect: ["handoff:ground:121.9"] },
      { position: A.holdingShortFarEnd, pilot: msg("request", null, "takeoff"), expect: ["taxi_instruction:request:runway 23:D+A+B:hold 23"] },
    ],
  },
  {
    name: "A taxi request made to tower is sent to ground",
    airport: labAirport,
    steps: [
      { position: A.holdingShort, pilot: msg("request", null, "taxi"), expect: ["handoff:ground:121.9"] },
    ],
  },
  {
    name: "Calling ground from the hold line is sent to tower",
    airport: labAirport,
    steps: [
      { position: A.rampSpot, expect: [] },
      { position: A.holdingShort, pilot: msg("request", "23", "hold_short"), expect: ["handoff:tower:118.1"] },
      { position: A.holdingShort, pilot: msg("request", "23", "hold_short"), expect: ["issue_clearance:line_up_and_wait"] },
    ],
  },
  {
    name: "Tuning tower is enough: no redirect when the radio says so",
    airport: labAirport,
    steps: [
      { position: A.rampSpot, expect: [] },
      { position: A.holdingShort, com1: 118.1, pilot: msg("request", "23", "hold_short"), expect: ["issue_clearance:line_up_and_wait"] },
    ],
  },
  {
    name: "Any of several tower frequencies counts as tower",
    airport: {
      ...labAirport,
      frequencies: [...(labAirport.frequencies ?? []), { type: "tower", frequencyMhz: 125.5 }],
    },
    steps: [
      { position: A.rampSpot, expect: [] },
      { position: A.holdingShort, com1: 125.5, pilot: msg("request", "23", "hold_short"), expect: ["issue_clearance:line_up_and_wait"] },
    ],
  },
  {
    name: "A frequency that belongs to nobody here changes nothing",
    airport: labAirport,
    steps: [
      { position: A.rampSpot, expect: [] },
      { position: A.holdingShort, com1: 122.8, pilot: msg("request", "23", "hold_short"), expect: ["handoff:tower:118.1"] },
    ],
  },
  {
    name: "An emergency is never redirected",
    airport: labAirport,
    steps: [
      { position: A.rampSpot, pilot: msg("emergency", null, "other"), expect: ["emergency_response:nature+intention"] },
    ],
  },
  {
    name: "After landing, the pilot is handed to ground once clear of the runway",
    airport: labAirport,
    steps: [
      { position: A.final, pilot: msg("position_report", null, "final"), expect: ["issue_clearance:land"] },
      { position: A.smoothFlare, expect: [] },
      { position: A.landingRoll, expect: ["instruct:vacate_runway"] },
      { position: A.clearOfRunway, expect: ["handoff:ground:121.9"] },
      { position: A.clearOfRunway, pilot: msg("request", null, "parking"), expect: ["taxi_instruction:request:Ramp 1:C"] },
    ],
  },
  {
    name: "Without a ground frequency the tower covers the ground and nobody is handed off",
    airport: { ...labAirport, frequencies: labAirport.frequencies?.filter((f) => f.type !== "ground") },
    steps: [
      requestFromRamp,
      { position: A.holdingShort, expect: [] },
      { position: A.holdingShort, pilot: msg("request", "23", "takeoff"), expect: ["issue_clearance:line_up_and_wait"] },
    ],
  },
  {
    name: "A crossing of another runway is cleared as part of the route",
    airport: crossRunwayAirport,
    steps: [
      {
        position: { ...A.rampSpot, alongFeet: 2800, crossFeet: 600 },
        pilot: msg("request", null, "parking"),
        expect: ["taxi_instruction:request:Ramp 2:G+x13+G"],
      },
    ],
  },
];

function runScenarios(): void {
  for (const scenario of scenarios) {
    const airport = scenario.airport ?? labAirportSingleController;
    let engine = createEngineState(scenario.runway ?? "23");
    let situation: Situation | undefined;
    let nowMs = 0;
    const stepFailures: string[] = [];

    const tick = (
      position: RunwayFrameSpec,
      pilot?: PilotMessage,
      com1?: number,
    ): string[] => {
      nowMs += TICK_MS;
      const aircraft = { ...at(position), com1FrequencyMhz: com1 };
      const derived = deriveSituation(
        { aircraft, airport, runway: engine.runway, observedAtMs: nowMs },
        situation,
      );
      situation = derived.situation;

      const decision = decide(
        {
          aircraft,
          airport,
          situation,
          style: { strictness: scenario.strictness ?? "normal" },
          events: derived.events,
          pilot: pilot ? { status: "heard", message: pilot } : { status: "none" },
        },
        engine,
      );
      engine = decision.state;

      return decision.intents.map(label);
    };

    scenario.steps.forEach((step, index) => {
      const actual: string[] = [];

      for (let i = 0; i < (step.ticks ?? SETTLE_TICKS); i++) {
        actual.push(...tick(step.position, undefined, step.com1));
      }

      if (step.pilot) {
        actual.push(...tick(step.position, step.pilot, step.com1));
      }

      if (actual.join(",") !== step.expect.join(",")) {
        stepFailures.push(
          `step ${index + 1} [${situation?.phase ?? "?"}]: expected [${step.expect.join(", ")}], got [${actual.join(", ")}]`,
        );
      }
    });

    check(scenario.name, stepFailures.length === 0, stepFailures.join("\n  "));
  }
}

runRouting();
runRunways();
runFacilityConversion();
runFrequencyConversion();
runScenarios();

check(
  "The hold-short phase exists in the model",
  FlightPhase.HoldingShort === "holding_short",
);

console.log(failures.length === 0 ? "\nAll checks passed." : `\n${failures.length} check(s) failed.`);
process.exitCode = failures.length === 0 ? 0 : 1;
