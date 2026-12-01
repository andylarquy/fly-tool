import * as readline from "node:readline";
import { FlightSession } from "../../app/flightSession";
import { MODEL } from "../../ai/modelConfig";
import { newLogPath, SessionLog, summarizeEngine } from "../../app/sessionLog";
import { AirportDirectory } from "../../directory/airportDirectory";
import { directoryFilesExist, loadOurAirports } from "../../directory/ourAirports";
import { editDistance } from "../../directory/textMatch";
import { DEFAULT_FLIGHT_PLAN } from "../../domain/defaultFlightPlan";
import { DEFAULT_PILOT_PROFILE } from "../../domain/defaultPilot";
import { JsonPilotRecordStore } from "../../memory/jsonPilotRecordStore";
import { createPilotRecord } from "../../memory/recordKeeping";
import { PipelineTurn } from "../../pipeline/atcPipeline";
import { cruiseStage, straightInStage } from "../../sim/journey";
import { departureStage, stageIndexOf, standardFlight, startOfFlight, touchAndGoStage } from "../../sim/standardFlight";
import { SimulatedSimulator } from "../../sim/simulatedSimulator";
import { AirportTracker, facilityFor, likelyActiveRunway } from "../../app/airportTracker";
import { labAirport, labAirportSource, labHarbor, labTower } from "../airports";
import { labDirectory } from "../directoryFixture";

const TICK_REAL_MS = 1000;

const flag = (name: string): boolean => process.argv.includes(name);
const stringAfter = (name: string): string | undefined => {
  const index = process.argv.indexOf(name);

  return index === -1 ? undefined : process.argv[index + 1];
};
const numberAfter = (name: string, fallback: number): number => {
  const index = process.argv.indexOf(name);
  const value = index === -1 ? NaN : Number(process.argv[index + 1]);

  return Number.isFinite(value) && value > 0 ? value : fallback;
};

const HELP = `
Radio: just type what you would say, e.g.  Ground, LV-INQ, request taxi for departure.
Commands (start with /):
  /next            start the next stage of the standard flight (real time, about
                   the duration it says: the aircraft is not there until it arrives)
  /go              run the stage under way to its end, or, if none is, the next
                   stage, every second through the pipeline
  /depart          after take-off, climb straight out and leave the pattern
                   (instead of the circuit), run to the end like /go
  /cruise          after /depart, fly on course toward Harbor Field (a second
                   airport about 55 nm southwest, in the lab airports); the
                   controller there takes over when you are near
  /arrive          when the cruise has ended, fly the approach straight in to
                   Harbor Field's runway, then /next lands and /go runs on
  /stages          list the stages and where you are
  /jump <stage>    put the aircraft at the start of a stage (name or number)
  /advance <s>     fast-forward s simulated seconds, one tick per second
  /speed <n>       simulated seconds per real second (now and for /next)
  /tune <mhz|off>  tune COM1 (the controller notices which frequency you are on)
  /squawk <code|off>  set the transponder (a simulator starts on 1200)
  /note <text>     write a note into the session log, for when something felt wrong
  /where           what the controller thinks is going on
  /clear           make the controller forget you (the saved pilot record is wiped)
  /quit            save the pilot record and leave
Everything is written to a session log (the path is shown at the start; --no-log
turns it off, --log <file> picks the file).
`;

const clockText = (ms: number): string => {
  const total = Math.floor(ms / 1000);
  const pad = (n: number) => String(n).padStart(2, "0");

  return `${pad(Math.floor(total / 3600))}:${pad(Math.floor(total / 60) % 60)}:${pad(total % 60)}`;
};

const KNOWN_FLAGS = ["--intake", "--speed", "--lab-airports", "--callsign", "--records", "--log", "--no-log"];

// A mistyped option silently does nothing, which is how a "--callsing" went
// unnoticed: say so, and say what was probably meant.
const warnAboutUnknownFlags = (): void => {
  for (const argument of process.argv.slice(2)) {
    if (argument.startsWith("--") && !KNOWN_FLAGS.includes(argument)) {
      const closest = KNOWN_FLAGS.find((known) => editDistance(argument, known, 3) <= 3);

      console.warn(
        `Unknown option ${argument}, ignored.${closest ? ` Did you mean ${closest}?` : ""} Options: ${KNOWN_FLAGS.join(", ")}.`,
      );
    }
  }
};

async function main(): Promise<void> {
  warnAboutUnknownFlags();
  const recordsAt = process.argv.indexOf("--records");
  const store = new JsonPilotRecordStore(recordsAt === -1 ? undefined : process.argv[recordsAt + 1]);
  const record =
    (await store.load(DEFAULT_PILOT_PROFILE.pilotId)) ??
    createPilotRecord(DEFAULT_PILOT_PROFILE.pilotId, DEFAULT_PILOT_PROFILE.displayName);

  const log = new SessionLog(flag("--no-log") ? undefined : (stringAfter("--log") ?? newLogPath()));
  let pilotLine = "";
  let lastTickLoggedMs = -Infinity;
  let lastAtc: string | undefined;

  // The real airports whenever they are on disk: a fixture that lacks the
  // place the pilot names looks like a bug in the controller.
  const real = !flag("--lab-airports") && directoryFilesExist();
  let realDirectory: AirportDirectory | undefined;
  const directory = (): AirportDirectory => {
    if (real) {
      realDirectory ??= new AirportDirectory(loadOurAirports());
      return realDirectory;
    }

    return labDirectory;
  };

  const runway = labAirport.runways[0];
  const simulator = new SimulatedSimulator(runway, labAirport.elevationFeet, startOfFlight);
  let simMs = 0;
  let speed = numberAfter("--speed", 1);
  let nextStage = 0;
  let running = { number: 0, name: "" };
  let fastForwarding = false;

  let closed = false;

  const show = (text: string): void => {
    process.stdout.write(`\n${text}\n`);

    if (!closed) {
      rl.prompt(true);
    }
  };

  const describe = (turn: PipelineTurn): string => {
    const { situation, message, intents } = turn.trace;
    const heard = message ? `${message.type}/${message.runway ?? "-"}/${message.subject}` : "-";

    return `  [${situation.phase}] heard ${heard} -> ${intents.map((i) => i.type).join(", ") || "silence"}`;
  };

  const session = new FlightSession({
    simulator,
    airport: labAirport,
    facility: labTower,
    record,
    store,
    callsign: stringAfter("--callsign") ?? DEFAULT_FLIGHT_PLAN.callsign,
    clock: () => simMs,
    epochBaseMs: Date.now(),
    directory,
    askFlightIntake: flag("--intake"),
    onTurn: (turn, pilotSpoke, aircraft) => {
      const { situation, message, intents, timings } = turn.trace;

      if (turn.transmission) {
        lastAtc = turn.transmission;
      }

      if (pilotSpoke || intents.length > 0 || turn.transmission) {
        log.write("turn", simMs, {
          pilot: pilotSpoke ? pilotLine : undefined,
          heard: message,
          intents,
          atc: turn.transmission,
          unprompted: !pilotSpoke,
          phase: situation.phase,
          pending: situation.pendingPhase?.phase,
          geometry: {
            alongFeet: Math.round(situation.geometry.alongFeet),
            crossFeet: Math.round(situation.geometry.crossFeet),
            headingOffset: Math.round(situation.geometry.headingOffsetDegrees),
            aglFeet: Math.round(situation.geometry.aglFeet),
            nmToAirport: Math.round(situation.geometry.distanceToAirportNauticalMiles * 10) / 10,
          },
          aircraft: {
            groundSpeed: Math.round(aircraft.groundSpeed),
            verticalSpeed: Math.round(aircraft.verticalSpeedFeetPerMinute),
            heading: Math.round(aircraft.trueHeading),
            onGround: aircraft.isOnGround,
            com1: aircraft.com1FrequencyMhz,
            squawk: aircraft.transponderCode,
          },
          airport: session.currentAirport.icao,
          engine: summarizeEngine(turn.state.engine),
          timingsMs: Object.fromEntries(Object.entries(timings).map(([stage, ms]) => [stage, Math.round(ms)])),
        });
      } else if (simMs - lastTickLoggedMs >= 5000) {
        lastTickLoggedMs = simMs;
        log.write("tick", simMs, {
          phase: situation.phase,
          airport: session.currentAirport.icao,
          alongFeet: Math.round(situation.geometry.alongFeet),
          crossFeet: Math.round(situation.geometry.crossFeet),
          aglFeet: Math.round(situation.geometry.aglFeet),
          groundSpeed: Math.round(aircraft.groundSpeed),
        });
      }
    },
    onTransmission: (text, turn, pilotSpoke) =>
      show(`[${clockText(simMs)}] ATC> ${text}${pilotSpoke ? "" : "  (unprompted)"}\n${describe(turn)}`),
    onError: (error) => show(`! ${(error as Error).message}`),
  });

  const rl = readline.createInterface({ input: process.stdin, output: process.stdout, prompt: "Pilot> " });

  // As the live app does: when the aircraft has left an airport and is near
  // another, the session is moved there (a new conversation, the same pilot).
  const tracker = new AirportTracker(labAirportSource);
  let following = false;

  const followAircraft = async (): Promise<void> => {
    if (following) {
      return;
    }

    following = true;

    try {
      const next = await tracker.next(simulator.state, session.currentAirport);

      if (next) {
        const runway = likelyActiveRunway(next, simulator.state).designator;

        await session.relocate({ airport: next, facility: facilityFor(next), runway });
        log.write("airport", simMs, { icao: next.icao, runway });
        show(`[the aircraft is now with ${next.name}, runway ${runway} in use]`);
      }
    } finally {
      following = false;
    }
  };

  const advance = (seconds: number): void => {
    simulator.advance(seconds);
    simMs += seconds * 1000;
    session.tick();
    void followAircraft().catch((error) => show(`! ${(error as Error).message}`));
  };

  const timer = setInterval(() => {
    if (!fastForwarding) {
      advance(speed);
    }
  }, TICK_REAL_MS);

  let stopping = false;

  const stop = async (): Promise<void> => {
    if (stopping) {
      return;
    }

    stopping = true;
    clearInterval(timer);
    await session.stop();
    log.write("end", simMs);
    simulator.disconnect();

    if (!closed) {
      rl.close();
    }

    if (log.path) {
      console.log(`Session log: ${log.path}`);
    }

    process.exit(0);
  };

  const command = async (line: string): Promise<void> => {
    const [name, argument] = line.slice(1).trim().split(/\s+/);

    switch (name) {
      case "note": {
        const text = line.slice(1).trim().slice(name.length).trim();

        log.write("note", simMs, {
          text,
          phase: session.state.situation?.phase,
          airport: session.currentAirport.icao,
          lastAtc,
          engine: summarizeEngine(session.state.engine),
        });
        show(log.path ? "Noted." : "Noted (the session log is off, so it is not kept).");
        return;
      }
      case "next":
      case "go": {
        // A stage still under way is finished first: queuing the next one behind
        // it would have the aircraft carry on, unasked, into the next phase.
        if (simulator.busy) {
          if (name === "next") {
            show(`Stage ${nextStage} is still under way. /go runs it to the end, /advance <s> moves time on.`);
            return;
          }

          fastForwarding = true;

          while (simulator.busy) {
            advance(1);
            await session.idle();
          }

          fastForwarding = false;
          show(`Stage ${running.number} complete: ${running.name}.`);
          return;
        }

        const planned = standardFlight[nextStage];

        if (!planned) {
          show("The flight is complete. /jump taxi to start again.");
          return;
        }

        // The simulated pilot flies what the tower cleared: a touch and go is
        // flown in place of the landing, and the circuit carries on from it.
        const touchAndGo =
          planned.name === "land" &&
          session.state.engine.clearances.some(
            (c) => c.kind === "touch_and_go" && (c.status === "issued" || c.status === "acknowledged"),
          );
        const stage = touchAndGo ? touchAndGoStage : planned;
        const seconds = Math.round(stage.path.reduce((total, leg) => total + leg.seconds, 0));

        simulator.enqueue(stage.path);
        running = { number: nextStage + 1, name: stage.name };
        nextStage = touchAndGo ? stageIndexOf("crosswind") : nextStage + 1;
        show(
          `Stage ${running.number}/${standardFlight.length}: ${stage.description} ` +
            `(about ${seconds} s${name === "next" ? `; at ${speed}x that is ${Math.round(seconds / speed)} s of waiting, or use /go` : ""})`,
        );

        if (name === "go") {
          fastForwarding = true;

          while (simulator.busy) {
            advance(1);
            await session.idle();
          }

          fastForwarding = false;
          show(`Stage ${running.number} complete: ${stage.name}.`);
        }

        return;
      }
      case "depart": {
        if (simulator.busy || nextStage !== stageIndexOf("crosswind")) {
          show("/depart is for just after take-off, with no stage under way (stage 3 done).");
          return;
        }

        const seconds = Math.round(departureStage.path.reduce((total, leg) => total + leg.seconds, 0));

        simulator.enqueue(departureStage.path);
        running = { number: nextStage + 1, name: departureStage.name };
        nextStage = standardFlight.length;
        show(`Departure: ${departureStage.description} (about ${seconds} s)`);
        fastForwarding = true;

        while (simulator.busy) {
          advance(1);
          await session.idle();
        }

        fastForwarding = false;
        show(`Departure complete.`);
        return;
      }
      case "cruise": {
        if (simulator.busy || nextStage !== standardFlight.length || running.name !== departureStage.name) {
          show("/cruise follows /depart, with no stage under way.");
          return;
        }

        const stage = cruiseStage(labAirport.runways[0], departureStage.endsAt, labHarbor.runways[0]);
        const seconds = Math.round(stage.path.reduce((total, leg) => total + leg.seconds, 0));

        simulator.enqueue(stage.path);
        running = { number: running.number, name: stage.name };
        show(`Cruise: ${stage.description} (about ${seconds} s; /go runs it to the end)`);
        return;
      }
      case "arrive": {
        if (simulator.busy || running.name !== "cruise") {
          show("/arrive follows the cruise, with no stage under way.");
          return;
        }

        const designator = session.state.engine.runway;
        const runwayHere = labHarbor.runways.find((r) => r.designator === designator) ?? labHarbor.runways[0];

        simulator.rebase(runwayHere, labHarbor.elevationFeet);

        const stage = straightInStage(simulator.spec);
        const seconds = Math.round(stage.path.reduce((total, leg) => total + leg.seconds, 0));

        simulator.enqueue(stage.path);
        running = { number: stageIndexOf("final") + 1, name: stage.name };
        nextStage = stageIndexOf("land");
        show(`Arrival: ${stage.description}, runway ${runwayHere.designator} (about ${seconds} s)`);
        return;
      }
      case "stages":
        show(
          standardFlight
            .map((s, i) => `${i === nextStage ? ">" : " "} ${i + 1}. ${s.name} - ${s.description}`)
            .join("\n"),
        );
        return;
      case "jump": {
        const index = Number.isInteger(Number(argument))
          ? Number(argument) - 1
          : standardFlight.findIndex((s) => s.name === argument);

        if (index < 0 || index >= standardFlight.length) {
          show("Unknown stage. /stages lists them.");
          return;
        }

        simulator.jumpTo(index === 0 ? startOfFlight : standardFlight[index - 1].endsAt);
        nextStage = index;
        show(`At the start of stage ${index + 1}: ${standardFlight[index].name}.`);
        return;
      }
      case "advance": {
        const seconds = Math.max(1, Math.floor(Number(argument) || 0));

        fastForwarding = true;

        for (let i = 0; i < seconds; i++) {
          advance(1);
          await session.idle();
        }

        fastForwarding = false;
        show(`Advanced ${seconds} s.`);
        return;
      }
      case "speed":
        speed = Number(argument) > 0 ? Number(argument) : speed;
        show(`Simulated seconds per real second: ${speed}.`);
        return;
      case "tune":
        simulator.tune(argument === "off" ? undefined : Number(argument));
        show(argument === "off" ? "COM1 not reported." : `COM1 ${argument}.`);
        return;
      case "squawk":
        if (argument !== "off" && !/^[0-7]{4}$/.test(argument ?? "")) {
          show("A squawk is four digits, each 0 to 7, or off.");
          return;
        }

        simulator.setTransponder(argument === "off" ? undefined : Number(argument));
        show(argument === "off" ? "Transponder not reported." : `Transponder ${argument}.`);
        return;
      case "where": {
        const { situation, engine } = session.state;
        show(
          `phase ${situation?.phase ?? "unknown"}${simulator.busy ? " (the aircraft is still moving along its stage)" : ""}, ` +
            `ground speed ${Math.round(simulator.state.groundSpeed)} kt, ` +
            `airport: ${session.currentAirport.name}, controller: ${engine.position ?? "single"}, flight plan: ${engine.intake?.destination?.name ?? "none"}`,
        );
        return;
      }
      case "clear":
        await session.forgetPilot();
        show("The controller no longer remembers you: you are a stranger again.");
        return;
      case "quit":
        await stop();
        return;
      default:
        show(HELP);
    }
  };

  // One line at a time, so a fast-forward or a slow reply finishes before the
  // next line is handled.
  let lines: Promise<unknown> = Promise.resolve();

  const handle = async (text: string): Promise<void> => {
    if (!text) {
      if (!closed) rl.prompt();
      return;
    }

    const startedAtMs = simMs;

    if (text.startsWith("/")) {
      await command(text);
      log.write("input", startedAtMs, { tEnd: simMs, text });
      return;
    }

    pilotLine = text;
    log.write("input", startedAtMs, { tEnd: startedAtMs, text });

    const turn = await session.say(text);

    if (turn && !turn.transmission) {
      show(`[${clockText(simMs)}] ATC> (no response)\n${describe(turn)}`);
    }
  };

  rl.on("line", (line) => {
    lines = lines.then(() => handle(line.trim()));
  });

  rl.on("close", () => {
    closed = true;
    void lines.then(stop);
  });
  process.once("SIGINT", () => void stop());

  console.log(
    `Fly Tool play: a simulated aircraft at ${labAirport.name}${flag("--intake") ? ", flight plan asked" : ""}. ` +
      `Airports: ${real ? "OurAirports (real data)" : "lab fixture (Lab Field, Harbor Field, Hillside, Rivera Norte/Sur, Ezeiza)"}.${HELP}`,
  );

  log.write("start", 0, {
    at: new Date().toISOString(),
    flags: process.argv.slice(2),
    callsign: stringAfter("--callsign") ?? DEFAULT_FLIGHT_PLAN.callsign,
    model: MODEL,
    record,
  });

  if (log.path) {
    console.log(`Session log: ${log.path}`);
  }

  session.start();
  simulator.advance(0);
  rl.prompt();
}

main().catch((error: unknown) => {
  console.error("Play failed:", error);
  process.exitCode = 1;
});
