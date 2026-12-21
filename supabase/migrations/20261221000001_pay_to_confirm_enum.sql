-- Pay to confirm (Jack, 21 Dec; change #66). New values only: a new enum value must be committed before it is used,
-- so the rules are in 20261221000002_pay_to_confirm.
alter type public.booking_status add value if not exists 'pending_payment';
alter type public.notification_kind add value if not exists 'hold_released';
