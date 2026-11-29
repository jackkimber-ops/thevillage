-- Pay a drop-in in advance by QR (Jack, 29 Nov; change #63).
-- Late dropouts were mostly pay-on-the-day bookings, which cost nothing to drop. After booking a drop-in, the customer
-- is asked to confirm it by paying now: the booking site shows a VietQR code for the studio's bank account with the
-- amount and a reference already filled in. People without a Vietnamese bank account can say so and pay cash on the day.
-- There is still no online payment: "I've paid" only flags the booking so staff check the bank and record the payment.

-- The account the QR pays into. All four set, or none (none = no QR; bookings stay plain pay-on-the-day).
alter table public.studio_settings
  add column pay_bank_bin text check (pay_bank_bin ~ '^[0-9]{6}$'),          -- the bank's Napas BIN, e.g. 970436
  add column pay_bank_name text check (char_length(pay_bank_name) <= 60),   -- shown to customers, e.g. "Vietcombank"
  add column pay_account_number text check (pay_account_number ~ '^[0-9]{4,19}$'),
  add column pay_account_name text check (char_length(pay_account_name) <= 60),
  add constraint pay_details_all_or_none check (
    (pay_bank_bin is null) = (pay_bank_name is null)
    and (pay_bank_bin is null) = (pay_account_number is null)
    and (pay_bank_bin is null) = (pay_account_name is null)
  );

-- When the customer tapped "I've paid" (staff still check the bank and record the payment).
alter table public.bookings add column says_paid_at timestamptz;

-- Logged-in customers, for their own unpaid upcoming booking.
create function public.say_paid(p_booking_id uuid) returns void
language plpgsql security definer
set search_path = ''
as $$
declare
  v_customer uuid := public.current_customer_id();
begin
  if v_customer is null then perform public.fail('not_logged_in'); end if;
  update public.bookings b set says_paid_at = coalesce(b.says_paid_at, now())
  from public.sessions s
  where b.id = p_booking_id and s.id = b.session_id and b.customer_id = v_customer
    and b.unpaid and b.paid_at is null and b.status = 'booked' and s.ends_at > now();
  if not found then perform public.fail('booking_not_found'); end if;
  perform public.audit('say_paid', 'bookings', p_booking_id::text, null, jsonb_build_object('by', 'customer'));
end;
$$;

-- Guests (not logged in): called by the booking site's server with the booking id from the guest's own confirmation page.
create function public.guest_say_paid(p_booking_id uuid) returns void
language plpgsql security definer
set search_path = ''
as $$
begin
  update public.bookings b set says_paid_at = coalesce(b.says_paid_at, now())
  from public.sessions s
  where b.id = p_booking_id and s.id = b.session_id and b.source = 'guest'
    and b.unpaid and b.paid_at is null and b.status = 'booked' and s.ends_at > now();
  if not found then perform public.fail('booking_not_found'); end if;
  perform public.audit('say_paid', 'bookings', p_booking_id::text, null, jsonb_build_object('by', 'guest'));
end;
$$;

-- Managers set or clear the account (Settings, "Pay by QR"). Empty account number = switch QR off.
create function public.save_pay_details(p jsonb) returns void
language plpgsql security definer
set search_path = ''
as $$
declare
  v_before public.studio_settings;
  v_bin text := nullif(trim(coalesce(p ->> 'bank_bin', '')), '');
  v_bank text := nullif(trim(coalesce(p ->> 'bank_name', '')), '');
  v_number text := nullif(regexp_replace(coalesce(p ->> 'account_number', ''), '[\s.-]', '', 'g'), '');
  v_name text := nullif(upper(trim(coalesce(p ->> 'account_name', ''))), '');
begin
  if not public.is_manager() then perform public.fail('managers_only'); end if;
  select * into v_before from public.studio_settings for update;
  if v_number is null then
    v_bin := null; v_bank := null; v_name := null;
  else
    if v_bin is null or v_bin !~ '^[0-9]{6}$' or v_bank is null then perform public.fail('invalid_bank'); end if;
    if v_number !~ '^[0-9]{4,19}$' then perform public.fail('invalid_account_number'); end if;
    if v_name is null or char_length(v_name) > 60 then perform public.fail('invalid_account_name'); end if;
  end if;
  update public.studio_settings set
    pay_bank_bin = v_bin, pay_bank_name = v_bank, pay_account_number = v_number, pay_account_name = v_name,
    updated_at = now();
  perform public.audit('change_pay_details', 'studio_settings', 'studio',
    jsonb_build_object('bank', v_before.pay_bank_name, 'account_number', v_before.pay_account_number, 'account_name', v_before.pay_account_name),
    jsonb_build_object('bank', v_bank, 'account_number', v_number, 'account_name', v_name));
end;
$$;

revoke execute on function public.say_paid(uuid), public.guest_say_paid(uuid), public.save_pay_details(jsonb) from public, anon, authenticated;
grant execute on function public.say_paid(uuid), public.save_pay_details(jsonb) to authenticated;
grant execute on function public.guest_say_paid(uuid) to service_role;
