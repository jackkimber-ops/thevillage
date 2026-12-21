import { getLocale } from "next-intl/server";
import { PayByQr } from "@/components/PayByQr";
import { formatVnd } from "@/lib/money";
import { payByQr } from "@/lib/pay";
import { formatDayShort, formatTime, vnDateKey } from "@/lib/time";
import type { PayTo } from "@/lib/vietqr";

/** Change #64: "confirm your booking by paying now" for an unpaid drop-in. Nothing shows when the studio has no QR set up. */
export async function PayCard(p: {
  payTo: PayTo | null;
  booking: { id: string; amountDueVnd: number; startsAt: string; saysPaidAt: string | null };
  guest: boolean;
  back: string;
  error?: string;
  startOpen?: boolean;
  /** Change #66: a held booking waiting for payment: no cash option; "Contact us" instead. */
  pending?: boolean;
  cantPayAt?: string | null;
  /** When the held place is released. */
  holdUntil?: string | null;
}) {
  if (!p.payTo || p.booking.amountDueVnd <= 0) return null;
  const locale = await getLocale();
  const { qr, reference } = await payByQr(p.payTo, p.booking.amountDueVnd, p.booking.id);
  return (
    <PayByQr
      bookingId={p.booking.id} guest={p.guest} back={p.back}
      amount={formatVnd(p.booking.amountDueVnd, locale)} amountDigits={String(p.booking.amountDueVnd)}
      day={formatDayShort(vnDateKey(p.booking.startsAt), locale)}
      qr={qr} reference={reference}
      bankName={p.payTo.bankName} accountName={p.payTo.accountName} accountNumber={p.payTo.accountNumber}
      saysPaid={p.booking.saysPaidAt !== null} error={p.error} startOpen={p.startOpen}
      required={p.pending} cantPay={Boolean(p.cantPayAt)} holdUntil={p.holdUntil ? formatTime(p.holdUntil, locale) : undefined}
    />
  );
}
