import { describe, expect, it } from "vitest";
import { crc16, paymentReference, plainNote, vietQrPayload } from "./vietqr";

describe("VietQR", () => {
  it("uses the standard CRC-16/CCITT-FALSE", () => {
    expect(crc16("123456789")).toBe("29B1");
  });

  it("builds the EMVCo text with bank, account, amount and reference", () => {
    const text = vietQrPayload({ bankBin: "970436", bankName: "Vietcombank", accountNumber: "0123456789", accountName: "THE VILLAGE" }, 450000, "VILLAGE 3F9A2C");
    expect(text.startsWith("000201010212")).toBe(true);
    expect(text).toContain("38540010A00000072701240006970436011001234567890208QRIBFTTA");
    expect(text).toContain("5303704");
    expect(text).toContain("5406450000");
    expect(text).toContain("5802VN");
    expect(text).toContain("62180814VILLAGE 3F9A2C");
    const body = text.slice(0, -4);
    expect(body.endsWith("6304")).toBe(true);
    expect(text.slice(-4)).toBe(crc16(body));
  });

  it("keeps transfer notes plain and short", () => {
    expect(plainNote("Đặt lớp – Phương!")).toBe("Dat lop Phuong");
    expect(plainNote("x".repeat(40))).toHaveLength(25);
  });

  it("makes a short reference from the booking id", () => {
    expect(paymentReference("3f9a2c1d-0000-4000-8000-000000000000")).toBe("VILLAGE 3F9A2C");
  });
});
