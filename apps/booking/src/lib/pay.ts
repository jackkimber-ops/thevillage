import "server-only";
import QRCode from "qrcode";
import { paymentReference, vietQrPayload, type PayTo } from "@/lib/vietqr";

/** Change #63: the QR picture (PNG, so it can be saved or screenshotted) and the reference for one booking. */
export async function payByQr(payTo: PayTo, amountVnd: number, bookingId: string) {
  const reference = paymentReference(bookingId);
  const qr = await QRCode.toDataURL(vietQrPayload(payTo, amountVnd, reference), { errorCorrectionLevel: "M", margin: 2, width: 480 });
  return { qr, reference };
}
