import { timingSafeEqual } from "node:crypto";
import { Resend } from "resend";
import { renderEmail } from "@/emails/render";
import { renderDailySummary, renderInstructorMoved, renderLowSignups, renderStaffAlert, staffUrlFor } from "@/emails/StaffAlertEmail";
import type { EmailData, EmailKind } from "@/emails/types";
import type { SessionKind, StudioSettings } from "@/lib/data/types";
import { createAdminClient } from "@/lib/supabase/admin";
import { markTest } from "@/lib/test-email";

// Sends queued customer emails. Called every minute by pg_cron (see the notifications migration)
// with "Authorization: Bearer <CRON_SECRET>". Safe to run twice: rows are claimed with SKIP LOCKED.

function authorised(request: Request) {
  const secret = process.env.CRON_SECRET;
  const given = request.headers.get("authorization")?.replace(/^Bearer /, "") ?? "";
  return Boolean(secret) && given.length === secret!.length && timingSafeEqual(Buffer.from(given), Buffer.from(secret!));
}

type Claimed = {
  id: number; kind: EmailKind | "staff_alert" | "instructor_session_moved" | "low_signups" | "daily_summary";
  payload: { old_starts_at?: string; reason?: string; late?: boolean; credit_back?: boolean; first?: boolean; booked?: number; day?: string; min?: number; classes?: unknown[]; studio?: boolean; activity?: unknown[]; tomorrow?: unknown[]; event?: string; source?: string; by?: string | null; says_paid?: boolean; reference?: string; hold_until?: string };
  staff_email: string | null; staff_name: string | null;
  email: string | null; language: "en" | "vi"; full_name: string; phone: string | null; preferred_contact: "whatsapp" | "zalo" | "call";
  first_name: string; session_title: string; session_kind: SessionKind; starts_at: string; ends_at: string; child_names: string[];
  parents: number; credits: number; pack_name: string | null; unpaid: boolean; amount_due_vnd: number; free_trial: boolean; cancel_cutoff: string;
};

export async function POST(request: Request) {
  if (!authorised(request)) return new Response("Unauthorised", { status: 401 });
  const key = process.env.RESEND_API_KEY;
  const from = process.env.EMAIL_FROM;
  const appUrl = process.env.APP_URL;
  if (!key || !from || !appUrl) return Response.json({ error: "Email isn't configured" }, { status: 503 });

  const db = createAdminClient();
  const { data: s, error: settingsError } = await db.from("studio_settings").select("*").single();
  if (settingsError) return Response.json({ error: settingsError.message }, { status: 500 });
  const settings: StudioSettings = {
    name: s.name, address: s.address, openingHours: s.opening_hours, openingHoursVi: s.opening_hours_vi ?? s.opening_hours, contactEmail: s.contact_email, contactPhone: s.contact_phone,
    whatsappUrl: s.whatsapp_url, zaloUrl: s.zalo_url, messengerUrl: s.messenger_url, facebookUrl: s.facebook_url,
    instagramUrl: s.instagram_url, mapsUrl: s.maps_url, cancelCutoffTime: String(s.cancel_cutoff_time).slice(0, 5), bookingWindowDays: 31, hireMaxGroup: s.hire_max_group ?? 15, placesHintAt: s.places_hint_at ?? 3, payFirstNewCustomers: s.pay_first_new_customers ?? false, payHoldMinutes: s.pay_hold_minutes ?? 30, payTo: null,
  };

  const { data, error } = await db.rpc("claim_notifications", { p_limit: 25 });
  if (error) return Response.json({ error: error.message }, { status: 500 });
  const resend = new Resend(key);
  // Anywhere but the live site, every email is marked as a test ([TEST] subject and a banner).
  type Mail = { from: string; to: string; replyTo?: string; subject: string; html: string; text: string };
  const mail = { send: (m: Mail, o?: { idempotencyKey: string }) => resend.emails.send(markTest(m), o) };
  let sent = 0;
  let failed = 0;

  // S25 alerts go to the studio (alert address in studio settings, else the contact email).
  const alertTo = (s.alert_email as string | null) || settings.contactEmail;

  for (const n of data as Claimed[]) {
    if (n.kind === "daily_summary") {
      // Change #51: 21:05 summary to the alert address.
      try {
        type A = { at: string; event: string; full_name: string; title: string; starts_at: string; children: string[] | null; on_pack: boolean; unpaid: boolean; free_trial: boolean; amount_due_vnd: number; first_booking: boolean; source: string; by: string | null };
        type P = { name: string; children: string[] | null; unnamed: number; on_pack: boolean; unpaid: boolean; amount_due_vnd: number; free_trial: boolean; first: boolean };
        type S = { title: string; starts_at: string; kind: string; capacity: number | null; taken: number; instructor: string | null; people: P[] | null };
        const email = await renderDailySummary({
          day: String(n.payload?.day ?? ""),
          activity: ((n.payload?.activity ?? []) as A[]).map((a) => ({
            at: a.at, event: a.event, fullName: a.full_name, title: a.title, startsAt: a.starts_at, children: a.children ?? [],
            onPack: a.on_pack, unpaid: a.unpaid, freeTrial: a.free_trial, amountDueVnd: Number(a.amount_due_vnd), first: a.first_booking, source: a.source, by: a.by,
          })),
          tomorrow: ((n.payload?.tomorrow ?? []) as S[]).map((x) => ({
            title: x.title, startsAt: x.starts_at, kind: x.kind, capacity: x.capacity, taken: Number(x.taken), instructor: x.instructor,
            people: (x.people ?? []).map((p) => ({ name: p.name, children: p.children ?? [], unnamed: Number(p.unnamed), onPack: p.on_pack, unpaid: p.unpaid, amountDueVnd: Number(p.amount_due_vnd), freeTrial: p.free_trial, first: p.first })),
          })),
          staffUrl: staffUrlFor(appUrl),
        });
        const res = await mail.send({ from, to: alertTo, subject: email.subject, html: email.html, text: email.text }, { idempotencyKey: `notification-${n.id}` });
        if (res.error) throw new Error(res.error.message);
        await db.rpc("finish_notification", { p_id: n.id, p_ok: true, p_provider_id: res.data?.id ?? null });
        sent++;
      } catch (e) {
        await db.rpc("finish_notification", { p_id: n.id, p_ok: false, p_error: (e as Error).message });
        failed++;
      }
      continue;
    }
    if (n.kind === "low_signups") {
      // Change #44: tomorrow's classes below the minimum, to the class's instructor, and (change #59) to the
      // studio address for the managers: that copy has no staff member, so it goes to hello@ and says "team".
      try {
        const studio = n.payload?.studio === true;
        const to = studio ? alertTo : n.staff_email;
        if (!to) throw new Error("no staff email");
        type Row = { title: string; starts_at: string; booked: number; instructor: string | null };
        const email = await renderLowSignups({
          name: studio ? "" : n.staff_name ?? "", day: String(n.payload?.day ?? ""), min: Number(n.payload?.min ?? 0),
          classes: ((n.payload?.classes ?? []) as Row[]).map((c) => ({ title: c.title, startsAt: c.starts_at, booked: Number(c.booked), instructor: c.instructor })),
          staffUrl: staffUrlFor(appUrl),
        });
        const res = await mail.send({ from, to, replyTo: settings.contactEmail, subject: email.subject, html: email.html, text: email.text }, { idempotencyKey: `notification-${n.id}` });
        if (res.error) throw new Error(res.error.message);
        await db.rpc("finish_notification", { p_id: n.id, p_ok: true, p_provider_id: res.data?.id ?? null });
        sent++;
      } catch (e) {
        await db.rpc("finish_notification", { p_id: n.id, p_ok: false, p_error: (e as Error).message });
        failed++;
      }
      continue;
    }
    if (n.kind === "instructor_session_moved") {
      try {
        if (!n.staff_email) throw new Error("no instructor email");
        const email = await renderInstructorMoved({
          name: n.staff_name ?? "", title: n.session_title, fromStartsAt: n.payload?.old_starts_at ?? n.starts_at, startsAt: n.starts_at,
          booked: Number(n.payload?.booked ?? 0), staffUrl: staffUrlFor(appUrl),
        });
        const res = await mail.send({ from, to: n.staff_email, replyTo: settings.contactEmail, subject: email.subject, html: email.html, text: email.text }, { idempotencyKey: `notification-${n.id}` });
        if (res.error) throw new Error(res.error.message);
        await db.rpc("finish_notification", { p_id: n.id, p_ok: true, p_provider_id: res.data?.id ?? null });
        sent++;
      } catch (e) {
        await db.rpc("finish_notification", { p_id: n.id, p_ok: false, p_error: (e as Error).message });
        failed++;
      }
      continue;
    }
    if (n.kind === "staff_alert") {
      try {
        const email = await renderStaffAlert({
          event: (n.payload?.event as "booked" | "cancelled" | "late_cancelled" | "cant_pay" | undefined) ?? "booked",
          first: Boolean(n.payload?.first), fullName: n.full_name, phone: n.phone, preferredContact: n.preferred_contact, email: n.email,
          title: n.session_title, startsAt: n.starts_at, unpaid: n.unpaid, amountDueVnd: Number(n.amount_due_vnd), credits: n.credits,
          packName: n.pack_name, freeTrial: n.free_trial, childNames: n.child_names ?? [], source: n.payload?.source ?? null,
          by: n.payload?.by ?? null, creditBack: Boolean(n.payload?.credit_back), reason: n.payload?.reason ?? null,
          saysPaid: Boolean(n.payload?.says_paid), reference: n.payload?.reference ?? null, holdUntil: n.payload?.hold_until ?? null,
          staffUrl: staffUrlFor(appUrl),
        });
        const res = await mail.send({ from, to: alertTo, subject: email.subject, html: email.html, text: email.text }, { idempotencyKey: `notification-${n.id}` });
        if (res.error) throw new Error(res.error.message);
        await db.rpc("finish_notification", { p_id: n.id, p_ok: true, p_provider_id: res.data?.id ?? null });
        sent++;
      } catch (e) {
        await db.rpc("finish_notification", { p_id: n.id, p_ok: false, p_error: (e as Error).message });
        failed++;
      }
      continue;
    }
    const d: EmailData = {
      kind: n.kind, lang: n.language, firstName: n.first_name, title: n.session_title, sessionKind: n.session_kind,
      startsAt: n.starts_at, endsAt: n.ends_at, childNames: n.child_names ?? [], parents: n.parents, credits: n.credits,
      packName: n.pack_name, unpaid: n.unpaid, amountDueVnd: Number(n.amount_due_vnd), freeTrial: n.free_trial,
      cancelCutoff: n.cancel_cutoff, oldStartsAt: n.payload?.old_starts_at ?? null, reason: n.payload?.reason ?? null,
      late: Boolean(n.payload?.late), saysPaid: Boolean(n.payload?.says_paid), creditBack: Boolean(n.payload?.credit_back), appUrl, settings,
    };
    try {
      const email = await renderEmail(d);
      const res = await mail.send(
        { from, to: n.email!, replyTo: settings.contactEmail, subject: email.subject, html: email.html, text: email.text },
        { idempotencyKey: `notification-${n.id}` },
      );
      if (res.error) throw new Error(res.error.message);
      await db.rpc("finish_notification", { p_id: n.id, p_ok: true, p_provider_id: res.data?.id ?? null });
      sent++;
    } catch (e) {
      await db.rpc("finish_notification", { p_id: n.id, p_ok: false, p_error: (e as Error).message });
      failed++;
    }
  }
  await db.from("job_runs").insert({ job: "send_emails", ok: failed === 0, detail: { sent, failed } });
  return Response.json({ sent, failed });
}
