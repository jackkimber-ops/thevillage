// VietQR (Napas 247) payment code: the EMVCo QR text every Vietnamese banking app scans.
// Built here from the studio's account (Settings, "Pay by QR"), with the amount and a reference filled in,
// so the customer only has to scan and confirm. No outside service is called.

export interface PayTo {
  bankBin: string;       // Napas BIN, 6 digits (e.g. 970436 Vietcombank)
  bankName: string;
  accountNumber: string;
  accountName: string;
}

/** Banks people in Saigon use most, with their Napas BIN (the name check in the banking app confirms the account). */
export const BANKS: Array<{ bin: string; name: string }> = [
  { bin: "970436", name: "Vietcombank" },
  { bin: "970407", name: "Techcombank" },
  { bin: "970418", name: "BIDV" },
  { bin: "970415", name: "VietinBank" },
  { bin: "970422", name: "MB Bank" },
  { bin: "970416", name: "ACB" },
  { bin: "970432", name: "VPBank" },
  { bin: "970423", name: "TPBank" },
  { bin: "970403", name: "Sacombank" },
  { bin: "970441", name: "VIB" },
  { bin: "970437", name: "HDBank" },
  { bin: "970448", name: "OCB" },
  { bin: "970424", name: "Shinhan Bank" },
  { bin: "970454", name: "Timo / Ban Viet" },
];

const field = (id: string, value: string) => `${id}${String(value.length).padStart(2, "0")}${value}`;

/** CRC-16/CCITT-FALSE (poly 0x1021, start 0xFFFF), as EMVCo QR requires. */
export function crc16(text: string): string {
  let crc = 0xffff;
  for (const byte of new TextEncoder().encode(text)) {
    crc ^= byte << 8;
    for (let i = 0; i < 8; i++) crc = crc & 0x8000 ? ((crc << 1) ^ 0x1021) & 0xffff : (crc << 1) & 0xffff;
  }
  return crc.toString(16).toUpperCase().padStart(4, "0");
}

/** Bank transfer notes: plain letters, digits and spaces only (no accents), at most 25 characters. */
export function plainNote(text: string): string {
  return text
    .normalize("NFD").replace(/[̀-ͯ]/g, "").replace(/[đĐ]/g, (c) => (c === "đ" ? "d" : "D"))
    .replace(/[^A-Za-z0-9 ]/g, " ").replace(/\s+/g, " ").trim().slice(0, 25).trim();
}

/** The reference staff look for in the bank app: "VILLAGE" and the start of the booking id, e.g. "VILLAGE 3F9A2C". */
export function paymentReference(bookingId: string): string {
  return `VILLAGE ${bookingId.replace(/-/g, "").slice(0, 6).toUpperCase()}`;
}

/** The text to put in the QR code: a one-time code for this amount and reference. */
export function vietQrPayload(to: PayTo, amountVnd: number, note: string): string {
  const account = field("00", "A000000727") + field("01", field("00", to.bankBin) + field("01", to.accountNumber)) + field("02", "QRIBFTTA");
  const body =
    field("00", "01") +
    field("01", "12") +
    field("38", account) +
    field("53", "704") +
    field("54", String(Math.round(amountVnd))) +
    field("58", "VN") +
    field("62", field("08", plainNote(note))) +
    "6304";
  return body + crc16(body);
}
