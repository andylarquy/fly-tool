import { spawnSync } from "node:child_process";
import { join } from "node:path";

interface Lab {
  folder: string;
  what: string;
  needsModel?: boolean;
}

// In the order a fault is easiest to find: the pure parts first.
const LABS: Lab[] = [
  { folder: "engine", what: "the controller's decisions (scripted pilot messages)" },
  { folder: "taxi", what: "routing, taxi guidance, ground and tower" },
  { folder: "intake", what: "the flight plan dialogue" },
  { folder: "departure", what: "squawk, release, leaving the area" },
  { folder: "capture", what: "how near a point counts as at it" },
  { folder: "arrival", what: "flying between two airports" },
  { folder: "sim", what: "the simulated flight, the live loop, the session log" },
  { folder: "memory", what: "what the controller remembers of a pilot" },
  { folder: "directory", what: "finding the airport a pilot names" },
  { folder: "tracker", what: "which airport the aircraft is with" },
  { folder: "interpreter", what: "reading pilot speech (needs Ollama, ~2 min)", needsModel: true },
  { folder: "renderer", what: "the controller's wording (needs Ollama, ~1 min)", needsModel: true },
];

const withModel = process.argv.includes("--model");
let failed = 0;

for (const lab of LABS.filter((candidate) => withModel || !candidate.needsModel)) {
  const started = Date.now();
  const result = spawnSync(process.execPath, [join(__dirname, "..", lab.folder, "run.js")], {
    encoding: "utf8",
    maxBuffer: 64 * 1024 * 1024,
  });
  const seconds = ((Date.now() - started) / 1000).toFixed(1);
  const ok = result.status === 0;

  console.log(`${ok ? "PASS" : "FAIL"}  ${lab.folder.padEnd(12)} ${seconds.padStart(6)} s  ${lab.what}`);

  if (!ok) {
    failed++;
    const lines = `${result.stdout}${result.stderr}`.split("\n");
    const failing = lines.filter((line) => line.startsWith("FAIL") || line.trim().startsWith("t=") || line.trim().startsWith("step ") || line.includes("expected"));

    (failing.length > 0 ? failing : lines.slice(-15)).slice(0, 15).forEach((line) => console.log(`      ${line}`));
  }
}

if (!withModel) {
  console.log("\nNot run: the labs that need Ollama (npm run check -- --model) and the full benchmark (npm run lab:benchmark).");
}

console.log(failed === 0 ? "\nAll labs passed." : `\n${failed} lab(s) failed.`);
process.exitCode = failed === 0 ? 0 : 1;
