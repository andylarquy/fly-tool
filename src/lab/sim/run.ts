import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { FlightSession, FlightSessionOptions } from "../../app/flightSession";
import { buildReplayScript, diffSequences, LogEvent, readLog, SessionLog, summarizeEngine } from "../../app/sessionLog";
import { createEngineState } from "../../engine/engineState";
import { FlightEvent } from "../../domain/FlightEvent";
import { PilotRecord } from "../../domain/PilotRecord";
import { createPilotRecord } from "../../memory/recordKeeping";
import { PipelineInput, PipelineState, PipelineTurn, runPipelineTurn } from "../../pipeline/atcPipeline";
import { Situation } from "../../domain/Situation";
import { deriveSituation } from "../../situation/deriveSituation";
import { stageIndexOf, standardFlight, startOfFlight, touchAndGoStage } from "../../sim/standardFlight";
import { SimulatedSimulator } from "../../sim/simulatedSimulator";
import { labAirport, labTower } from "../airports";

const runway = labAirport.runways[0];
const failures: string[] = [];

const check = (name: string, ok: boolean, detail = ""): void => {
  console.log(`${ok ? "PASS" : "FAIL"} ${name}`);

  if (!ok) {
    failures.push(name);
    if (detail) console.log(`  ${detail}`);
  }
};

interface Observation {
  stage: string;
  atSeconds: number;
  phase: string;
}

function flyWholeFlight(): { observations: Observation[]; events: { at: number; event: FlightEvent }[] } {
  const simulator = new SimulatedSimulator(runway, labAirport.elevationFeet, startOfFlight);
  const observations: Observation[] = [];
  const events: { at: number; event: FlightEvent }[] = [];
  let previous: Situation | undefined;
  let now = 0;

  for (const stage of standardFlight) {
    simulator.enqueue(stage.path);

    while (simulator.busy) {
      now += 1;
      simulator.advance(1);

      const derived = deriveSituation(
        { aircraft: simulator.state, airport: labAirport, runway: runway.designator, observedAtMs: now * 1000 },
        previous,
      );

      if (derived.situation.phase !== previous?.phase) {
        observations.push({ stage: stage.name, atSeconds: now, phase: derived.situation.phase });
      }

      derived.events
        .filter((event) => event.type !== "phase_changed")
        .forEach((event) => events.push({ at: now, event }));
      previous = derived.situation;
    }
  }

  return { observations, events };
}

const { observations, events } = flyWholeFlight();

console.log("Timeline (sim seconds):");
observations.forEach((o) => console.log(`  ${String(o.atSeconds).padStart(5)} s  [${o.stage}] ${o.phase}`));
events.forEach((e) => console.log(`  ${String(e.at).padStart(5)} s  event ${JSON.stringify(e.event)}`));
console.log("");

const sequence = observations.map((o) => o.phase);
const expected = [
  "stationary", "taxiing", "holding_short", "taxiing", "lined_up", "takeoff_roll", "upwind", "crosswind",
  "downwind", "base", "final", "landing_roll", "taxiing", "stationary", "taxiing", "stationary",
];

check("The phases follow the flight in order, with nothing missing or flickering", sequence.join() === expected.join(), `got: ${sequence.join(" > ")}`);
check("Lift-off is detected once", events.filter((e) => e.event.type === "lifted_off").length === 1);

const touchdowns = events.filter((e) => e.event.type === "touchdown");
check("Touchdown is detected once, on the runway", touchdowns.length === 1 && touchdowns[0].event.type === "touchdown" && touchdowns[0].event.runway === "23");
check(
  "The touchdown rate is the flare's, a gentle one",
  touchdowns[0]?.event.type === "touchdown" && touchdowns[0].event.verticalSpeedFeetPerMinute > -300,
  JSON.stringify(touchdowns[0]?.event),
);
check("No go-around is reported on a normal landing", events.every((e) => e.event.type !== "go_around"));
check("The aircraft ends where it started", (() => {
  const end = standardFlight[standardFlight.length - 1].endsAt;
  return end.alongFeet === startOfFlight.alongFeet && end.crossFeet === startOfFlight.crossFeet;
})());


// --- a circuit with a touch and go in place of the landing ---

{
  const simulator = new SimulatedSimulator(runway, labAirport.elevationFeet, startOfFlight);
  const flown = [...standardFlight.slice(0, stageIndexOf("land")), touchAndGoStage, ...standardFlight.slice(stageIndexOf("crosswind"), stageIndexOf("land"))];
  const phases: string[] = [];
  const kinds: string[] = [];
  let previous: Situation | undefined;
  let now = 0;

  for (const stage of flown) {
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

  const afterTouchdown = phases.slice(phases.indexOf("landing_roll"));

  check(
    "A touch and go rolls out and is up again in the pattern: landing roll, then upwind, with the circuit going on",
    afterTouchdown.slice(0, 3).join() === "landing_roll,upwind,crosswind",
    `got: ${phases.join(" > ")}`,
  );
  check(
    "It touches down once and lifts off twice, and never stops",
    kinds.filter((k) => k === "touchdown").length === 1 && kinds.filter((k) => k === "lifted_off").length === 2,
    kinds.join(", "),
  );
  check(
    "The touch and go ends where the take-off stage ends, so the circuit carries on from it",
    JSON.stringify(touchAndGoStage.endsAt) === JSON.stringify(standardFlight[stageIndexOf("take off")].endsAt),
  );
}

// --- the live loop, with the pipeline replaced by a fake that takes time ---

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

const fakeTurn = (log: string[], delayMs = 20, failOn?: string): typeof runPipelineTurn =>
  (async (input: PipelineInput, previous: PipelineState): Promise<PipelineTurn> => {
    log.push(`start ${input.pilotTransmission ?? "tick"} @${input.aircraft.altitudeFeet}`);
    await sleep(delayMs);

    if (input.pilotTransmission === failOn) {
      throw new Error("boom");
    }

    log.push(`end ${input.pilotTransmission ?? "tick"}`);

    return {
      transmission: input.pilotTransmission ? `ack ${input.pilotTransmission}` : undefined,
      state: { ...previous, lastAtcTransmission: input.pilotTransmission ?? previous.lastAtcTransmission },
      trace: {} as PipelineTurn["trace"],
    };
  }) as typeof runPipelineTurn;

const newSession = (runTurn: typeof runPipelineTurn, extra: Partial<FlightSessionOptions> = {}) => {
  const simulator = new SimulatedSimulator(runway, labAirport.elevationFeet, startOfFlight);
  const heard: string[] = [];
  const errors: string[] = [];
  const saved: PilotRecord[] = [];
  let clockMs = 0;
  const session = new FlightSession({
    simulator,
    airport: labAirport,
    facility: labTower,
    record: createPilotRecord("p", "P"),
    clock: () => (clockMs += 1000),
    epochBaseMs: 0,
    runTurn,
    store: { load: async () => undefined, save: async (record) => void saved.push(record) },
    onTransmission: (text) => heard.push(text),
    onError: (error) => errors.push(String((error as Error).message)),
    ...extra,
  });

  return { simulator, session, heard, errors, saved };
};

async function runSessionChecks(): Promise<void> {
  {
    const log: string[] = [];
    const { session, simulator } = newSession(fakeTurn(log));

    session.tick();
    check("Nothing happens before the first telemetry", log.length === 0);

    session.start();
    simulator.advance(1);
    session.tick();
    session.tick();
    session.tick();
    await sleep(60);
    check("Ticks that find a turn in flight are dropped", log.filter((l) => l.startsWith("start tick")).length === 1, log.join(" | "));
  }

  {
    const log: string[] = [];
    const { session, simulator, heard } = newSession(fakeTurn(log, 30));

    session.start();
    simulator.advance(1);
    const first = session.say("one");
    const second = session.say("two");
    session.tick();
    const third = session.say("three");
    await Promise.all([first, second, third]);

    check("Pilot lines are answered one at a time, in the order spoken", heard.join() === "ack one,ack two,ack three", heard.join());
    check(
      "Turns never overlap",
      log.every((entry, i) => !entry.startsWith("start") || i === 0 || log[i - 1].startsWith("end")),
      log.join(" | "),
    );
    check("A tick behind queued pilot lines is dropped", log.filter((l) => l.includes("tick")).length === 0, log.join(" | "));
  }

  {
    const log: string[] = [];
    const { session, simulator } = newSession(fakeTurn(log, 20));

    session.start();
    simulator.advance(1);
    const slow = session.say("first");
    simulator.jumpTo({ ...startOfFlight, aglFeet: 500, onGround: false });
    await slow;
    const second = session.say("second");
    await second;
    check("Each turn uses the telemetry from when it runs, not when it was queued", log.some((l) => l === "start second @513") && log.some((l) => l.startsWith("start first")), log.join(" | "));
  }

  {
    const log: string[] = [];
    const { session, simulator, heard, errors } = newSession(fakeTurn(log, 5, "bad"));

    session.start();
    simulator.advance(1);
    const failed = await session.say("bad");
    const next = await session.say("good");

    check("A failing turn is reported and returns nothing", failed === undefined && errors.join() === "boom", errors.join());
    check("The loop carries on after a failure", next?.transmission === "ack good" && heard.join() === "ack good");
  }

  {
    const { session, errors } = newSession(fakeTurn([]));
    const result = await session.say("hello");
    check("Speaking before any telemetry is refused politely", result === undefined && errors.length === 1);
  }

  {
    const log: string[] = [];
    const known = {
      ...createPilotRecord("p", "P"),
      relationships: { [labTower.id]: { facilityId: labTower.id, visits: 5 } },
    } as unknown as PilotRecord;
    const { session, simulator, saved } = newSession(fakeTurn(log, 40), { record: known });

    session.start();
    simulator.advance(1);
    void session.say("hello");
    const forgotten = session.forgetPilot();
    check("Forgetting the pilot waits for the turn in flight", !log.includes("end hello"));
    await forgotten;
    check(
      "Forgetting the pilot leaves a blank record, saved, with the same identity",
      log.includes("end hello") &&
        Object.keys(session.state.record.relationships).length === 0 &&
        session.state.record.pilotId === "p" &&
        session.state.visitStarted === false &&
        session.state.history === undefined &&
        saved.length === 1 &&
        Object.keys(saved[0].relationships).length === 0,
    );
  }

  {
    const log: string[] = [];
    const { session, simulator, saved } = newSession(fakeTurn(log, 40));

    session.start();
    simulator.advance(1);
    void session.say("last");
    await session.stop();
    check("Stopping waits for the turn in flight, then saves the record once", log.includes("end last") && saved.length === 1);
    session.tick();
    await sleep(20);
    check("A stopped session starts nothing new", log.filter((l) => l.startsWith("start")).length === 1);
  }
  {
    const seen: string[] = [];
    const records: PilotRecord[] = [];
    const visitStarted: boolean[] = [];
    const turn = (async (input: PipelineInput, previous: PipelineState): Promise<PipelineTurn> => {
      seen.push(`${input.airport.icao}/${input.facility.id}/${input.callsign}/${previous.engine.runway}`);
      records.push(previous.record);
      visitStarted.push(previous.visitStarted);
      await sleep(20);

      return { transmission: "x", state: { ...previous, visitStarted: true }, trace: {} as PipelineTurn["trace"] };
    }) as typeof runPipelineTurn;
    const { session, simulator, saved } = newSession(turn, { callsign: "OLD1" });
    const elsewhere = { ...labAirport, icao: "ELSE", runways: [{ ...labAirport.runways[0], designator: "09" }] };

    session.start();
    simulator.advance(1);
    await session.say("one");
    const moved = session.relocate({
      airport: elsewhere,
      facility: { ...labTower, id: "ELSE-TWR", airportIcao: "ELSE" },
      runway: "09",
      callsign: "NEW2",
    });
    session.tick();
    await moved;
    await session.say("two");

    check("A session moved to another airport uses it from the next turn on", seen[1] === "ELSE/ELSE-TWR/NEW2/09", seen.join(" | "));
    check("The first turn used the original airport", seen[0] === `${labAirport.icao}/${labTower.id}/OLD1/${labAirport.runways[0].designator}`, seen[0]);
    check("Moving keeps the pilot record, starts the visit over and saves", records[1] === records[0] && !visitStarted[1] && saved.length === 1, `${saved.length} saves`);
    check("A tick during the move is dropped", seen.length === 2, seen.join(" | "));
  }

}

// --- the session log, and the script that repeats a logged session ---

{
  const input = (t: number, tEnd: number, text: string): LogEvent => ({ kind: "input", t, tEnd, text });

  check(
    "A replay script waits for the time between lines, counts what a command took, and leaves notes out",
    buildReplayScript([
      { kind: "start", t: 0 },
      input(5000, 5000, "hello"),
      input(10000, 70000, "/go"),
      input(71000, 71000, "/note that felt wrong"),
      input(80000, 80000, "bye"),
      input(80400, 80400, "again"),
      input(90000, 90000, "/quit"),
    ]).join(" | ") === "/advance 5 | hello | /advance 5 | /go | /advance 10 | bye | again",
  );
  check("A session with no input has an empty script", buildReplayScript([{ kind: "start", t: 0 }, { kind: "turn", t: 3000 }]).length === 0);

  const diff = diffSequences(["a", "b", "c", "d"], ["a", "x", "c", "d", "e"]);

  check(
    "Two lists of transmissions are compared in order, showing what changed and what was added or lost",
    diff.map((entry) => `${entry.same ? "=" : "!"}${entry.original ?? ""}>${entry.replay ?? ""}`).join(" ") ===
      "=a>a !b> !>x =c>c =d>d !>e",
    JSON.stringify(diff),
  );
  check("Identical lists are all the same", diffSequences(["a", "b"], ["a", "b"]).every((entry) => entry.same));

  const directory = mkdtempSync(join(tmpdir(), "session-log-"));
  const file = join(directory, "nested", "log.jsonl");
  const log = new SessionLog(file);

  log.write("start", 0, { flags: ["--intake"] });
  log.write("turn", 1500, { atc: "Roger." });

  const events = readLog(file);

  check(
    "The log keeps one event per line, in order, creating its folder",
    events.length === 2 && events[0].kind === "start" && events[1].t === 1500 && events[1].atc === "Roger.",
    JSON.stringify(events),
  );
  check("A log with no file writes nothing and does not fail", (() => {
    new SessionLog().write("turn", 0);
    return true;
  })());

  const engine = createEngineState("23", { askFlightIntake: true });
  const summary = summarizeEngine({
    ...engine,
    clearances: [
      { kind: "takeoff", runway: "23", issuedAtMs: 0, status: "completed" },
      { kind: "land", runway: "23", issuedAtMs: 0, status: "issued" },
    ],
    expectedReport: "final",
  });

  check(
    "The engine summary lists only the clearances still in force",
    JSON.stringify(summary.clearances) === '["land:issued"]' && summary.expectedReport === "final" && summary.runway === "23",
    JSON.stringify(summary),
  );

  rmSync(directory, { recursive: true, force: true });
}

runSessionChecks().then(() => {
  console.log(failures.length === 0 ? "\nAll checks passed." : `\n${failures.length} check(s) failed.`);
  process.exitCode = failures.length === 0 ? 0 : 1;
});
