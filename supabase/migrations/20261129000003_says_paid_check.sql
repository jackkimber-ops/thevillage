-- Checking "I've paid" against the bank (Jack, 29 Nov; change #65).
-- "I've paid" only says so: nothing proves it. Two helpers for managers so a false tap can't slip through:
--   * says_paid_to_check(): bookings tagged "says paid" whose class has started and that still have no payment
--     recorded (the last 14 days), for a "check the bank" list on the dashboard;
--   * clear_says_paid(): "didn't pay": takes the tag off (the booking stays unpaid), logged.
-- Recording the payment is unchanged (record_payment); that is what takes a booking off the list.
create function public.says_paid_to_check()
returns table (
  booking_id uuid,
  customer_id uuid,
  full_name text,
  phone text,
  session_id uuid,
  title text,
  starts_at timestamptz,
  amount_due_vnd bigint,
  says_paid_at timestamptz
)
language plpgsql stable security definer
set search_path = ''
as $$
begin
  if not public.is_manager() then perform public.fail('managers_only'); end if;
  return query
  select b.id, c.id, c.full_name, c.phone, s.id, s.title, s.starts_at, b.amount_due_vnd, b.says_paid_at
  from public.bookings b
  join public.customers c on c.id = b.customer_id
  join public.sessions s on s.id = b.session_id
  where b.says_paid_at is not null and b.unpaid and b.paid_at is null
    and b.status in ('booked', 'attended')
    and s.starts_at <= now() and s.starts_at > now() - interval '14 days'
  order by s.starts_at, b.says_paid_at;
end;
$$;

create function public.clear_says_paid(p_booking_id uuid) returns void
language plpgsql security definer
set search_path = ''
as $$
declare
  v_before timestamptz;
begin
  if not public.is_manager() then perform public.fail('managers_only'); end if;
  select says_paid_at into v_before from public.bookings where id = p_booking_id and says_paid_at is not null and unpaid and paid_at is null for update;
  if not found then perform public.fail('booking_not_found'); end if;
  update public.bookings set says_paid_at = null where id = p_booking_id;
  perform public.audit('clear_says_paid', 'bookings', p_booking_id::text, jsonb_build_object('says_paid_at', v_before),
                       jsonb_build_object('reason', 'Checked the bank: not received'));
end;
$$;

revoke execute on function public.says_paid_to_check(), public.clear_says_paid(uuid) from public, anon, authenticated;
grant execute on function public.says_paid_to_check(), public.clear_says_paid(uuid) to authenticated;
