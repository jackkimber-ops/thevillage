import { formatVnd } from "@/lib/money";
import { paymentReference } from "@/lib/vietqr";

/** "I've paid" is only a claim (change #65): nothing has been checked until a manager sees it in the bank and records it. */
export function SaysPaid({ bookingId, amountVnd }: { bookingId: string; amountVnd: number }) {
  return (
    <span className="tag tag-new" title="They tapped I've paid. Nothing is checked: look for this note in the bank app, then record the payment.">
      Says paid, not checked yet · {formatVnd(amountVnd, "en")} · {paymentReference(bookingId)}
    </span>
  );
}
