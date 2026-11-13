import { Strictness } from "../domain/ControllerStyle";

const FEET_PER_SECOND_PER_KNOT = 1.6878;

// A light single, which is what the engine assumes until the simulator says
// otherwise.
export const DEFAULT_WINGSPAN_FEET = 36;

const BASE_RADIUS_FEET = 300;
const RADIUS_FEET_PER_FOOT_OF_WINGSPAN = 10;
const AIRBORNE_BASE_HALF_HEIGHT_FEET = 150;
// Nobody floats over a point on the ground.
const GROUND_HALF_HEIGHT_FEET = 30;

// How many seconds ahead of a point a pilot may call it, by how strict the
// controller is.
const LEAD_SECONDS: Record<Strictness, number> = { strict: 8, normal: 15, relaxed: 25 };

export const leadSecondsFor = (strictness: Strictness): number => LEAD_SECONDS[strictness];

export interface Motion {
  groundSpeedKnots: number;
  verticalSpeedFeetPerMinute: number;
  onGround: boolean;
  wingspanFeet?: number;
}

// Where the aircraft is relative to the point: how far across the ground, and
// how far above it (negative is below).
export interface Offset {
  horizontalFeet: number;
  verticalFeet: number;
}

export interface CaptureVolume {
  radiusFeet: number;
  halfHeightFeet: number;
}

// The volume around a reference point inside which the aircraft counts as
// being at it. A bigger or faster aircraft needs more room (it covers the
// distance in the same seconds and turns wider), and an aircraft on the
// ground is held to a flat disc. Heading plays no part: an aircraft in the
// middle of a turn is as close as it is.
export const captureVolume = (motion: Motion, leadSeconds: number): CaptureVolume => {
  const wingspan = motion.wingspanFeet ?? DEFAULT_WINGSPAN_FEET;
  const radiusFeet =
    BASE_RADIUS_FEET +
    wingspan * RADIUS_FEET_PER_FOOT_OF_WINGSPAN +
    motion.groundSpeedKnots * FEET_PER_SECOND_PER_KNOT * leadSeconds;

  const halfHeightFeet = motion.onGround
    ? GROUND_HALF_HEIGHT_FEET
    : AIRBORNE_BASE_HALF_HEIGHT_FEET + (Math.abs(motion.verticalSpeedFeetPerMinute) / 60) * leadSeconds;

  return { radiusFeet, halfHeightFeet };
};

export const isWithinReach = (offset: Offset, motion: Motion, leadSeconds: number): boolean => {
  const volume = captureVolume(motion, leadSeconds);

  return (
    Math.abs(offset.horizontalFeet) <= volume.radiusFeet &&
    Math.abs(offset.verticalFeet) <= volume.halfHeightFeet
  );
};
