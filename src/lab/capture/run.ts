import { Runway } from "../../domain/Airport";
import { ReportPoint } from "../../domain/AtcIntent";
import { offsetFromPoint, patternPointFor } from "../../engine/patternPoints";
import { captureVolume, DEFAULT_WINGSPAN_FEET, isWithinReach, leadSecondsFor, Motion } from "../../situation/captureVolume";
import { standardFlight, stageIndexOf } from "../../sim/standardFlight";
import { labAirport } from "../airports";

const failures: string[] = [];

const check = (name: string, ok: boolean, detail = ""): void => {
  console.log(`${ok ? "PASS" : "FAIL"} ${name}`);

  if (!ok) {
    failures.push(name);
    if (detail) console.log(`  ${detail}`);
  }
};

const light: Motion = { groundSpeedKnots: 75, verticalSpeedFeetPerMinute: 0, onGround: false };
const NORMAL = leadSecondsFor("normal");

check(
  "A faster aircraft gets a bigger volume",
  captureVolume({ ...light, groundSpeedKnots: 150 }, NORMAL).radiusFeet > captureVolume(light, NORMAL).radiusFeet,
);
check(
  "A bigger aircraft gets a bigger volume",
  captureVolume({ ...light, wingspanFeet: 200 }, NORMAL).radiusFeet > captureVolume(light, NORMAL).radiusFeet,
);
check(
  "An unknown wingspan is the default light aircraft",
  captureVolume(light, NORMAL).radiusFeet ===
    captureVolume({ ...light, wingspanFeet: DEFAULT_WINGSPAN_FEET }, NORMAL).radiusFeet,
);
check(
  "A more relaxed controller gives more lead: strict < normal < relaxed",
  captureVolume(light, leadSecondsFor("strict")).radiusFeet < captureVolume(light, NORMAL).radiusFeet &&
    captureVolume(light, NORMAL).radiusFeet < captureVolume(light, leadSecondsFor("relaxed")).radiusFeet,
);
check(
  "The vertical band grows with the rate of climb or descent, either way",
  captureVolume({ ...light, verticalSpeedFeetPerMinute: -800 }, NORMAL).halfHeightFeet >
    captureVolume(light, NORMAL).halfHeightFeet &&
    captureVolume({ ...light, verticalSpeedFeetPerMinute: 800 }, NORMAL).halfHeightFeet ===
      captureVolume({ ...light, verticalSpeedFeetPerMinute: -800 }, NORMAL).halfHeightFeet,
);

const radius = captureVolume(light, NORMAL).radiusFeet;

check("The edge of the volume is inside, a foot past it is not", (() => {
  return (
    isWithinReach({ horizontalFeet: radius, verticalFeet: 0 }, light, NORMAL) &&
    !isWithinReach({ horizontalFeet: radius + 1, verticalFeet: 0 }, light, NORMAL)
  );
})());

const ground: Motion = { ...light, groundSpeedKnots: 10, onGround: true };

check(
  "On the ground the volume is a flat disc: an aircraft 100 ft over a ground point is not at it",
  isWithinReach({ horizontalFeet: 50, verticalFeet: 0 }, ground, NORMAL) &&
    !isWithinReach({ horizontalFeet: 50, verticalFeet: 100 }, ground, NORMAL),
);
check(
  "The same height is fine for an aircraft in the air",
  isWithinReach({ horizontalFeet: 50, verticalFeet: 100 }, light, NORMAL),
);
check(
  "A taxiing aircraft's volume is far smaller than a flying one's",
  captureVolume(ground, NORMAL).radiusFeet < captureVolume(light, NORMAL).radiusFeet / 2,
);

const runway = (side: "left" | "right"): Runway => ({ ...labAirport.runways[0], patternSide: side });
const left = patternPointFor("downwind", runway("left"), 1000);
const right = patternPointFor("downwind", runway("right"), 1000);

check("A right-hand pattern mirrors a left-hand one across the runway", left.crossFeet === -right.crossFeet && left.alongFeet === right.alongFeet);
check("The pattern points are where the legs begin, in order around the circuit", (() => {
  const point = (leg: ReportPoint) => patternPointFor(leg, runway("left"), 1000);
  return (
    point("crosswind").crossFeet === 0 &&
    point("downwind").crossFeet < 0 &&
    point("base").alongFeet < 0 &&
    point("base").alongFeet < point("downwind").alongFeet &&
    point("final").aglFeet < point("base").aglFeet
  );
})());

// The simulated flight is the stand-in for a pilot who reaches for the mic as
// a stage ends: the next leg is reported from where the aircraft then is.
const stageEnd = (name: string) => standardFlight[stageIndexOf(name)].endsAt;

const believed = (stage: string, leg: ReportPoint, lead: number): boolean => {
  const at = stageEnd(stage);

  return isWithinReach(
    offsetFromPoint(at, patternPointFor(leg, runway("left"), labAirport.patternAltitudeFeetAgl)),
    {
      groundSpeedKnots: at.groundSpeed,
      verticalSpeedFeetPerMinute: at.verticalSpeedFeetPerMinute,
      onGround: at.onGround,
    },
    lead,
  );
};

check("Take-off ends within reach of the crosswind turn", believed("take off", "crosswind", NORMAL));
check("Crosswind ends within reach of the downwind turn", believed("crosswind", "downwind", NORMAL));
check("Downwind ends within reach of the base turn", believed("downwind", "base", NORMAL));
check(
  "A strict controller does not take downwind from the end of the crosswind leg, a relaxed one does",
  !believed("crosswind", "downwind", leadSecondsFor("strict")) && believed("crosswind", "downwind", leadSecondsFor("relaxed")),
);
check(
  "The start of the climb is not within reach of the downwind turn, nor the end of the take-off of the base turn",
  !believed("take off", "downwind", NORMAL) && !believed("take off", "base", NORMAL),
);

console.log(failures.length === 0 ? "\nAll checks passed." : `\n${failures.length} check(s) failed.`);
process.exitCode = failures.length === 0 ? 0 : 1;
