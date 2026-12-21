"use client";

import { useActionState } from "react";
import { savePayDetailsAction } from "@/lib/actions/staff";
import { BANKS, type PayTo } from "@/lib/vietqr";
import { StaffFormError } from "./StaffFormError";

// Change #64: the bank account the booking site's QR pays into. Empty account number = no QR (pay on the day only).
export function PayToForm({ payTo, payFirst }: { payTo: PayTo | null; payFirst: boolean }) {
  const [state, action, pending] = useActionState(savePayDetailsAction, undefined);
  return (
    <form action={action} className="card" style={{ display: "flex", flexDirection: "column", gap: 10 }} id="pay-by-qr">
      <h2 className="heading sec">pay by QR</h2>
      <p className="muted small" style={{ margin: 0 }}>
        After booking a drop-in, customers are asked to pay now: the booking site shows a QR code for this account with the amount and a
        note such as &ldquo;VILLAGE 3F9A2C&rdquo; filled in. When they tap &ldquo;I&apos;ve paid&rdquo;, the booking shows
        <strong> Says paid by QR</strong>: check the bank for that note, then record the payment as usual. Leave the account number empty to switch QR off.
      </p>
      <label className="check" style={{ alignItems: "flex-start" }}>
        <input type="checkbox" name="payFirst" defaultChecked={payFirst} />
        <span>
          <strong>New customers must pay by QR to confirm a booking.</strong> A customer who has never paid (no payment recorded, no pack)
          booking a class or Open Play online is held &ldquo;pending payment&rdquo; for 30 minutes and only booked once they tap
          &ldquo;I&apos;ve paid&rdquo;. If they can&apos;t pay by QR they tap &ldquo;Contact us&rdquo;: their place is kept until 2 hours before, you get an
          email and a case on the dashboard to call or message them. Not for bookings staff make, free trials, or Open Play within an hour of the start.
        </span>
      </label>
      <div className="field"><label>Bank
        <select name="bankBin" defaultValue={payTo?.bankBin ?? ""}>
          <option value="">Choose…</option>
          {BANKS.map((b) => <option key={b.bin} value={b.bin}>{b.name}</option>)}
        </select>
      </label></div>
      <div className="field"><label>Account number<input name="accountNumber" inputMode="numeric" defaultValue={payTo?.accountNumber ?? ""} /></label></div>
      <div className="field">
        <label>Account holder&apos;s name<input name="accountName" defaultValue={payTo?.accountName ?? ""} /></label>
        <span className="muted small">As the bank shows it, e.g. CONG TY TNHH THE VILLAGE. Test it once by scanning with your own banking app: it should show this name.</span>
      </div>
      <StaffFormError code={state?.error} />
      {state?.ok && <p className="notice notice-ok" role="status">{state.ok}</p>}
      <button className="btn" type="submit" disabled={pending}>{pending ? "Saving…" : "Save QR payment"}</button>
    </form>
  );
}
