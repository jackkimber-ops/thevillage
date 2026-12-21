import type { BookingStatus, Closure, ContactMethod, SessionKind } from "./types";

export type StaffRole = "manager" | "instructor";

export interface StaffMember {
  userId: string;
  role: StaffRole;
  name: string;
  access: "own_sessions" | "all_customers";
}

/** M3 Money report: one payment (managers only). */
export interface MoneyRow {
  id: string;
  /** Vietnam date, YYYY-MM-DD. */
  day: string;
  recordedAt: string;
  amountVnd: number;
  method: "qr" | "transfer" | "cash";
  paidFor: "pack" | "drop_in" | "private_hire" | "workshop" | "other";
  customerName: string | null;
  recordedBy: string;
  note: string | null;
  /** The pack sold, or the session paid for. */
  what: string | null;
}

/** M9 Studio settings page (managers): what can be changed without a developer. */
export interface EditableSettings {
  name: string;
  address: string;
  openingHours: string;
  openingHoursVi: string;
  contactEmail: string;
  contactPhone: string;
  /** Where studio alerts go (new customers, unpaid drop-ins); empty = the contact email. */
  alertEmail: string | null;
  whatsappUrl: string | null;
  zaloUrl: string | null;
  messengerUrl: string | null;
  facebookUrl: string | null;
  instagramUrl: string | null;
  mapsUrl: string | null;
  /** Free cancellation until this time the evening before, "HH:MM". */
  cancelCutoffTime: string;
  /** How far ahead customers can book. */
  bookingWindow: { n: number; unit: "days" | "months" };
  /** Online booking closes this many minutes before the start. */
  latestBookingMinutes: number;
  /** Open Play (a drop-in) closes online this many minutes before it ends (change #63). */
  openPlayCloseMinutes: number;
  hireMaxGroup: number;
  placesHintAt: number;
  /** Change #44: classes with fewer booked than this are emailed to staff at 19:00 the evening before (0 = off). */
  minSignups: number;
}

/** S2 Staff page: everyone with a staff role (managers only). */
export interface StaffListRow {
  userId: string;
  email: string;
  name: string;
  role: StaffRole;
  access: "own_sessions" | "all_customers";
  active: boolean;
  lastSignInAt: string | null;
}

export interface StaffSession {
  id: string;
  sessionTypeId: string;
  kind: SessionKind;
  title: string;
  startsAt: string;
  endsAt: string;
  status: "scheduled" | "cancelled" | "closed";
  instructorId: string | null;
  instructorName: string | null;
  capacity: number | null;
  taken: number;
  unpaid: number;
  hireCustomer: string | null;
  notes: string | null;
}

export interface ContactItem {
  bookingId: string;
  customerId: string;
  fullName: string;
  phone: string | null;
  preferredContact: ContactMethod;
  firstBooking: boolean;
  unpaid: boolean;
  amountDueVnd: number;
  source: "online" | "staff" | "guest";
  freeTrial: boolean;
  children: number;
  sessionId: string;
  title: string;
  startsAt: string;
  /** Set when someone got in touch (today's done items stay on the list until the end of the day). */
  contactedAt: string | null;
  contactedBy: string | null;
  contactedWay: ContactWay | null;
  /** Unanswered tries so far, and the last one. */
  tries: number;
  lastTry: { at: string; by: string | null; way: ContactWay } | null;
  /** Change #64: "I've paid" by QR, not yet checked. */
  saysPaidAt: string | null;
  /** Change #66: they can't pay by QR and asked us to get in touch: their place is held (until holdUntil) while we arrange payment. */
  cantPayAt: string | null;
  holdUntil: string | null;
}

/** Change #65: someone tapped "I've paid", their class has started and no payment is recorded: check the bank. */
export interface SaysPaidItem {
  bookingId: string;
  customerId: string;
  fullName: string;
  phone: string | null;
  sessionId: string;
  title: string;
  startsAt: string;
  amountDueVnd: number;
  saysPaidAt: string;
}

/** Change #49: a booking made or cancelled, for the dashboard's latest bookings. */
export interface ActivityItem {
  at: string;
  event: "booked" | "cancelled" | "late_cancelled";
  bookingId: string;
  customerId: string;
  fullName: string;
  childNames: string[];
  children: number;
  parents: number;
  sessionId: string;
  title: string;
  startsAt: string;
  kind: string;
  source: "online" | "staff" | "guest";
  onPack: boolean;
  unpaid: boolean;
  freeTrial: boolean;
  byStaff: string | null;
}

export type ContactWay = "whatsapp" | "zalo" | "call" | "in_person";
export type ContactOutcome = "contacted" | "no_answer" | "undone";
export interface ContactLogEntry { at: string; outcome: ContactOutcome; way: ContactWay | null; staffName: string | null; title: string; startsAt: string }

export interface RosterRow {
  bookingId: string;
  customerId: string;
  fullName: string;
  phone: string | null;
  childNames: string[];
  children: number;
  parents: number;
  status: BookingStatus;
  unpaid: boolean;
  paid: boolean;
  amountDueVnd: number;
  credits: number;
  packName: string | null;
  freeTrial: boolean;
  firstBooking: boolean;
  /** Change #64: the customer tapped "I've paid" after paying by QR (check the bank, then record it). */
  saysPaidAt: string | null;
}

export interface CustomerHit {
  customerId: string;
  fullName: string;
  phone: string | null;
  email: string | null;
  deactivated: boolean;
  creditsLeft: number | null; // on packs that haven't ended; null when this staff member can't see their packs
}

export interface CustomerProfile extends Omit<CustomerHit, "creditsLeft"> {
  preferredContact: ContactMethod;
  language: "en" | "vi";
  needsReview: boolean;
  createdAt: string;
  children: Array<{ id: string; name: string; birthMonth: string | null }>;
  packs: Array<{
    id: string; name: string; credits: number; remaining: number; validFrom: string; lastDay: string;
    /** Pack payments recorded for it, in VND (managers only; 0 for others and for packs added as bought before the app). */
    paidVnd: number;
    /** Each time a manager moved the end date (from the audit log; managers only). */
    extensions: Array<{ at: string; from: string; to: string; reason: string; by: string | null }>;
  }>;
  bookings: Array<{
    id: string; sessionId: string; title: string; startsAt: string; status: BookingStatus; unpaid: boolean; paid: boolean;
    amountDueVnd: number; credits: number; packId: string | null; packName: string | null; freeTrial: boolean; childNames: string[];
    saysPaidAt: string | null;
  }>;
  ledger: Array<{ at: string; kind: string; amount: number; reason: string; packName: string }>;
  hadFreeTrial: boolean;
}

export interface CustomerListRow extends CustomerHit {
  createdAt: string;
}

export interface SessionType {
  id: string;
  kind: SessionKind;
  name: string;
  defaultMinutes: number;
  defaultCapacity: number | null;
  dropInPriceVnd: number | null;
  active: boolean;
  tagline: string | null;
  description: string | null;
}

export interface PaidDropIn { bookingId: string; title: string; startsAt: string; sessionTypeId: string; amountVnd: number }

export interface PackType {
  id: string;
  name: string;
  credits: number;
  priceVnd: number;
  validityMonths: number | null;
  validityDays: number | null;
  isIntro: boolean;
  onSale: boolean;
  coversSessionTypeIds: string[];
}

export interface NewSession {
  sessionTypeId: string;
  title: string;
  startsAt: string; // ISO
  minutes: number;
  capacity: number | null;
  instructorId: string | null;
  repeatUntil: string | null; // YYYY-MM-DD
  notes: string | null;
}

export interface StaffApi {
  me(): Promise<StaffMember | null>;
  instructors(): Promise<Array<{ userId: string; name: string }>>;
  sessionTypes(): Promise<SessionType[]>;
  packTypes(): Promise<PackType[]>;

  timetable(from: Date, to: Date): Promise<StaffSession[]>;
  session(id: string): Promise<StaffSession | null>;
  roster(sessionId: string): Promise<RosterRow[]>;
  contactList(): Promise<ContactItem[]>;
  /** "Got in touch" or "no answer", with how. Contacting an already-contacted booking fails with already_contacted. */
  logContact(bookingId: string, way: ContactWay, outcome: "contacted" | "no_answer"): Promise<void>;
  /** Back on the to-contact list; logged. */
  undoContact(bookingId: string): Promise<void>;
  contactHistory(customerId: string): Promise<ContactLogEntry[]>;
  /** Bookings made and cancelled in the last few days, newest first (change #49). */
  recentActivity(days?: number, limit?: number): Promise<ActivityItem[]>;
  markAttendance(bookingId: string, status: "booked" | "attended" | "no_show"): Promise<void>;
  cancelBooking(bookingId: string, reason: string | null): Promise<BookingStatus>;
  restoreCredit(bookingId: string, reason: string): Promise<void>;
  /** Managers: count a booking (up to 30 days back) in the customer's pack instead of a drop-in; optionally remove a
   *  drop-in payment recorded for it by mistake (change #55). */
  countInPack(bookingId: string, removeDropInPayment: boolean): Promise<void>;
  /** Managers: add (+) or take away (-) credits on a pack, with a reason; never below zero (change #56). Returns credits left. */
  adjustCredits(customerPackId: string, amount: number, reason: string): Promise<number>;
  /** Managers: a pack bought before the app (no payment recorded), with the credits it has left (change #57). */
  addPackFromBefore(d: { customerId: string; packTypeId: string; validFrom: string; creditsLeft: number }): Promise<string>;
  /** Managers: move a customer's pack end date later (agreed rule: an expired pack can't be used; staff can extend). */
  extendPack(customerPackId: string, newLastDay: string, reason: string): Promise<void>;

  createSessions(s: NewSession): Promise<string[]>;
  updateSession(id: string, s: Omit<NewSession, "sessionTypeId" | "repeatUntil">): Promise<void>;
  cancelSession(id: string, reason: string): Promise<number>;

  searchCustomers(q: string): Promise<CustomerHit[]>;
  /** Everyone this staff member may see, A–Z, a page at a time. */
  listCustomers(limit: number, offset: number): Promise<{ rows: CustomerListRow[]; total: number }>;
  customer(id: string): Promise<CustomerProfile | null>;
  addCustomer(d: { fullName: string; phone: string; email: string | null; preferredContact: ContactMethod; children: Array<{ name: string; birthMonth: string | null }> }): Promise<string>;
  bookCustomer(d: { sessionId: string; customerId: string; childIds: string[]; unnamedChildren: number; parents: number; freeTrial: boolean; override: boolean }): Promise<string>;
  /** Change #40: `countPaidDropIns` counts today's paid drop-ins in the pack and takes what was paid off its price. */
  sellPack(d: { customerId: string; packTypeId: string; method: "qr" | "transfer" | "cash"; validFrom: string | null; countPaidDropIns?: boolean }): Promise<string>;
  /** Managers: today's drop-ins already paid for, which a pack sold now could count instead. */
  paidDropInsToday(customerId: string): Promise<PaidDropIn[]>;
  /** Managers: bookings tagged "says paid" whose class has started and that still have no payment recorded (change #65). */
  saysPaidToCheck(): Promise<SaysPaidItem[]>;
  /** Managers: checked the bank and it isn't there: take the "says paid" tag off (the booking stays unpaid). */
  clearSaysPaid(bookingId: string): Promise<void>;
  /** Managers: record a payment against a pack that was given or added without one (change #62). */
  recordPackPayment(d: { customerPackId: string; amountVnd: number; method: "qr" | "transfer" | "cash"; note: string | null }): Promise<void>;
  recordPayment(d: { customerId: string | null; amountVnd: number; method: "qr" | "transfer" | "cash"; paidFor: "drop_in" | "private_hire" | "workshop" | "other"; bookingId: string | null; sessionId?: string | null; note: string | null }): Promise<void>;
  /** A private hire's agreed price and the payments recorded against it. Managers only. */
  hirePayments(sessionId: string): Promise<{ agreedVnd: number | null; payments: Array<{ amountVnd: number; method: "qr" | "transfer" | "cash"; note: string | null; recordedAt: string }> }>;
  setHirePrice(sessionId: string, priceVnd: number | null): Promise<void>;

  // S21/S22: change a customer's details and children; managers deactivate (no new bookings) and reactivate.
  updateCustomer(id: string, d: { fullName: string; phone: string; email: string | null; preferredContact: ContactMethod; language: "en" | "vi" }): Promise<void>;
  setCustomerActive(id: string, active: boolean): Promise<void>;
  saveChild(customerId: string, childId: string | null, name: string, birthMonth: string | null): Promise<void>;
  removeChild(childId: string): Promise<void>;

  // M1 Closures (managers): sessions on the days are cancelled for everyone; packs optionally extended.
  closures(): Promise<Closure[]>;
  addClosure(c: { startsOn: string; endsOn: string; reason: string; extendPacks: boolean }): Promise<{ sessions: number; bookings: number; packs: number }>;
  removeClosure(id: string): Promise<void>;

  // M3 Money report (managers): payments recorded between two Vietnam dates, inclusive.
  moneyReport(from: string, to: string): Promise<MoneyRow[]>;

  // M9 Studio settings (managers).
  editableSettings(): Promise<EditableSettings>;
  saveSettings(s: EditableSettings): Promise<void>;
  /** Change #64: the bank account drop-ins pay into by QR; empty account number = QR off. */
  savePayDetails(p: { bankBin: string; bankName: string; accountNumber: string; accountName: string; payFirstNewCustomers: boolean }): Promise<void>;
  /** Change #66: sorted out by phone or message: confirm a held booking as pay on the day (recording a payment also confirms it). */
  confirmPending(bookingId: string): Promise<void>;

  // S2 Staff page (managers): add staff by email (a login is made if they have none), change or switch off.
  staffList(): Promise<StaffListRow[]>;
  saveStaff(s: { userId: string | null; email: string; name: string; role: StaffRole; access: StaffListRow["access"]; active: boolean }): Promise<void>;

  savePackType(p: Omit<PackType, "id"> & { id: string | null }): Promise<void>;
  saveSessionType(t: Omit<SessionType, "id"> & { id: string | null }): Promise<void>;
}
