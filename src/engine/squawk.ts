// Codes with a meaning of their own (conspicuity, hijack, radio failure,
// emergency) are never assigned, nor are the ones ending in 00, which are kept
// for blocks of codes.
const NEVER_ASSIGNED = new Set(["0000", "1200", "2000", "7000", "7500", "7600", "7700"]);

// A four-digit octal transponder code from a seed. The same seed gives the
// same code, so the engine stays deterministic; the seed is the flight's own
// clock, so two flights are unlikely to share one.
export const assignSquawk = (seed: number): string => {
  let hash = Math.floor(seed) | 0;

  for (;;) {
    // Without the increment a seed that mixes to zero would stay there.
    hash = (hash + 0x9e3779b9) | 0;
    hash = Math.imul(hash ^ (hash >>> 16), 0x45d9f3b);
    hash = Math.imul(hash ^ (hash >>> 16), 0x45d9f3b);
    hash ^= hash >>> 16;

    const code = ((hash >>> 0) % 4096).toString(8).padStart(4, "0");

    if (!NEVER_ASSIGNED.has(code) && !code.endsWith("00")) {
      return code;
    }
  }
};
