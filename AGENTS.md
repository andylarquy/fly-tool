Project: fly tool

Goal:
Build a local-first AI immersion engine for flight simulators.

## What this is right now

An MSFS 2024 telemetry client wired to a local Ollama model acting as air
traffic control, plus a lab/benchmark harness for iterating on that ATC
behavior offline. Everything runs locally against Ollama; no cloud
dependency.

Implemented:
- MSFS 2024 telemetry via SimConnect (`src/adapters/msfs2024/MsfsSimulator.ts`).
- A local Ollama model acting as ATC: given aircraft telemetry + situation
  context + pilot transmission, it returns the next ATC radio transmission
  or `[NO RESPONSE]` (`src/ai/singleCall/singleCallAtc.ts`, prompt in `src/ai/singleCall/singleCallPrompt.ts`).
- A markdown knowledge base (`/knowledge/*.md`, root-level) appended to the
  system prompt.
- Conversation history/memory across turns, with explicit reset/seed hooks
  for testing (`resetConversation`, `seedConversationTurn` in `singleCallAtc.ts`).
- Two interactive CLIs (`npm run dev`, `npm run lab:chat`) and a behavioral
  benchmark harness (`npm run lab:benchmark`) — see below.

Known gap: `src/index.ts` (the old single-call MSFS path; `npm run live` is the real pipeline on MSFS) currently sends an empty
`SingleCallContext.situationContext` and the placeholder `DEFAULT_FLIGHT_PLAN` —
unlike `lab:chat`, which populates the context. The live app
doesn't have real situational grounding yet.

## Architecture principles

- Local-first. No cloud dependency required.
- Simulator-specific functionality lives behind adapters (`SimulatorAdapter`
  interface, `MsfsSimulator` implementation). Add new simulators here, not
  by branching in `singleCallAtc.ts`/`index.ts`.
- LLMs interpret/generate language; they don't own aviation state.
  `AircraftState` comes from the simulator, `SingleCallContext`/situation context is
  deterministic and caller-supplied, conversation history is explicit and
  resettable — never assume the model tracks state on its own.
- Components should be replaceable (model, simulator, knowledge base).

## Entry points

- `npm run dev` — build + run `src/index.ts`. Connects to MSFS via
  SimConnect, streams live telemetry, reads pilot transmissions from stdin.
- `npm run lab:chat` — build + run `src/lab/chat/run.ts`. Same interactive loop but
  against fixed `AircraftState`/`SingleCallContext` fixtures in `src/lab/chat/cases.ts` —
  no simulator required, useful for iterating on the prompt/knowledge base
  quickly.
- `npm run lab:benchmark` — build + run `src/lab/benchmark/run.ts`. The
  end-to-end behavioral benchmark: each scenario in `scenarios.ts` (multi-step,
  ~35 of them) runs 3x from a fresh state through the real pipeline
  (classifier -> situation derivation -> engine -> speech), with telemetry
  generated from runway-relative positions (`telemetry.ts`) so it is
  geometrically consistent. Each step's response is checked with simple string
  checks (`checks.ts`), and a markdown report with per-scenario pass rates and
  per-stage latency is written to `/benchmark-results/` (gitignored). Needs
  Ollama running with the configured `MODEL` pulled; takes several minutes.
  `npm run lab:benchmark -- --section ground` (or `--scenario <text>`) runs a
  subset and writes a report with an `_only-<filter>` suffix.
  Scenarios are tagged `ported` (original expectation kept), `adapted`
  (original intent, but following the engine: a *requested* report gets the
  next instruction, an unrequested one gets silence) or `new`.
- `npm run lab:interpreter` — build + run `src/lab/interpreter/run.js`.
  Experiment for the planned "language -> structured JSON -> code logic ->
  language" pipeline: runs labeled pilot transmissions
  (`interpreter/samples.ts`) through `classifyPilotMessage`
  (`src/ai/interpreter/pilotMessageClassifier.ts`, prompt/schema in
  `interpreter/pilotMessagePrompt.ts`, output type in `domain/PilotMessage.ts`) using
  Ollama structured output, and prints type/runway/subject accuracy plus a
  confusion summary. Samples that carry emergency details also run
  `extractEmergencyDetails` and check every field, including ones that must
  stay empty. It then evaluates the taxi readback verifier on labeled
  replies (`interpreter/readbackSamples.ts`, English and Spanish);
  `npm run lab:interpreter -- --verifier` runs just that part. Not wired into the live app.
- `npm run lab:engine` — build + run `src/lab/engine/engine.js`.
  Deterministic (no Ollama): replays scripted pilot messages/phases/events
  through `decide` and checks the resulting `AtcIntent` labels per step.
  Exits non-zero on any mismatch.
- `npm run lab:renderer` — build + run `src/lab/renderer/run.js`. Feeds fixed
  `AtcIntent` lists (`render/cases.ts`) to `renderTransmission` 3x each and
  checks the wording with the benchmark's substring checks (plus "starts with
  the callsign"). Needs Ollama; tests the Render stage in isolation.
- `npm run lab:taxi` — build + run `src/lab/taxi/run.js`. Deterministic (no
  Ollama): routing and runway matching over the Lab Field taxi network, then
  the real situation derivation + engine over generated ground telemetry
  (request, readback, repeat, wrong turn, wrong hold line, runway entry,
  taxi to parking, crossing the active runway after a hold, crossing another
  runway inside the route, the fallback away from the network, and the
  ground/tower handoffs, redirects and radio-tuning cases). The stage labs run
  on `labAirportSingleController` (no frequencies) so they keep covering the
  single-controller behavior; handoff scenarios use `labAirport`. Exits
  non-zero on any failure.
- `npm run lab:directory` — build + run `src/lab/directory/run.js`.
  Deterministic: CSV parsing, text matching and the shortlist on a small
  fixture; the loader on inline CSV; and, if the CSVs are present, checks
  against the real snapshot (skipped otherwise).
- `npm run lab:intake` — build + run `src/lab/intake/run.js`. Deterministic:
  the intake dialogue state machine with scripted model verdicts (volunteered,
  partial, IFR, ambiguous, unknown, local, abandoned, never held up) and the
  destination lookup over `lab/directoryFixture.ts` (fictional airports around
  the Lab Field). The extractor itself is evaluated by
  `npm run lab:interpreter -- --intake`.
- `npm run lab:play` — build + run `src/lab/play/run.js`. The playable end to
  end: type radio calls as the pilot and step a *simulated* aircraft through
  the standard pattern flight, with the real pipeline (classifier, engine,
  renderer) answering and speaking up on its own. Needs Ollama. Commands start
  with `/` (`/next` start the next stage in real time and say how long it
  takes, `/go` run it to the end, `/advance <s>` fast-forward one tick
  per second, `/jump`, `/speed`, `/tune`, `/where`, `/stages`, `/clear` wipes the pilot record so the controller treats you as a stranger again, `/quit`);
  every session is written to `data/play-logs/<date>.jsonl` (`src/app/sessionLog.ts`:
  inputs, each turn with what the classifier heard, the intents, the reply, the
  situation and a summary of the engine's state, a position every 5 simulated
  seconds, airport changes, and `/note <text>` annotations; `--log <file>`,
  `--no-log`); `TESTING.md` explains how to hand a session over for review;
  flags: `--intake` (ask for destination and rules), `--speed <n>`,
  `--lab-airports` (force the small fictional list; the default is the real OurAirports data whenever the CSVs are on disk), `--callsign <x>` (a mistyped option is reported, not ignored), `--records <dir>`
  (where the pilot record lives; default `data/pilot-records`, so memory
  carries over between runs). Each ATC line is followed by a trace line:
  phase, what the classifier heard, and the intents. Input is handled one line
  at a time.
- `npm run check` — build + run `src/lab/check/run.js`: every deterministic lab,
  one PASS/FAIL line each with the failing steps, and non-zero on any failure;
  `npm run check -- --model` adds `interpreter` and `renderer` (Ollama). See
  `TESTING.md` for the whole picture, including the manual scenarios.
- `npm run lab:replay -- <log | latest> [--all]` — build + run
  `src/lab/replay/run.js`: repeats a logged `lab:play` session (same flags, the
  pilot record as it was at the start) through the current code and prints which
  ATC transmissions changed, plus the notes. Needs Ollama.
- `npm run lab:sim` — build + run `src/lab/sim/run.js`. Deterministic: flies
  the simulated aircraft through the whole standard flight with the real
  situation derivation (the phases arrive in order with no flicker, lift-off
  and touchdown once, a gentle touchdown rate), and tests `FlightSession` with
  a slow fake pipeline (ticks dropped while a turn runs, pilot lines in order,
  telemetry read when the turn runs, failures survived, stop saves once).
- `npm run lab:capture` — build + run `src/lab/capture/run.js`. Deterministic:
  the capture volume (size, speed, lead, vertical band, ground disc), the
  pattern reference points, and that each leg is within reach of the end of the
  previous simulated stage. Exits non-zero on any failure.
- `npm run lab:departure` — build + run `src/lab/departure/run.js`.
  Deterministic: squawk assignment (format, reserved codes, variety), the
  release rules (who is let go and when, the next frequency, once only,
  emergencies, local flights), the squawk follow-up (waits by strictness,
  two reminders, radar contact, no reading means silence) and the simulated
  departure leaving the pattern outbound and the airspace once. Exits non-zero on any failure.
- `npm run lab:arrival` — build + run `src/lab/arrival/run.js`.
  Deterministic: the Lab Field and Harbor Field (a second fictional airport
  about 55 nm southwest, served by `labAirportSource`), the active runway an
  arriving aircraft is given, the simulated aircraft changing runway frame
  without moving, the cruise and straight-in stages, and a whole journey
  through `FlightSession` with the real situation derivation and engine but
  scripted pilot messages, handed from airport to airport by `AirportTracker`
  and `relocate` as the live app does: the hand-over happens once, about
  midway, with a clean slate, a silent pilot is asked for intentions once, a
  pilot who calls in is told to report final, cleared to land, told to vacate
  and handed to ground. Exits non-zero on any failure.
- `npm run lab:memory` — build + run `src/lab/memory/memory.js`. Deterministic
  (no Ollama, fixed clock): familiarity/strictness table, the remark rules
  through `decide`, record keeping, and a `JsonPilotRecordStore` round trip in
  a temp directory. Exits non-zero on any failure.
- `npm run live` — build + run `src/live.ts`. The pipeline against the real
  MSFS 2024: waits for the sim to start (retrying every 5 s), reads the airports
  from the sim's own facility data (`MsfsFacilityReader`) and runs
  `FlightSession` with stdin as the pilot's radio. The callsign is the aircraft's
  tail number (`ATC ID`; `--callsign` overrides), the engine clock is the sim's
  own time (`ABSOLUTE TIME`, `app/simClock.ts`: a pause stops it, a faster sim
  rate speeds it up). `app/airportTracker.ts` picks the airport (the nearest one
  with a runway, not heliports) and switches when the aircraft has clearly left
  it (>8 nm and 2 nm nearer to another; a neighbor under 2 nm on the ground; in
  the air only within 30 nm), and a jump (a teleport, or sim time going backwards
  on a flight reload) starts the session over via `FlightSession.relocate`,
  which keeps the pilot record and drops the controller's memory of the flight.
  The active runway is the end the aircraft points along (`--runway` overrides;
  no wind data yet). If the sim quits, the record is saved and the app exits.
  `--airport <ICAO>` pins the airport (no switching); `--intake`, `--records`
  as in `lab:play`; `--trace <file>` writes one JSON line per second (phase,
  speed, runway-relative position, intents) for diagnosing timing. `/where`
  shows the nearest parking and, while taxiing, the distance to go; `/quit`.
  Needs MSFS and Ollama.
- `npm run lab:probe` — build + run `src/lab/probe/run.js`. Prints live
  telemetry once a second; `-- --airport` reads the nearest airport's facility
  data and prints what was built from it (add `--segments` for the taxi graph in
  runway coordinates). The tool for checking the sim-side assumptions.
- `npm run lab:tracker` — build + run `src/lab/tracker/run.js`. Deterministic:
  the airport tracker's switching rules on a fake airport list, jump detection,
  active-runway guess and the sim clock. (`FlightSession.relocate` is tested in
  `lab:sim`.)
- `npm run build` / `npm start` — plain compile + run of `dist/index.js`.

There is no `ts-node`; everything runs compiled through `dist/`. **Top-level
`await` doesn't work** — the project is CommonJS (`package.json` has
`"type": "commonjs"`), so any script-style entry file needs an
`async function main() {...}` wrapped and invoked at the bottom with
`.catch(...)` (see `index.ts` and the `run.ts` files under `src/lab/` for the pattern).

## Where things live

- `src/domain/` — plain shared types: `AircraftState` (telemetry), `SingleCallContext`
  (situation context string), `FlightPlan` (callsign, type, route, ... all
  optional), and `SingleCallSession` (the three bundled; this is what
  `getSingleCallResponse` takes). `defaultFlightPlan.ts` holds the placeholder
  `DEFAULT_FLIGHT_PLAN` (callsign `LV-INQ`) used by `index.ts`, `lab/chat` and
  the benchmark until a real flight plan source exists.
  Also the world/memory model: `Airport`/`Runway`/`Facility` (static data),
  `FlightPhase`, `Situation` and `FlightEvent` (derived, see below),
  `Clearance` (session state), `PilotRecord` (long-term memory
  keyed by pilot profile, not callsign, behind `PilotRecordStore`), and
  `Remark`/`RemarkKind` (the small bits of flavor the engine may add).
  `defaultPilot.ts` holds the placeholder `DEFAULT_PILOT_PROFILE`. Not all of
  these are wired into the live app yet.
- `src/taxi/routing.ts` — pure taxi-graph functions (no LLM, no sim). The
  aircraft is located by its nearest *segment* (`LOCATE_RADIUS_FEET`; farther
  than that it is "not on the network"), not its nearest vertex, because
  vertices on a straight taxiway can be far apart. `planRouteFrom` starts from
  both ends of that segment and keeps the segment itself in the route. Routes
  are Dijkstra with a penalty for crossing a runway, and are spoken as `legs`
  (taxiway names without repeats, unnamed apron paths dropped, and a "cross
  runway X" for each `crossesRunway` segment). `holdShortPointFor` picks, of
  all hold lines labeled with a runway, the one nearest that runway's own
  threshold (a full-length departure). `sameRunway` knows 23/05 and 05L/23R
  are the same runway. Also nearest parking and distance from a route. A `TaxiNetwork` (`domain/TaxiNetwork.ts`: points,
  undirected named segments, parking spots, hold-short points) hangs off
  `Airport.taxi` and is optional; the SimConnect adapter will build it from
  `TAXI_POINT`/`TAXI_PATH`/`TAXI_NAME`/`TAXI_PARKING`. `lab/airports.ts` has a
  fictional one for the Lab Field, including taxiway E, which crosses runway
  23 at its midpoint to a far-side Ramp 3. The airport's center sits on that
  crossing, so stage-lab helpers place their generic ground aircraft off the
  network.
- `src/situation/` — deterministic derivation, no LLM (`deriveSituation.ts`,
  with `classifyPhase.ts` doing the phase rules). `deriveSituation`
  turns `AircraftState` + `Airport` + active runway into a `Situation`
  (flight phase, runway-relative geometry) plus `FlightEvent`s (touchdown,
  lifted off, go-around, airspace entry/exit, phase changes). Stateful across
  ticks via the `previous` argument; a new phase must persist for
  `PHASE_DWELL_MS` before it commits (ground/air flips commit immediately). Touchdown rate is the vertical
  speed of the last airborne sample.
- `src/engine/` — the ATC engine (the Decide layer): deterministic, no LLM.
  Files: `decide.ts` (entry point), `decidePilotMessage.ts` (what to do with a
  classified pilot message), `decideEvents.ts` and `decideTick.ts` (what to do
  about events and about time passing), `decideEmergency.ts`, `remarks.ts`,
  `pattern.ts` (traffic-pattern leg helpers), `clearances.ts` (clearance
  helpers on `EngineState`), `engineState.ts` (`createEngineState`),
  `intentBuilders.ts` (`silent`/`say`/`ask`/`clear`), `decisionTypes.ts`,
  `decideTaxi.ts` (ground guidance, below), `positions.ts` (who the pilot is
  talking to, below), `decideIntake.ts` (the flight plan dialogue, below).
  `decide(input,
  state)` takes the classified `PilotMessage` (or none/unintelligible), the
  `Situation`, `FlightEvent`s and a `ControllerStyle`, and returns
  `AtcIntent[]` (empty = stay silent) plus the next `EngineState`
  (clearances issued, `expectedReport`, contact/airspace tracking). ATC only
  answers a position report when it was expected (a prior "report downwind")
  or something is owed; a report contradicting the derived phase is always
  queried. Departures always go line up and wait first; once lined up with an
  active line-up clearance, a tick issues the takeoff clearance proactively.
  Emergencies: `EngineState.emergency` accumulates what the pilot has said
  (urgency, nature, intention, souls, fuel). Nature and intentions are asked
  for right away if missing; souls/fuel only once the pilot is not busy
  (not on takeoff roll, upwind, base, final or landing roll); each question
  is asked at most once. If the pilot intends to land here, a landing
  clearance follows on base/final. Position-style subjects (legs,
  "airborne") are treated as position reports even if the classifier labeled
  the type `other`.
  Ground guidance (`decideTaxi.ts`, only when `Airport.taxi` exists and the
  aircraft is within `LOCATE_RADIUS_FEET` of the network; otherwise the old
  behavior stays): a taxi/parking request, or "ready for departure" while not
  holding short of the *active* runway, plans a route to the active runway's
  hold line (or the nearest parking) and issues a `taxi_instruction`
  (`TaxiState` in `EngineState` keeps the route and the legs of the current
  instruction). A readback is checked
  against the runway; a wrong one re-issues the route as `readback_error`; a
  question or repeated request re-issues it as `repeat`. Each tick checks
  progress: arriving at the destination completes it silently (the pilot then
  asks for departure and gets line up and wait — the future ground-to-tower
  handoff belongs there); moving >120 ft off the route for 4 s re-plans from
  the current point and issues `off_route` (30 s cooldown); being on a runway
  in the `Taxiing` phase with no runway clearance gives `hold_position`
  (20 s cooldown). Taxi readback fidelity: while a taxi instruction waits for its readback,
  the pipeline makes one extra model call (`verifyTaxiReadback`, see
  `ai/interpreter/`) that compares the pilot's words with the instruction and
  attaches a `TaxiReadbackJudgement` to the message. The engine applies the
  strictness tier to it and contains no words of any language. A wrong runway
  is corrected at every strictness; beyond that: strict wants the hold-short
  and the whole route ("say again, full readback" when incomplete), normal
  wants the hold-short and no wrong names, relaxed accepts anything (a wrong
  turn is caught later by the progress check). One instruction is rejected at
  most `MAX_READBACK_REJECTIONS` (2) times: the judgement can be wrong and the
  same words would be rejected again at temperature 0. A reply the model
  judges to be repeating the instruction is treated as its readback even if
  the classifier labeled it a request. Runway crossings:Runway crossings: a runway other than the active one is
  crossed as part of the route ("via Golf, cross runway 13, Golf"). The
  *active* runway never is: the first instruction ends with "hold short
  runway 23", and when the pilot is stationary at that point with no runway
  clearance active, a `continue` instruction ("Cross runway 23. Taxi to ...")
  follows on its own. While that crossing clearance is in force, being on the
  runway does not trigger `hold_position`; it ends once the aircraft has been
  on the runway and left it. A hold line is the new `FlightPhase.HoldingShort`.
  Ground and tower (`positions.ts`): an airport has *separate* controllers
  only when `Airport.frequencies` has both a ground and a tower frequency;
  otherwise one controller does everything (legacy behavior, also what an
  airport with no frequency data gets). With both, `EngineState.position`
  records who the pilot is with: set once from where the aircraft is (ramp or
  taxiway: ground; hold line, runway or air: tower), and afterwards from the
  radio when the telemetry carries `com1FrequencyMhz` and it matches one of
  them (a frequency that matches neither is ignored, never silence). A request
  that belongs to the other controller is answered with a `handoff` ("Contact
  tower 118.1.") and the position changes; the pilot repeats it to the new
  one. Taxi and parking belong to ground; a departure call (takeoff, line up,
  hold short) belongs to tower only at the hold line of the *active* runway or
  on it, and is a taxi matter anywhere else (so a pilot at the wrong hold line
  is sent to ground, not bounced back); pattern and landing calls belong to
  tower; emergencies, readbacks and questions are never redirected. Proactive
  handoffs: arriving at a runway hold line after a taxi goes ground -> tower;
  after a landing, once the aircraft is off the runway, tower -> ground
  (`awaitingGroundHandoff`, set by the touchdown event).
  Flight intake (`decideIntake.ts`, opt-in via
  `createEngineState(runway, { askFlightIntake: true })`; off by default so the
  older scenarios are unchanged): the first departure call (taxi, takeoff, line
  up, hold short) with no flight plan is answered with "Say destination and
  flight rules" and *held back*; once the plan is complete the held-back
  request is answered. Pilots who give the plan up front, or only part of it,
  are asked only for the rest. VFR is accepted; IFR is refused ("IFR is not
  available") and the rules asked again. A destination the pilot named always
  wins over a "local" guess, and a "local" guess on a departure request that
  gives no rules is ignored (the model over-reports it). Naming this airport,
  or "local flight / pattern work", makes the destination this airport.
  A name the directory cannot place is asked for once more; said the same way again it is taken as spoken (a real place missing from the data, or a speech-to-text habit), so the pilot is never stuck. Several airports with the name get "Confirm destination, A or B" (full names
  when the short ones would sound the same). The options are remembered
  (`FlightIntake.options`) and handed to the extractor, which picks one *by
  number* (even from "Adami" or "the second one"); a bare name that is neither
  option is extracted again without the options, because with them in front
  of it the model reads it as no answer. The pilot is asked at most three
  times, then left alone (`abandoned`): the experience stays slack. Arrivals,
  emergencies, readbacks and questions are never held up.
  Position claims and check-ins: a pilot saying "holding short runway 23"
  (not a request, nothing pending a readback) is making a report, so the
  telemetry decides what it means. "At the active runway's hold line" is
  judged from the aircraft's live position and speed (not the committed phase,
  which needs a few seconds of standing still and would call a pilot who has
  just stopped "still taxiing"). At the line it is a call for the departure
  clearance (to a ground controller it first hands over to tower); elsewhere
  on the ground it is queried ("Confirm holding short, I show you taxiing").
  After a handoff (`awaitingCheckIn`), the first call that asks nothing is
  answered ("Tower, hold short runway 23" / "Ground, go ahead"); a request
  just proceeds and clears the flag.
  A pilot lined up on the runway with nothing cleared who calls tower without
  asking for anything gets the takeoff clearance (silence with an aircraft on
  the runway is worse); requests, questions, leg reports and emergencies are
  handled as usual. For a pending *taxi* instruction the verifier is
  authoritative: the classifier's subject and runway do not decide "wrong
  clearance" (it once filed a correct taxi readback under "line up" and got a
  false "Negative").
  Handoff readbacks and the flight plan: a pilot repeating "contact tower
  118.1" is classified with the subject `frequency_change` and answered with
  silence (the check-in flag stays, so the first real call on the new
  frequency is still answered). When the intake completes with no held-back
  request, the controller acknowledges the plan ("Roger, VFR to Mendoza.",
  `flight_plan_accepted`), using the destination as the pilot said it
  (`saidAs`), not the directory's long official name.
  Repeated clearances: a clearance still active (takeoff, line up, landing)
  is repeated, not met with silence, when the pilot asks for it again or asks
  a question about it (`reissue` in `clearances.ts`; a repeat of a landing
  request included). A pending takeoff/line-up clearance the pilot has not
  read back is repeated when the pilot talks about the same thing without
  asking (`remindUnreadClearance`; landing is left out, a final report is not
  a request). A "lined up" statement the classifier filed as a readback of a
  pending takeoff clearance is a reminder case, not a wrong readback.
  More classifier slips the engine absorbs, from telemetry or the other
  fields and never from words: a request filed under `other` whose subject is
  parking or taxi is a request; once COM1 is tuned to the controller the pilot
  was handed to, a call the model took for the frequency change is a check-in
  (`asCheckIn`), and any other frequency-change call is silent, never a "say
  again"; "lined up" said from the ramp, taxiway or hold line with no line-up
  or takeoff clearance is queried ("Confirm lined up, I show you holding
  short") even if filed as a readback; "report on downwind" repeated back
  while the aircraft is still well short of it (the model files it as a
  position report) is silent (`isClaimPremature` in `pattern.ts`). Pilots
  report a little early, so the next leg is believed when the aircraft is
  within reach of the point where it begins, or already turning onto it
  (`pendingPhase`); a claim two legs ahead of an expected report is an echo
  wherever the aircraft is, and a claim of final is always believed.
  "Within reach" is a capture volume (`situation/captureVolume.ts`, pure, no
  heading): a cylinder around a reference point whose radius is a base plus the
  wingspan plus the distance flown in a lead time at the current ground speed,
  and whose half-height is a base plus the vertical speed times the lead time
  (a flat disc on the ground). The lead is 8/15/25 s for a strict/normal/relaxed
  controller, so size, speed and strictness change the answer without any rule
  naming them. The pattern's reference points (`engine/patternPoints.ts`) are
  the four corners, nominal (4500 ft wide) and mirrored by pattern side; the
  volume absorbs how pilots really fly it. `AircraftState.wingspanFeet` is
  optional (default 36 ft, a light single). Nothing but the pattern uses
  volumes yet; hold lines, off-route and locate radii are still their own
  constants and should move onto this later. `npm run lab:capture` tests it,
  including against the simulated flight's stage ends. A pilot should read back "report
  downwind" and then report it; both are fine. A prompt tweak to fix the
  readback case moved other samples the wrong way (two position reports
  broke), so it is left to the engine.
  Local flights: the intake extractor's `local` flag over-reports, so it is
  believed only with the rules given, as the answer to a question already asked
  or to "say intentions", from a call that is neither a request, a question nor
  a readback, or for circuits asked from the ground (`PilotMessage.circuits`,
  set by the landing/pattern-from-the-ground rule below). A local flight
  needs no rules asked: IFR is not offered, so VFR is implied.
  Requests that cannot be what they sound like: the classifier sees only the
  words, so "LV-ETS for touch and goes" comes back as a landing request. A
  landing or pattern-entry request from an aircraft that is on the ground and
  not on the landing roll is answered as a departure request
  (`asDepartureFromTheGround`, decided by the telemetry, before the
  ground/tower routing): from the ramp it gets a taxi route, not a handoff.
  Straight-in: a landing request from an `Inbound` aircraft that is before the
  runway, within 1500 ft of its extended centerline and within 30 degrees of
  its heading gets "report final", not a pattern to join; the final clearance
  comes with the "final" report as ever. Pattern requests, or an aircraft off
  the line, still get the pattern.
  Flight intent (`decideFlightIntent.ts`, only with a complete flight plan and
  no emergency, and only on a turn where nothing else was said): a plan naming
  *another* airport plus pattern flying (crosswind, downwind, base, final) or a
  heading more than 100 degrees off the bearing to the destination beyond the
  pattern gets one "Say intentions" (`intentionsQueried`). That reply, and only
  that one, is read by the intake extractor again (`awaitingIntentions`): a
  destination replaces the plan (one the directory cannot place is taken as
  spoken), "staying in the pattern" makes it local, anything else leaves it. A
  pilot who has asked for pattern entry or landing is not queried. With a
  *local* plan the tower acts unasked: "report downwind"/"report base" for the
  next leg when none is expected (lift-off completes the takeoff clearance),
  and the landing clearance on base (on final if the pilot was told to report
  final). Without intake (the default) none of this happens.
  Circuits: a landing or pattern request from the ground carries
  `PilotMessage.circuits`, which sets `EngineState.circuits` for the flight and
  makes the plan local even if the extractor found nothing. While it is set,
  every landing clearance the engine issues (on a "final" report, a landing
  request, or unasked on base) is `touch_and_go`; an emergency landing is
  always a full stop. A touchdown under a touch-and-go clearance completes it
  with nothing to say: no "vacate", no ground handoff, and the circuit carries
  on (after lift-off the tower again says "report downwind"). Not
  distinguished yet: a pilot who asks for a full stop during circuits (it
  needs a language signal, not a word list) still gets the touch and go.
  Leaving the area (`releaseDeparture` in `decideFlightIntent.ts`): a pilot
  with a complete plan to *another* airport who has taken off from here (a
  completed takeoff clearance) and is now outbound or transiting beyond the
  pattern is let go once: `release` ("Squawk 4521, contact departure 119.5." or
  "..., frequency change approved." when the airport lists no departure or
  approach frequency). Not while they are flying the wrong way and have just
  been asked for intentions (`awaitingIntentions`: they are released after
  they answer), not after asking to join the pattern or land, not in an
  emergency, never twice (`released`). The squawk (`engine/squawk.ts`) is
  code, not the model: four octal digits from a hash of the flight's clock,
  never a reserved code (0000, 1200, 2000, 7000, 7500, 7600, 7700) nor one
  ending in 00. A readback of the release is silent (a frequency change) and is not
  checked: the transponder telemetry is (`engine/decideSquawk.ts`). With
  `AircraftState.transponderCode` present, a code that differs from the
  assigned one is let stand for 20/40/60 s (strict/normal/relaxed) after the
  release, then reminded ("Check transponder, squawk 4575."), reminded once
  more after twice that wait, and then left alone; the assigned code being set,
  at any time, is answered once with "Radar contact." With no transponder
  reading the controller says nothing. The controller does not yet *know less*
  without the code (nothing en route reads a radar-contact flag): that belongs
  to the departure/center roles that do not exist yet.
  Remarks (`engine/remarks.ts`) are optional flavor appended to a plain
  reply (`issue_clearance`/`instruct`/`advise`/`acknowledge`) only when:
  not strict, no emergency, past a 120 s gap since the last remark, once per
  kind per session, one history remark per session (never while the pilot is
  busy), and not the same kind the last session ended with, and never on a safety
  instruction (hold position, hold short, go around). Touchdown
  remarks follow the landing quality. They need `DecisionContext.memory`;
  without it the engine never remarks.
  Readback checks always correct a wrong runway/clearance; a missing runway is
  tolerated unless strictness is "strict". A leg call ("downwind", "airborne")
  that the classifier labeled a readback is a position report when the
  aircraft really is on that leg (the model takes "downwind" after "report
  downwind" for an echo); a readback of "report base" while on downwind names a
  different leg and stays a readback. Not wired into `index.ts`.
- `src/sim/` — a stand-in simulator (`touchAndGoStage` is the landing flown as a
  touch and go; `lab:play` flies it in place of the landing when a touch-and-go
  clearance is active, then carries on from the crosswind stage;
  `departureStage` climbs straight out and leaves the pattern, and `lab:play`
  flies it with `/depart` after the take-off; `journey.ts` has `cruiseStage`
  (on course to 14 nm from the destination runway's final) and
  `straightInStage` (down its centerline to where the final stage ends);
  `SimulatedSimulator.rebase` carries on in another runway's frame, and
  `/cruise` and `/arrive` fly them toward Harbor Field). `pathFollower.ts` moves a point along
  legs of runway-frame specs (headings take the short way round, lift-off and
  touch-down happen halfway through the leg that crosses), `standardFlight.ts`
  is a left-hand pattern flight in nine stages (taxi, line up, take off,
  crosswind, downwind, base, final, land, taxi in), `simulatedSimulator.ts`
  wraps it in the `SimulatorAdapter` interface so the application cannot tell
  it from MSFS, and `runwayFrame.ts` turns a runway-frame spec into
  `AircraftState`.
- `src/app/` — `FlightSession`, the live loop, independent of any simulator:
  the simulator pushes telemetry, a timer calls `tick()`, the pilot calls
  `say()`. The pipeline is stateful, so turns run strictly one at a time:
  pilot lines queue in order, a tick that finds a turn in flight is dropped
  (the next one has fresher telemetry), each turn reads the latest telemetry
  when it *runs*, a failing turn is reported and the loop carries on, and
  `stop()` waits for the turn in flight and saves the pilot record;
  `currentAirport` is the airport it is with, changed only by `relocate` (the
  caller decides, with `AirportTracker`: the live app and `lab:play` both do);
  `forgetPilot()` does the same wait, then replaces the record with a blank one (saved) so the next turn starts a first visit. Not yet
  used by `index.ts` (still the single-call path); wiring MSFS means giving it
  `MsfsSimulator` and a nearest-airport source.
- `src/pipeline/` — `runPipelineTurn`: one tick/turn through classify ->
  `deriveSituation` -> `decide` -> `renderTransmission`, returning the
  transmission plus a trace. Owns no hidden state; the caller passes and
  receives `PipelineState`. Not wired into `index.ts` yet.
- `src/memory/` — long-term memory, no LLM. `recordKeeping.ts` (immutable
  updates to a `PilotRecord`: visits, landings with touchdown rate, readback
  errors, last remark; `recordTurn` applies a turn's events/intents),
  `familiarity.ts` (stranger/acquaintance/regular from the *prior* visit
  history, then `strictnessFor(familiarity, trafficCount)`; strict only for
  strangers/acquaintances at a busy field, relaxed only for regulars at a
  quiet one), `landingQuality.ts` (smooth/normal/firm/hard by touchdown
  rate), and `jsonPilotRecordStore.ts` (one file per pilot under the
  gitignored root-level `/data/pilot-records/`, atomic write). The pipeline
  keeps the live record in `PipelineState`; the *caller* decides when to
  `save` it. Sanitized pilot ids can collide (`a/b` and `a_b` share a file).
- `src/directory/` — knowing which airport a pilot means (no LLM, no sim).
  `ourAirports.ts` parses the OurAirports CSVs in `datasets/ourairports/`
  (gitignored, see its README; ~0.4 s to parse 72k airports) into
  `AirportEntry` (`domain/AirportEntry.ts`: codes, names, aliases from the
  name + municipality + keywords, position, type, joined frequencies); closed
  airports and rows with no position are dropped. `airportDirectory.ts`
  `shortlist(spoken, {near})` returns ranked candidates and whether the best is
  `confident` (the best name match is good, and the runner-up scores at most
  80% of it: a relative test, since distance scales every score down): exact
  codes, then word matching
  that ignores accents, case and generic words ("airport", "aeropuerto de"),
  tolerates a typo in long words, needs every query word to match something,
  and weighs airport size (strongly: "Bariloche" is the international airport,
  not the aeroclub strip that carries the town's name as a keyword) and
  distance from `near` (a multiplier that can halve a far airport's score) (so "Moron" near Buenos
  Aires is the Argentine one). An ambiguous result is meant to make the
  controller confirm, not guess. Index build is ~0.2 s and shortlist ~50-90 ms
  over the full set. Distance is a strong signal: a same-named airport at least
  2x and 100 nm farther than the best match is not counted as a rival (nobody
  means Santa Fe, New Mexico from Buenos Aires), but at similar distances the
  bigger airport wins and a close call stays ambiguous. `exclude` lets the
  caller leave out the airport the pilot is on. Aliases such as "Aeroparque"
  are only as good as the data's keywords; a local alias file is still to
  come.
- `src/directory/spokenName.ts` — how an airport is said aloud: its name
  without "airport"/"international"; for a long official name its town only if
  the data also lists the town as a name for it (Córdoba), otherwise the full
  name (Carrasco is in Ciudad de la Costa, which nobody calls it).
- `src/utils/text.ts` — `normalize` (case, accents and punctuation, any script),
  `editDistance` (a neighbor swap is one edit) and `tokenSimilarity` (typo
  tolerance by word length), shared by the airport lookup and `isQuoted`.
- `src/utils/csv.ts` — RFC 4180 parser (quoted commas, doubled quotes, line
  breaks); an empty number field must not become 0.
- `src/utils/geo.ts` — flat-earth runway-frame math used by the above.
- `src/utils/frequency.ts` — how a frequency is written (118.1, 118.125).
- `src/utils/phonetic.ts` — the phonetic alphabet, used only to *speak* taxiways
  (and callsigns). Understanding what the pilot said is the model's job, not a
  word list's.
- `src/adapters/` — simulator integration behind `SimulatorAdapter`.
  `msfs2024/taxiFacility.ts` is the pure half of reading an airport's taxi
  data: `buildTaxiNetwork` turns decoded `TAXI_POINT`/`TAXI_PATH`/`TAXI_NAME`/
  `TAXI_PARKING` values (`RawAirportTaxiData`) into a `TaxiNetwork`. It keeps
  taxi and path types, turns runway-type paths into crossings, drops closed,
  vehicle, road and painted-line paths, treats a parking path's END as a
  *parking index* (not a taxi point), turns the parking spots a path reaches
  into points, and labels hold lines with the runway end they serve by
  geometry. `frequencyFacility.ts` does the same for `FREQUENCY` entries
  (`buildFrequencies`: type codes, Hz to MHz, deduplicated; types the engine
  has no use for are kept as "other"). `lab/taxi/facilityFixture.ts` is a fixture with each of those
  traps in it. `runwayFacility.ts` builds both ends of each RUNWAY strip (center +
  heading + length) into `Runway`s; `parkingNames.ts` decodes the parking enums.
  `MsfsFacilityReader.ts` is the SimConnect half: one facility definition (airport,
  runways, frequencies, taxi points/parking/paths/names), the airport list for
  "nearest airport", and a warning when an entry has bytes left over (a field of
  a different size than assumed). RawBuffer decodes strings as Latin-1; the
  reader re-decodes them as UTF-8. Pattern side defaults to left, pattern
  altitude to 1000 ft and the airspace to 5 nm / 2500 ft: the facility data has
  no source for them yet.
- `src/ai/` — everything that talks to Ollama, one folder per pipeline stage:
  - Shared at the root:
    - `modelConfig.ts` — single source of truth for `MODEL` and `THINKING`.
      Also has the per-model workaround for models that ignore `think: false`
      and inline reasoning into `content` instead of the dedicated `thinking`
      field (`MODELS_WITH_INLINE_THINKING`).
    - `inferenceStats.ts` — turns Ollama's raw nanosecond durations into
      `InferenceMetrics` (seconds, tokens, tok/s). Takes the raw
      `ChatResponse` — i.e. `getSingleCallResponse(...).response`, not the
      `SingleCallResponse` wrapper itself.
  - `interpreter/` — language -> structured JSON (pilot side). Files named
    `*Prompt.ts` hold a stage's system prompt and JSON schema.
    - `pilotMessageClassifier.ts` — `classifyPilotMessage`, Ollama structured
      output, stateless. Prompt/schema in `pilotMessagePrompt.ts`. The runway
      is an enum of the airport's runways plus `other` (a runway the airport
      does not have: without it "runway 21" was erased to "none", which reads
      as "no runway named", so a wrong-runway readback went unnoticed) and
      `none`; it must come with `runwayQuote`, and the runway is kept only if
      that quote really occurs in the transmission (`isQuoted`), because the
      model otherwise reports runways on transmissions that name none. The
      quote is the *last* schema field and prompt paragraph: placed first it
      dragged message-type accuracy down 10 points.
    - `emergencyDetailsExtractor.ts` / `emergencyDetailsPrompt.ts` — a second,
      separate call (`extractEmergencyDetails`) that the pipeline only makes
      when the message is an emergency or one is already active. Kept out of
      the main classifier because folding these fields in raised its median
      latency from ~0.65 s to ~1.8 s and lowered type accuracy.
    - `taxiReadbackVerifier.ts` / `taxiReadbackPrompt.ts` — compares a pilot's
      reply with the pending taxi instruction (any language). It asks for
      evidence, not just verdicts: a quote for the hold-short and, per taxiway
      the pilot said, the words used plus which expected taxiway (or "other")
      they match; code keeps a quote only if it really occurs in the transcript
      (a plain substring test), and drops "other" mentions that are really the
      destination, a runway, or the callsign (known from our own data). Yes/no
      judgements alone were loose enough to give false "wrong taxiway" alarms.
      It also returns the runway the pilot said (with a quote, "two one" read
      as 21) and code compares it, as data, with the runway ATC issued
      (`runwayMismatch`): a wrong runway is corrected at every strictness. It
      runs for *any* reply (not an emergency) while a taxi instruction awaits
      its readback, because the classifier labels a readback a request, other
      or position report; a reply the model judges to be a readback is treated
      as one whatever the label. Only during a pending taxi readback, ~2.5 s.
    - `flightIntakeExtractor.ts` / `flightIntakePrompt.ts` — pulls the
      destination (in the pilot's own words), the flight rules and a
      local-flight flag out of a reply, with the callsign and the last ATC line
      as context (a bare name only means a destination because the controller
      just asked). Every field is an enum with an explicit "none" (a boolean
      for "local" was over-asserted on any transmission without a destination).
      A destination is kept only if the pilot actually said it, or if it is a
      code whose letters are the initials of consecutive spoken words. The
      pipeline then resolves it in `src/directory/` (`resolveDestination`:
      confident match, or two options, or "unknown"; a spelled code
      ("Sierra Alpha Echo Zulu") is tried through its initials only when the
      words did not already name an airport; cue words such as "destino" in
      front of the name are dropped on a retry). It runs only while the plan is
      incomplete.
    - `modelOutputParsing.ts` — small shared helpers for validating model
      output. `isQuoted` checks that a quote the model gives really is in what
      the pilot said, *tolerating the slips speech and typing make*: the words
      are matched one by one in order, each allowed a small typo (long words
      one or two letters off, a swap of neighboring letters counts as one,
      short words and numbers must be exact). The model repairs typos when it
      quotes ("runnway" comes back "runway"), and an exact substring test
      rejected correct quotes. No vocabulary: it works in any language and
      script. Used for the runway and hold-short quotes, the destination, and
      the taxiway mentions.
      The labeled sample files under `src/lab/` (`readbackSamples.ts`,
      `samples.ts`, `intakeSamples.ts`) are *test data only*: they measure the
      model, are never sent to it and never consulted by the app.
  - `renderer/` — `AtcIntent[]` -> the controller's words (ATC side).
    - `intentRenderer.ts` / `intentRendererPrompt.ts` / `describeIntent.ts` —
      turns intents into one transmission using a small phrasebook prompt.
      Empty intents means no model call (silence). `describeIntent`
      deliberately leaves out internal values such as the touchdown rate so
      the model can't read them out, and hands the model the exact wording for
      taxi routes (taxiways spoken phonetically, composed in code),
      emergency urgency, nature and questions (the 4B model added questions of
      its own when asked to choose them).
    - `remarkRenderer.ts` / `remarkConfig.ts` — remarks are improvised, in a
      separate call at a higher temperature, from a plain-language fact plus a
      mood (`REMARK_FACTS`). The operational part of the transmission never
      depends on it. The improvised line is validated in code (no digits,
      <= 10 words, no operational words, no emoji, a short list of details
      the model likes to invent, and mood/time checks per kind so a firm
      landing is not praised and an earlier visit is not "just now"); if it
      fails, `REMARK_FALLBACK` (a fixed sentence) is spoken instead. Reading
      the output is still necessary: the guards stop contradictions, not
      every embellishment.
  - `singleCall/` — the original one-model-does-everything ATC turn. It is
    **still what the live app (`index.ts`) and `lab:chat` run**, so it is not
    dead; it goes away, together with `lab/chat/`, once the live app uses the
    pipeline.
    - `singleCallAtc.ts` — `getSingleCallResponse`: builds the prompt, calls
      Ollama, returns `{ content, thinking, response }`. Owns the module-level
      `conversationHistory`; `resetConversation`/`seedConversationTurn` are
      test hooks that nothing currently calls.
    - `singleCallPrompt.ts` — the system prompt (`SINGLE_CALL_SYSTEM_PROMPT`).
      Edited by hand; don't rewrite it as a side effect of other changes.
    - `knowledgeBase.ts` — loads every `.md` file from root-level
      `/knowledge/` (sorted by filename, hence the `01-`, `02-` prefixes),
      concatenates them under a `## filename` heading each, appended to the
      system prompt. Only this path uses the knowledge base; the renderer has
      its own phrasebook. Deliberately **not** under `src/` — `tsc` only emits
      `.ts` output to `dist/`, so any asset a compiled script reads at runtime
      needs to live outside `src/` and be resolved via `process.cwd()`. The
      same applies to `/benchmark-results/`.
- `src/lab/`
  - `airports.ts` — fictional "Lab Field" (`ZZZZ`) with runways 23/05 and a
    tower, used to exercise the situation derivation. Not real data.
  - `chat/` — `lab:chat`: `run.ts` is the interactive loop (same shape as
    `index.ts` but sourcing state from `cases.ts`'s fixed
    `AircraftState`/`SingleCallContext` fixtures instead of SimConnect). Runs
    the single-call path.
  - `interpreter/`, `engine/`, `memory/`, `renderer/` — one lab per pipeline
    stage, each with its entry point in `run.ts` (`engine/helpers.ts` holds
    the shared situation/label builders). `interpreter` and `renderer` need
    Ollama; `engine` and `memory` don't.
  - `benchmark/` — the end-to-end behavioral benchmark harness:
    - `benchmarkTypes.ts` — shared types (`BenchmarkScenario`,
      `BenchmarkStep`, `BenchmarkExpectations`, `BenchmarkRun`, ...).
    - `scenarios.ts` — the test data. Pure data, no logic. Each scenario is
      a specific, narrow behavior claim, not a general aviation-competence
      test. Facts an expectation depends on (a clearance already issued, a
      report already requested) are established by earlier steps.
    - `telemetry.ts` — `telemetryAt` and the named `positions` (holding short,
      lined up, downwind, final, ...) turned into consistent `AircraftState`.
    - `records.ts` — `knownPilot`, a pilot record with prior visits/landings
      for the memory scenarios.
    - `checks.ts` — the evaluator (`evaluateResponse`). Deliberately simple:
      `responseRequired` (must/must-not be `[NO RESPONSE]`),
      `requiredConcepts`/`forbiddenPatterns` (case-insensitive substrings).
      See Conventions below before changing this.
    - `report.ts` — console + markdown output, and the report filename
      convention (`<sanitized model>_thinking_<level>.md`, with `_1`, `_2`
      suffixes on collision).
    - `run.ts` — the runner.

## Checked against a real simulator

Telemetry and facility data were checked on MSFS 2024 at SADI (Chascomus, an
uncontrolled field with no taxiway names) with `lab:probe` and `npm run live`:

- Confirmed: the SimVar telemetry, `COM ACTIVE FREQUENCY:1` (follows the radio),
  runway `HEADING` is *true* (the aircraft sitting on the runway reported the
  same heading to 0.01 degrees), `TAXI_POINT` `BIAS_X` east / `BIAS_Z` north,
  runway-type `TAXI_PATH` is 2 (the paths run along the runway, so a route that
  uses them reads as "cross runway"), the facility field layouts (no bytes left
  over), the first end-to-end turn (lined up -> takeoff clearance).
- `ATC ID` returns the tail number (F-BOHZ) and `ABSOLUTE TIME` advances one
  second per second at 1x.
- Also at SABE (Aeroparque; 433 taxi points, taxiways A-M, 58 parking spots):
  `TAXI_NAME`/`NAME_INDEX` give real taxiway names, parking enum 1 = "Parking"
  and 10 = "Gate", frequency type codes 1 atis / 5 ground / 6 tower / 7 clearance
  / 8 approach, hold lines get runway labels, and the runway is one chain of
  runway-type paths. An airport can list *several* frequencies of one type
  (SABE: three towers); a handoff names the first, and tuning any counts.
- Runway designators are the sim's: SADI says 22/04 at a true heading of 195.

## Still unverified against a real simulator

- Live airport switching, the jump reset, the pause/sim-rate clock and the
  sim-quit exit are covered by deterministic labs only; none has been seen in
  the sim yet (a teleport, a pause, a faster sim rate, quitting MSFS).

These assumptions are built in and need checking on a sim machine (a wrong one
fails quietly, not loudly). Most need a larger airport than SADI (named
taxiways, a tower and ground frequency):

- Parking enums other than 1 and 10 (`parkingNames.ts`).
- Which of several tower frequencies is the one to name in a handoff.
- Taxi and ground handoff behavior in the live app from a ramp spot (only run lined up on the runway so far).
- Runway-type paths that run *along* the runway and extend past its ends
  (SADI: ~850 ft each side): back-taxi routes through them are untested.
- Parking paths (`TAXI_PATH` type 3): START is a taxi point and END is a parking index.
- Hold lines have no runway in the data; the label comes from geometry
  (nearest runway end within 400 ft of a centerline).
- `FREQUENCY` entries: the type codes (5 ground, 6 tower, ...) are documented,
  but some airports have no ground or tower entry, and some towers are marked
  as CTAF (a known navdata problem). With either missing the engine falls back
  to one controller. Approach/departure/center/ATIS frequencies are decoded but
  not used yet.
- Wingspan (for `AircraftState.wingspanFeet`, a SimVar such as `WING SPAN`) is
  not read yet; the engine assumes a light single.
- The transponder code (`AircraftState.transponderCode`, SimVar
  `TRANSPONDER CODE:1`): its unit (BCD) and whether it reads back the four
  digits as typed are assumptions; the engine only uses it when present. The
  simulated aircraft starts on 1200 like a simulator would (`lab:play`
  `/squawk <code|off>`).
- AI traffic fields;
  `PLANE TOUCHDOWN NORMAL VELOCITY`; wind and pressure SimVars.

## Conventions worth preserving

- **The benchmark evaluator stays deliberately dumb.** This was a explicit,
  deliberated decision, not an oversight: no `expectedResponseType` enums,
  no "did it invent an altitude" checkers, no LLM-as-judge. Each scenario
  tests one narrow, well-grounded behavior via simple substring checks; a
  human is expected to read the printed/markdown response for anything
  subtler (that's why every run's response is shown, not just failures). If
  asked to make a scenario "catch" some new failure mode, prefer grounding
  the scenario (add an earlier step or a pilot record that establishes the
  fact) over adding a new kind of automated check.
- **Scenarios must be self-contained and grounded.** If an expectation
  depends on a fact (e.g. "the aircraft was already cleared to land"), an
  earlier step of the scenario has to establish it, not assume it. If a
  scenario is a readback test, the clearance being read back has to actually
  have been issued by the pipeline in a previous step — a pilot line that
  merely *sounds* like a readback with nothing pending doesn't test what it
  claims to.
- **New concern → new file**, following the existing `src/ai/` split
  (per-job folders; within them prompt vs. model config vs. stats vs.
  knowledge loading). Don't let
  `singleCallAtc.ts` or the benchmark runner grow into catch-alls.
- **No comments unless the WHY is genuinely non-obvious.** This codebase is
  otherwise comment-free by convention.
- **Extend `modelConfig.ts`'s `Model` union** rather than using a bare
  string when trying a new Ollama model. Note some model identifiers contain
  `/` and `:` (e.g. `maternion/lfm2.5:8b`) — anything that turns a model name
  into a filename needs to sanitize `:`, `/`, `\`, and `_`
  (`report.ts`'s `sanitizeForFilename`).
- **`npm run build` compiles the whole project**, not just one entry point —
  there's no per-file build. A new script entry is just
  `npm run build && node dist/path/to/file.js` in `package.json`. Anything
  under `src/lab/` is exposed as `lab:<name>`.

## Sanity-checking changes

There's no test framework. `npx tsc --noEmit` is the baseline check after
any edit. For behavior changes to the ATC prompt or knowledge base,
`npm run lab:chat` (single interaction on the legacy single-call path), the stage labs
(`lab:engine`, `lab:memory` need no model; `lab:interpreter`, `lab:renderer` do) or
`npm run lab:benchmark` (full end-to-end suite) are how to validate against the model — reading the printed responses
matters as much as the PASS/FAIL count.
