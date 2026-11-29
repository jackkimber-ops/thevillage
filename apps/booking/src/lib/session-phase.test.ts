import { describe, expect, it } from "vitest";
import { bookingClosedIn, sessionPhase } from "./session-phase";

const rules = { latestMs: 3600_000, openPlayCloseMs: 1800_000 };
const at = (h: number, m = 0) => Date.UTC(2026, 11, 1, h - 7, m); // Vietnam time, Tue 1 Dec 2026
const session = (kind: string, from: [number, number], to: [number, number]) => ({
  kind, startsAt: new Date(at(...from)).toISOString(), endsAt: new Date(at(...to)).toISOString(),
});

describe("which stage a session is in (change #63)", () => {
  const cls = session("class", [9, 0], [10, 0]);
  it("a class: Book until 1 hour before, then Message us, then in progress, then finished", () => {
    expect(sessionPhase(cls, at(7, 59), rules)).toBe("bookable");
    expect(sessionPhase(cls, at(8, 0), rules)).toBe("bookable"); // the database closes just after
    expect(sessionPhase(cls, at(8, 1), rules)).toBe("last_minute");
    expect(sessionPhase(cls, at(8, 59), rules)).toBe("last_minute");
    expect(sessionPhase(cls, at(9, 0), rules)).toBe("in_progress");
    expect(sessionPhase(cls, at(9, 59), rules)).toBe("in_progress");
    expect(sessionPhase(cls, at(10, 0), rules)).toBe("finished");
  });

  const play = session("open_play", [10, 0], [12, 0]);
  it("Open Play: starting soon from an hour before, happening now, closing soon in the last 30 minutes", () => {
    expect(sessionPhase(play, at(8, 59), rules)).toBe("bookable");
    expect(sessionPhase(play, at(9, 0), rules)).toBe("starting_soon");
    expect(sessionPhase(play, at(9, 59), rules)).toBe("starting_soon");
    expect(sessionPhase(play, at(10, 0), rules)).toBe("live");
    expect(sessionPhase(play, at(11, 30), rules)).toBe("live");
    expect(sessionPhase(play, at(11, 31), rules)).toBe("closing");
    expect(sessionPhase(play, at(11, 59), rules)).toBe("closing");
    expect(sessionPhase(play, at(12, 0), rules)).toBe("finished");
  });

  it("the close time is a setting: 0 keeps Open Play open until the end", () => {
    expect(sessionPhase(play, at(11, 45), { ...rules, openPlayCloseMs: 0 })).toBe("live");
  });

  it("a 3-hour Open Play (Wednesday) is the same", () => {
    const wed = session("open_play", [9, 0], [12, 0]);
    expect(sessionPhase(wed, at(10, 30), rules)).toBe("live");
    expect(sessionPhase(wed, at(11, 40), rules)).toBe("closing");
  });

  it("booking is closed in the last-minute, in-progress, closing and finished stages only", () => {
    expect(["bookable", "starting_soon", "live"].map((p) => bookingClosedIn(p as never))).toEqual([false, false, false]);
    expect(["last_minute", "in_progress", "closing", "finished"].map((p) => bookingClosedIn(p as never))).toEqual([true, true, true, true]);
  });
});
