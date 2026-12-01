# Testing fly tool

Two kinds of testing: **checks** that run by themselves, and **play sessions**
you fly by hand. The second is what finds the problems the first did not think of,
so it records everything for review.

## 1. Checks (no flying)

```
npm run check              # every lab that needs no model, about 10 s, one line each
npm run check -- --model   # also the labs that need Ollama (reading and wording, a few minutes)
npm run lab:benchmark      # the full behavioral benchmark (Ollama, several minutes)
npm run lab:benchmark -- --section Intake
```

A FAIL line shows which scenario broke and what it expected. Run `npm run check`
after any change; it is the fast answer to "did I break something?".

## 2. Playing a session

```
npm run lab:play -- --lab-airports --intake --callsign LV-ETS
```

You are the pilot in a simulated aircraft at the Lab Field, with a second airport,
Harbor Field, 55 nm southwest. Type radio calls as you would say them; commands
start with `/` (`/help`-style list is printed at the start). The ones you will use most:

| Command | What it does |
| --- | --- |
| `/next` | start the next stage of the flight, in real time |
| `/go` | run the stage under way (or the next one) to its end |
| `/advance 30` | let 30 simulated seconds pass |
| `/tune 118.1` | tune COM1 (do it after being told to contact tower or ground) |
| `/depart`, `/cruise`, `/arrive` | leave for Harbor Field instead of flying circuits |
| `/squawk 4521` | set the transponder (it starts on 1200) |
| `/where` | what the controller thinks is going on |
| `/note ...` | **write a note into the log when something feels wrong** |
| `/clear` | make the controller forget you |
| `/quit` | save and leave |

The session is logged automatically: the path is printed when you start and again when you quit
(`data/play-logs/<date>.jsonl`). **To have it reviewed, just say "look at the latest session log"**
(or give the path). A `/note` is kept with where you were and the controller's last words, so
you can say what you expected right when it happens instead of remembering later.

What the log holds: your lines, the controller's replies, what the model made of each of your
lines, what the controller decided and why (clearances in force, the flight plan, who you are
talking to), where the aircraft was, and a position every 5 simulated seconds.

### Repeating a session

```
npm run lab:replay -- latest          # or a path
```

It runs the same inputs again with the current code (the same flags, the same pilot record as
at the start) and shows which transmissions changed, then your notes. Use it to confirm that a
fix does what you expected, with your own session as the test.

### Scenarios worth flying

Each one lists what to look for. Flying them in your own words, mistakes included, is the point.

1. **Circuits with touch and goes.** `LV-ETS for touch and goes`, taxi, `/go`, tune tower when told,
   line up, takeoff, then `/next` / `/go` through the pattern. *Look for:* no questions about
   destination or rules; "report downwind"; "cleared for touch and go" on base; no "vacate" after
   the touch down; the circuit repeating.
2. **A flight to Harbor Field.** Say `heading to Harbor Field, VFR`, fly the departure, then
   `/depart`, `/cruise`, `/go`, `/arrive`. Call the tower on the way in. *Look for:* a squawk and
   a frequency when you leave; "check transponder" if you ignore it (set it with `/squawk`);
   the hand-over to Harbor Field's controller; "report final", "cleared to land", "vacate",
   "contact ground".
3. **Mistakes on the ground.** Read back the taxi route wrongly (wrong runway, a missing hold short,
   a wrong taxiway); call "lined up" while still at the hold line; ask for takeoff from the ramp.
4. **Odd flying.** Say you are going to another airport and then fly the circuit; fly away from your
   destination. *Look for:* one "say intentions" and a sensible reaction to your answer.
5. **An emergency.** `Mayday, LV-ETS, engine failure` in the pattern or on final. *Look for:* what it
   asks, in what order, whether it stays out of your way while you are busy, whether it clears you to land.
6. **Memory.** Fly twice, then `/clear` and fly again. *Look for:* what changes in how the controller
   treats you (strictness, remarks).

## 3. Where things are

- `AGENTS.md` describes every part of the code and every lab (the long reference).
- `src/lab/<name>/run.ts` is the lab `npm run lab:<name>`; `src/lab/benchmark/scenarios.ts` is the benchmark.
- Behavior that needs the model is measured in `lab:interpreter` (reading pilots) and `lab:renderer` (wording).
