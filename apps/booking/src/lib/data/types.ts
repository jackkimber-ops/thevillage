import type { PayTo } from "@/lib/vietqr";
import type { SessionPhase } from "@/lib/session-phase";

export type SessionKind = "class" | "open_play" | "private_hire" | "workshop";

export interface StudioSettings {
  name: string;
  address: string;
  openingHours: string;
  /** The same line in Vietnamese (team feedback 2 Nov); pick with openingHoursIn. */
  openingHoursVi: string;
  contactEmail: string;
  contactPhone: string;
  whatsappUrl: string | null;
  zaloUrl: string | null;
  messengerUrl: string | null;
  facebookUrl: string | null;
  instagramUrl: string | null;
  mapsUrl: string | null;
  cancelCutoffTime: string; // "21:00"
  bookingWindowDays: number;
  /** Largest group for a private hire, shown on the hire page. */
  hireMaxGroup: number;
  /** Show places left once this few remain (0 = never, only "Full"). */
  placesHintAt: number;
  /** Change #64: the bank account drop-ins can pay into by QR before the day; null = no QR (pay on the day only). */
  payTo: PayTo | null;
  /** Change #66: new customers must pay by QR to confirm a drop-in booking (a studio setting; needs the QR set up). */
  payFirstNewCustomers: boolean;
  /** How long a place is held while waiting for payment, in minutes (30 to start). */
  payHoldMinutes: number;
}

/** Opening hours in the page's or email's language. */
export function openingHoursIn(s: Pick<StudioSettings, "openingHours" | "openingHoursVi">, locale: string): string {
  return locale === "vi" ? s.openingHoursVi : s.openingHours;
}

export interface TimetableEntry {
  id: string;
  sessionTypeId: string;
  kind: SessionKind;
  title: string;
  startsAt: string;
  endsAt: string;
  instructorName: string | null;
  priceVnd: number | null;
  capacity: number | null;
  /** Classes only, and only when few are left (studio setting, 3): "Only 3 places left" (team feedback 9 Nov). */
  placesLeft: number | null;
  isFull: boolean;
  /** Few places left, not full: "Almost full" for Open Play (no number). */
  almostFull: boolean;
  /** Which stage it is in (change #63): last minute, Open Play starting soon / on now / closing soon, finished. */
  phase: SessionPhase;
  /** Whole minutes until it ends (at least 1), for "Closing soon · 24 min left". */
  minutesLeft: number;
  /** Online booking is closed: a class in the last hour (Message us), or under way; Open Play in its last stretch; finished. */
  bookingClosed: boolean;
  typeName: string;
  colour: string;
  pictureUrl: string | null; // the class type's badge (change list #5)
}

export interface SessionDetail extends TimetableEntry {
  /** A short line under the name (owners' taglines, 3 Nov). */
  tagline: string | null;
  description: string | null;
  suits: string | null;
  bring: string | null;
}

/** M1: days the studio is closed (Tết, holidays), inclusive Vietnam dates. */
export interface Closure {
  id: string;
  startsOn: string;
  endsOn: string;
  reason: string;
}

export interface DataSource {
  settings(): Promise<StudioSettings>;
  /** Pay-on-the-day prices from the catalog: a class (per parent) and open play (per child). */
  dropInPrices(): Promise<{ classVnd: number | null; openPlayVnd: number | null }>;
  timetable(from: Date, to: Date): Promise<TimetableEntry[]>;
  session(id: string, locale: string): Promise<SessionDetail | null>;
  /** Closures that overlap these Vietnam dates. */
  closures(from: string, to: string): Promise<Closure[]>;
}

export type ContactMethod = "whatsapp" | "zalo" | "call";
export type BookingStatus = "pending_payment" | "booked" | "attended" | "no_show" | "cancelled" | "late_cancelled";

export interface Child {
  id: string;
  name: string;
  birthMonth: string | null; // "YYYY-MM-01", or null when not given (change #42)
}

export interface Me {
  customerId: string;
  fullName: string;
  phone: string | null;
  email: string | null;
  preferredContact: ContactMethod;
  children: Child[];
}

export interface MyPack {
  id: string;
  name: string;
  credits: number;
  remaining: number; // balance: can be booked now
  reserved: number;  // held by upcoming bookings
  used: number;
  validFrom: string;
  lastDay: string;   // includes pause days
  pausedDays: number;
  sessionTypeIds: string[];
}

export interface MyBooking {
  id: string;
  status: BookingStatus;
  session: { id: string; title: string; kind: SessionKind; startsAt: string; endsAt: string; sessionTypeId: string };
  parents: number;
  children: number;
  childNames: string[];
  credits: number;
  packName: string | null;
  /** Pay on the day and not paid yet. */
  unpaid: boolean;
  amountDueVnd: number;
  freeTrial: boolean;
  /** Change #64: when they tapped "I've paid" (staff still check the bank). */
  saysPaidAt: string | null;
  /** Change #66: status "pending_payment": the place is held until this time, waiting for payment. */
  payHoldUntil: string | null;
  /** Change #66: they tapped "Can't pay by QR? Contact us" (the studio will be in touch). */
  cantPayAt: string | null;
}

/** Change #64: a guest's unpaid booking, for paying by QR from their confirmation page. */
export interface BookingToPay {
  id: string;
  title: string;
  startsAt: string;
  endsAt: string;
  amountDueVnd: number;
  saysPaidAt: string | null;
  /** Change #66: still waiting for payment to confirm (the place is held until payHoldUntil). */
  pending: boolean;
  payHoldUntil: string | null;
  cantPayAt: string | null;
}

export interface PackOnSale {
  id: string;
  name: string;
  credits: number;
  priceVnd: number;
  validityMonths: number | null;
  validityDays: number | null;
  isIntro: boolean;
}

export interface GuestDetails {
  sessionId: string;
  fullName: string;
  phone: string;
  email: string;
  preferredContact: ContactMethod;
  language: "en" | "vi";
  children: Array<{ name: string; birthMonth: string | null }>;
}

/** A failed action: `code` is a short reason from the database (e.g. "session_full"), translated in the UI. */
export class ActionError extends Error {
  constructor(readonly code: string) {
    super(code);
  }
}

export interface AuthUser {
  id: string;
  email: string;
}

export interface Account {
  user(): Promise<AuthUser | null>;
  sendCode(email: string, next: string): Promise<void>;
  verifyCode(email: string, code: string): Promise<void>;
  signOut(): Promise<void>;
  /** C11/S8: the secret calendar feed token (made on first use; `fresh` replaces it, so an old link stops working). */
  calendarToken(fresh: boolean): Promise<string>;

  me(): Promise<Me | null>;
  saveDetails(d: { fullName: string; phone: string; preferredContact: ContactMethod; language: "en" | "vi" }): Promise<void>;
  addChild(name: string, birthMonth: string | null): Promise<string>;

  myPacks(): Promise<MyPack[]>;
  myBookings(): Promise<MyBooking[]>;
  book(sessionId: string, childIds: string[], parents: number): Promise<string>;
  cancel(bookingId: string): Promise<BookingStatus>;
  guestBook(d: GuestDetails): Promise<string>;
  /** Change #64: "I've paid" on the customer's own unpaid upcoming booking. */
  sayPaid(bookingId: string): Promise<void>;
  /** Change #64: a guest's unpaid upcoming booking, found by its id (from their own confirmation page). */
  guestBookingToPay(bookingId: string): Promise<BookingToPay | null>;
  guestSayPaid(bookingId: string): Promise<void>;
  /** Change #66: "Can't pay by QR? Contact us" on a held booking: the place is kept and the studio gets in touch. */
  sayCantPay(bookingId: string): Promise<void>;
  guestSayCantPay(bookingId: string): Promise<void>;
  /** Change #66: will this customer have to pay by QR to confirm this session? (for the booking form) */
  willPayFirst(sessionId: string): Promise<boolean>;
  packsOnSale(): Promise<PackOnSale[]>;
}
