import { spawn } from "node:child_process";
import { mkdtempSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { buildReplayScript, DEFAULT_LOG_DIR, diffSequences, LogEvent, readLog } from "../../app/sessionLog";
import { JsonPilotRecordStore } from "../../memory/jsonPilotRecordStore";
import { PilotRecord } from "../../domain/PilotRecord";

const USAGE = "Usage: npm run lab:replay -- <session log | latest> [--all]";

const clockText = (ms: number): string => {
  const total = Math.floor(ms / 1000);
  const pad = (n: number) => String(n).padStart(2, "0");

  return `${pad(Math.floor(total / 3600))}:${pad(Math.floor(total / 60) % 60)}:${pad(total % 60)}`;
};

const resolveLog = (argument: string | undefined): string => {
  if (!argument) {
    throw new Error(USAGE);
  }

  if (argument !== "latest") {
    return argument;
  }

  const files = readdirSync(DEFAULT_LOG_DIR)
    .filter((name) => name.endsWith(".jsonl"))
    .sort();

  if (files.length === 0) {
    throw new Error(`No session logs in ${DEFAULT_LOG_DIR}.`);
  }

  return join(DEFAULT_LOG_DIR, files[files.length - 1]);
};

// The flags the logged session was started with, minus the ones that say where
// it kept its files.
const replayFlags = (flags: string[]): string[] => {
  const kept: string[] = [];

  for (let i = 0; i < flags.length; i++) {
    if (flags[i] === "--records" || flags[i] === "--log") {
      i++;
    } else if (flags[i] !== "--no-log") {
      kept.push(flags[i]);
    }
  }

  return kept;
};

const transmissions = (events: LogEvent[]): string[] =>
  events.filter((event) => event.kind === "turn" && typeof event.atc === "string").map((event) => String(event.atc));

async function main(): Promise<void> {
  const showAll = process.argv.includes("--all");
  const path = resolveLog(process.argv.slice(2).find((argument) => !argument.startsWith("--")));
  const original = readLog(path);
  const start = original.find((event) => event.kind === "start");

  if (!start) {
    throw new Error(`${path} has no start event.`);
  }

  const flags = replayFlags((start.flags as string[]) ?? []);
  const script = buildReplayScript(original);
  const workDir = mkdtempSync(join(tmpdir(), "fly-replay-"));
  const replayLog = join(workDir, "replay.jsonl");

  // The same pilot as at the start of the original session, so the controller
  // knows them as well as it did then.
  await new JsonPilotRecordStore(workDir).save(start.record as PilotRecord);

  console.log(`Replaying ${path}`);
  console.log(`  ${script.filter((line) => !line.startsWith("/advance")).length} inputs, flags: ${flags.join(" ") || "none"}, model then: ${String(start.model)}`);

  const child = spawn(
    process.execPath,
    [join(__dirname, "..", "play", "run.js"), ...flags, "--records", workDir, "--log", replayLog],
    { stdio: ["pipe", "ignore", "inherit"] },
  );

  child.stdin.write(`${[...script, "/quit"].join("\n")}\n`);
  child.stdin.end();

  await new Promise<void>((resolve) => child.on("close", () => resolve()));

  const replayed = readLog(replayLog);
  const entries = diffSequences(transmissions(original), transmissions(replayed));
  const same = entries.filter((entry) => entry.same).length;
  const total = entries.length;

  console.log(`\nTransmissions: ${same} of ${total} identical.`);

  for (const entry of entries) {
    if (entry.same && !showAll) {
      continue;
    }

    if (entry.same) {
      console.log(`  =  ${entry.original}`);
    } else {
      if (entry.original !== undefined) console.log(`  -  then:   ${entry.original}`);
      if (entry.replay !== undefined) console.log(`  +  now:    ${entry.replay}`);
    }
  }

  const notes = original.filter((event) => event.kind === "note");

  if (notes.length > 0) {
    console.log("\nYour notes:");

    for (const note of notes) {
      console.log(`  [${clockText(note.t)}] ${String(note.phase ?? "")}: ${String(note.text)}`);
      if (note.lastAtc) console.log(`      last ATC: ${String(note.lastAtc)}`);
    }
  }

  rmSync(workDir, { recursive: true, force: true });
}

main().catch((error: unknown) => {
  console.error((error as Error).message);
  process.exitCode = 1;
});
