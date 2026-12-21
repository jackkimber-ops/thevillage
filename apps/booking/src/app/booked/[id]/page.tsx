import Link from "next/link";
import { notFound } from "next/navigation";
import { getLocale, getTranslations } from "next-intl/server";
import { AddToCalendar } from "@/components/AddToCalendar";
import { googleCalendarUrl } from "@/lib/calendar-links";
import { HomeScreenTip } from "@/components/HomeScreenTip";
import { PayCard } from "@/components/PayCard";
import { TopBar } from "@/components/TopBar";
import { account, data } from "@/lib/data";
import { cancelCutoff } from "@/lib/cutoff";
import { requireCustomer } from "@/lib/guard";
import { formatVnd } from "@/lib/money";
import { formatDayLong, formatTime, formatTimeRange, vnDateKey, formatDayShort, nowMs } from "@/lib/time";

// C9 Booked.
export default async function BookedPage({ params, searchParams }: PageProps<"/booked/[id]">) {
  const { id } = await params;
  const sp = await searchParams;
  const me = await requireCustomer(`/booked/${id}`);
  const t = await getTranslations("booked");
  const locale = await getLocale();
  const [bookings, settings] = await Promise.all([account().myBookings(), data().settings()]);
  const b = bookings.find((x) => x.id === id);
  if (!b) notFound();
  const cutoff = cancelCutoff(b.session.startsAt, settings.cancelCutoffTime);
  const who = [t("you"), ...b.childNames].join(" + ");
  // Change #64: an unpaid drop-in is asked to pay now by QR (when the studio has set up its account).
  // Change #66: a new customer's place is held ("pending payment") until they pay: the screen is a step, not a confirmation yet.
  const pending = b.status === "pending_payment";
  const payNow = b.unpaid && (b.status === "booked" || pending) && settings.payTo !== null && new Date(b.session.endsAt).getTime() > nowMs();
  const holdTime = b.payHoldUntil ? formatTime(b.payHoldUntil, locale) : "";
  return (
    <div className="page">
      <TopBar />
      <main className="page-body" style={{ padding: "16px 20px 24px" }}>
        {!pending && <div className="tick" aria-hidden="true">✓</div>}
        <h1 className="heading" style={{ fontSize: 30 }}>{pending ? t("pendingTitle", { name: me.fullName.split(" ")[0] }) : t("title", { name: me.fullName.split(" ")[0] })}</h1>
        <div className="card">
          <div style={{ fontWeight: 600, fontSize: 17 }}>{b.session.title}</div>
          <div className="muted">{formatDayLong(vnDateKey(b.session.startsAt), locale)} · {formatTimeRange(b.session.startsAt, b.session.endsAt, locale)}</div>
          <div style={{ marginTop: 6 }}>{who}</div>
          <div style={{ marginTop: 8 }}>
            {payNow ? null : b.unpaid ? (
              <span className="row"><span className="tag tag-pay">{t("payOnTheDay")}</span><strong>{formatVnd(b.amountDueVnd, locale)}</strong></span>
            ) : b.packName ? (
              <span className="muted small">{t("fromPack", { n: b.credits, pack: b.packName })}</span>
            ) : null}
          </div>
        </div>
        {payNow && (
          <PayCard payTo={settings.payTo} booking={{ id: b.id, amountDueVnd: b.amountDueVnd, startsAt: b.session.startsAt, saysPaidAt: b.saysPaidAt }}
            guest={false} back={`/booked/${b.id}`} error={typeof sp.payError === "string" ? sp.payError : undefined}
            pending={pending} cantPayAt={b.cantPayAt} holdUntil={b.payHoldUntil} />
        )}
        {pending && <p className="muted small" style={{ margin: 0 }}>{t("pendingBody", { time: holdTime })}</p>}
        {!pending && (
          <>
            <p className="muted small" style={{ margin: 0 }}>
              {nowMs() < cutoff.getTime()
                ? t("freeCancel", { time: formatTime(cutoff, locale), day: formatDayShort(vnDateKey(cutoff), locale) })
                : t("cantCancel")}
              {" "}{t("emailSent")}
            </p>
            <HomeScreenTip />
            <AddToCalendar
          apple={`/bookings/${b.id}/calendar`}
          google={googleCalendarUrl({ title: `${b.session.title} · ${settings.name}`, startsAt: b.session.startsAt, endsAt: b.session.endsAt, location: settings.address, details: t("calendarDetails", { url: `${process.env.APP_URL ?? "https://book.thevillagesaigon.com"}/bookings` }) })}
          labels={{ google: t("addToGoogle"), apple: t("addToApple") }}
        />
          </>
        )}
        <Link className="btn" href="/bookings" style={{ marginTop: "auto" }}>{t("seeBookings")}</Link>
        <Link className="link-center" href="/classes">{t("bookAnother")}</Link>
      </main>
    </div>
  );
}
