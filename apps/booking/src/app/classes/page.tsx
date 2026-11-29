import Link from "next/link";
import { getLocale, getTranslations } from "next-intl/server";
import { BackIcon, NextIcon } from "@/components/Icons";
import { RememberClassesView } from "@/components/RememberPlace";
import { SessionCard, sessionHref } from "@/components/SessionCard";
import { TabBar } from "@/components/TabBar";
import { TopBar } from "@/components/TopBar";
import { account, data, type TimetableEntry } from "@/lib/data";
import { myBookedSessions } from "@/lib/my-booked";
import {
  addDays, addMonths, formatDayLong, formatMonth, formatTime, formatWeekRange, isDateKey, monthStart,
  nowMs, vnDateKey, vnDayStart, weekStart,
} from "@/lib/time";

type View = "list" | "week" | "month";
type Filter = "all" | "classes" | "open-play";

function first(v: string | string[] | undefined) {
  return Array.isArray(v) ? v[0] : v;
}

// C4 / C4b / C4c: the timetable as a week list (default), a 7-day grid or a month calendar.
export default async function ClassesPage({ searchParams }: PageProps<"/classes">) {
  const sp = await searchParams;
  const t = await getTranslations("timetable");
  const locale = await getLocale();
  const db = data();
  const [settings, me, booked] = await Promise.all([db.settings(), account().me(), myBookedSessions()]);

  const view: View = ["week", "month"].includes(first(sp.view) ?? "") ? (first(sp.view) as View) : "list";
  // The All / Classes / Open play pills are on every view and stay picked when the view changes (team feedback 2 Nov).
  const filter: Filter = ["classes", "open-play"].includes(first(sp.filter) ?? "") ? (first(sp.filter) as Filter) : "all";
  const today = vnDateKey(new Date());
  const lastBookable = addDays(today, settings.bookingWindowDays);
  const requested = first(sp.date);
  // The first day with sessions (team feedback 8 Nov: before opening, new visitors clicked through empty weeks).
  // Opens there and doesn't go back before it; once sessions run, that's today, as before.
  const upcoming = await db.timetable(new Date(), vnDayStart(addDays(lastBookable, 1)));
  const firstDay = upcoming.filter((s) => new Date(s.endsAt).getTime() > nowMs()).map((s) => vnDateKey(s.startsAt)).sort()[0];
  const startDay = firstDay && firstDay > today ? firstDay : today;
  const anchor = isDateKey(requested) && requested >= startDay && requested <= lastBookable ? requested : startDay;

  const href = (params: Record<string, string | undefined>) => {
    const q = new URLSearchParams();
    const merged = { view: view === "list" ? undefined : view, filter: filter === "all" ? undefined : filter, ...params };
    for (const [k, v] of Object.entries(merged)) if (v) q.set(k, v);
    const s = q.toString();
    return s ? `/classes?${s}` : "/classes";
  };

  // The day tapped in Month, if any.
  const day = view === "month" && isDateKey(first(sp.day)) ? first(sp.day) : undefined;
  // This exact view (week, month day, filter), for the class page's Back button and the filter pills.
  const place = { date: anchor === startDay ? undefined : anchor, day };
  const here = href(place);
  // The day being looked at, so another view opens on it (team feedback 2 Nov: Month 26 Nov, then List, shows that week).
  const focus = day && day >= today ? (day <= lastBookable ? day : lastBookable) : anchor;

  const keep = (s: TimetableEntry) =>
    filter === "all" || (filter === "classes" ? s.kind === "class" || s.kind === "workshop" : s.kind === "open_play");

  const nav = (
    <nav className="segmented" aria-label={t("viewLabel")}>
      {(["list", "week", "month"] as const).map((v) => (
        <Link key={v} href={href({ view: v === "list" ? undefined : v, date: focus === startDay ? undefined : focus })} aria-current={view === v ? "page" : undefined}>
          {t(`views.${v}`)}
        </Link>
      ))}
    </nav>
  );

  const pills = (
    <nav className="pills" aria-label={t("filterLabel")}>
      {(["all", "classes", "open-play"] as const).map((f) => (
        <Link key={f} className="pill" href={href({ ...place, filter: f === "all" ? undefined : f })} aria-current={filter === f ? "page" : undefined}>
          {t(`filters.${f}`)}
        </Link>
      ))}
    </nav>
  );

  // M1: say when the studio is closed in the week or month on screen.
  const rangeFrom = view === "month" ? monthStart(anchor) : weekStart(anchor);
  const rangeTo = view === "month" ? addDays(addMonths(monthStart(anchor), 1), -1) : addDays(weekStart(anchor), 6);
  const closures = await db.closures(rangeFrom, rangeTo);
  const closedNote = closures.map((c) => (
    <p key={c.id} className="closed-note" role="status">
      {t("closed", { days: c.startsOn === c.endsOn ? formatDayLong(c.startsOn, locale) : `${formatDayLong(c.startsOn, locale)} – ${formatDayLong(c.endsOn, locale)}`, reason: c.reason })}
    </p>
  ));

  let body: React.ReactNode;
  if (view === "month") {
    const start = monthStart(anchor);
    const next = addMonths(start, 1);
    const sessions = (await db.timetable(vnDayStart(start), vnDayStart(next))).filter(keep);
    const selected = isDateKey(first(sp.day)) ? first(sp.day)! : anchor;
    body = (
      <>
        <Stepper
          label={formatMonth(start, locale)}
          prev={start > monthStart(startDay) ? href({ view: "month", date: addMonths(start, -1) < startDay ? undefined : addMonths(start, -1) }) : null}
          next={next <= lastBookable ? href({ view: "month", date: next }) : null}
          prevLabel={t("prevMonth")}
          nextLabel={t("nextMonth")}
        />
        {pills}
        <MonthGrid start={start} sessions={sessions} today={today} lastBookable={lastBookable} selected={selected}
          dayHref={(d) => href({ view: "month", date: start === monthStart(startDay) ? undefined : start, day: d })} locale={locale} />
        <Legend kind="month" types={typesOf(sessions)} />
        <h2 className="day-label">{formatDayLong(selected, locale)}</h2>
        {sessions.filter((s) => vnDateKey(s.startsAt) === selected).map((s) => <SessionCard key={s.id} s={s} bookingId={booked.get(s.id)} from={here} />)}
        {selected > lastBookable && <p className="empty">{t("opensLater")}</p>}
        {selected <= lastBookable && !sessions.some((s) => vnDateKey(s.startsAt) === selected) && <p className="empty">{t("nothingThisDay")}</p>}
      </>
    );
  } else if (view === "week") {
    const monday = weekStart(anchor);
    const sessions = (await db.timetable(vnDayStart(monday), vnDayStart(addDays(monday, 7)))).filter(keep);
    body = (
      <>
        <Stepper
          label={formatWeekRange(monday, locale)}
          prev={monday > weekStart(startDay) ? href({ view: "week", date: addDays(monday, -7) < startDay ? undefined : addDays(monday, -7) }) : null}
          next={addDays(monday, 7) <= lastBookable ? href({ view: "week", date: addDays(monday, 7) }) : null}
          prevLabel={t("prevWeek")}
          nextLabel={t("nextWeek")}
        />
        {pills}
        <WeekGrid monday={monday} today={today} sessions={sessions} booked={booked} locale={locale} from={here} />
        <Legend kind="week" />
      </>
    );
  } else {
    // List: one calendar week, Monday to Sunday (change list #4). Sessions already over are left out,
    // so this week starts from today; "See next week" at the bottom moves on.
    const monday = weekStart(anchor);
    const end = addDays(monday, 7);
    const sessions = (await db.timetable(vnDayStart(monday), vnDayStart(end))).filter(keep);
    const days = Array.from({ length: 7 }, (_, i) => addDays(monday, i))
      .map((d) => ({ d, items: sessions.filter((s) => vnDateKey(s.startsAt) === d && new Date(s.endsAt) > new Date()) }))
      .filter((x) => x.items.length > 0);
    const weekHref = (m: string) => href({ date: m <= startDay ? undefined : m });
    const nextHref = end <= lastBookable ? weekHref(end) : null;
    body = (
      <>
        <Stepper
          label={formatWeekRange(monday, locale)}
          prev={monday > weekStart(startDay) ? weekHref(addDays(monday, -7)) : null}
          next={nextHref}
          prevLabel={t("prevWeek")}
          nextLabel={t("nextWeek")}
        />
        {pills}
        {days.length === 0 && <p className="empty">{t("nothingThisWeek")}</p>}
        {days.map(({ d, items }) => (
          <section key={d} style={{ display: "flex", flexDirection: "column", gap: 10 }}>
            <h2 className="day-label">{formatDayLong(d, locale)}</h2>
            {items.map((s) => <SessionCard key={s.id} s={s} bookingId={booked.get(s.id)} from={here} />)}
          </section>
        ))}
        {nextHref && <Link className="btn-secondary" href={nextHref}>{t("seeNextWeek")}</Link>}
      </>
    );
  }

  return (
    <div className="page">
      <TopBar />
      <main className="page-body">
        <h1 className="heading" style={{ fontSize: 28 }}>{me ? t("greeting", { name: me.fullName.split(" ")[0].toLowerCase() }) : t("title")}</h1>
        {nav}
        {closedNote}
        {body}
      </main>
      <TabBar current="classes" />
      <RememberClassesView url={here} />
    </div>
  );
}

function Stepper({ label, prev, next, prevLabel, nextLabel }: { label: string; prev: string | null; next: string | null; prevLabel: string; nextLabel: string }) {
  return (
    <div className="stepper">
      {prev ? <Link className="icon-button" href={prev} aria-label={prevLabel}><BackIcon /></Link> : <span className="icon-button disabled" aria-hidden="true"><BackIcon /></span>}
      <strong>{label}</strong>
      {next ? <Link className="icon-button" href={next} aria-label={nextLabel}><NextIcon /></Link> : <span className="icon-button disabled" aria-hidden="true"><NextIcon /></span>}
    </div>
  );
}

type TypeLook = { id: string; name: string; kind: TimetableEntry["kind"]; pictureUrl: string | null };

/** The class types in a list of sessions, once each, in timetable order. */
function typesOf(sessions: TimetableEntry[]): TypeLook[] {
  const seen = new Map<string, TypeLook>();
  for (const s of sessions) {
    if (!seen.has(s.sessionTypeId)) seen.set(s.sessionTypeId, { id: s.sessionTypeId, name: s.typeName, kind: s.kind, pictureUrl: s.pictureUrl });
  }
  return [...seen.values()];
}

/** A class type's badge (change list #5), or the old coloured dot for a type without one. */
function TypeMark({ type }: { type: TypeLook }) {
  return type.pictureUrl
    // eslint-disable-next-line @next/next/no-img-element
    ? <img className="mini-badge" src={type.pictureUrl} alt="" />
    : <span className={`dot dot-${type.kind}`} />;
}

async function Legend({ kind, types = [] }: { kind: "week" | "month"; types?: TypeLook[] }) {
  const t = await getTranslations("timetable.legend");
  if (kind === "month") {
    return (
      <div className="legend">
        {types.filter((x) => x.kind !== "private_hire").map((x) => <span key={x.id}><TypeMark type={x} />{x.name}</span>)}
        <span className="muted">{t("greyLater")}</span>
      </div>
    );
  }
  return (
    <div className="legend">
      <span><span className="swatch kind-class" />{t("class")}</span>
      <span><span className="swatch kind-open_play" />{t("openPlay")}</span>
      <span><span className="swatch swatch-full" />{t("full")}</span>
    </div>
  );
}

async function WeekGrid({ monday, today, sessions, booked, locale, from }: {
  monday: string; today: string; sessions: TimetableEntry[]; booked: Map<string, string>; locale: string; from: string;
}) {
  const t = await getTranslations("session");
  // Team feedback (3 Nov): 1-hour classes were too short for their names. Hours with sessions are taller;
  // hours nobody uses (the lunch gap, quiet mornings) shrink to a thin strip instead of empty space.
  const PX = 64; // an hour with sessions: room for the time and a name on up to 3 lines
  const GAP = 14; // an hour with none
  const hourOf = (iso: string) => {
    const [h, m] = formatTime(iso, "en").split(":").map(Number);
    return h + m / 60;
  };
  // From the first class to the end of the last (team feedback 30 Oct: no big empty afternoon).
  const starts = sessions.map((s) => Math.floor(hourOf(s.startsAt)));
  const ends = sessions.map((s) => Math.ceil(hourOf(s.endsAt)));
  const startHour = starts.length ? Math.min(...starts) : 8;
  const endHour = Math.max(startHour + 4, ...ends);
  const used = (h: number) => sessions.some((s) => hourOf(s.startsAt) < h + 1 && hourOf(s.endsAt) > h);
  const hours: number[] = [];
  for (let h = startHour; h < endHour; h++) hours.push(h);
  const rowHeight = (h: number) => (sessions.length === 0 || used(h) ? PX : GAP);
  /** Distance from the top of the grid for a time of day (hours, e.g. 9.5). */
  const y = (t: number) => {
    let top = 0;
    for (const h of hours) {
      if (t >= h + 1) top += rowHeight(h);
      else if (t > h) top += (t - h) * rowHeight(h);
    }
    return top;
  };
  const height = y(endHour);
  const days = Array.from({ length: 7 }, (_, i) => addDays(monday, i));
  const dayFmt = new Intl.DateTimeFormat(locale === "vi" ? "vi-VN" : "en-GB", { timeZone: "UTC", weekday: "short" });

  return (
    <div className="week-grid">
      <span />
      {days.map((d) => (
        <div key={d} className={`week-day${d === today ? " today" : ""}`}>
          {dayFmt.format(new Date(`${d}T00:00:00Z`))}
          <strong>{Number(d.slice(8))}</strong>
        </div>
      ))}
      <div style={{ position: "relative", height }}>
        {hours.filter((h) => rowHeight(h) === PX).map((h) => <span key={h} className="week-hour" style={{ top: y(h) - 6 }}>{h}</span>)}
      </div>
      {days.map((d) => (
        <div key={d} className="week-col" style={{ height }}>
          {sessions.filter((s) => vnDateKey(s.startsAt) === d).map((s) => {
            const top = y(hourOf(s.startsAt)) + 1;
            const h = y(hourOf(s.endsAt)) - y(hourOf(s.startsAt)) - 2;
            const time = formatTime(s.startsAt, locale);
            const isBooked = booked.has(s.id);
            const label = `${s.title}, ${time}${isBooked ? `, ${t("booked")}` : s.isFull ? `, ${t("full")}` : ""}`;
            const style = { top, height: h };
            const closed = !isBooked && (s.isFull || (s.bookingClosed && s.phase !== "last_minute"));
            return closed ? (
              <div key={s.id} className="week-block swatch-full" style={style} aria-label={label}><span className="week-time">{time}</span><b>{s.title}</b></div>
            ) : (
              <Link key={s.id} className={`week-block kind-${s.kind}${isBooked ? " booked" : ""}`} style={style} href={sessionHref(s.id, from)} aria-label={label}>
                <span className="week-time">{time}</span>
                <b>{isBooked && "✓ "}{s.title}</b>
              </Link>
            );
          })}
        </div>
      ))}
    </div>
  );
}

async function MonthGrid({ start, sessions, today, lastBookable, selected, dayHref, locale }: {
  start: string; sessions: TimetableEntry[]; today: string; lastBookable: string; selected: string; dayHref: (d: string) => string; locale: string;
}) {
  const t = await getTranslations("timetable");
  const lead = (new Date(`${start}T00:00:00Z`).getUTCDay() + 6) % 7;
  const daysInMonth = new Date(Date.UTC(Number(start.slice(0, 4)), Number(start.slice(5, 7)), 0)).getUTCDate();
  const dow = new Intl.DateTimeFormat(locale === "vi" ? "vi-VN" : "en-GB", { timeZone: "UTC", weekday: "narrow" });
  const names = Array.from({ length: 7 }, (_, i) => dow.format(new Date(Date.UTC(2026, 10, 2 + i)))); // a Monday
  return (
    <div className="month-grid">
      {names.map((n, i) => <span key={i} className="month-dow" aria-hidden="true">{n}</span>)}
      {Array.from({ length: lead }, (_, i) => <span key={`b${i}`} aria-hidden="true" />)}
      {Array.from({ length: daysInMonth }, (_, i) => {
        const d = addDays(start, i);
        const types = typesOf(sessions.filter((s) => vnDateKey(s.startsAt) === d)).filter((x) => x.kind !== "private_hire");
        const later = d > lastBookable;
        const past = d < today;
        const cls = `month-cell${d === selected ? " selected" : ""}${later || past ? " later" : ""}`;
        const aria = `${formatDayLong(d, locale)}${later ? `, ${t("opensLater")}` : ""}`;
        return (
          <Link key={d} className={cls} href={dayHref(d)} aria-label={aria} aria-current={d === selected ? "date" : undefined}>
            <span>{i + 1}</span>
            <span className="dots">
              {!later && !past && types.slice(0, 3).map((x) => <TypeMark key={x.id} type={x} />)}
            </span>
          </Link>
        );
      })}
    </div>
  );
}
