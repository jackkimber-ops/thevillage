"use client";

import { useState } from "react";
import { useTranslations } from "next-intl";
import { sayCantPayAction, sayPaidAction } from "@/lib/actions/booking";

// Change #64: after booking a drop-in, ask them to confirm it by paying now by QR (VietQR, amount and reference
// filled in). No QR or Vietnamese bank account: no worries, cash on the day. "I've paid" flags the booking for staff,
// who check the bank and record the payment as before.

type Props = {
  bookingId: string;
  guest: boolean;
  back: string;
  amount: string;          // formatted, e.g. "450.000 ₫"
  amountDigits: string;    // for copying, e.g. "450000"
  day: string;             // "Mon 1 Dec"
  qr: string;              // PNG data URL
  reference: string;
  bankName: string;
  accountName: string;
  accountNumber: string;
  saysPaid: boolean;
  error?: string;
  startOpen?: boolean;
  /** Change #66: the booking is held until they pay (a new customer): no cash option, "Contact us" instead. */
  required?: boolean;
  /** They tapped "Contact us": the studio will be in touch. */
  cantPay?: boolean;
  /** When the held place is released, formatted. */
  holdUntil?: string;
};

function Copy({ text }: { text: string }) {
  const t = useTranslations("pay");
  const [done, setDone] = useState(false);
  return (
    <button type="button" className="pay-copy" onClick={() => {
      navigator.clipboard?.writeText(text).then(() => { setDone(true); setTimeout(() => setDone(false), 1500); }, () => {});
    }}>{done ? t("copied") : t("copy")}</button>
  );
}

export function PayByQr(p: Props) {
  const t = useTranslations("pay");
  const [step, setStep] = useState<"ask" | "qr" | "cash">(p.startOpen ? "qr" : "ask");

  if (p.saysPaid) {
    return (
      <div className="card pay-card" data-testid="pay-sent">
        <span className="tag tag-ok" style={{ alignSelf: "flex-start" }}>{t("sentTag")}</span>
        <p style={{ margin: 0 }}>{t("sentBody")}</p>
      </div>
    );
  }

  // Change #66: they asked us to get in touch. The place is kept; they can still pay by QR after all.
  if (p.required && p.cantPay && step !== "qr") {
    return (
      <div className="card pay-card" data-testid="pay-contact">
        <span className="tag tag-new" style={{ alignSelf: "flex-start" }}>{t("contactTag")}</span>
        <p style={{ margin: 0 }}>{t("contactBody", { time: p.holdUntil ?? "" })}</p>
        <button type="button" className="pay-link" onClick={() => setStep("qr")}>{t("qrAfterAll")}</button>
      </div>
    );
  }

  const noQr = p.required ? (
    <form action={sayCantPayAction}>
      <input type="hidden" name="bookingId" value={p.bookingId} />
      <input type="hidden" name="guest" value={p.guest ? "1" : "0"} />
      <input type="hidden" name="back" value={p.back} />
      <button type="submit" className="pay-link">{t("contactUs")}</button>
    </form>
  ) : (
    <button type="button" className="pay-link" onClick={() => setStep("cash")}>{t("noQr")}</button>
  );

  if (step === "cash" && !p.required) {
    return (
      <div className="card pay-card" data-testid="pay-cash">
        <strong>{t("cashTitle")}</strong>
        <p style={{ margin: 0 }}>{t("cashBody", { amount: p.amount, day: p.day })}</p>
        <button type="button" className="pay-link" onClick={() => setStep("qr")}>{t("qrAfterAll")}</button>
      </div>
    );
  }

  if (step === "ask") {
    return (
      <div className="card pay-card" data-testid="pay-ask">
        <strong style={{ fontSize: 18 }}>{p.required ? t("askTitleRequired") : t("askTitle")}</strong>
        <p className="muted" style={{ margin: 0 }}>{p.required ? t("askBodyRequired", { amount: p.amount, time: p.holdUntil ?? "" }) : t("askBody", { amount: p.amount })}</p>
        <button type="button" className="btn" onClick={() => setStep("qr")}>{t("payNow")}</button>
        {noQr}
      </div>
    );
  }

  return (
    <div className="card pay-card" data-testid="pay-qr">
      <strong style={{ fontSize: 18 }}>{t("qrTitle", { amount: p.amount })}</strong>
      {/* eslint-disable-next-line @next/next/no-img-element -- a generated data URL, nothing to optimise */}
      <img src={p.qr} alt={t("qrAlt", { amount: p.amount, bank: p.bankName })} width={240} height={240} className="pay-qr" />
      <p className="muted small" style={{ margin: 0, textAlign: "center" }}>{t("qrHow")}</p>
      <dl className="pay-details">
        <dt>{t("bank")}</dt><dd>{p.bankName}</dd>
        <dt>{t("accountName")}</dt><dd>{p.accountName}</dd>
        <dt>{t("accountNumber")}</dt><dd>{p.accountNumber} <Copy text={p.accountNumber} /></dd>
        <dt>{t("amount")}</dt><dd>{p.amount} <Copy text={p.amountDigits} /></dd>
        <dt>{t("note")}</dt><dd>{p.reference} <Copy text={p.reference} /></dd>
      </dl>
      {p.error && <p className="error-text" role="alert" style={{ margin: 0 }}>{t("error")}</p>}
      <form action={sayPaidAction}>
        <input type="hidden" name="bookingId" value={p.bookingId} />
        <input type="hidden" name="guest" value={p.guest ? "1" : "0"} />
        <input type="hidden" name="back" value={p.back} />
        <button type="submit" className="btn" style={{ width: "100%" }}>{t("iPaid")}</button>
      </form>
      {noQr}
    </div>
  );
}
