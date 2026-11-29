import { MenuLink } from "@/components/RememberPlace";
import Link from "next/link";
import { getLocale, getTranslations } from "next-intl/server";
import type { TimetableEntry } from "@/lib/data";
import { formatVnd } from "@/lib/money";
import { formatDayShort, formatTime, formatTimeRange, vnDateKey } from "@/lib/time";

/**
 * One session in a list: picture, title, time, places (classes) or price (open play), and Book.
 * When the customer is already booked in (bookingId), Book becomes "✓ Booked" and opens that booking.
 */
export async function SessionCard({ s, showDay = false, bookingId, from }: { s: TimetableEntry; showDay?: boolean; bookingId?: string; from?: string }) {
  const t = await getTranslations("session");
  const locale = await getLocale();
  const when = showDay
    ? `${formatDayShort(vnDateKey(s.startsAt), locale)} · ${formatTime(s.startsAt, locale)}`
    : formatTimeRange(s.startsAt, s.endsAt, locale);
  // Open play shows its price; classes say nothing about places until few are left (team feedback 9 Nov).
  const line = s.kind === "open_play" && s.priceVnd !== null ? t("perChild", { price: formatVnd(s.priceVnd, locale) }) : null;
  const hint = s.isFull ? null : placesHint(s, t);
  // Change #63: Open Play says where it is (starting soon / on now / closing soon); a class in its last hour says to message us.
  const status = s.isFull || bookingId ? null
    : s.phase === "starting_soon" ? t("playSoon")
    : s.phase === "live" ? t("playLive")
    : s.phase === "closing" ? t("playClosing", { n: s.minutesLeft })
    : s.phase === "last_minute" ? t("lastMinuteHint")
    : null;
  return (
    <div className="session-card">
      {s.pictureUrl ? (
        <div className="session-pic has-badge">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src={s.pictureUrl} alt="" />
        </div>
      ) : (
        <div className={`session-pic kind-${s.kind}`}>
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src="/brand/icon-house-linen-badge.png" alt="" />
        </div>
      )}
      <div className="session-info">
        <div className="session-title">{s.title}</div>
        <div className="session-meta">{s.instructorName ? `${when} · ${s.instructorName}` : when}</div>
        {line && <div className="session-left">{line}</div>}
        {hint && <div className="session-hint">{hint}</div>}
        {status && <div className={`session-status ${s.phase === "closing" || s.phase === "last_minute" ? "soon" : "live"}`}>{status}</div>}
      </div>
      {bookingId ? (
        <Link className="booked-pill" href={`/bookings#booking-${bookingId}`} aria-label={`${t("booked")}: ${s.title}, ${when}. ${t("seeBooking")}`}>
          ✓ {t("booked")}
        </Link>
      ) : s.isFull ? (
        <span className="full-label">{t("full")}</span>
      ) : s.phase === "last_minute" ? (
        <MenuLink className="btn-small btn-ghost" hash="message-us" aria-label={`${t("messageUs")}: ${s.title}, ${when}`}>{t("messageUs")}</MenuLink>
      ) : s.phase === "in_progress" ? (
        <span className="full-label">{t("inProgress")}</span>
      ) : s.phase === "finished" ? (
        <span className="full-label">{t("finished")}</span>
      ) : s.phase === "closing" ? null : (
        <Link className="btn-small" href={sessionHref(s.id, from)} aria-label={`${t("book")}: ${s.title}, ${when}`}>
          {t("book")}
        </Link>
      )}
    </div>
  );
}

/** A class page link that remembers the timetable view it came from, so Back returns to the same week. */
export function sessionHref(id: string, from?: string) {
  return from ? `/classes/${id}?from=${encodeURIComponent(from)}` : `/classes/${id}`;
}

/** "Last place!", "Only 3 places left", or "Almost full" (Open Play: no number). Null when there's plenty of room. */
export function placesHint(s: Pick<TimetableEntry, "kind" | "placesLeft" | "almostFull">, t: (key: string, values?: Record<string, number>) => string): string | null {
  if (s.kind !== "open_play" && s.placesLeft !== null) return s.placesLeft === 1 ? t("lastPlace") : t("onlyLeft", { left: s.placesLeft });
  return s.almostFull ? t("almostFull") : null;
}
