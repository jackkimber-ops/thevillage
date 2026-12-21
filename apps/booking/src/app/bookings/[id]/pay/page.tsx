import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { getLocale, getTranslations } from "next-intl/server";
import { PayCard } from "@/components/PayCard";
import { TopBar } from "@/components/TopBar";
import { account, data } from "@/lib/data";
import { requireCustomer } from "@/lib/guard";
import { formatDayLong, formatTimeRange, vnDateKey, nowMs } from "@/lib/time";

// Change #64: pay an unpaid drop-in by QR, from My bookings.
export default async function PayPage({ params, searchParams }: PageProps<"/bookings/[id]/pay">) {
  const { id } = await params;
  const sp = await searchParams;
  await requireCustomer(`/bookings/${id}/pay`);
  const t = await getTranslations("bookings");
  const locale = await getLocale();
  const [bookings, settings] = await Promise.all([account().myBookings(), data().settings()]);
  const b = bookings.find((x) => x.id === id);
  if (!b) notFound();
  const pending = b.status === "pending_payment";
  if (!b.unpaid || (b.status !== "booked" && !pending) || !settings.payTo || new Date(b.session.endsAt).getTime() <= nowMs()) redirect("/bookings");
  return (
    <div className="page">
      <TopBar />
      <main className="page-body" style={{ padding: "16px 20px 24px" }}>
        <div className="card">
          <div style={{ fontWeight: 600, fontSize: 17 }}>{b.session.title}</div>
          <div className="muted">{formatDayLong(vnDateKey(b.session.startsAt), locale)} · {formatTimeRange(b.session.startsAt, b.session.endsAt, locale)}</div>
        </div>
        <PayCard payTo={settings.payTo} booking={{ id: b.id, amountDueVnd: b.amountDueVnd, startsAt: b.session.startsAt, saysPaidAt: b.saysPaidAt }}
          guest={false} back={`/bookings/${b.id}/pay`} startOpen error={typeof sp.payError === "string" ? sp.payError : undefined}
          pending={pending} cantPayAt={b.cantPayAt} holdUntil={b.payHoldUntil} />
        <Link className="link-center" href={`/bookings#booking-${b.id}`}>{t("title")}</Link>
      </main>
    </div>
  );
}
