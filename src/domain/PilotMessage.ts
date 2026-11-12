export const PILOT_MESSAGE_TYPES = [
  "request",
  "readback",
  "position_report",
  "question",
  "emergency",
  "other",
] as const;

export const PILOT_MESSAGE_SUBJECTS = [
  "takeoff",
  "landing",
  "line_up",
  "taxi",
  "parking",
  "hold_short",
  "pattern_entry",
  "altitude",
  "heading",
  "airborne",
  "crosswind",
  "downwind",
  "base",
  "final",
  "go_around",
  "weather",
  "frequency_change",
  "other",
] as const;

import { EmergencyDetails } from "./Emergency";
import { IntakeJudgement } from "./FlightIntake";

export type PilotMessageType = (typeof PILOT_MESSAGE_TYPES)[number];
export type PilotMessageSubject = (typeof PILOT_MESSAGE_SUBJECTS)[number];

// What the model made of a pilot's reply to a taxi instruction, compared with
// the instruction itself. Only present while such an instruction is waiting
// for its readback.
export interface TaxiReadbackJudgement {
  readsBack: boolean;
  holdShortRepeated: boolean;
  taxiwaysRepeated: string[];
  mentionsOtherTaxiway: boolean;
  runwayMismatch: boolean;
}

export interface PilotMessage {
  type: PilotMessageType;
  runway: string | null;
  subject: PilotMessageSubject;
  emergency?: EmergencyDetails;
  taxiReadback?: TaxiReadbackJudgement;
  intake?: IntakeJudgement;
  // A request to land or join the pattern that came from an aircraft on the
  // ground: it asks to depart for circuits, which is what "local" then means.
  circuits?: boolean;
}
