import { AircraftState } from "../../domain/AircraftState";
import { AirportTracker, facilityFor, likelyActiveRunway } from "../../app/airportTracker";
import { FlightSession } from "../../app/flightSession";
import { PilotMessage } from "../../domain/PilotMessage";
import { decide } from "../../engine/decide";
import { PipelineInput, PipelineState, PipelineTurn, runPipelineTurn } from "../../pipeline/atcPipeline";
import { deriveSituation } from "../../situation/deriveSituation";
import { cruiseStage, joinFinalPoint, straightInStage } from "../../sim/journey";
import { specFromTelemetry, telemetryAt } from "../../sim/runwayFrame";
import { SimulatedSimulator } from "../../sim/simulatedSimulator";
import { departureStage, stageIndexOf, standardFlight } from "../../sim/standardFlight";
import { createPilotRecord } from "../../memory/recordKeeping";
import { distanceNauticalMiles, bearingDegrees } from "../../utils/geo";
import { labAirport, labAirportSource, labHarbor, labTower } from "../airports";
import { label, msg } from "../engine/helpers";

const failures: string[] = [];

const check = (name: string, ok: boolean, detail = ""): void => {
  console.log(`${ok ? "PASS" : "FAIL"} ${name}`);

  if (!ok) {
    failures.push(name);
    if (detail) console.log(`  ${detail}`);
  }
};

const labRunway = labAirport.runways[0];
const harborRunway22 = labHarbor.runways[0];

const aircraftAt = (position: { latitude: number; longitude: number }, extra: Partial<AircraftState> = {}): AircraftState => ({
  ...position,
  altitudeFeet: 3000,
  trueHeading: 226,
  groundSpeed: 130,
  pitch: 0,
  bank: 0,
  verticalSpeedFeetPerMinute: 0,
  isOnGround: false,
  ...extra,
});

// --- the two airports ---

{
  const distance = distanceNauticalMiles(labAirport.position, labHarbor.position);
  const bearing = bearingDegrees(labAirport.position, labHarbor.position);

  check("Harbor Field is about 55 nm from the Lab Field", Math.abs(distance - 55) < 3, `${distance.toFixed(1)} nm`);
  check(
    "It lies ahead of a departure from runway 23, so no turn around is needed",
    Math.abs(bearing - labRunway.trueHeading) < 10,
    `bearing ${bearing.toFixed(0)}, runway ${labRunway.trueHeading}`,
  );
}

// --- which runway the arriving aircraft is given ---

{
  const fromNortheast = aircraftAt({ latitude: -34.95, longitude: -59.25 });
  const fromSouthwest = aircraftAt({ latitude: -35.25, longitude: -59.6 }, { trueHeading: 40 });

  check("An aircraft coming from the northeast is given the runway it points along", likelyActiveRunway(labHarbor, fromNortheast).designator === "22");
  check("One coming from the southwest is given the other runway", likelyActiveRunway(labHarbor, fromSouthwest).designator === "04");
}

// --- the simulated aircraft changes frame without moving ---

{
  const simulator = new SimulatedSimulator(labRunway, labAirport.elevationFeet, departureStage.endsAt);
  const before = simulator.state;
  const spec = specFromTelemetry(labRunway, labAirport.elevationFeet, before);
  const again = telemetryAt(labRunway, labAirport.elevationFeet, spec);

  check(
    "A position goes to a frame's coordinates and back unchanged",
    Math.abs(again.latitude - before.latitude) < 1e-9 && Math.abs(again.longitude - before.longitude) < 1e-9 && Math.abs(again.trueHeading - before.trueHeading) < 1e-6,
  );

  simulator.rebase(harborRunway22, labHarbor.elevationFeet);

  const after = simulator.state;

  check(
    "Rebasing to another runway's frame leaves the aircraft where it is",
    distanceNauticalMiles(before, after) < 0.01 && Math.abs(after.altitudeFeet - before.altitudeFeet) < 1 && Math.abs(after.trueHeading - before.trueHeading) < 0.01,
    `${distanceNauticalMiles(before, after)} nm`,
  );
}

// --- the stages between the airports ---

{
  const cruise = cruiseStage(labRunway, departureStage.endsAt, harborRunway22);
  const end = telemetryAt(labRunway, labAirport.elevationFeet, cruise.endsAt);
  const joinPoint = joinFinalPoint(harborRunway22);

  check("The cruise ends where the destination's final begins", distanceNauticalMiles(end, joinPoint) < 0.05, `${distanceNauticalMiles(end, joinPoint)} nm`);

  const simulator = new SimulatedSimulator(labRunway, labAirport.elevationFeet, cruise.endsAt);

  simulator.rebase(harborRunway22, labHarbor.elevationFeet);

  const straightIn = straightInStage(simulator.spec);
  const landingStart = standardFlight[stageIndexOf("land")].path[0];

  check(
    "At the join point the aircraft is on the destination's centerline, a long way out",
    Math.abs(simulator.spec.crossFeet) < 400 && simulator.spec.alongFeet < -80000,
    JSON.stringify(simulator.spec),
  );
  check("The straight-in ends where the final stage ends, so the landing follows", JSON.stringify(straightIn.endsAt) === JSON.stringify(standardFlight[stageIndexOf("final")].endsAt) && landingStart !== undefined);
}

// --- the flight: from the departure to the touch-down at the other airport ---

type Script = Record<string, PilotMessage>;

// The real situation derivation and engine, with scripted pilot messages in
// place of the model: what this lab tests is the hand-over between airports.
const facilitiesUsed = new Set<string>();

const scriptedTurn = (script: Script): typeof runPipelineTurn =>
  (async (input: PipelineInput, previous: PipelineState): Promise<PipelineTurn> => {
    facilitiesUsed.add(`${input.airport.icao}/${input.facility.id}`);
    const { situation, events } = deriveSituation(
      { aircraft: input.aircraft, airport: input.airport, runway: previous.engine.runway, observedAtMs: input.observedAtMs },
      previous.situation,
    );
    const heard = input.pilotTransmission ? script[input.pilotTransmission] : undefined;
    const decision = decide(
      {
        aircraft: input.aircraft,
        airport: input.airport,
        situation,
        style: { strictness: "normal" },
        events,
        pilot: heard ? { status: "heard", message: heard } : { status: "none" },
      },
      previous.engine,
    );

    return {
      transmission: decision.intents.length > 0 ? decision.intents.map(label).join(" + ") : undefined,
      state: { ...previous, engine: decision.state, situation },
      trace: {
        situation,
        events,
        message: heard,
        intents: decision.intents,
        timings: { classifyMs: 0, intakeMs: 0, extractMs: 0, verifyMs: 0, renderMs: 0 },
      },
    };
  }) as typeof runPipelineTurn;

interface Heard {
  at: number;
  airport: string;
  text: string;
}

async function flyJourney(callsInbound: boolean): Promise<{
  heard: Heard[];
  switches: { at: number; icao: string; runway: string; clean: boolean; distanceNm: number }[];
  phases: string[];
  session: FlightSession;
}> {
  const simulator = new SimulatedSimulator(labRunway, labAirport.elevationFeet, departureStage.path[0].to);
  const heard: Heard[] = [];
  const switches: { at: number; icao: string; runway: string; clean: boolean; distanceNm: number }[] = [];
  const phases: string[] = [];
  let simMs = 0;

  const session = new FlightSession({
    simulator,
    airport: labAirport,
    facility: labTower,
    record: createPilotRecord("p", "P"),
    clock: () => simMs,
    epochBaseMs: 0,
    runTurn: scriptedTurn({
      "Harbor Tower, inbound for landing": msg("request", null, "landing"),
      "On final": msg("position_report", "22", "final"),
    }),
    onTransmission: (text) => heard.push({ at: simMs / 1000, airport: session.currentAirport.icao, text }),
    onError: (error) => failures.push(`error: ${(error as Error).message}`),
  });

  const tracker = new AirportTracker(labAirportSource);

  // What the live app does between turns: hand the session to the airport the
  // aircraft has come to.
  const follow = async (): Promise<void> => {
    const next = await tracker.next(simulator.state, session.currentAirport);

    if (!next) {
      return;
    }

    const runway = likelyActiveRunway(next, simulator.state).designator;

    await session.relocate({ airport: next, facility: facilityFor(next), runway });

    const { engine, situation } = session.state;

    switches.push({
      at: simMs / 1000,
      icao: next.icao,
      runway,
      clean: engine.clearances.length === 0 && engine.intake === undefined && !engine.contacted && situation === undefined,
      distanceNm: distanceNauticalMiles(simulator.state, next.position),
    });
  };

  const step = async (): Promise<void> => {
    simulator.advance(1);
    simMs += 1000;
    session.tick();
    await session.idle();
    await follow();

    const phase = session.state.situation?.phase;

    if (phase && phases[phases.length - 1] !== `${session.currentAirport.icao}:${phase}`) {
      phases.push(`${session.currentAirport.icao}:${phase}`);
    }
  };

  session.start();
  simulator.jumpTo(departureStage.path[0].to);
  await session.idle();

  let inboundCalled = false;
  let finalCalled = false;

  const fly = async (until: () => boolean): Promise<void> => {
    for (let guard = 0; guard < 4000 && !until(); guard++) {
      await step();

      if (callsInbound && !inboundCalled && session.currentAirport.icao === "SZHF" && distanceNauticalMiles(simulator.state, labHarbor.position) < 10) {
        inboundCalled = true;
        await session.say("Harbor Tower, inbound for landing");
      }

      if (callsInbound && !finalCalled && session.state.situation?.phase === "final" && session.currentAirport.icao === "SZHF") {
        finalCalled = true;
        await session.say("On final");
      }
    }
  };

  simulator.enqueue(departureStage.path);
  await fly(() => !simulator.busy);

  const cruise = cruiseStage(labRunway, departureStage.endsAt, harborRunway22);

  simulator.enqueue(cruise.path);
  await fly(() => !simulator.busy);

  const runway = labHarbor.runways.find((r) => r.designator === session.state.engine.runway) ?? harborRunway22;

  simulator.rebase(runway, labHarbor.elevationFeet);
  simulator.enqueue(straightInStage(simulator.spec).path);
  await fly(() => !simulator.busy);

  simulator.enqueue(standardFlight[stageIndexOf("land")].path);
  await fly(() => !simulator.busy);
  await fly(() => heard.some((h) => h.text.startsWith("handoff:ground")) || !callsInbound);

  return { heard, switches, phases, session };
}

async function main(): Promise<void> {
  const silent = await flyJourney(false);

  check(
    "The aircraft is handed to Harbor Field's controller once, on the way, with a clean slate and the runway it points along",
    silent.switches.length === 1 && silent.switches[0].icao === "SZHF" && silent.switches[0].runway === "22" && silent.switches[0].clean,
    JSON.stringify(silent.switches),
  );
  check(
    "... once it is nearer to Harbor Field than to the Lab Field, about the middle of the way",
    silent.switches[0] !== undefined && silent.switches[0].distanceNm < 29 && silent.switches[0].distanceNm > 24,
    String(silent.switches[0]?.distanceNm),
  );
  check(
    "Nothing was said while flying away from the Lab Field and on course",
    silent.heard.filter((h) => h.airport === "ZZZZ").length === 0,
    JSON.stringify(silent.heard.filter((h) => h.airport === "ZZZZ")),
  );

  const intentions = silent.heard.filter((h) => h.text === "query:say_intentions");

  check(
    "A pilot who never calls Harbor Field is asked for intentions, once, soon after entering its airspace",
    intentions.length === 1 && intentions[0].airport === "SZHF",
    JSON.stringify(silent.heard),
  );

  const talking = await flyJourney(true);
  const spoken = talking.heard.map((h) => h.text);

  check(
    "A pilot who calls in lined up is told to report final, cleared to land on final, told to vacate, and handed to ground",
    spoken.join(" | ") === "instruct:report | issue_clearance:land | instruct:vacate_runway | handoff:ground:121.7",
    spoken.join(" | "),
  );
  check(
    "The approach is flown through inbound and final to the landing roll at Harbor Field",
    talking.phases.filter((p) => p.startsWith("SZHF")).slice(0, 3).join() === "SZHF:inbound,SZHF:final,SZHF:landing_roll",
    talking.phases.join(" > "),
  );
  check("The pilot's record came across the hand-over", talking.session.state.record.pilotId === "p");
  check(
    "Each airport's turns were run with its own facility",
    [...facilitiesUsed].sort().join() === "SZHF/SZHF-TWR,ZZZZ/ZZZZ-TWR",
    [...facilitiesUsed].join(),
  );
}

main().then(() => {
  console.log(failures.length === 0 ? "\nAll checks passed." : `\n${failures.length} check(s) failed.`);
  process.exitCode = failures.length === 0 ? 0 : 1;
});
