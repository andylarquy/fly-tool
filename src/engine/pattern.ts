import { ReportPoint } from "../domain/AtcIntent";
import { FlightPhase } from "../domain/FlightPhase";
import { PilotMessageSubject } from "../domain/PilotMessage";
import { Runway } from "../domain/Airport";
import { isWithinReach, Motion } from "../situation/captureVolume";
import { offsetFromPoint, patternPointFor } from "./patternPoints";

const REPORT_POINTS: readonly ReportPoint[] = [
  "crosswind",
  "downwind",
  "base",
  "final",
];

const REPORT_AFTER: Record<ReportPoint, ReportPoint | undefined> = {
  crosswind: "downwind",
  downwind: "base",
  base: "final",
  final: undefined,
};

const NEXT_REPORT_FOR_PHASE: Partial<Record<FlightPhase, ReportPoint>> = {
  [FlightPhase.Upwind]: "downwind",
  [FlightPhase.Crosswind]: "downwind",
  [FlightPhase.Downwind]: "base",
  [FlightPhase.Base]: "final",
};

// A pilot already turning onto the next leg may report it before the derived
// phase has committed, so the next leg counts as compatible too.
const COMPATIBLE_CLAIMS: Partial<Record<FlightPhase, ReportPoint[]>> = {
  [FlightPhase.Upwind]: ["crosswind"],
  [FlightPhase.Crosswind]: ["crosswind", "downwind"],
  [FlightPhase.Downwind]: ["downwind", "base"],
  [FlightPhase.Base]: ["base", "final"],
  [FlightPhase.Final]: ["final"],
};

const PHASE_OF_POINT: Record<ReportPoint, FlightPhase> = {
  crosswind: FlightPhase.Crosswind,
  downwind: FlightPhase.Downwind,
  base: FlightPhase.Base,
  final: FlightPhase.Final,
};

// The aircraft really is on the leg the pilot names, so this is a position
// report whatever the classifier called it.
export const isOnNamedLeg = (subject: PilotMessageSubject, phase: FlightPhase): boolean => {
  const point = REPORT_POINTS.find((candidate) => candidate === subject);

  return (
    (point !== undefined && PHASE_OF_POINT[point] === phase) ||
    (subject === "airborne" && phase === FlightPhase.Upwind)
  );
};

const LEG_ORDER: Partial<Record<FlightPhase, number>> = {
  [FlightPhase.Upwind]: 0,
  [FlightPhase.Crosswind]: 1,
  [FlightPhase.Downwind]: 2,
  [FlightPhase.Base]: 3,
  [FlightPhase.Final]: 4,
};

export interface PatternPlace {
  aircraft: { alongFeet: number; crossFeet: number; aglFeet: number };
  motion: Motion;
  runway: Runway;
  patternAltitudeFeetAgl: number;
  leadSeconds: number;
}

// Pilots report a leg a little before reaching it, as they come up to the
// turn. The aircraft counts as there when it is within reach of the point
// where the leg begins (see `captureVolume`: a faster or bigger aircraft gets
// more room, a more relaxed controller gives more lead).
const isWithinReachOfLeg = (leg: ReportPoint, place: PatternPlace): boolean =>
  isWithinReach(
    offsetFromPoint(place.aircraft, patternPointFor(leg, place.runway, place.patternAltitudeFeetAgl)),
    place.motion,
    place.leadSeconds,
  );

// The claim names a leg the aircraft has not reached and is not close to: the
// pilot is repeating the instruction to report it (the small model files that
// as a position report) or is well ahead of themselves. A pilot already
// turning onto the leg, or within reach of the turn onto the very next one,
// is reporting.
export const isClaimPremature = (
  claimed: ReportPoint,
  phase: FlightPhase,
  pending: FlightPhase | undefined,
  place: PatternPlace,
): boolean => {
  const current = LEG_ORDER[phase];
  const ahead = current === undefined ? 0 : (LEG_ORDER[PHASE_OF_POINT[claimed]] ?? 0) - current;

  return (
    ahead > 0 &&
    pending !== PHASE_OF_POINT[claimed] &&
    !(ahead === 1 && isWithinReachOfLeg(claimed, place))
  );
};

export const asReportPoint = (
  subject: PilotMessageSubject,
): ReportPoint | undefined => REPORT_POINTS.find((point) => point === subject);

export const reportAfter = (point: ReportPoint): ReportPoint | undefined =>
  REPORT_AFTER[point];

export const nextReportForPhase = (
  phase: FlightPhase,
): ReportPoint | undefined => NEXT_REPORT_FOR_PHASE[phase];

export const isClaimCompatible = (
  claimed: ReportPoint,
  phase: FlightPhase,
): boolean => COMPATIBLE_CLAIMS[phase]?.includes(claimed) ?? false;
