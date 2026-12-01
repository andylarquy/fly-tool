import { appendFileSync, mkdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { EngineState } from "../domain/EngineState";

export const DEFAULT_LOG_DIR = join(process.cwd(), "data", "play-logs");

export interface LogEvent {
  kind: string;
  // Simulated milliseconds since the session began.
  t: number;
  [field: string]: unknown;
}

// One JSON object per line, written as it happens, so a session that crashes or
// is stopped with Ctrl+C still leaves everything up to that point.
export class SessionLog {
  constructor(readonly path?: string) {
    if (path) {
      mkdirSync(dirname(path), { recursive: true });
    }
  }

  write(kind: string, t: number, fields: Record<string, unknown> = {}): void {
    if (this.path) {
      appendFileSync(this.path, `${JSON.stringify({ kind, t, ...fields })}\n`);
    }
  }
}

export const readLog = (path: string): LogEvent[] =>
  readFileSync(path, "utf8")
    .split("\n")
    .filter((line) => line.trim().length > 0)
    .map((line) => JSON.parse(line) as LogEvent);

export const newLogPath = (now = new Date()): string =>
  join(DEFAULT_LOG_DIR, `${now.toISOString().replace(/[:.]/g, "-")}.jsonl`);

// What the engine is holding, without the parts that only matter to its inner
// workings: enough to see why it said or did not say something.
export const summarizeEngine = (engine: EngineState): Record<string, unknown> => ({
  runway: engine.runway,
  controller: engine.position,
  contacted: engine.contacted,
  clearances: engine.clearances
    .filter((c) => c.status === "issued" || c.status === "acknowledged")
    .map((c) => `${c.kind}:${c.status}`),
  expectedReport: engine.expectedReport,
  awaitingCheckIn: engine.awaitingCheckIn,
  awaitingGroundHandoff: engine.awaitingGroundHandoff,
  taxi: engine.taxi
    ? {
        destination: engine.taxi.destination,
        holdShort: engine.taxi.holdShort,
        legs: engine.taxi.legs.length,
        readbackRejections: engine.taxi.readbackRejections,
      }
    : undefined,
  plan: engine.intake
    ? {
        destination: engine.intake.destination?.name,
        local: engine.intake.destination?.local,
        rules: engine.intake.rules,
        asked: engine.intake.asked,
        abandoned: engine.intake.abandoned,
      }
    : undefined,
  heldBack: engine.deferred ? `${engine.deferred.type}/${engine.deferred.subject}` : undefined,
  circuits: engine.circuits,
  released: engine.released,
  squawk: engine.squawk,
  intentionsQueried: engine.intentionsQueried,
  awaitingIntentions: engine.awaitingIntentions,
  emergency: engine.emergency,
});

// The lines to type into a fresh session to repeat a logged one. Time that
// passed between two lines becomes an /advance, and so does time a command took
// to run, because it is the commands themselves that move the aircraft on.
export const buildReplayScript = (events: LogEvent[]): string[] => {
  const script: string[] = [];
  let clock = 0;

  for (const event of events) {
    if (event.kind !== "input") {
      continue;
    }

    const text = String(event.text);
    const end = typeof event.tEnd === "number" ? event.tEnd : event.t;

    if (text.startsWith("/note") || text === "/quit") {
      continue;
    }

    const wait = Math.round((event.t - clock) / 1000);

    if (wait >= 1) {
      script.push(`/advance ${wait}`);
    }

    script.push(text);
    clock = Math.max(clock, end);
  }

  return script;
};

export interface DiffEntry {
  same: boolean;
  original?: string;
  replay?: string;
}

// Which transmissions match and which do not, keeping the order of both lists.
export const diffSequences = (original: string[], replay: string[]): DiffEntry[] => {
  const table: number[][] = Array.from({ length: original.length + 1 }, () => new Array(replay.length + 1).fill(0));

  for (let i = original.length - 1; i >= 0; i--) {
    for (let j = replay.length - 1; j >= 0; j--) {
      table[i][j] =
        original[i] === replay[j] ? table[i + 1][j + 1] + 1 : Math.max(table[i + 1][j], table[i][j + 1]);
    }
  }

  const entries: DiffEntry[] = [];
  let i = 0;
  let j = 0;

  while (i < original.length || j < replay.length) {
    if (i < original.length && j < replay.length && original[i] === replay[j]) {
      entries.push({ same: true, original: original[i], replay: replay[j] });
      i++;
      j++;
    } else if (j >= replay.length || (i < original.length && table[i + 1][j] >= table[i][j + 1])) {
      entries.push({ same: false, original: original[i++] });
    } else {
      entries.push({ same: false, replay: replay[j++] });
    }
  }

  return entries;
};
