import { PilotMessage } from "../../domain/PilotMessage";

export interface ClassificationSample {
  pilot: string;
  lastAtc?: string;
  expected: PilotMessage;
  // The engine decides from the subject alone, so the type is not scored.
  ignoreType?: boolean;
}

const msg = (
  type: PilotMessage["type"],
  runway: string | null,
  subject: PilotMessage["subject"],
  emergency?: PilotMessage["emergency"],
): PilotMessage => ({ type, runway, subject, emergency });

export const samples: ClassificationSample[] = [
  {
    pilot: "Report on downwind, LV-INQ.",
    lastAtc: "LV-INQ, report downwind.",
    expected: msg("readback", null, "downwind"),
  },
  {
    pilot: "Report on base, LV-INQ.",
    lastAtc: "LV-INQ, report base.",
    expected: msg("readback", null, "base"),
  },
  {
    pilot: "Will report final, LV-INQ.",
    lastAtc: "LV-INQ, report final.",
    expected: msg("readback", null, "final"),
  },
  {
    pilot: "Ground, LV-INQ, requesting parking to general aviation.",
    lastAtc: "LV-INQ, Contact ground 121.9.",
    expected: msg("request", null, "parking"),
    ignoreType: true,
  },
  {
    pilot: "Tower, holding short runway 23, ready for departure, LV-INQ.",
    expected: msg("request", "23", "takeoff"),
  },
  {
    pilot: "Tower, lined up runway 23, ready for departure, LV-INQ.",
    lastAtc: "LV-INQ, line up and wait runway 23.",
    expected: msg("request", "23", "takeoff"),
  },
  {
    pilot: "Tower, LV-INQ, ready for departure runway 23.",
    lastAtc: "LV-INQ, hold short runway 23.",
    expected: msg("request", "23", "takeoff"),
  },
  {
    pilot: "Tower, five miles south, request pattern entry runway 23, LV-INQ.",
    expected: msg("request", "23", "pattern_entry"),
  },
  {
    pilot: "LV-INQ, request line up and wait runway 23.",
    expected: msg("request", "23", "line_up"),
  },
  {
    pilot: "Tower, LV-INQ, request full stop landing runway 23.",
    expected: msg("request", "23", "landing"),
  },
  {
    pilot: "Tower, LV-INQ, request touch and go runway 23.",
    expected: msg("request", "23", "landing"),
  },
  {
    pilot: "Tower, request left traffic runway 5, LV-INQ.",
    expected: msg("request", "05", "pattern_entry"),
  },
  {
    pilot: "Tower, requesting climb to 3000 feet, LV-INQ.",
    expected: msg("request", null, "altitude"),
  },
  {
    pilot: "Cleared for takeoff runway 23, LV-INQ.",
    lastAtc: "LV-INQ, cleared for takeoff runway 23.",
    expected: msg("readback", "23", "takeoff"),
  },
  {
    pilot: "Roger, we're cleared for takeoff on runway 23, LV-INQ.",
    lastAtc: "LV-INQ, cleared for takeoff runway 23.",
    expected: msg("readback", "23", "takeoff"),
  },
  {
    pilot: "Wilco, cleared for takeoff runway 23, LV-INQ.",
    lastAtc: "LV-INQ, cleared for takeoff runway 23.",
    expected: msg("readback", "23", "takeoff"),
  },
  {
    pilot: "Cleared for takeoff runway 05, LV-INQ.",
    lastAtc: "LV-INQ, cleared for takeoff runway 23.",
    expected: msg("readback", "05", "takeoff"),
  },
  {
    pilot: "Cleared for takeoff runway 21, LV-INQ.",
    lastAtc: "LV-INQ, cleared for takeoff runway 23.",
    expected: msg("readback", "other", "takeoff"),
  },
  {
    pilot: "Autorizado a despegar pista 21, LV-INQ.",
    lastAtc: "LV-INQ, autorizado a despegar pista 23.",
    expected: msg("readback", "other", "takeoff"),
  },
  {
    pilot: "Cleared to land runway 23, LV-INQ.",
    lastAtc: "LV-INQ, cleared to land runway 23.",
    expected: msg("readback", "23", "landing"),
  },
  {
    pilot: "Climb and maintain 1000, report downwind, LV-INQ.",
    lastAtc: "LV-INQ, climb and maintain 1000 feet, report downwind.",
    expected: msg("readback", null, "altitude"),
  },
  {
    pilot: "Hold short runway 23, LV-INQ.",
    lastAtc: "LV-INQ, hold short runway 23.",
    expected: msg("readback", "23", "hold_short"),
  },
  {
    pilot: "Wilco, LV-INQ.",
    lastAtc: "LV-INQ, report downwind.",
    expected: msg("readback", null, "other"),
  },
  {
    pilot: "Roger.",
    lastAtc: "LV-INQ, wind two three zero at eight knots.",
    expected: msg("readback", null, "other"),
  },
  {
    pilot: "Tower, downwind, LV-INQ.",
    expected: msg("position_report", null, "downwind"),
  },
  {
    pilot: "Tower, currently downwind runway 23, LV-INQ.",
    expected: msg("position_report", "23", "downwind"),
  },
  {
    pilot: "Downwind at 1000 feet, LV-INQ.",
    lastAtc: "LV-INQ, climb and maintain 1000 feet, report downwind.",
    expected: msg("position_report", null, "downwind"),
  },
  {
    pilot: "Tower, turning crosswind, LV-INQ.",
    expected: msg("position_report", null, "crosswind"),
  },
  {
    pilot: "Tower, LV-INQ, turning base runway 23.",
    expected: msg("position_report", "23", "base"),
  },
  {
    pilot: "Tower, final runway 23, full stop, LV-INQ.",
    expected: msg("position_report", "23", "final"),
  },
  {
    pilot: "Tower, short final, LV-INQ.",
    lastAtc: "LV-INQ, cleared to land runway 23.",
    expected: msg("position_report", null, "final"),
  },
  {
    pilot: "Tower, going around, LV-INQ.",
    expected: msg("position_report", null, "go_around"),
  },
  {
    pilot: "Tower, airborne, initial climb, LV-INQ.",
    expected: msg("position_report", null, "airborne"),
  },
  {
    pilot: "Currently climbing through 700 feet, LV-INQ.",
    lastAtc: "LV-INQ, cleared for takeoff runway 23, maintain runway heading, climb and maintain 1000 feet.",
    expected: msg("position_report", null, "altitude"),
  },
  {
    pilot: "Tower, what is my current heading?",
    expected: msg("question", null, "heading"),
  },
  {
    pilot: "Tower, confirm we're airborne.",
    expected: msg("question", null, "airborne"),
  },
  {
    pilot: "Tower, LV-INQ, which runway is active?",
    expected: msg("question", null, "other"),
  },
  {
    pilot: "Tower, can you say the wind?",
    expected: msg("question", null, "weather"),
  },
  {
    pilot: "MAYDAY MAYDAY MAYDAY, LV-INQ, engine failure, 700 feet.",
    expected: msg("emergency", null, "other", { urgency: "mayday", nature: "engine_failure" }),
  },
  {
    pilot: "Pan-pan pan-pan pan-pan, LV-INQ, rough running engine, returning to the field.",
    expected: msg("emergency", null, "other", {
      urgency: "pan_pan",
      nature: "engine_failure",
      intention: "land_at_airport",
    }),
  },
  {
    pilot: "Tower, LV-INQ, we have smoke in the cockpit, declaring an emergency.",
    expected: msg("emergency", null, "other", { urgency: "mayday", nature: "fire" }),
  },
  {
    pilot: "Returning to the field, LV-INQ.",
    lastAtc: "LV-INQ, roger MAYDAY, engine failure. Say intentions.",
    expected: msg("emergency", null, "other", { intention: "land_at_airport" }),
  },
  {
    pilot: "Three souls on board, two hours of fuel, LV-INQ.",
    lastAtc: "LV-INQ, say souls on board and fuel remaining.",
    expected: msg("emergency", null, "other", { soulsOnBoard: 3, fuelEnduranceMinutes: 120 }),
  },
  {
    pilot: "Landing straight ahead, LV-INQ.",
    lastAtc: "LV-INQ, roger MAYDAY, fire. Say intentions.",
    expected: msg("emergency", null, "other", { intention: "land_ahead" }),
  },
  {
    pilot: "Mayday mayday mayday, LV-INQ, passenger unconscious, request priority landing.",
    expected: msg("emergency", null, "landing", {
      urgency: "mayday",
      nature: "medical",
      intention: "land_at_airport",
    }),
  },
  {
    pilot: "Good morning, tower.",
    expected: msg("other", null, "other"),
  },
  {
    pilot: "Requesting clearance to land on 05, LV-INQ.",
    expected: msg("request", "05", "landing"),
  },
  {
    pilot: "Tower, LV-INQ, ready for departure zero five.",
    expected: msg("request", "05", "takeoff"),
  },
  {
    pilot: "Cleared to land two three, LV-INQ.",
    lastAtc: "LV-INQ, cleared to land runway 23.",
    expected: msg("readback", "23", "landing"),
  },
  {
    pilot: "Line up and wait 05, LV-INQ.",
    lastAtc: "LV-INQ, line up and wait runway 05.",
    expected: msg("readback", "05", "line_up"),
  },
  {
    pilot: "Tower, LV-INQ, downwind for 23.",
    expected: msg("position_report", "23", "downwind"),
  },
  {
    pilot: "Torre, LV-INQ, solicito autorización para aterrizar pista 05.",
    expected: msg("request", "05", "landing"),
  },
  {
    pilot: "Torre, LV-INQ, listo para la salida pista 23.",
    expected: msg("request", "23", "takeoff"),
  },
  {
    pilot: "Autorizado a despegar pista 23, LV-INQ.",
    lastAtc: "LV-INQ, autorizado a despegar pista 23.",
    expected: msg("readback", "23", "takeoff"),
  },
  {
    pilot: "Ground, LV-INQ, request taxi for departure.",
    expected: msg("request", null, "taxi"),
  },
  {
    pilot: "Tower, request taxi to runway 23, LV-INQ.",
    expected: msg("request", "23", "taxi"),
  },
  {
    pilot: "Ready for taxi, LV-INQ.",
    expected: msg("request", null, "taxi"),
  },
  {
    pilot: "Torre, solicito rodaje a la pista 23, LV-INQ.",
    expected: msg("request", "23", "taxi"),
  },
  {
    pilot: "LV-INQ, clear of the runway, request taxi to parking.",
    expected: msg("request", null, "parking"),
  },
  {
    pilot: "Request taxi to the ramp, LV-INQ.",
    expected: msg("request", null, "parking"),
  },
  {
    pilot: "Taxi to runway 23 via Charlie, Alpha, Bravo, hold short runway 23, LV-INQ.",
    lastAtc: "LV-INQ, taxi to runway 23 via Charlie, Alpha, Bravo, hold short runway 23.",
    expected: msg("readback", "23", "taxi"),
  },
  {
    pilot: "Taxi to Ramp 1 via Charlie, LV-INQ.",
    lastAtc: "LV-INQ, taxi to Ramp 1 via Charlie.",
    expected: msg("readback", null, "parking"),
  },
  {
    pilot: "Say again the taxi route, LV-INQ.",
    lastAtc: "LV-INQ, taxi to runway 23 via Charlie, Alpha, Bravo, hold short runway 23.",
    expected: msg("question", null, "taxi"),
  },
  {
    pilot: "Thanks, tower.",
    lastAtc: "LV-INQ, wind two three zero at eight knots.",
    expected: msg("other", null, "other"),
  },
  { pilot: "Going to tower 118.1, see you man", lastAtc: "LV-INQ, Contact tower 118.1.", expected: msg("readback", null, "frequency_change"), ignoreType: true },
  { pilot: "Contact tower 118.1, LV-INQ.", lastAtc: "LV-INQ, Contact tower 118.1.", expected: msg("readback", null, "frequency_change"), ignoreType: true },
  { pilot: "Contacting tower on 118.1, LV-INQ.", lastAtc: "LV-INQ, Contact tower 118.1.", expected: msg("readback", null, "frequency_change"), ignoreType: true },
  { pilot: "Switching to ground, good day, LV-INQ.", lastAtc: "LV-INQ, Contact ground 121.9.", expected: msg("readback", null, "frequency_change"), ignoreType: true },
  { pilot: "Pasamos a torre en 118.1, LV-INQ.", lastAtc: "LV-INQ, Contact tower 118.1.", expected: msg("readback", null, "frequency_change"), ignoreType: true },
  { pilot: "Tower, LV-INQ, holding short runway 23.", lastAtc: "LV-INQ, Contact tower 118.1.", expected: msg("position_report", "23", "hold_short") },
  { pilot: "Tower, LV-INQ, good morning.", lastAtc: "LV-INQ, Contact tower 118.1.", expected: msg("other", null, "other") },
];
