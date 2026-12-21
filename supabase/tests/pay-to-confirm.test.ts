// Change #66: new customers must pay by QR to confirm a booking; "Can't pay by QR? Contact us" holds the place for staff.
import { describe, expect, it } from "vitest";
import { inTx, TYPES, PACKS } from "./db";

type Db = Parameters<Parameters<typeof inTx>[0]>[0];
type Who = Parameters<Db["book"]>[0];

// The studio's QR set up (the rule is off without it).
const withQr = (db: Db) =>
  db.su("update public.studio_settings set pay_bank_bin = '970407', pay_bank_name = 'Techcombank', pay_account_number = '4722242606', pay_account_name = 'THE VILLAGE'");
const notes = async (db: Db, bookingId: string) =>
  (await db.su("select kind::text k from public.notifications where booking_id = $1 order by id", [bookingId])).map((r) => r.k as string);
const status = async (db: Db, id: string) => (await db.booking(id)).status as string;
const guestSql = "select public.book_as_guest($1, $2, $3, $4, 'whatsapp', 'en', '[]'::jsonb) as id";

describe("pay to confirm: who has to pay by QR", () => {
  it("a new customer's drop-in is held, counts toward capacity and says nothing to anyone yet", () =>
    inTx(async (db) => {
      await withQr(db);
      const c = await db.customer();
      const s = await db.session({ capacity: 1 });
      const id = await db.book(c.user!, s);
      const b = await db.booking(id);
      expect(b).toMatchObject({ status: "pending_payment", pay_first: true, unpaid: true, amount_due_vnd: "450000" });
      expect(new Date(b.pay_hold_until).getTime() - Date.now()).toBeGreaterThan(29 * 60_000);
      expect(new Date(b.pay_hold_until).getTime() - Date.now()).toBeLessThan(31 * 60_000);
      expect(await notes(db, id)).toEqual([]); // no confirmation, no studio alert
      // The place is held: a second customer can't take it.
      expect(await db.fails((await db.customer()).user!, "select public.book_session($1)", [s])).toBe("session_full");
      // Not on rosters or reminders (those look for 'booked').
      expect((await db.su("select count(*)::int n from public.bookings where session_id = $1 and status = 'booked'", [s]))[0].n).toBe(0);
    }));

  it("not for: someone who has paid before, a pack holder, staff booking them in, a free trial, a studio with no QR, or when switched off", () =>
    inTx(async (db) => {
      const manager = await db.staff("manager");
      // No QR set up: the old behaviour.
      const none = await db.customer();
      expect(await status(db, await db.book(none.user!, await db.session()))).toBe("booked");

      await withQr(db);
      // Has paid before (a payment on record).
      const regular = await db.customer();
      await db.as(manager, "select public.record_payment($1, 450000, 'qr', 'other')", [regular.customerId]);
      expect(await status(db, await db.book(regular.user!, await db.session()))).toBe("booked");
      // Has a pack: books with a credit, nothing to pay.
      const pack = await db.customer();
      await db.sellPack(manager, pack.customerId, PACKS.ten);
      expect(await db.booking(await db.book(pack.user!, await db.session()))).toMatchObject({ status: "booked", credits: 1 });
      // Staff booking someone in (online and guest bookings only).
      const walkIn = await db.customer();
      expect(await status(db, await db.book(manager, await db.session(), { customerId: walkIn.customerId }))).toBe("booked");
      // A free trial given by a manager.
      const trial = await db.customer();
      expect(await status(db, await db.book(manager, await db.session(), { customerId: trial.customerId, freeTrial: true }))).toBe("booked");
      // Switched off in Settings.
      await db.su("update public.studio_settings set pay_first_new_customers = false");
      expect(await status(db, await db.book((await db.customer()).user!, await db.session()))).toBe("booked");
    }));

  it("Open Play: held when booked ahead, but a new customer popping in within the hour just books", () =>
    inTx(async (db) => {
      await withQr(db);
      const c = await db.customer();
      const kid = await db.child(c.customerId);
      const ahead = await db.session({ type: TYPES.openPlay, title: "Open Play", minutes: 120 });
      const id = await db.book(c.user!, ahead, { childIds: [kid], parents: 1 });
      expect(await db.booking(id)).toMatchObject({ status: "pending_payment", amount_due_vnd: "150000" });
    }));

  it("Open Play within an hour of the start is a normal pay-on-arrival booking", () =>
    inTx(async (db) => {
      await withQr(db);
      const c = await db.customer();
      const kid = await db.child(c.customerId);
      const soon = await db.session({ type: TYPES.openPlay, title: "Open Play", startsIn: "30 minutes", minutes: 120, exact: true });
      expect(await status(db, await db.book(c.user!, soon, { childIds: [kid], parents: 1 }))).toBe("booked");
    }));

  it("guests are held too", () =>
    inTx(async (db) => {
      await withQr(db);
      const [{ id }] = await db.su(guestSql, [await db.session(), "Guest Pay", "+84900000101", "guest101@example.com"]);
      expect(await db.booking(id)).toMatchObject({ status: "pending_payment", source: "guest", pay_first: true });
    }));

  it("a guest with a held place can't hold a second one", () =>
    inTx(async (db) => {
      await withQr(db);
      await db.su(guestSql, [await db.session(), "Guest Two", "+84900000104", "guest104@example.com"]);
      expect(await db.fails("service", guestSql, [await db.session(), "Guest Two", "+84900000104", "guest104@example.com"])).toBe("guest_unpaid_limit");
    }));
});

describe("pay to confirm: I've paid, Contact us, staff, and releasing holds", () => {
  it("\"I've paid\" confirms the booking: confirmation and studio alert go out, and it is on the check-the-bank list straight away", () =>
    inTx(async (db) => {
      await withQr(db);
      const manager = await db.staff("manager");
      const c = await db.customer();
      const id = await db.book(c.user!, await db.session());
      await db.as(c.user!, "select public.say_paid($1)", [id]);
      const b = await db.booking(id);
      expect(b).toMatchObject({ status: "booked", paid_at: null, unpaid: true, pay_hold_until: null });
      expect(b.says_paid_at).not.toBeNull();
      expect(await notes(db, id)).toEqual(["booking_confirmation", "staff_alert"]);
      const [alert] = await db.su("select payload from public.notifications where booking_id = $1 and kind = 'staff_alert'", [id]);
      expect(alert.payload).toMatchObject({ event: "booked", paid_first: true, says_paid: true });
      expect(alert.payload.reference).toMatch(/^VILLAGE [0-9A-F]{6}$/);
      // Class is days away, but a booking made under this rule is checked at once.
      expect((await db.as(manager, "select booking_id from public.says_paid_to_check()")).map((r) => r.booking_id)).toContain(id);
      // Someone else's booking can't be flagged.
      const other = await db.customer();
      const id2 = await db.book(other.user!, await db.session());
      expect(await db.fails(c.user!, "select public.say_paid($1)", [id2])).toBe("booking_not_found");
    }));

  it("a guest's \"I've paid\" confirms it too", () =>
    inTx(async (db) => {
      await withQr(db);
      const [{ id }] = await db.su(guestSql, [await db.session(), "Guest Paid", "+84900000102", "guest102@example.com"]);
      await db.su("select public.guest_say_paid($1)", [id]);
      expect(await db.booking(id)).toMatchObject({ status: "booked", pay_hold_until: null });
      expect(await notes(db, id)).toContain("booking_confirmation");
    }));

  it("\"Can't pay by QR? Contact us\": the place is held until 2 hours before, the studio is alerted, and it tops the get-in-touch list", () =>
    inTx(async (db) => {
      await withQr(db);
      const manager = await db.staff("manager");
      const c = await db.customer();
      const s = await db.session({ startsIn: "3 days", exact: true });
      const id = await db.book(c.user!, s);
      await db.as(c.user!, "select public.say_cant_pay($1)", [id]);
      const b = await db.booking(id);
      expect(b.status).toBe("pending_payment");
      expect(b.cant_pay_at).not.toBeNull();
      const [{ start }] = await db.su("select starts_at start from public.sessions where id = $1", [s]);
      expect(new Date(b.pay_hold_until).getTime()).toBe(new Date(start).getTime() - 2 * 3600_000);
      expect(await notes(db, id)).toEqual(["staff_alert"]);
      const [alert] = await db.su("select payload from public.notifications where booking_id = $1", [id]);
      expect(alert.payload).toMatchObject({ event: "cant_pay" });
      const list = await db.as(manager, "select booking_id, cant_pay_at from public.contact_list()");
      expect(list[0].booking_id).toBe(id); // first
      expect(list[0].cant_pay_at).not.toBeNull();
      // Tapping again doesn't alert twice.
      await db.as(c.user!, "select public.say_cant_pay($1)", [id]);
      expect((await notes(db, id)).length).toBe(1);
      // Someone who has merely started booking (no Contact us) is not on the list.
      const quiet = await db.book((await db.customer()).user!, await db.session());
      expect((await db.as(manager, "select booking_id from public.contact_list()")).map((r) => r.booking_id)).not.toContain(quiet);
    }));

  it("a guest can tap Contact us too", () =>
    inTx(async (db) => {
      await withQr(db);
      const [{ id }] = await db.su(guestSql, [await db.session(), "Guest Help", "+84900000103", "guest103@example.com"]);
      await db.su("select public.guest_say_cant_pay($1)", [id]);
      expect((await db.booking(id)).cant_pay_at).not.toBeNull();
    }));

  it("staff sort it out: recording a payment confirms it; or confirm it as pay on the day (managers only)", () =>
    inTx(async (db) => {
      await withQr(db);
      const manager = await db.staff("manager");
      const instructor = await db.staff("instructor", { access: "all_customers" });
      const a = await db.customer();
      const paid = await db.book(a.user!, await db.session());
      await db.as(a.user!, "select public.say_cant_pay($1)", [paid]);
      await db.as(manager, "select public.record_payment($1, 450000, 'cash', 'drop_in', $2)", [a.customerId, paid]);
      expect(await db.booking(paid)).toMatchObject({ status: "booked", pay_hold_until: null });
      expect(await db.booking(paid)).not.toMatchObject({ paid_at: null });
      expect(await notes(db, paid)).toContain("booking_confirmation");

      const b = await db.customer();
      const later = await db.book(b.user!, await db.session());
      expect(await db.fails(instructor, "select public.confirm_pending_booking($1)", [later])).toBe("managers_only");
      await db.as(manager, "select public.confirm_pending_booking($1)", [later]);
      expect(await db.booking(later)).toMatchObject({ status: "booked", unpaid: true, paid_at: null });
      expect(await db.fails(manager, "select public.confirm_pending_booking($1)", [later])).toBe("booking_not_found");
    }));

  it("a held place that isn't paid for is released by the job, the customer is emailed and the place is free again", () =>
    inTx(async (db) => {
      await withQr(db);
      const c = await db.customer();
      const s = await db.session({ capacity: 1 });
      const id = await db.book(c.user!, s);
      const fresh = await db.book((await db.customer()).user!, await db.session()); // held, time not up
      expect((await db.su("select public.release_payment_holds() n"))[0].n).toBe(0);
      await db.su("update public.bookings set pay_hold_until = now() - interval '1 minute' where id = $1", [id]);
      expect((await db.su("select public.release_payment_holds() n"))[0].n).toBe(1);
      expect(await db.booking(id)).toMatchObject({ status: "cancelled", cancel_reason: "Payment not received in time" });
      expect(await notes(db, id)).toEqual(["hold_released"]);
      expect(await status(db, fresh)).toBe("pending_payment");
      // The place is free: someone else can take it, and the same customer can book again.
      const next = await db.customer();
      expect(await status(db, await db.book(next.user!, s))).toBe("pending_payment");
    }));

  it("cancelling a held booking works any time and is silent; cancelling the session cancels held bookings without telling them they were booked", () =>
    inTx(async (db) => {
      await withQr(db);
      const manager = await db.staff("manager");
      const c = await db.customer();
      const id = await db.book(c.user!, await db.session());
      await db.as(c.user!, "select public.cancel_booking($1)", [id]);
      expect(await status(db, id)).toBe("cancelled");
      expect(await notes(db, id)).toEqual([]);

      const d = await db.customer();
      const s = await db.session();
      const held = await db.book(d.user!, s);
      await db.as(manager, "select public.cancel_session($1, 'Instructor ill')", [s]);
      expect(await status(db, held)).toBe("cancelled");
      expect(await notes(db, held)).toEqual([]);
    }));

  it("the same customer can't hold the same session twice", () =>
    inTx(async (db) => {
      await withQr(db);
      const c = await db.customer();
      const s = await db.session();
      await db.book(c.user!, s);
      expect(await db.fails(c.user!, "select public.book_session($1)", [s])).toBe("already_booked");
    }));

  it("managers switch the rule off and on with the pay settings, keeping the account", () =>
    inTx(async (db) => {
      await withQr(db);
      const manager = await db.staff("manager");
      const keep = { bank_bin: "970407", bank_name: "Techcombank", account_number: "4722242606", account_name: "THE VILLAGE" };
      await db.as(manager, "select public.save_pay_details($1::jsonb)", [JSON.stringify({ ...keep, pay_first_new_customers: false })]);
      expect((await db.su("select pay_first_new_customers f, pay_account_number n from public.studio_settings"))[0]).toEqual({ f: false, n: "4722242606" });
      await db.as(manager, "select public.save_pay_details($1::jsonb)", [JSON.stringify(keep)]); // key missing: keeps the choice
      expect((await db.su("select pay_first_new_customers f from public.studio_settings"))[0].f).toBe(false);
      await db.as(manager, "select public.save_pay_details($1::jsonb)", [JSON.stringify({ ...keep, pay_first_new_customers: true })]);
      expect((await db.su("select pay_first_new_customers f from public.studio_settings"))[0].f).toBe(true);
    }));
});

describe("pay to confirm: the booking form knows what comes next", () => {
  it("will_pay_first says yes for a new customer, no for someone who has paid, and no when the rule is off", () =>
    inTx(async (db) => {
      const manager = await db.staff("manager");
      const s = await db.session();
      const c = await db.customer();
      expect((await db.as(c.user!, "select public.will_pay_first($1) v", [s]))[0].v).toBe(false); // no QR set up yet
      await withQr(db);
      expect((await db.as(c.user!, "select public.will_pay_first($1) v", [s]))[0].v).toBe(true);
      await db.as(manager, "select public.record_payment($1, 450000, 'qr', 'other')", [c.customerId]);
      expect((await db.as(c.user!, "select public.will_pay_first($1) v", [s]))[0].v).toBe(false);
      const d = await db.customer();
      await db.su("update public.studio_settings set pay_first_new_customers = false");
      expect((await db.as(d.user!, "select public.will_pay_first($1) v", [s]))[0].v).toBe(false);
    }));
});

