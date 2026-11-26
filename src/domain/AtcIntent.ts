import { PatternSide } from "./Airport";
import { ClearanceKind } from "./Clearance";
import { EmergencyNature, EmergencyQuestion, EmergencyUrgency } from "./Emergency";
import { ControllerPosition } from "./Frequency";
import { FlightPhase } from "./FlightPhase";
import { TaxiDestination, TaxiInstructionReason, TaxiLeg } from "./Taxi";
import { Remark } from "./Remark";

export type ReportPoint = "crosswind" | "downwind" | "base" | "final";

export type AtcIntent =
  | {
      type: "issue_clearance";
      clearance: ClearanceKind;
      runway: string;
      expectReport?: ReportPoint;
    }
  | {
      type: "instruct";
      instruction:
        | "report"
        | "enter_pattern"
        | "go_around"
        | "vacate_runway"
        | "hold_short"
        | "hold_position";
      runway?: string;
      patternSide?: PatternSide;
      altitudeFeetAgl?: number;
      expectReport?: ReportPoint;
      touchdownFeetPerMinute?: number;
    }
  | { type: "correct_readback"; clearance: ClearanceKind; runway: string }
  | { type: "advise"; topic: "heading" | "airborne"; value: number | boolean }
  | {
      type: "query";
      query: "say_again" | "say_intentions" | "confirm_position" | "full_readback";
      claimed?: ReportPoint | "hold_short" | "lined_up";
      observed?: FlightPhase;
    }
  | {
      type: "taxi_instruction";
      reason: TaxiInstructionReason;
      destination: TaxiDestination;
      legs: TaxiLeg[];
      holdShort?: string;
      crossFirst?: string;
    }
  | { type: "handoff"; to: ControllerPosition; frequencyMhz: number }
  | { type: "check_in_reply"; position: ControllerPosition; holdShort?: string }
  | { type: "remark"; remark: Remark }
  | { type: "acknowledge"; kind: "readback_correct" | "courtesy" }
  | {
      type: "emergency_response";
      urgency: EmergencyUrgency;
      nature?: EmergencyNature;
      ask: EmergencyQuestion[];
    }
  | {
      type: "unable";
      reason: "no_information" | "not_supported" | "no_route" | "ifr_not_available";
    }
  | { type: "intake_question"; ask: "destination" | "rules" | "both" }
  | { type: "intake_clarify"; options: string[] }
  | { type: "flight_plan_accepted"; destination: string; local: boolean }
  | { type: "radar_contact" }
  | { type: "check_squawk"; squawk: string }
  | {
      type: "release";
      squawk: string;
      contact?: { type: "departure" | "approach"; frequencyMhz: number };
    };
