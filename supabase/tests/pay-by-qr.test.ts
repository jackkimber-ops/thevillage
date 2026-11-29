// Change #64: pay a drop-in by QR before the day. "I've paid" only flags the booking; staff still record the payment.
import { describe, expect, it } from "vitest";
import { inTx, PACKS } from "./db";

const guestSql = "select public.book_as_guest($1, $2, $3, $4, 'whatsapp', 'en', '[]'::jsonb) as id";

describe("pay by QR: the studio's account", () => {
  it("managers set it (name in capitals, spaces taken out of the number) and clear it", () =>
    inTx(async (db) => {
      const manager = await db.staff("manager");
      await db.as(manager, "select public.save_pay_details($1::jsonb)", [JSON.stringify({ bank_bin: "970436", bank_name: "Vietcombank", account_number: "0011 0012 34567", account_name: "Cong ty The Village" })]);
      const [s] = await db.su("select pay_bank_bin, pay_bank_name, pay_account_number, pay_account_name from public.studio_settings");
      expect(s).toEqual({ pay_bank_bin: "970436", pay_bank_name: "Vietcombank", pay_account_number: "0011001234567", pay_account_name: "CONG TY THE VILLAGE" });
      const [a] = await db.su("select count(*)::int n from public.audit_log where action = 'change_pay_details'");
      expect(a.n).toBe(1);

      await db.as(manager, "select public.save_pay_details($1::jsonb)", [JSON.stringify({ bank_bin: "970436", bank_name: "Vietcombank", account_number: "", account_name: "x" })]);
      const [off] = await db.su("select pay_bank_bin, pay_account_number, pay_account_name from public.studio_settings");
      expect(off).toEqual({ pay_bank_bin: null, pay_account_number: null, pay_account_name: null });
    }));

  it("refuses a missing bank, a bad number or no name, and anyone but a manager", () =>
    inTx(async (db) => {
      const manager = await db.staff("manager");
      const instructor = await db.staff("instructor");
      const save = (p: object) => ["select public.save_pay_details($1::jsonb)", [JSON.stringify(p)]] as [string, unknown[]];
      const ok = { bank_bin: "970436", bank_name: "Vietcombank", account_number: "0011001234567", account_name: "THE VILLAGE" };
      expect(await db.fails(manager, ...save({ ...ok, bank_bin: "" }))).toContain("invalid_bank");
      expect(await db.fails(manager, ...save({ ...ok, account_number: "12ab" }))).toContain("invalid_account_number");
      expect(await db.fails(manager, ...save({ ...ok, account_name: " " }))).toContain("invalid_account_name");
      expect(await db.fails(instructor, ...save(ok))).toContain("managers_only");
      expect(await db.fails("su", "update public.studio_settings set pay_bank_bin = '970436'")).toContain("pay_details_all_or_none");
    }));
});

describe("pay by QR: I've paid", () => {
  it("a customer flags their own unpaid drop-in; staff then record the payment as before", () =>
    inTx(async (db) => {
      const manager = await db.staff("manager");
      const c = await db.customer();
      const id = await db.book(c.user!, await db.session());
      await db.as(c.user!, "select public.say_paid($1)", [id]);
      const b = await db.booking(id);
      expect(b.says_paid_at).not.toBeNull();
      expect(b.paid_at).toBeNull();
      // Tapping again keeps the first time.
      await db.as(c.user!, "select public.say_paid($1)", [id]);
      expect((await db.booking(id)).says_paid_at).toEqual(b.says_paid_at);

      await db.as(manager, "select public.record_payment($1, 450000, 'qr', 'drop_in', $2)", [c.customerId, id]);
      expect((await db.booking(id)).paid_at).not.toBeNull();
      // Paid now: nothing more to flag.
      expect(await db.fails(c.user!, "select public.say_paid($1)", [id])).toContain("booking_not_found");
    }));

  it("refuses someone else's booking, a pack booking, and anonymous callers", () =>
    inTx(async (db) => {
      const manager = await db.staff("manager");
      const a = await db.customer();
      const other = await db.customer();
      const id = await db.book(a.user!, await db.session());
      expect(await db.fails(other.user!, "select public.say_paid($1)", [id])).toContain("booking_not_found");
      expect(await db.fails("anon", "select public.say_paid($1)", [id])).toMatch(/permission denied/);

      await db.sellPack(manager, other.customerId, PACKS.ten);
      const onPack = await db.book(other.user!, await db.session());
      expect(await db.fails(other.user!, "select public.say_paid($1)", [onPack])).toContain("booking_not_found");
    }));

  it("guests flag their booking through the booking site's server only", () =>
    inTx(async (db) => {
      const s = await db.session();
      const [r] = await db.as("service", guestSql, [s, "Linh Tran", "+84901230000", "linh.qr@example.com"]);
      expect(await db.fails("anon", "select public.guest_say_paid($1)", [r.id])).toMatch(/permission denied/);
      await db.as("service", "select public.guest_say_paid($1)", [r.id]);
      expect((await db.booking(r.id)).says_paid_at).not.toBeNull();

      // Not for logged-in customers' bookings.
      const c = await db.customer();
      const mine = await db.book(c.user!, await db.session());
      expect(await db.fails("service", "select public.guest_say_paid($1)", [mine])).toContain("booking_not_found");
    }));
});

// Change #65: checking "I've paid" against the bank.
describe("check the bank: says-paid bookings with no payment recorded", () => {
  // A class that started 30 minutes ago, booked by a manager (customers can't book once it has started) and flagged by the customer.
  const startedAndSaysPaid = async (db: Parameters<Parameters<typeof inTx>[0]>[0], manager: Awaited<ReturnType<typeof db.staff>>) => {
    const c = await db.customer();
    const session = await db.session({ startsIn: "-30 minutes", minutes: 60, exact: true });
    const id = await db.book(manager, session, { customerId: c.customerId, override: true });
    await db.as(c.user!, "select public.say_paid($1)", [id]);
    return { c, session, id };
  };
  const listed = async (db: Parameters<Parameters<typeof inTx>[0]>[0], manager: Awaited<ReturnType<typeof db.staff>>) =>
    (await db.as(manager, "select booking_id from public.says_paid_to_check()")).map((r) => r.booking_id);

  it("lists a booking once its class has started; recording the payment takes it off; old and future ones are left out", () =>
    inTx(async (db) => {
      const manager = await db.staff("manager");
      const { c, id } = await startedAndSaysPaid(db, manager);
      expect(await listed(db, manager)).toContain(id);
      const [row] = await db.as(manager, "select full_name, amount_due_vnd::int amt, title from public.says_paid_to_check() where booking_id = $1", [id]);
      expect(row).toMatchObject({ amt: 450000, title: "Pilates Flow" });

      // Recorded: off the list.
      await db.as(manager, "select public.record_payment($1, 450000, 'qr', 'drop_in', $2)", [c.customerId, id]);
      expect(await listed(db, manager)).not.toContain(id);
    }));

  it("leaves out a class that hasn't started and one from more than 14 days ago", () =>
    inTx(async (db) => {
      const manager = await db.staff("manager");
      const c = await db.customer();
      const future = await db.book(c.user!, await db.session());
      await db.as(c.user!, "select public.say_paid($1)", [future]);
      expect(await listed(db, manager)).not.toContain(future);

      const { id, session } = await startedAndSaysPaid(db, manager);
      expect(await listed(db, manager)).toContain(id);
      await db.su("update public.sessions set starts_at = now() - interval '15 days', ends_at = now() - interval '15 days' + interval '1 hour' where id = $1", [session]);
      expect(await listed(db, manager)).not.toContain(id);
    }));

  it("only managers see the list", () =>
    inTx(async (db) => {
      const instructor = await db.staff("instructor");
      expect(await db.fails(instructor, "select * from public.says_paid_to_check()")).toContain("managers_only");
    }));

  it("'didn't pay' takes the tag off, keeps the booking unpaid, and is logged", () =>
    inTx(async (db) => {
      const manager = await db.staff("manager");
      const instructor = await db.staff("instructor");
      const { id } = await startedAndSaysPaid(db, manager);
      expect(await db.fails(instructor, "select public.clear_says_paid($1)", [id])).toContain("managers_only");
      await db.as(manager, "select public.clear_says_paid($1)", [id]);
      const b = await db.booking(id);
      expect(b).toMatchObject({ says_paid_at: null, paid_at: null, unpaid: true });
      expect(await listed(db, manager)).not.toContain(id);
      const [a] = await db.su("select count(*)::int n from public.audit_log where action = 'clear_says_paid' and entity_id = $1", [id]);
      expect(a.n).toBe(1);
      // Nothing left to clear.
      expect(await db.fails(manager, "select public.clear_says_paid($1)", [id])).toContain("booking_not_found");
    }));
});

