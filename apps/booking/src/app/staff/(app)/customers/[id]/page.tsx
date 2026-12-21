import Link from "next/link";
import { notFound } from "next/navigation";
import { Notice } from "@/components/staff/Notice";
import { EditCustomerForm } from "@/components/staff/EditCustomerForm";
import { SellPackForm } from "@/components/staff/SellPackForm";
import { data, staffApi } from "@/lib/data";
import { addPackFromBeforeAction, adjustCreditsAction, countInPackAction, extendPackAction, recordPackPaymentAction, recordPaymentAction, removeChildAction, restoreCreditAction, saveChildAction, setCustomerActiveAction, staffCancelBookingAction } from "@/lib/actions/staff";
import { WAY_LABEL } from "@/lib/contact-ways";
import { formatVnd } from "@/lib/money";
import { requireStaff } from "@/lib/staff-guard";
import { addDays, formatDayShort, formatTime, vnDateKey, thisMonthVn } from "@/lib/time";
import { SaysPaid } from "@/components/staff/SaysPaid";

const CONTACT = { whatsapp: "WhatsApp", zalo: "Zalo", call: "Call" } as const;
const OUTCOME = { contacted: "Contacted", no_answer: "No answer", undone: "Contacted undone, back on the list" } as const;
const STATUS: Record<string, string> = { pending_payment: "Waiting for payment", booked: "Booked", attended: "Attended", no_show: "No-show", cancelled: "Cancelled", late_cancelled: "Late cancellation" };

// "Pack sold and payment recorded. Core & Cuddle (Mon 16 Nov) counted in it: 9 of 10 credits left." (change #40)
function soldMessage(c: NonNullable<Awaited<ReturnType<ReturnType<typeof staffApi>["customer"]>>>, packId: string, lead = "Pack sold and payment recorded") {
  const pack = c.packs.find((p) => p.id === packId);
  if (!pack) return `${lead}.`;
  const on = c.bookings.filter((b) => b.packId === packId).sort((a, b) => a.startsAt.localeCompare(b.startsAt));
  if (on.length === 0) return `${lead}: ${pack.remaining} of ${pack.credits} credits.`;
  const list = on.map((b) => `${b.title} (${formatDayShort(vnDateKey(b.startsAt), "en")})`).join(", ");
  return `${lead}. ${list} ${on.length === 1 ? "is" : "are"} counted in it: ${pack.remaining} of ${pack.credits} credits left.`;
}

type Booking = NonNullable<Awaited<ReturnType<ReturnType<typeof staffApi>["customer"]>>>["bookings"][number];

// Managers: count a drop-in (up to 30 days back) in the customer's pack, e.g. they bought a pack after the class
// (change #55). The database picks the pack and refuses if none covers it.
function CountInPack({ b, back }: { b: Booking; back: string }) {
  return (
    <details className="count-in-pack">
      <summary className="small-link">Count in a pack</summary>
      <form action={countInPackAction} className="staff-actions" style={{ marginTop: 6 }}>
        <input type="hidden" name="bookingId" value={b.id} />
        <input type="hidden" name="back" value={back} />
        {b.paid && (
          <label className="small" style={{ display: "flex", gap: 6, alignItems: "flex-start" }}>
            <input type="checkbox" name="removePayment" />
            <span>They didn&apos;t pay this drop-in separately: remove the {formatVnd(b.amountDueVnd, "en")} payment</span>
          </label>
        )}
        <button className="sbtn2 sbtn-sm" type="submit">Use a credit from their pack</button>
      </form>
    </details>
  );
}

// S5 Customer profile (with S6 Sell a pack for managers).
export default async function CustomerPage({ params, searchParams }: PageProps<"/staff/customers/[id]">) {
  const { id } = await params;
  const sp = await searchParams;
  const me = await requireStaff();
  const api = staffApi();
  const c = await api.customer(id);
  if (!c) notFound();
  const [packs, prices, contacts, paidToday] = await Promise.all([
    me.role === "manager" ? api.packTypes() : Promise.resolve([]), data().dropInPrices(), api.contactHistory(id),
    me.role === "manager" ? api.paidDropInsToday(id) : Promise.resolve([]),
  ]);
  const today = vnDateKey(new Date());
  const back = `/staff/customers/${id}`;
  const upcoming = c.bookings.filter((b) => b.status === "booked" && new Date(b.startsAt) > new Date());
  const history = c.bookings.filter((b) => !upcoming.includes(b)).slice(0, 15);
  const canCount = (b: Booking) => me.role === "manager" && !b.packId && !b.freeTrial && ["booked", "attended"].includes(b.status)
    && vnDateKey(b.startsAt) >= addDays(today, -30) && c.packs.some((p) => p.remaining > 0);
  const ok = sp.packpaid ? `Payment recorded: ${formatVnd(Number(sp.packpaid), "en")}.` : sp.counted ? "Counted in their pack." : sp.added ? "Customer added." : sp.sold ? soldMessage(c, String(sp.sold)) : sp.prior ? soldMessage(c, String(sp.prior), "Pack added, no payment recorded") : sp.extended ? "Pack extended." : sp.adjusted ? `Credits adjusted: ${sp.adjusted} left on the pack.` : sp.booked ? "Booked in." : sp.updated ? "Details saved." : sp.child ? "Child saved." : sp.child_removed ? "Child removed."
    : sp.deactivated ? "Customer deactivated: they can't be booked in until reactivated." : sp.reactivated ? "Customer reactivated." : null;
  const monthYear = (d: string) => new Intl.DateTimeFormat("en-GB", { timeZone: "UTC", month: "short", year: "numeric" }).format(new Date(`${d}T00:00:00Z`));

  return (
    <>
      <Link href="/staff/customers" className="small-link">← Customers</Link>
      <div className="staff-head">
        <div>
          <h1 className="heading">{c.fullName}{c.deactivated && <span className="tag tag-warn" style={{ marginLeft: 8, verticalAlign: "middle" }}>Deactivated</span>}</h1>
          <div className="muted small">{[c.phone, c.email, `prefers ${CONTACT[c.preferredContact]}`].filter(Boolean).join(" · ")}</div>
          {c.needsReview && <p className="notice notice-error" style={{ marginTop: 8 }}>Check this customer: a guest booking matched them by email, but the phone matches someone else.</p>}
        </div>
        {!c.deactivated && (
          <div className="staff-actions">
            <Link className="sbtn" href={`/staff/book?customer=${c.customerId}`}>Book in</Link>
            {me.role === "manager" && !c.hadFreeTrial && <Link className="sbtn2" href={`/staff/book?customer=${c.customerId}&trial=1`}>Give free trial</Link>}
          </div>
        )}
      </div>
      <Notice error={sp.error} ok={ok} />
      <div className="grid-2">
        <div style={{ display: "flex", flexDirection: "column", gap: 22 }}>
          <section className="card">
            <div className="staff-head" style={{ alignItems: "baseline" }}>
              <h2 className="heading sec" style={{ margin: 0 }}>packs</h2>
              {c.packs.length > 0 && (
                <span><strong style={{ fontSize: 20 }}>{c.packs.filter((p) => p.lastDay >= today).reduce((n, p) => n + p.remaining, 0)}</strong> <span className="small">credits left in total</span></span>
              )}
            </div>
            {c.packs.length === 0 && <p className="muted" style={{ marginTop: 0 }}>No packs.</p>}
            {c.packs.map((p) => (
              <div key={p.id} className="list-row">
                <span><strong>{p.name}</strong><br /><span className="muted small">{p.lastDay < today ? "Expired" : "Expires"} {formatDayShort(p.lastDay, "en")} {p.lastDay.slice(0, 4)}{me.role === "manager" && p.paidVnd > 0 ? ` · Paid ${formatVnd(p.paidVnd, "en")}` : ""}</span></span>
                <span><strong style={{ fontSize: 20 }}>{p.remaining}</strong> <span className="small">of {p.credits} left</span></span>
                {p.extensions.length > 0 && (
                  <div className="muted small" style={{ flexBasis: "100%" }}>
                    {p.extensions.map((e, i) => (
                      <div key={i}>Extended {formatDayShort(vnDateKey(e.at), "en")}{e.by ? ` by ${e.by}` : ""}: {formatDayShort(e.from, "en")} → {formatDayShort(e.to, "en")}{e.reason ? ` (${e.reason})` : ""}</div>
                    ))}
                  </div>
                )}
                {me.role === "manager" && (
                  <details className="extend-pack">
                    <summary className="sbtn2 sbtn-sm">Extend</summary>
                    <form action={extendPackAction} className="staff-actions">
                      <input type="hidden" name="packId" value={p.id} />
                      <input type="hidden" name="back" value={back} />
                      <label className="small">New last day{" "}
                        <input type="date" name="newLastDay" required className="small-input"
                          min={addDays(p.lastDay, 1)} defaultValue={addDays(p.lastDay < today ? today : p.lastDay, 30)} />
                      </label>
                      <input name="reason" placeholder="Reason" required className="small-input" aria-label="Reason for extending" />
                      <button className="sbtn sbtn-sm" type="submit">Extend pack</button>
                    </form>
                  </details>
                )}
                {me.role === "manager" && (
                  <details className="extend-pack">
                    <summary className="sbtn2 sbtn-sm">Record payment</summary>
                    <form action={recordPackPaymentAction} className="staff-actions">
                      <input type="hidden" name="packId" value={p.id} />
                      <input type="hidden" name="back" value={back} />
                      <input name="amount" required inputMode="numeric" placeholder="Amount, e.g. 750k" className="small-input" aria-label={`Payment amount for ${p.name}`} />
                      <select name="method" aria-label={`Payment method for ${p.name}`} className="small-select">
                        <option value="qr">QR</option><option value="transfer">Transfer</option><option value="cash">Cash</option>
                      </select>
                      <input name="note" placeholder="Note (optional)" className="small-input" aria-label="Payment note" />
                      <button className="sbtn sbtn-sm" type="submit">Record payment</button>
                    </form>
                  </details>
                )}
                {me.role === "manager" && (
                  <details className="extend-pack">
                    <summary className="sbtn2 sbtn-sm">Adjust credits</summary>
                    <form action={adjustCreditsAction} className="staff-actions">
                      <input type="hidden" name="packId" value={p.id} />
                      <input type="hidden" name="back" value={back} />
                      <select name="direction" aria-label={`Add or take away credits on ${p.name}`} className="small-select">
                        <option value="add">Add</option><option value="remove">Take away</option>
                      </select>
                      <input type="number" name="credits" min={1} max={100} defaultValue={1} required className="small-input" style={{ width: 70 }} aria-label="Number of credits" />
                      <input name="reason" placeholder="Reason" required className="small-input" aria-label="Reason for adjusting" />
                      <button className="sbtn sbtn-sm" type="submit">Save</button>
                    </form>
                  </details>
                )}
              </div>
            ))}
            {!c.deactivated && (
              <p className="muted small" style={{ margin: "10px 0 0" }}>
                Coming for one class? There&apos;s no pack to sell: tap <strong>Book in</strong> and pick the class. It&apos;s pay on the day
                {prices.classVnd ? ` (${formatVnd(prices.classVnd, "en")})` : ""}. Record the payment at check-in, or, if they pay before the day,
                with <strong>Record</strong> next to the booking under Upcoming bookings.
              </p>
            )}
            {me.role === "manager" && (
              <details open={Boolean(sp.sell)} style={{ marginTop: 12 }}>
                <summary className="sbtn2" style={{ display: "inline-flex", listStyle: "none" }}>Sell a pack</summary>
                <div style={{ marginTop: 12 }}><SellPackForm customerId={c.customerId} packs={packs} today={today} paidToday={paidToday} /></div>
              </details>
            )}
            {me.role === "manager" && !c.deactivated && (
              <details style={{ marginTop: 12 }}>
                <summary className="small-link">Add a pack bought before the app</summary>
                <form action={addPackFromBeforeAction} style={{ display: "flex", flexDirection: "column", gap: 10, marginTop: 10 }}>
                  <input type="hidden" name="customerId" value={c.customerId} />
                  <p className="muted small" style={{ margin: 0 }}>For a pack paid before The Village opened. No payment is recorded. Their unpaid bookings move onto it.</p>
                  <div className="field">
                    <label htmlFor="prior-pack">Pack they bought</label>
                    <select id="prior-pack" name="packTypeId" required defaultValue="">
                      <option value="" disabled>Choose a pack…</option>
                      {packs.map((p) => <option key={p.id} value={p.id}>{p.name} ({p.credits} classes)</option>)}
                    </select>
                  </div>
                  <div className="field"><label htmlFor="prior-from">Valid from (the day it started)</label><input id="prior-from" name="validFrom" type="date" required max={today} /></div>
                  <div className="field"><label htmlFor="prior-left">Credits left</label><input id="prior-left" name="creditsLeft" type="number" min={1} max={100} required /></div>
                  <button className="sbtn" type="submit" style={{ alignSelf: "flex-start" }}>Add pack (no payment)</button>
                </form>
              </details>
            )}
          </section>
          <section className="card">
            <h2 className="heading sec">children</h2>
            {c.children.length === 0 && <p className="muted" style={{ margin: 0 }}>None added.</p>}
            {c.children.map((k) => (
              <div key={k.id} className="list-row">
                <span>{k.name}</span>
                <span className="muted small">{k.birthMonth ? `born ${monthYear(k.birthMonth)}` : "birth month not given"}</span>
                <details className="extend-pack">
                  <summary className="sbtn2 sbtn-sm">Change</summary>
                  <form action={saveChildAction} className="staff-actions">
                    <input type="hidden" name="customerId" value={c.customerId} />
                    <input type="hidden" name="childId" value={k.id} />
                    <input name="name" defaultValue={k.name} required className="small-input" aria-label={`Name of ${k.name}`} />
                    <input name="birthMonth" type="month" max={thisMonthVn()} defaultValue={k.birthMonth?.slice(0, 7) ?? ""} className="small-input" aria-label={`Month and year of birth of ${k.name} (optional)`} />
                    <button className="sbtn sbtn-sm" type="submit">Save</button>
                  </form>
                  <form action={removeChildAction} className="staff-actions">
                    <input type="hidden" name="customerId" value={c.customerId} />
                    <input type="hidden" name="childId" value={k.id} />
                    <button className="sbtn2 sbtn-sm" type="submit">Remove {k.name}</button>
                  </form>
                </details>
              </div>
            ))}
            {c.children.length < 3 && (
              <details style={{ marginTop: 12 }}>
                <summary className="sbtn2" style={{ display: "inline-flex", listStyle: "none" }}>+ Add a child</summary>
                <form action={saveChildAction} className="staff-actions" style={{ marginTop: 10 }}>
                  <input type="hidden" name="customerId" value={c.customerId} />
                  <input name="name" placeholder="Child's name" required className="small-input" aria-label="Child's name" />
                  <input name="birthMonth" type="month" max={thisMonthVn()} className="small-input" aria-label="Month and year of birth (optional)" />
                  <button className="sbtn sbtn-sm" type="submit">Add child</button>
                </form>
              </details>
            )}
          </section>
          <section className="card">
            <details>
              <summary className="sbtn2" style={{ display: "inline-flex", listStyle: "none" }}>Edit details</summary>
              <EditCustomerForm c={c} />
            </details>
            {me.role === "manager" && (
              <form action={setCustomerActiveAction} style={{ marginTop: 14 }}>
                <input type="hidden" name="customerId" value={c.customerId} />
                <input type="hidden" name="active" value={c.deactivated ? "1" : "0"} />
                <button className={c.deactivated ? "sbtn" : "sbtn2"} type="submit">{c.deactivated ? "Reactivate customer" : "Deactivate customer"}</button>
                <p className="muted small" style={{ margin: "6px 0 0" }}>
                  {c.deactivated ? "They can be booked in again once reactivated." : "Stops new bookings (online and by staff). Their history and packs are kept."}
                </p>
              </form>
            )}
          </section>
        </div>
        <div style={{ display: "flex", flexDirection: "column", gap: 22 }}>
          <section className="card">
            <h2 className="heading sec">upcoming bookings</h2>
            {upcoming.length === 0 && <p className="muted" style={{ margin: 0 }}>None.</p>}
            {upcoming.map((b) => (
              <div key={b.id} className="list-row">
                <span>
                  <Link href={`/staff/sessions/${b.sessionId}`}><strong>{b.title}</strong></Link> · {formatDayShort(vnDateKey(b.startsAt), "en")} {formatTime(b.startsAt, "en")}
                  {b.childNames.length > 0 && ` · + ${b.childNames.join(", ")}`}
                  <br />
                  {b.freeTrial ? <span className="tag tag-new">Free trial</span> : b.unpaid && !b.paid ? <><span className="tag tag-pay">Pay on the day · {formatVnd(b.amountDueVnd, "en")}</span>{b.saysPaidAt && <> <SaysPaid bookingId={b.id} amountVnd={b.amountDueVnd} /></>}</> : b.unpaid && b.paid ? <span className="tag tag-ok">Paid · {formatVnd(b.amountDueVnd, "en")}</span> : <span className="muted small">{b.credits} credit · {b.packName}</span>}
                </span>
                <div className="staff-actions">
                  {/* Paid before the day (e.g. by transfer): managers record it here instead of at check-in. */}
                  {me.role === "manager" && b.unpaid && !b.paid && !b.freeTrial && (
                    <form action={recordPaymentAction} className="staff-actions">
                      <input type="hidden" name="customerId" value={c.customerId} />
                      <input type="hidden" name="bookingId" value={b.id} />
                      <input type="hidden" name="amount" value={b.amountDueVnd} />
                      <input type="hidden" name="paidFor" value="drop_in" />
                      <input type="hidden" name="back" value={back} />
                      <select name="method" aria-label={`Payment method for ${b.title}`} className="small-select">
                        <option value="qr">QR</option><option value="transfer">Transfer</option><option value="cash">Cash</option>
                      </select>
                      <button className="sbtn sbtn-sm" type="submit">Record {formatVnd(b.amountDueVnd, "en")}</button>
                    </form>
                  )}
                  <form action={staffCancelBookingAction}>
                    <input type="hidden" name="bookingId" value={b.id} />
                    <input type="hidden" name="back" value={back} />
                    <button className="sbtn2 sbtn-sm" type="submit">Cancel</button>
                  </form>
                  {canCount(b) && <CountInPack b={b} back={back} />}
                </div>
              </div>
            ))}
          </section>
          <section className="card">
            <h2 className="heading sec">history</h2>
            {history.length === 0 && <p className="muted" style={{ margin: 0 }}>Nothing yet.</p>}
            {history.map((b) => (
              <div key={b.id} className="list-row">
                <span>
                  {b.title} · {formatDayShort(vnDateKey(b.startsAt), "en")} · <span className="muted">{STATUS[b.status]}</span>
                  {["booked", "attended"].includes(b.status) && (
                    <span className="muted small"> · {b.freeTrial ? "Free trial" : b.packId ? `${b.credits} credit · ${b.packName}` : b.paid ? `Paid ${formatVnd(b.amountDueVnd, "en")}` : `Drop-in, unpaid ${formatVnd(b.amountDueVnd, "en")}`}</span>
                  )}
                </span>
                {canCount(b) && <CountInPack b={b} back={back} />}
                {me.role === "manager" && b.credits > 0 && ["late_cancelled", "no_show"].includes(b.status) && (
                  <form action={restoreCreditAction} className="staff-actions">
                    <input type="hidden" name="bookingId" value={b.id} />
                    <input type="hidden" name="back" value={back} />
                    <input name="reason" placeholder="Reason" required className="small-input" aria-label="Reason for restoring" />
                    <button className="sbtn2 sbtn-sm" type="submit">Restore credit</button>
                  </form>
                )}
              </div>
            ))}
          </section>
          {contacts.length > 0 && (
            <section className="card">
              <h2 className="heading sec">getting in touch</h2>
              {contacts.slice(0, 20).map((l, i) => (
                <div key={i} className="list-row">
                  <span>
                    {formatDayShort(vnDateKey(l.at), "en")} {formatTime(l.at, "en")} · {OUTCOME[l.outcome]}{l.way ? ` (${WAY_LABEL[l.way]})` : ""}{l.staffName ? ` by ${l.staffName}` : ""}
                    <span className="muted"> · about {l.title}, {formatDayShort(vnDateKey(l.startsAt), "en")}</span>
                  </span>
                </div>
              ))}
            </section>
          )}
          {me.role === "manager" && c.ledger.length > 0 && (
            <section className="card" style={{ overflowX: "auto" }}>
              <h2 className="heading sec">credit history</h2>
              <table>
                <thead><tr><th>When</th><th>What</th><th>Credits</th><th>Pack</th></tr></thead>
                <tbody>
                  {c.ledger.slice(0, 20).map((l, i) => (
                    <tr key={i}><td>{formatDayShort(vnDateKey(l.at), "en")} {formatTime(l.at, "en")}</td><td>{l.kind === "adjust" ? `Adjusted by a manager: ${l.reason}` : l.reason}</td><td>{l.amount > 0 ? `+${l.amount}` : l.amount}</td><td>{l.packName}</td></tr>
                  ))}
                </tbody>
              </table>
            </section>
          )}
        </div>
      </div>
    </>
  );
}
