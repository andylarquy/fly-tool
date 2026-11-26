import { ReportPoint } from "./AtcIntent";
import { EmergencyState } from "./Emergency";
import { FlightIntake } from "./FlightIntake";
import { PilotMessage } from "./PilotMessage";
import { ControllerPosition } from "./Frequency";
import { TaxiState } from "./Taxi";
import { RemarkKind } from "./Remark";
import { Clearance } from "./Clearance";

// The code assigned at the release, and how the controller has followed it up.
export interface SquawkWatch {
  code: string;
  sinceMs: number;
  reminders: number;
  contact?: boolean;
}

export interface EngineState {
  runway: string;
  clearances: Clearance[];
  expectedReport?: ReportPoint;
  contacted: boolean;
  position?: ControllerPosition;
  awaitingGroundHandoff?: boolean;
  awaitingCheckIn?: ControllerPosition;
  taxi?: TaxiState;
  remarksMade: RemarkKind[];
  lastRemarkAtMs?: number;
  airspaceEnteredAtMs?: number;
  emergency?: EmergencyState;
  intake?: FlightIntake;
  circuits?: boolean;
  released?: boolean;
  squawk?: SquawkWatch;
  intentionsQueried?: boolean;
  awaitingIntentions?: boolean;
  deferred?: PilotMessage;
}
