// Which stage a session is in, for the customer site (change #63). One place, so the list, week, month and class
// page all agree, and the same rules as the database (`_book`): classes close online 1 hour before the start;
// Open Play is a drop-in and stays bookable until 30 minutes (a studio setting) before it ends.
export type SessionPhase =
  | "bookable"      // normal: Book
  | "last_minute"   // class, in the last hour before the start: "Message us" to ask for a spot
  | "in_progress"   // class under way
  | "starting_soon" // Open Play, in the hour before the start: still bookable, "come and join us"
  | "live"          // Open Play on now: still bookable, "happening now"
  | "closing"       // Open Play, the last stretch: no more online booking, "closing soon"
  | "finished";

export const STARTING_SOON_MS = 3600_000;

export function sessionPhase(
  s: { kind: string; startsAt: string; endsAt: string },
  now: number,
  rules: { latestMs: number; openPlayCloseMs: number },
): SessionPhase {
  const start = new Date(s.startsAt).getTime();
  const end = new Date(s.endsAt).getTime();
  if (now >= end) return "finished";
  if (s.kind === "open_play") {
    if (now > end - rules.openPlayCloseMs) return "closing";
    if (now >= start) return "live";
    if (now >= start - STARTING_SOON_MS) return "starting_soon";
    return "bookable";
  }
  if (now > start - rules.latestMs) return now >= start ? "in_progress" : "last_minute";
  return "bookable";
}

/** Online booking is closed in these stages (the Book button goes). */
export const bookingClosedIn = (p: SessionPhase) => p === "last_minute" || p === "in_progress" || p === "closing" || p === "finished";
