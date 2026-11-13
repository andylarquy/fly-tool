import { Runway } from "../domain/Airport";
import { ReportPoint } from "../domain/AtcIntent";
import { Offset } from "../situation/captureVolume";

// The corners a traffic pattern is flown around, in runway-frame feet (along
// the runway from its threshold, across to the right of its centerline). Pilots
// differ in how wide and how far out they fly, so these are nominal and the
// capture volume around each one absorbs the difference.
const PATTERN_WIDTH_FEET = 4500;
const CROSSWIND_TURN_BEYOND_RUNWAY_END_FEET = 1500;
const BASE_TURN_BEHIND_THRESHOLD_FEET = 1500;
const FINAL_TURN_BEHIND_THRESHOLD_FEET = 3000;
const CROSSWIND_TURN_BELOW_PATTERN_FEET = 300;
const FINAL_TURN_ALTITUDE_FRACTION = 0.5;

export interface PatternPoint {
  alongFeet: number;
  crossFeet: number;
  aglFeet: number;
}

// The point at which each leg begins, which is where it is reported.
export const patternPointFor = (
  leg: ReportPoint,
  runway: Runway,
  patternAltitudeFeetAgl: number,
): PatternPoint => {
  const side = runway.patternSide === "left" ? -1 : 1;
  const beyondEnd = runway.lengthFeet + CROSSWIND_TURN_BEYOND_RUNWAY_END_FEET;

  switch (leg) {
    case "crosswind":
      return {
        alongFeet: beyondEnd,
        crossFeet: 0,
        aglFeet: patternAltitudeFeetAgl - CROSSWIND_TURN_BELOW_PATTERN_FEET,
      };
    case "downwind":
      return { alongFeet: beyondEnd, crossFeet: side * PATTERN_WIDTH_FEET, aglFeet: patternAltitudeFeetAgl };
    case "base":
      return {
        alongFeet: -BASE_TURN_BEHIND_THRESHOLD_FEET,
        crossFeet: side * PATTERN_WIDTH_FEET,
        aglFeet: patternAltitudeFeetAgl,
      };
    case "final":
      return {
        alongFeet: -FINAL_TURN_BEHIND_THRESHOLD_FEET,
        crossFeet: 0,
        aglFeet: patternAltitudeFeetAgl * FINAL_TURN_ALTITUDE_FRACTION,
      };
  }
};

export const offsetFromPoint = (
  aircraft: { alongFeet: number; crossFeet: number; aglFeet: number },
  point: PatternPoint,
): Offset => ({
  horizontalFeet: Math.hypot(aircraft.alongFeet - point.alongFeet, aircraft.crossFeet - point.crossFeet),
  verticalFeet: aircraft.aglFeet - point.aglFeet,
});
