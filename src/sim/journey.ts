import { Runway } from "../domain/Airport";
import { GeoPoint } from "../domain/GeoPoint";
import { normalizeAngleDegrees, pointFromRunwayFrame, runwayOffset } from "../utils/geo";
import { pathThrough } from "./pathFollower";
import { RunwayFrameSpec } from "./runwayFrame";
import { FlightStage, standardFlight, stageIndexOf } from "./standardFlight";

const FEET_PER_NAUTICAL_MILE = 6076.12;

const airborne = (
  alongFeet: number,
  crossFeet: number,
  aglFeet: number,
  headingOffsetDegrees: number,
  verticalSpeedFeetPerMinute: number,
  groundSpeed: number,
): RunwayFrameSpec => ({
  alongFeet,
  crossFeet,
  aglFeet,
  headingOffsetDegrees,
  groundSpeed,
  verticalSpeedFeetPerMinute,
  onGround: false,
});

const CRUISE_AGL_FEET = 3000;
const CRUISE_KNOTS = 130;
const TURN_ONTO_COURSE_FEET = 3000;
// Where the straight-in approach begins on the destination's final, so the
// flight is inside its airspace for a good while before it lands.
export const JOIN_FINAL_NAUTICAL_MILES = 14;

// The point on a runway's extended centerline from which an aircraft flies
// straight in.
export const joinFinalPoint = (runway: Runway): GeoPoint =>
  pointFromRunwayFrame(runway.threshold, runway.trueHeading, -JOIN_FINAL_NAUTICAL_MILES * FEET_PER_NAUTICAL_MILE, 0);

// From where the departure ends, in the departure runway's frame, straight to
// the point where the destination's final begins: a turn onto the course, then
// level at cruise altitude.
export const cruiseStage = (departure: Runway, from: RunwayFrameSpec, destination: Runway): FlightStage => {
  const target = runwayOffset(departure.threshold, departure.trueHeading, joinFinalPoint(destination));
  const heading = normalizeAngleDegrees(
    (Math.atan2(target.crossFeet - from.crossFeet, target.alongFeet - from.alongFeet) * 180) / Math.PI,
  );
  const radians = (heading * Math.PI) / 180;
  const path = pathThrough(from, [
    airborne(
      from.alongFeet + TURN_ONTO_COURSE_FEET * Math.cos(radians),
      from.crossFeet + TURN_ONTO_COURSE_FEET * Math.sin(radians),
      CRUISE_AGL_FEET,
      heading,
      0,
      CRUISE_KNOTS - 10,
    ),
    airborne(target.alongFeet, target.crossFeet, CRUISE_AGL_FEET, heading, 0, CRUISE_KNOTS),
  ]);

  return {
    name: "cruise",
    description: `fly on course to ${JOIN_FINAL_NAUTICAL_MILES} nm from the destination's runway`,
    path,
    endsAt: path[path.length - 1].to,
  };
};

// In the destination runway's frame, down the extended centerline to where the
// standard flight's final stage ends, so the landing stage follows from it.
export const straightInStage = (from: RunwayFrameSpec): FlightStage => {
  const finalEnd = standardFlight[stageIndexOf("final")].endsAt;
  const path = pathThrough(from, [
    airborne(-70000, 0, 2800, 0, -200, 125),
    airborne(-50000, 0, 2200, 0, -300, 115),
    airborne(-30000, 0, 1600, 0, -300, 100),
    airborne(-18000, 0, 1000, 0, -300, 85),
    airborne(-9000, 0, 720, 0, -300, 75),
    airborne(-2500, 0, 440, 0, -500, 68),
    airborne(-1200, 0, 160, 0, -500, 65),
    finalEnd,
  ]);

  return {
    name: "straight in",
    description: "descend and fly the approach straight in",
    path,
    endsAt: path[path.length - 1].to,
  };
};
