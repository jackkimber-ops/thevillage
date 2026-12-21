import { bookingClosedIn, sessionPhase } from "@/lib/session-phase";
import "server-only";
import { createClient } from "@/lib/supabase/server";
import type { DataSource, SessionDetail, StudioSettings, TimetableEntry } from "./types";

type TimetableRow = {
  session_id: string;
  session_type_id: string;
  kind: TimetableEntry["kind"];
  title: string;
  starts_at: string;
  ends_at: string;
  instructor_name: string | null;
  price_vnd: number | null;
  capacity: number | null;
  places_left: number | null;
  is_full: boolean;
  almost_full: boolean;
  type_name: string;
  type_colour: string;
  type_picture_url: string | null;
};

type BookingRules = { latestMs: number; openPlayCloseMs: number };
const toEntry = (r: TimetableRow, rules: BookingRules): TimetableEntry => ({
  id: r.session_id,
  sessionTypeId: r.session_type_id,
  kind: r.kind,
  title: r.title,
  startsAt: r.starts_at,
  endsAt: r.ends_at,
  instructorName: r.instructor_name,
  priceVnd: r.price_vnd === null ? null : Number(r.price_vnd),
  capacity: r.capacity,
  placesLeft: r.places_left,
  isFull: r.is_full,
  almostFull: r.almost_full,
  phase: sessionPhase({ kind: r.kind, startsAt: r.starts_at, endsAt: r.ends_at }, Date.now(), rules),
  minutesLeft: Math.max(1, Math.ceil((new Date(r.ends_at).getTime() - Date.now()) / 60000)),
  bookingClosed: bookingClosedIn(sessionPhase({ kind: r.kind, startsAt: r.starts_at, endsAt: r.ends_at }, Date.now(), rules)),
  typeName: r.type_name,
  colour: r.type_colour,
  pictureUrl: r.type_picture_url,
});

function intervalDays(interval: string): number {
  // Postgres returns e.g. "1 mon" or "30 days".
  const months = /(\d+) mon/.exec(interval);
  const days = /(\d+) day/.exec(interval);
  return (months ? Number(months[1]) * 31 : 0) + (days ? Number(days[1]) : 0) || 31;
}

/** Postgres interval text such as "01:00:00" or "1 day 02:00:00", in milliseconds. */
function intervalMs(interval: string): number {
  const days = /(\d+) day/.exec(interval);
  const hms = /(\d+):(\d+):(\d+)/.exec(interval);
  return ((days ? Number(days[1]) * 24 : 0) * 3600 + (hms ? Number(hms[1]) * 3600 + Number(hms[2]) * 60 + Number(hms[3]) : 0)) * 1000;
}

/** When online booking closes (studio settings): classes this long before the start (1 hour), Open Play this long before the end (30 minutes). */
async function bookingRules(supabase: Awaited<ReturnType<typeof createClient>>): Promise<BookingRules> {
  const { data } = await supabase.from("studio_settings").select("latest_booking, open_play_close_before_end").single();
  return {
    latestMs: data ? intervalMs(String(data.latest_booking)) : 3600_000,
    openPlayCloseMs: data ? intervalMs(String(data.open_play_close_before_end)) : 1800_000,
  };
}

export const supabaseData: DataSource = {
  async closures(from, to) {
    const supabase = await createClient();
    const { data, error } = await supabase.from("closures").select("id, starts_on, ends_on, reason").lte("starts_on", to).gte("ends_on", from).order("starts_on");
    if (error) throw error;
    return (data ?? []).map((c) => ({ id: c.id, startsOn: c.starts_on, endsOn: c.ends_on, reason: c.reason }));
  },
  async settings(): Promise<StudioSettings> {
    const supabase = await createClient();
    const { data, error } = await supabase.from("studio_settings").select("*").single();
    if (error) throw error;
    return {
      name: data.name,
      address: data.address,
      openingHours: data.opening_hours,
      openingHoursVi: data.opening_hours_vi ?? data.opening_hours,
      contactEmail: data.contact_email,
      contactPhone: data.contact_phone,
      whatsappUrl: data.whatsapp_url,
      zaloUrl: data.zalo_url,
      messengerUrl: data.messenger_url,
      facebookUrl: data.facebook_url,
      instagramUrl: data.instagram_url,
      mapsUrl: data.maps_url,
      cancelCutoffTime: String(data.cancel_cutoff_time).slice(0, 5),
      bookingWindowDays: intervalDays(String(data.booking_window)),
      hireMaxGroup: data.hire_max_group ?? 15,
      placesHintAt: data.places_hint_at ?? 3,
      payFirstNewCustomers: data.pay_first_new_customers ?? false,
      payHoldMinutes: data.pay_hold_minutes ?? 30,
      payTo: data.pay_bank_bin && data.pay_account_number
        ? { bankBin: data.pay_bank_bin, bankName: data.pay_bank_name ?? "", accountNumber: data.pay_account_number, accountName: data.pay_account_name ?? "" }
        : null,
    };
  },

  async dropInPrices() {
    const supabase = await createClient();
    const { data } = await supabase.from("session_types").select("kind, drop_in_price_vnd").eq("active", true);
    const first = (kind: string) => {
      const row = (data ?? []).find((r) => r.kind === kind && r.drop_in_price_vnd !== null);
      return row ? Number(row.drop_in_price_vnd) : null;
    };
    return { classVnd: first("class"), openPlayVnd: first("open_play") };
  },

  async timetable(from, to) {
    const supabase = await createClient();
    const [{ data, error }, latest] = await Promise.all([
      supabase.rpc("timetable", { p_from: from.toISOString(), p_to: to.toISOString() }),
      bookingRules(supabase),
    ]);
    if (error) throw error;
    return (data as TimetableRow[]).map((r) => toEntry(r, latest));
  },

  async session(id, locale): Promise<SessionDetail | null> {
    const supabase = await createClient();
    const { data: s } = await supabase.from("sessions").select("id, starts_at, session_type_id").eq("id", id).maybeSingle();
    if (!s) return null;
    const day = new Date(s.starts_at);
    const { data: rows, error } = await supabase.rpc("timetable", {
      p_from: new Date(day.getTime() - 60_000).toISOString(),
      p_to: new Date(day.getTime() + 60_000).toISOString(),
    });
    if (error) throw error;
    const row = (rows as TimetableRow[]).find((r) => r.session_id === id);
    if (!row) return null;
    const { data: type } = await supabase
      .from("session_types")
      .select("tagline, tagline_vi, description, description_vi, suits, suits_vi, bring, bring_vi")
      .eq("id", s.session_type_id)
      .single();
    return {
      ...toEntry(row, await bookingRules(supabase)),
      tagline: (locale === "vi" ? type?.tagline_vi : null) ?? type?.tagline ?? null,
      description: (locale === "vi" ? type?.description_vi : null) ?? type?.description ?? null,
      suits: (locale === "vi" ? type?.suits_vi : null) ?? type?.suits ?? null,
      bring: (locale === "vi" ? type?.bring_vi : null) ?? type?.bring ?? null,
    };
  },
};
