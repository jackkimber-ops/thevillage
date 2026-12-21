import Link from "next/link";
import { getLocale, getTranslations } from "next-intl/server";
import { HomeScreenTip } from "@/components/HomeScreenTip";
import { PayCard } from "@/components/PayCard";
import { TopBar } from "@/components/TopBar";
import { account, data } from "@/lib/data";
import { formatDayLong, formatTime, formatTimeRange, vnDateKey } from "@/lib/time";

// C9 for guests: they have no account page to look at, so the confirmation lives in their email.
export default async function GuestBookedPage({ searchParams }: PageProps<"/booked/guest">) {
  const sp = await searchParams;
  const t = await getTranslations("booked");
  const locale = await getLocale();
  const s = typeof sp.session === "string" ? await data().session(sp.session, locale) : null;
  const email = typeof sp.email === "string" ? sp.email : "";
  // Change #64: the guest's unpaid drop-in, so they can pay now by QR.
  const [settings, toPay] = await Promise.all([
    data().settings(),
    typeof sp.booking === "string" ? account().guestBookingToPay(sp.booking) : Promise.resolve(null),
  ]);
  const payNow = toPay !== null && settings.payTo !== null; // classes and Open Play (150,000 per child) alike
  const back = `/booked/guest?${new URLSearchParams({ session: s?.id ?? "", email, booking: toPay?.id ?? "" })}`;
  return (
    <div className="page">
      <TopBar />
      <main className="page-body" style={{ padding: "16px 20px 24px" }}>
        {!toPay?.pending && <div className="tick" aria-hidden="true">✓</div>}
        <h1 className="heading" style={{ fontSize: 30 }}>{toPay?.pending ? t("guestPendingTitle") : t("guestTitle")}</h1>
        {s && (
          <div className="card">
            <div style={{ fontWeight: 600, fontSize: 17 }}>{s.title}</div>
            <div className="muted">{formatDayLong(vnDateKey(s.startsAt), locale)} · {formatTimeRange(s.startsAt, s.endsAt, locale)}</div>
          </div>
        )}
        {payNow && (
          <PayCard payTo={settings.payTo} booking={toPay} guest back={back} error={typeof sp.payError === "string" ? sp.payError : undefined}
            pending={toPay.pending} cantPayAt={toPay.cantPayAt} holdUntil={toPay.payHoldUntil} />
        )}
        <p style={{ margin: 0, lineHeight: 1.5 }}>
          {toPay?.pending ? t("guestPendingBody", { time: toPay.payHoldUntil ? formatTime(toPay.payHoldUntil, locale) : "", email }) : t(payNow ? "guestBodyPay" : "guestBody", { email })}
        </p>
        <HomeScreenTip />
        <Link className="btn" href={`/login?next=${encodeURIComponent("/bookings")}`} style={{ marginTop: "auto" }}>{t("logInToSee")}</Link>
        <Link className="link-center" href="/classes">{t("bookAnother")}</Link>
      </main>
    </div>
  );
}
