import { describe, expect, it } from "vitest";
import { renderEmail } from "./render";
import { renderDailySummary, renderLowSignups, renderStaffAlert, staffUrlFor } from "./StaffAlertEmail";
import type { EmailData } from "./types";

const settings = {
  name: "The Village - Family Club", address: "47/1 Quốc Hương, An Khánh, Hồ Chí Minh", openingHours: "Every day 8:30–17:00", openingHoursVi: "Mở cửa mỗi ngày 8:30–17:00",
  contactEmail: "studio@example.com", contactPhone: "+84933834068", whatsappUrl: "https://wa.me/84933834068", zaloUrl: "https://zalo.me/0933834068",
  messengerUrl: null, facebookUrl: null, instagramUrl: null, mapsUrl: "https://maps.example", cancelCutoffTime: "21:00", bookingWindowDays: 31, hireMaxGroup: 15, placesHintAt: 3, payTo: null, payFirstNewCustomers: false, payHoldMinutes: 30,
};

const base: EmailData = {
  kind: "booking_confirmation", lang: "en", firstName: "Lan", title: "Pilates Flow", sessionKind: "class",
  startsAt: "2030-11-02T02:00:00Z", endsAt: "2030-11-02T03:00:00Z", childNames: ["Bao"], parents: 1, credits: 1, packName: "10-class pack",
  unpaid: false, amountDueVnd: 0, freeTrial: false, cancelCutoff: "2030-11-01T14:00:00Z", oldStartsAt: null, reason: null,
  appUrl: "https://book.example", settings,
};

describe("customer emails", () => {
  it("confirmation: who, the pack credit and the free cancellation time (Saigon time)", async () => {
    const e = await renderEmail(base);
    expect(e.subject).toBe("You're booked: Pilates Flow, Saturday 2 Nov, 9:00");
    expect(e.text).toContain("You + Bao");
    expect(e.text).toContain("1 credit from your 10-class pack");
    expect(e.text).toContain("Free cancellation until 21:00 on Fri 1 Nov.");
    expect(e.html).toContain("https://book.example/bookings");
  });

  it("pay on the day shows the amount", async () => {
    const e = await renderEmail({ ...base, credits: 0, packName: null, unpaid: true, amountDueVnd: 450000 });
    expect(e.text).toContain("Pay on the day: 450,000 ₫");
  });

  it("after the cutoff it says it can't be cancelled online", async () => {
    const e = await renderEmail({ ...base, cancelCutoff: "2020-01-01T13:00:00Z" });
    expect(e.text).toContain("This booking can't be cancelled online.");
  });

  it("session moved shows the old and the new time", async () => {
    const e = await renderEmail({ ...base, kind: "session_moved", oldStartsAt: "2030-11-02T01:00:00Z" });
    expect(e.subject).toBe("Time change: Pilates Flow is now Saturday 2 Nov, 9:00");
    expect(e.text).toContain("It was Saturday 2 Nov, 8:00.");
  });

  it("session cancelled gives the reason and the credit back", async () => {
    const e = await renderEmail({ ...base, kind: "session_cancelled", reason: "flooding on our street" });
    expect(e.text).toContain("We're sorry: flooding on our street.");
    expect(e.text).toContain("Your credit is back in your 10-class pack.");
  });

  it("Vietnamese customers get the Vietnamese email", async () => {
    const e = await renderEmail({ ...base, lang: "vi", kind: "reminder" });
    expect(e.subject).toContain("Hẹn gặp ngày mai: Pilates Flow");
    expect(e.html).toContain('lang="vi"');
    expect(e.text).toContain("Bạn + Bao");
  });

  it("booking cancelled in time: the credit is back", async () => {
    const e = await renderEmail({ ...base, kind: "booking_cancelled", creditBack: true });
    expect(e.subject).toBe("Booking cancelled: Pilates Flow, Saturday 2 Nov, 9:00");
    expect(e.text).toContain("Your credit is back in your 10-class pack.");
    expect(e.text).not.toContain("Free cancellation");
  });

  it("booking cancelled late: the credit is used; unpaid: nothing to pay", async () => {
    expect((await renderEmail({ ...base, kind: "booking_cancelled", late: true })).text).toContain("after the free cancellation time, so the credit is used");
    const unpaid = await renderEmail({ ...base, kind: "booking_cancelled", late: true, credits: 0, packName: null, unpaid: true, amountDueVnd: 450000 });
    expect(unpaid.text).toContain("There's nothing to pay.");
    expect(unpaid.text).not.toContain("450,000");
  });

  it("welcome email for a customer added by staff, in their language", async () => {
    const welcome = { ...base, kind: "welcome" as const, title: null as unknown as string, startsAt: null as unknown as string };
    const e = await renderEmail(welcome);
    expect(e.subject).toBe("Welcome to The Village - Family Club");
    expect(e.text).toContain("welcome, Lan");
    expect(e.html).toContain("https://book.example/login");
    const vi = await renderEmail({ ...welcome, lang: "vi" });
    expect(vi.subject).toBe("Chào mừng đến với The Village - Family Club");
  });
});

describe("studio alert (S25)", () => {
  const alert = {
    first: true, fullName: "Linh Tran", phone: "+84901234567", preferredContact: "zalo" as const, email: "linh@example.com",
    title: "Core & Cuddle", startsAt: "2030-11-02T02:00:00Z", unpaid: true, amountDueVnd: 450000, credits: 0, packName: null,
    staffUrl: staffUrlFor("https://book.thevillagesaigon.com"),
  };
  it("names the customer, how to reach them, the session and what they owe", async () => {
    const e = await renderStaffAlert(alert);
    expect(e.subject).toBe("New customer to welcome: Linh Tran, Core & Cuddle, Sat 2 Nov, 9:00");
    expect(e.text).toContain("+84901234567 · prefers Zalo");
    expect(e.text).toContain("Pay on the day: 450,000 ₫");
    expect(e.html).toContain("https://staff.thevillagesaigon.com");
    expect((await renderStaffAlert({ ...alert, first: false })).subject).toBe("Pay-on-the-day booking: Linh Tran, Core & Cuddle, Sat 2 Nov, 9:00");
    expect(staffUrlFor("https://preview.example.app")).toBe("https://preview.example.app/staff");
  });
});

describe("pay to confirm (change #66)", () => {
  const alert = {
    first: true, fullName: "Linh Tran", phone: "+84901234567", preferredContact: "zalo" as const, email: null,
    title: "Core & Cuddle", startsAt: "2030-11-02T02:00:00Z", unpaid: true, amountDueVnd: 450000, credits: 0, packName: null,
    staffUrl: "https://staff.thevillagesaigon.com",
  };
  it("a released hold tells the customer in English and Vietnamese", async () => {
    const en = await renderEmail({ ...base, kind: "hold_released", credits: 0, packName: null, unpaid: true, amountDueVnd: 450000 });
    expect(en.text).toContain("We didn't receive your payment in time");
    expect(en.text).not.toContain("Pay on the day");
    const vi = await renderEmail({ ...base, lang: "vi", kind: "hold_released", credits: 0, packName: null });
    expect(vi.text).toContain("đã nhả chỗ");
  });
  it("a confirmation after \"I've paid\" says we'll check it, not pay on the day", async () => {
    const e = await renderEmail({ ...base, credits: 0, packName: null, unpaid: true, amountDueVnd: 450000, saysPaid: true });
    expect(e.text).toContain("We'll check it and mark your booking paid.");
    expect(e.text).not.toContain("Pay on the day");
  });
  it("Can't pay by QR asks staff to call or message, and says when the hold ends", async () => {
    const e = await renderStaffAlert({ ...alert, event: "cant_pay", reference: "VILLAGE ABC123", holdUntil: "2030-11-02T00:00:00Z" });
    expect(e.subject).toBe("Needs help paying: Linh Tran, Core & Cuddle, Sat 2 Nov, 9:00");
    expect(e.text).toContain("prefers Zalo");
    expect(e.text).toContain("Please call or message them");
    expect(e.text).toContain("VILLAGE ABC123");
  });
  it("a booking confirmed by QR points at the bank app", async () => {
    const e = await renderStaffAlert({ ...alert, event: "booked", saysPaid: true, reference: "VILLAGE ABC123" });
    expect(e.text).toContain("Says paid by QR, not checked yet: 450,000 ₫");
    expect(e.text).toContain("Look in the bank app for VILLAGE ABC123");
  });
});

describe("minimum sign-ups email (change #44)", () => {
  it("lists tomorrow's classes below the minimum and says nothing was cancelled", async () => {
    const e = await renderLowSignups({
      name: "Caroline Smith", day: "2030-11-02", min: 2, staffUrl: "https://staff.thevillagesaigon.com",
      classes: [
        { title: "Core & Cuddle", startsAt: "2030-11-02T02:00:00Z", booked: 1, instructor: "Phuong" },
        { title: "Bump & Breathe", startsAt: "2030-11-02T03:30:00Z", booked: 0, instructor: null },
      ],
    });
    expect(e.subject).toBe("2 classes tomorrow below 2 booked: Saturday 2 Nov");
    expect(e.text).toContain("hi caroline, classes tomorrow are below the minimum");
    expect(e.text).toContain("9:00 · Core & Cuddle (Phuong) · 1 booked");
    expect(e.text).toContain("10:30 · Bump & Breathe · nobody booked");
    expect(e.text).toContain("Nothing has been cancelled.");
  });
});

describe("studio alerts for all activity (change #50)", () => {
  const base = {
    first: false, fullName: "Henny", phone: "+84901234567", preferredContact: "whatsapp" as const, email: "henny@example.com",
    title: "Core & Cuddle", startsAt: "2030-11-22T02:00:00Z", unpaid: false, amountDueVnd: 0, credits: 1, packName: "10-class pack",
    childNames: ["Xavi"], staffUrl: "https://staff.thevillagesaigon.com",
  };
  it("a returning customer booking with a credit", async () => {
    const e = await renderStaffAlert({ ...base, event: "booked", source: "online" });
    expect(e.subject).toBe("Booked: Henny, Core & Cuddle, Fri 22 Nov, 9:00");
    expect(e.text).toContain("Henny + Xavi");
    expect(e.text).toContain("1 credit from their 10-class pack");
    expect(e.text).toContain("Booked online");
    expect(e.text).not.toContain("get in touch");
  });
  it("cancellations, on time by the customer and late by staff", async () => {
    const onTime = await renderStaffAlert({ ...base, event: "cancelled", creditBack: true });
    expect(onTime.subject).toBe("Cancelled: Henny, Core & Cuddle, Fri 22 Nov, 9:00");
    expect(onTime.text).toContain("Their credit went back to their pack");
    expect(onTime.text).toContain("Cancelled online by the customer");
    const late = await renderStaffAlert({ ...base, event: "late_cancelled", by: "Caroline", reason: "Child ill" });
    expect(late.subject).toBe("Late cancellation: Henny, Core & Cuddle, Fri 22 Nov, 9:00");
    expect(late.text).toContain("Their credit is used (late), unless a manager restores it");
    expect(late.text).toContain("Cancelled by Caroline (Child ill)");
  });
});

describe("daily summary (change #51)", () => {
  it("today's activity and tomorrow's sessions with who is booked", async () => {
    const e = await renderDailySummary({
      day: "2030-11-21", staffUrl: "https://staff.thevillagesaigon.com",
      activity: [
        { at: "2030-11-21T09:13:00Z", event: "booked", fullName: "Henny", title: "Core & Cuddle", startsAt: "2030-11-22T02:00:00Z", children: ["Xavi"], onPack: true, unpaid: false, freeTrial: false, amountDueVnd: 0, first: false, source: "online", by: null },
        { at: "2030-11-21T10:00:00Z", event: "late_cancelled", fullName: "Kim Willis", title: "Core & Cuddle", startsAt: "2030-11-22T02:00:00Z", children: [], onPack: true, unpaid: false, freeTrial: false, amountDueVnd: 0, first: false, source: "online", by: "Caroline" },
      ],
      tomorrow: [
        { title: "Core & Cuddle", startsAt: "2030-11-22T02:00:00Z", kind: "class", capacity: 10, taken: 1, instructor: "Phuong",
          people: [{ name: "Henny", children: ["Xavi"], unnamed: 0, onPack: true, unpaid: false, amountDueVnd: 0, freeTrial: false, first: false }] },
        { title: "Open Play", startsAt: "2030-11-22T03:00:00Z", kind: "open_play", capacity: 10, taken: 0, instructor: null, people: [] },
      ],
    });
    expect(e.subject).toBe("Daily summary, Thu 21 Nov: 1 booking, 1 cancellation · tomorrow 2 sessions, 1 booked");
    expect(e.text).toContain("16:13 · Henny + Xavi booked Core & Cuddle, Fri 22 Nov 9:00 · credit · online");
    expect(e.text).toContain("Kim Willis late-cancelled Core & Cuddle, Fri 22 Nov 9:00 · by Caroline");
    expect(e.text).toContain("9:00 Core & Cuddle (Phuong) · 1/10 booked");
    expect(e.text).toContain("  Henny + Xavi · credit");
    expect(e.text).toContain("10:00 Open Play · 0/10 children");
    expect(e.text).toContain("Nobody booked");
  });
});

