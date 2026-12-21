"use server";

import { redirect } from "next/navigation";
import { getLocale } from "next-intl/server";
import { isBot } from "@/lib/bot-check";
import { account, ActionError, type ContactMethod } from "@/lib/data";
import { isEmail, toE164 } from "@/lib/phone";

const monthOrNull = (m: string) => (/^\d{4}-\d{2}$/.test(m) ? `${m}-01` : null); // optional (change #42)

export type FormState = { error?: string } | undefined;

const code = (e: unknown) => (e instanceof ActionError ? e.code : "generic");

export async function bookAction(_: FormState, form: FormData): Promise<FormState> {
  const sessionId = String(form.get("sessionId"));
  const childIds = form.getAll("child").map(String);
  const parents = form.get("secondParent") === "on" ? 2 : 1;
  let id: string;
  try {
    id = await account().book(sessionId, childIds, parents);
  } catch (e) {
    return { error: code(e) };
  }
  redirect(`/booked/${id}`);
}

export async function addChildAction(_: FormState, form: FormData): Promise<FormState> {
  const name = String(form.get("childName") ?? "").trim();
  const month = String(form.get("childMonth") ?? "");
  const back = String(form.get("back") ?? "/classes");
  if (!name) return { error: "child_name_required" };
  try {
    await account().addChild(name, monthOrNull(month));
  } catch (e) {
    return { error: code(e) };
  }
  redirect(back.startsWith("/") && !back.startsWith("//") ? back : "/classes");
}

export async function cancelAction(form: FormData) {
  const id = String(form.get("bookingId"));
  try {
    await account().cancel(id);
  } catch (e) {
    redirect(`/bookings/${id}/cancel?error=${code(e)}`);
  }
  redirect("/bookings?cancelled=1");
}

export async function guestBookAction(_: FormState, form: FormData): Promise<FormState> {
  const sessionId = String(form.get("sessionId"));
  const fullName = String(form.get("fullName") ?? "").trim();
  const phone = toE164(String(form.get("phone") ?? ""));
  const email = String(form.get("email") ?? "").trim().toLowerCase();
  const contact = String(form.get("contact") ?? "whatsapp") as ContactMethod;
  if (!fullName) return { error: "name_required" };
  if (!phone) return { error: "invalid_phone" };
  if (!isEmail(email)) return { error: "invalid_email" };
  if (await isBot()) return { error: "bot_check_failed" };
  const children: Array<{ name: string; birthMonth: string | null }> = [];
  for (const i of [1, 2]) {
    const name = String(form.get(`child${i}Name`) ?? "").trim();
    const month = String(form.get(`child${i}Month`) ?? "");
    if (name) children.push({ name, birthMonth: monthOrNull(month) });
  }
  let bookingId: string;
  try {
    bookingId = await account().guestBook({
      sessionId, fullName, phone, email, preferredContact: contact,
      language: (await getLocale()) === "vi" ? "vi" : "en", children,
    });
  } catch (e) {
    return { error: code(e) };
  }
  redirect(`/booked/guest?session=${encodeURIComponent(sessionId)}&email=${encodeURIComponent(email)}&booking=${encodeURIComponent(bookingId)}`);
}

/** Change #66: "Can't pay by QR? Contact us" on a held booking: the place is kept and the studio gets in touch. */
export async function sayCantPayAction(form: FormData) {
  const id = String(form.get("bookingId") ?? "");
  const guest = form.get("guest") === "1";
  const back = String(form.get("back") ?? "/bookings");
  const safeBack = back.startsWith("/") && !back.startsWith("//") ? back : "/bookings";
  try {
    if (guest) await account().guestSayCantPay(id);
    else await account().sayCantPay(id);
  } catch (e) {
    redirect(`${safeBack}${safeBack.includes("?") ? "&" : "?"}payError=${code(e)}`);
  }
  redirect(safeBack);
}

/** Change #64: "I've paid" after paying a drop-in by QR. Staff still check the bank and record the payment. */
export async function sayPaidAction(form: FormData) {
  const id = String(form.get("bookingId") ?? "");
  const guest = form.get("guest") === "1";
  const back = String(form.get("back") ?? "/bookings");
  const safeBack = back.startsWith("/") && !back.startsWith("//") ? back : "/bookings";
  try {
    if (guest) await account().guestSayPaid(id);
    else await account().sayPaid(id);
  } catch (e) {
    redirect(`${safeBack}${safeBack.includes("?") ? "&" : "?"}payError=${code(e)}`);
  }
  redirect(safeBack);
}
