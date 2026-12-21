-- Pay to confirm (Jack, 21 Dec; change #66). New customers must pay by QR to book.
-- Cash on the day let new customers book and not turn up. Now a customer who has never paid anything (no payment on
-- record, no pack) booking a paid drop-in online or as a guest gets a place HELD ("pending payment", 30 minutes):
--   * "I've paid": the booking is confirmed (confirmation email and studio alert go out); staff check the bank on the
--     dashboard list, as for any "says paid";
--   * "Can't pay by QR? Contact us": the place is held until 2 hours before the class, the studio is emailed and the
--     case goes to the top of the get-in-touch list: staff call or message them, then record a payment (which confirms
--     it) or confirm it as pay on the day;
--   * neither: the hold is released after 30 minutes (a job every 5 minutes) and they get a short email.
-- Not for staff bookings, free trials, studios with no QR set up, or Open Play within an hour of the start. Switch it
-- off with studio_settings.pay_first_new_customers (Settings, pay by QR).
-- A held booking is status 'pending_payment': it counts toward capacity but everything that looks for 'booked'
-- (rosters, reminders, summaries, check-in) ignores it until it is confirmed.

alter table public.studio_settings
  add column pay_first_new_customers boolean not null default true,
  add column pay_hold_minutes int not null default 30 check (pay_hold_minutes between 5 and 240),
  add column cant_pay_hold_before_start interval not null default '2 hours'
    check (cant_pay_hold_before_start between interval '0' and interval '2 days');

alter table public.bookings
  add column pay_first boolean not null default false,   -- this booking was subject to pay-to-confirm
  add column pay_hold_until timestamptz,                  -- while pending: when the place is released
  add column cant_pay_at timestamptz;                     -- they tapped "Can't pay by QR? Contact us"

drop index public.bookings_one_active_per_customer;
create unique index bookings_one_active_per_customer
  on public.bookings (session_id, customer_id)
  where status in ('booked', 'attended', 'no_show', 'pending_payment');

create or replace function public.places_taken(p_session_id uuid) returns int
language sql stable security definer
set search_path = ''
as $$
  select coalesce(sum(case when st.kind = 'open_play' then b.children else b.parents end), 0)::int
  from public.bookings b
  join public.sessions s on s.id = b.session_id
  join public.session_types st on st.id = s.session_type_id
  where b.session_id = p_session_id and b.status in ('booked', 'attended', 'no_show', 'pending_payment')
$$;

-- The rule in one place (used by booking, and by the booking form to say what comes next).
create function public._pay_first(p_customer uuid, p_source public.booking_source, p_session_id uuid, p_late boolean default false) returns boolean
language sql stable security definer
set search_path = ''
as $$
  select not p_late and p_source in ('online', 'guest') and p_customer is not null
    and coalesce(s.price_vnd, st.drop_in_price_vnd, 0) > 0 and st.kind in ('class', 'open_play')
    and cfg.pay_first_new_customers and cfg.pay_account_number is not null
    and not (st.kind = 'open_play' and now() >= s.starts_at - interval '1 hour')
    and not exists (select 1 from public.payments where customer_id = p_customer)
    and not exists (select 1 from public.customer_packs where customer_id = p_customer)
  from public.sessions s
  join public.session_types st on st.id = s.session_type_id
  cross join public.studio_settings cfg
  where s.id = p_session_id
$$;
revoke execute on function public._pay_first(uuid, public.booking_source, uuid, boolean) from public, anon, authenticated;

-- For the logged-in customer's booking form: will they have to pay by QR to confirm this session?
create function public.will_pay_first(p_session_id uuid) returns boolean
language sql stable security definer
set search_path = ''
as $$ select coalesce(public._pay_first(public.current_customer_id(), 'online'::public.booking_source, p_session_id, false), false) $$;
revoke execute on function public.will_pay_first(uuid) from public, anon;
grant execute on function public.will_pay_first(uuid) to authenticated;

create or replace function public._book(
  p_session_id uuid,
  p_customer_id uuid,
  p_child_ids uuid[],
  p_unnamed_children int,
  p_parents int,
  p_free_trial boolean,
  p_override_times boolean,
  p_source public.booking_source
) returns uuid
language plpgsql security definer
set search_path = ''
as $$
declare
  v_settings public.studio_settings := public.settings();
  v_session public.sessions;
  v_kind public.session_kind;
  v_drop_in bigint;
  v_children int;
  v_units int;          -- places this booking takes
  v_credits_needed int; -- credits it would use from a pack
  v_pack public.customer_packs;
  v_booking_id uuid;
  v_first boolean;
  v_late boolean;       -- change #43: a manager booking someone into a class that has finished (up to 7 days back)
  v_status public.booking_status;
  v_pay_first boolean := false;
begin
  -- Lock the session row so two people can't take the last place at once.
  select * into v_session from public.sessions where id = p_session_id for update;
  if not found then perform public.fail('session_not_bookable'); end if;
  v_late := p_override_times and now() >= v_session.ends_at;
  if v_late then
    if not public.is_manager() then perform public.fail('session_finished'); end if;
    if v_session.ends_at < now() - interval '7 days' then perform public.fail('finished_too_long_ago'); end if;
    if v_session.status not in ('scheduled', 'closed') then perform public.fail('session_not_bookable'); end if;
  elsif now() >= v_session.ends_at and v_session.status in ('scheduled', 'closed') then
    perform public.fail('too_late_to_book'); -- staff: tick Override booking times (managers, up to 7 days back)
  elsif v_session.status <> 'scheduled' then
    perform public.fail('session_not_bookable');
  end if;
  v_status := case when v_late then 'attended' else 'booked' end; -- attended: no confirmation or studio alert

  select st.kind, coalesce(v_session.price_vnd, st.drop_in_price_vnd)
    into v_kind, v_drop_in
    from public.session_types st where st.id = v_session.session_type_id;
  if v_kind = 'private_hire' then perform public.fail('session_not_bookable'); end if;

  if not exists (select 1 from public.customers where id = p_customer_id and anonymised_at is null) then
    perform public.fail('customer_not_found');
  end if;

  -- Booking window: up to 1 month ahead; classes up to 1 hour before the start, Open Play until 30 minutes before the end.
  -- Staff can override.
  if not p_override_times then
    if v_kind = 'open_play' then
      -- Change #63: Open Play is a drop-in, bookable until 30 minutes (a setting) before it ends.
      if now() > v_session.ends_at - v_settings.open_play_close_before_end then perform public.fail('too_late_to_book'); end if;
    elsif now() > v_session.starts_at - v_settings.latest_booking then
      perform public.fail('too_late_to_book');
    end if;
    if v_session.starts_at > now() + v_settings.booking_window then perform public.fail('too_far_ahead'); end if;
  end if;

  -- Children must belong to this customer.
  p_child_ids := coalesce(p_child_ids, '{}');
  if exists (
    select 1 from unnest(p_child_ids) c
    where not exists (select 1 from public.customer_children k where k.id = c and k.customer_id = p_customer_id)
  ) then perform public.fail('child_not_found'); end if;
  v_children := cardinality(p_child_ids) + coalesce(p_unnamed_children, 0);

  if v_children > v_settings.max_children_per_booking then perform public.fail('too_many_children'); end if;
  if v_kind = 'open_play' then
    if v_children < 1 then perform public.fail('open_play_needs_a_child'); end if;
    if p_parents < 1 or p_parents > v_settings.max_parents_open_play then perform public.fail('too_many_parents'); end if;
    v_units := v_children;
    v_credits_needed := v_children;   -- 1 credit per child, parents free
  else
    if p_parents <> 1 then perform public.fail('one_parent_per_booking'); end if;
    v_units := 1;
    v_credits_needed := case when v_kind = 'workshop' then 0 else 1 end; -- workshops never use pack credits
  end if;

  -- Capacity is never overridden.
  if v_session.capacity is not null and public.places_taken(p_session_id) + v_units > v_session.capacity then
    perform public.fail('session_full');
  end if;

  if exists (
    select 1 from public.bookings
    where session_id = p_session_id and customer_id = p_customer_id and status in ('booked', 'attended', 'no_show', 'pending_payment')
  ) then perform public.fail('already_booked'); end if;

  -- Guests get one unpaid upcoming booking at a time; a held place waiting for payment counts too.
  if p_source = 'guest' and exists (
    select 1 from public.bookings b join public.sessions s on s.id = b.session_id
    where b.customer_id = p_customer_id and b.status = 'pending_payment' and s.ends_at > now()
  ) then perform public.fail('guest_unpaid_limit'); end if;

  v_first := not exists (select 1 from public.bookings where customer_id = p_customer_id and status <> 'cancelled');

  -- Free trial (given by a manager; classes only; one per customer).
  if p_free_trial then
    if v_kind <> 'class' then perform public.fail('free_trial_class_only'); end if;
    if exists (select 1 from public.bookings where customer_id = p_customer_id and free_trial and status <> 'cancelled') then
      perform public.fail('free_trial_used');
    end if;
    insert into public.bookings (session_id, customer_id, status, source, parents, children, free_trial, first_booking, created_by)
    values (p_session_id, p_customer_id, v_status, p_source, p_parents, v_children, true, v_first, auth.uid())
    returning id into v_booking_id;
  else
    -- Pick the pack that expires first among packs that cover this session type,
    -- are valid on the session date and have enough credits.
    if v_credits_needed > 0 then
      select cp.* into v_pack
      from public.customer_packs cp
      where cp.customer_id = p_customer_id
        and exists (select 1 from public.pack_type_covers c where c.pack_type_id = cp.pack_type_id and c.session_type_id = v_session.session_type_id)
        and public.vn_date(v_session.starts_at) between cp.valid_from and public.pack_last_day(cp)
        and public.pack_balance(cp.id) >= v_credits_needed
      order by public.pack_last_day(cp), cp.sold_at
      limit 1
      for update;
    end if;

    if v_pack.id is not null then
      insert into public.bookings (session_id, customer_id, customer_pack_id, status, source, parents, children, credits, first_booking, created_by)
      values (p_session_id, p_customer_id, v_pack.id, v_status, p_source, p_parents, v_children, v_credits_needed, v_first, auth.uid())
      returning id into v_booking_id;
      insert into public.credit_ledger (customer_pack_id, customer_id, booking_id, kind, amount, reason, created_by)
      values (v_pack.id, p_customer_id, v_booking_id, 'reserve', -v_credits_needed, 'Booked ' || v_session.title, auth.uid());
      -- A session already closed by the 15-minute job: the credit is used now (still running: the job does it).
      if v_late and v_session.status = 'closed' then
        insert into public.credit_ledger (customer_pack_id, customer_id, booking_id, kind, amount, reason, created_by)
        values (v_pack.id, p_customer_id, v_booking_id, 'use', 0, 'Attended', auth.uid());
      end if;
    else
      -- Pay on the day.
      -- Change #66: a new customer (nothing ever paid, no pack) booking a paid drop-in online has to pay by QR to confirm:
      -- the place is held "pending payment" for a while and only becomes a booking when they tap "I've paid" (staff
      -- check the bank) or staff confirm it. Not for staff bookings, free trials, late book-ins, a studio with no QR set
      -- up, or Open Play within an hour of the start (they are about to arrive).
      v_pay_first := public._pay_first(p_customer_id, p_source, p_session_id, v_late);
      insert into public.bookings (session_id, customer_id, status, source, parents, children, unpaid, amount_due_vnd, first_booking, created_by,
                                   pay_first, pay_hold_until)
      values (p_session_id, p_customer_id, case when v_pay_first then 'pending_payment'::public.booking_status else v_status end,
              p_source, p_parents, v_children,
              coalesce(v_drop_in, 0) > 0, coalesce(v_drop_in, 0) * v_units, v_first, auth.uid(),
              v_pay_first, case when v_pay_first then now() + make_interval(mins => v_settings.pay_hold_minutes) end)
      returning id into v_booking_id;
    end if;
  end if;

  if cardinality(p_child_ids) > 0 then
    insert into public.booking_children (booking_id, child_id) select v_booking_id, unnest(p_child_ids);
  end if;

  return v_booking_id;
end;
$$;

create or replace function public.record_payment(
  p_customer_id uuid,
  p_amount_vnd bigint,
  p_method public.payment_method,
  p_paid_for public.payment_for,
  p_booking_id uuid default null,
  p_session_id uuid default null,
  p_note text default null
) returns uuid
language plpgsql security definer
set search_path = ''
as $$
declare
  v_id uuid;
begin
  if not public.is_manager() then perform public.fail('managers_only'); end if;
  insert into public.payments (customer_id, amount_vnd, method, paid_for, booking_id, session_id, note, recorded_by)
  values (p_customer_id, p_amount_vnd, p_method, p_paid_for, p_booking_id, p_session_id, p_note, auth.uid())
  returning id into v_id;
  if p_booking_id is not null then
    update public.bookings set paid_at = now() where id = p_booking_id and unpaid;
    -- Change #66: a payment recorded on a held booking confirms it.
    update public.bookings set status = 'booked', pay_hold_until = null where id = p_booking_id and status = 'pending_payment';
  end if;
  perform public.audit('record_payment', 'payments', v_id::text, null,
                       jsonb_build_object('amount_vnd', p_amount_vnd, 'method', p_method, 'for', p_paid_for));
  return v_id;
end;
$$;

create or replace function public.cancel_booking(p_booking_id uuid, p_reason text default null) returns public.booking_status
language plpgsql security definer
set search_path = ''
as $$
declare
  v_booking public.bookings;
  v_session public.sessions;
  v_staff boolean := public.is_staff();
  v_before_cutoff boolean;
  v_new public.booking_status;
begin
  select * into v_booking from public.bookings where id = p_booking_id for update;
  if not found then perform public.fail('booking_not_found'); end if;
  if not v_staff and v_booking.customer_id is distinct from public.current_customer_id() then perform public.fail('booking_not_found'); end if;
  if v_booking.status not in ('booked', 'pending_payment') then perform public.fail('booking_not_active'); end if;

  select * into v_session from public.sessions where id = v_booking.session_id for update;
  v_before_cutoff := v_booking.status = 'pending_payment' or now() < public.cancel_cutoff(v_session.starts_at);

  if not v_staff and not v_before_cutoff then perform public.fail('cutoff_passed'); end if;

  v_new := case when v_before_cutoff then 'cancelled' else 'late_cancelled' end;
  update public.bookings
    set status = v_new, cancelled_at = now(), cancelled_by = auth.uid(), cancel_reason = p_reason
    where id = p_booking_id;

  if v_booking.customer_pack_id is not null then
    insert into public.credit_ledger (customer_pack_id, customer_id, booking_id, kind, amount, reason, created_by)
    values (v_booking.customer_pack_id, v_booking.customer_id, p_booking_id,
            case when v_before_cutoff then 'return' else 'forfeit' end::public.ledger_kind,
            case when v_before_cutoff then v_booking.credits else 0 end,
            case when v_before_cutoff then 'Cancelled in time' else 'Late cancellation' end,
            auth.uid());
  end if;

  if v_staff then
    perform public.audit('cancel_booking', 'bookings', p_booking_id::text, to_jsonb(v_booking),
                         jsonb_build_object('status', v_new, 'reason', p_reason));
  end if;
  return v_new;
end;
$$;

create or replace function public.cancel_session(p_session_id uuid, p_reason text) returns int
language plpgsql security definer
set search_path = ''
as $$
declare
  v_session public.sessions;
  v_count int := 0;
  v_b public.bookings;
begin
  if not public.is_manager() then perform public.fail('managers_only'); end if;
  if coalesce(trim(p_reason), '') = '' then perform public.fail('reason_required'); end if;
  select * into v_session from public.sessions where id = p_session_id for update;
  if not found or v_session.status <> 'scheduled' then perform public.fail('session_not_found'); end if;
  for v_b in select * from public.bookings where session_id = p_session_id and status = 'booked' for update loop
    update public.bookings set status = 'cancelled', cancelled_at = now(), cancelled_by = auth.uid(), cancel_reason = p_reason
      where id = v_b.id;
    if v_b.customer_pack_id is not null then
      insert into public.credit_ledger (customer_pack_id, customer_id, booking_id, kind, amount, reason, created_by)
      values (v_b.customer_pack_id, v_b.customer_id, v_b.id, 'return', v_b.credits, 'Session cancelled: ' || p_reason, auth.uid());
    end if;
    perform public.enqueue('session_cancelled', 'session-cancelled:' || v_b.id, v_b.id, jsonb_build_object('reason', p_reason));
    v_count := v_count + 1;
  end loop;
  -- Change #66: places held while waiting for payment go too (nobody was told they were booked).
  update public.bookings set status = 'cancelled', cancelled_at = now(), cancelled_by = auth.uid(), cancel_reason = p_reason
    where session_id = p_session_id and status = 'pending_payment';
  update public.sessions set status = 'cancelled' where id = p_session_id;
  perform public.audit('cancel_session', 'sessions', p_session_id::text, null, jsonb_build_object('reason', p_reason, 'bookings', v_count));
  return v_count;
end;
$$;


-- A held booking becomes a booking: confirmation email and studio alert, as for any new booking.
create function public.on_booking_confirmed() returns trigger
language plpgsql security definer
set search_path = ''
as $$
declare
  v_first boolean;
begin
  v_first := not exists (select 1 from public.bookings where customer_id = new.customer_id and id <> new.id);
  perform public.enqueue('booking_confirmation', 'confirm:' || new.id, new.id, jsonb_build_object('says_paid', new.says_paid_at is not null));
  perform public.enqueue('staff_alert', 'alert:' || new.id, new.id, jsonb_build_object(
    'event', 'booked',
    'first', v_first,
    'source', new.source,
    'by', (select display_name from public.staff_roles where user_id = new.created_by),
    'paid_first', true,
    'says_paid', new.says_paid_at is not null,
    'reference', 'VILLAGE ' || upper(substr(replace(new.id::text, '-', ''), 1, 6))));
  return null;
end;
$$;
create trigger bookings_confirmed after update of status on public.bookings
  for each row when (old.status = 'pending_payment' and new.status = 'booked')
  execute function public.on_booking_confirmed();
revoke execute on function public.on_booking_confirmed() from public, anon, authenticated;

-- "I've paid": a held booking is confirmed; a confirmed one is just flagged (staff check the bank either way).
create or replace function public.say_paid(p_booking_id uuid) returns void
language plpgsql security definer
set search_path = ''
as $$
declare
  v_customer uuid := public.current_customer_id();
begin
  if v_customer is null then perform public.fail('not_logged_in'); end if;
  update public.bookings b set says_paid_at = coalesce(b.says_paid_at, now()),
         status = case when b.status = 'pending_payment' then 'booked'::public.booking_status else b.status end,
         pay_hold_until = null
  from public.sessions s
  where b.id = p_booking_id and s.id = b.session_id and b.customer_id = v_customer
    and b.unpaid and b.paid_at is null and b.status in ('booked', 'pending_payment') and s.ends_at > now();
  if not found then perform public.fail('booking_not_found'); end if;
  perform public.audit('say_paid', 'bookings', p_booking_id::text, null, jsonb_build_object('by', 'customer'));
end;
$$;

create or replace function public.guest_say_paid(p_booking_id uuid) returns void
language plpgsql security definer
set search_path = ''
as $$
begin
  update public.bookings b set says_paid_at = coalesce(b.says_paid_at, now()),
         status = case when b.status = 'pending_payment' then 'booked'::public.booking_status else b.status end,
         pay_hold_until = null
  from public.sessions s
  where b.id = p_booking_id and s.id = b.session_id and b.source = 'guest'
    and b.unpaid and b.paid_at is null and b.status in ('booked', 'pending_payment') and s.ends_at > now();
  if not found then perform public.fail('booking_not_found'); end if;
  perform public.audit('say_paid', 'bookings', p_booking_id::text, null, jsonb_build_object('by', 'guest'));
end;
$$;

-- "Can't pay by QR? Contact us": keep the place a while longer and ask the studio to get in touch.
create function public._say_cant_pay(p_booking_id uuid, p_customer uuid, p_guest boolean) returns void
language plpgsql security definer
set search_path = ''
as $$
declare
  v_b public.bookings;
  v_start timestamptz;
  v_first boolean;
  v_until timestamptz;
begin
  select b.* into v_b
    from public.bookings b
    where b.id = p_booking_id and b.status = 'pending_payment'
      and ((p_guest and b.source = 'guest') or (not p_guest and b.customer_id = p_customer))
    for update;
  if not found then perform public.fail('booking_not_found'); end if;
  select s.starts_at into v_start from public.sessions s where s.id = v_b.session_id and s.ends_at > now();
  if not found then perform public.fail('booking_not_found'); end if;
  v_until := greatest(v_start - (public.settings()).cant_pay_hold_before_start, now() + interval '30 minutes');
  update public.bookings set cant_pay_at = coalesce(cant_pay_at, now()), pay_hold_until = v_until where id = p_booking_id;
  v_first := not exists (select 1 from public.bookings where customer_id = v_b.customer_id and id <> v_b.id);
  perform public.enqueue('staff_alert', 'alert-cantpay:' || p_booking_id, p_booking_id, jsonb_build_object(
    'event', 'cant_pay', 'first', v_first, 'source', v_b.source, 'hold_until', v_until,
    'reference', 'VILLAGE ' || upper(substr(replace(p_booking_id::text, '-', ''), 1, 6))));
  perform public.audit('cant_pay', 'bookings', p_booking_id::text, null, jsonb_build_object('by', case when p_guest then 'guest' else 'customer' end));
end;
$$;
revoke execute on function public._say_cant_pay(uuid, uuid, boolean) from public, anon, authenticated;

create function public.say_cant_pay(p_booking_id uuid) returns void
language plpgsql security definer
set search_path = ''
as $$
begin
  if public.current_customer_id() is null then perform public.fail('not_logged_in'); end if;
  perform public._say_cant_pay(p_booking_id, public.current_customer_id(), false);
end;
$$;

create function public.guest_say_cant_pay(p_booking_id uuid) returns void
language plpgsql security definer
set search_path = ''
as $$
begin
  perform public._say_cant_pay(p_booking_id, null, true);
end;
$$;

-- Staff: sorted it out (by phone or message): confirm the place as pay on the day. Recording a payment also confirms.
create function public.confirm_pending_booking(p_booking_id uuid) returns void
language plpgsql security definer
set search_path = ''
as $$
begin
  if not public.is_manager() then perform public.fail('managers_only'); end if;
  update public.bookings set status = 'booked', pay_hold_until = null where id = p_booking_id and status = 'pending_payment';
  if not found then perform public.fail('booking_not_found'); end if;
  perform public.audit('confirm_pending_booking', 'bookings', p_booking_id::text, null, jsonb_build_object('how', 'confirmed by staff, pay on the day'));
end;
$$;

-- The job (every 5 minutes): release held places whose time is up, or whose session is over or cancelled.
create function public.release_payment_holds() returns int
language plpgsql security definer
set search_path = ''
as $$
declare
  v_b record;
  v_n int := 0;
begin
  for v_b in
    select b.id from public.bookings b join public.sessions s on s.id = b.session_id
    where b.status = 'pending_payment' and (b.pay_hold_until <= now() or s.status <> 'scheduled' or s.ends_at <= now())
    for update of b
  loop
    update public.bookings set status = 'cancelled', cancelled_at = now(), cancel_reason = 'Payment not received in time'
      where id = v_b.id;
    perform public.enqueue('hold_released', 'hold-released:' || v_b.id, v_b.id);
    v_n := v_n + 1;
  end loop;
  insert into public.job_runs (job, ok, detail) values ('release_payment_holds', true, jsonb_build_object('released', v_n));
  return v_n;
end;
$$;
revoke execute on function public.release_payment_holds() from public, anon, authenticated;

-- The check-the-bank list (change #65) also shows bookings made under this rule straight away, not only after the class starts.
create or replace function public.says_paid_to_check()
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
    and (s.starts_at <= now() or b.pay_first) and s.starts_at > now() - interval '14 days'
    and s.ends_at > now() - interval '14 days'
  order by s.starts_at, b.says_paid_at;
end;
$$;

-- Managers set the account (Settings, pay by QR); the new-customer rule is switched there too.
create or replace function public.save_pay_details(p jsonb) returns void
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
    pay_first_new_customers = coalesce((p ->> 'pay_first_new_customers')::boolean, pay_first_new_customers), -- missing: keep
    updated_at = now();
  perform public.audit('change_pay_details', 'studio_settings', 'studio',
    jsonb_build_object('bank', v_before.pay_bank_name, 'account_number', v_before.pay_account_number, 'account_name', v_before.pay_account_name,
                       'pay_first_new_customers', v_before.pay_first_new_customers),
    jsonb_build_object('bank', v_bank, 'account_number', v_number, 'account_name', v_name,
                       'pay_first_new_customers', (select pay_first_new_customers from public.studio_settings)));
end;
$$;

drop function public.contact_list();
create function public.contact_list()
returns table (
  booking_id uuid,
  customer_id uuid,
  full_name text,
  phone text,
  preferred_contact public.contact_method,
  first_booking boolean,
  unpaid boolean,
  amount_due_vnd bigint,
  source public.booking_source,
  free_trial boolean,
  children int,
  session_id uuid,
  title text,
  starts_at timestamptz,
  contacted_at timestamptz,
  contacted_by text,
  contacted_way public.contact_way,
  tries int,
  last_try_at timestamptz,
  last_try_by text,
  last_try_way public.contact_way,
  cant_pay_at timestamptz,
  hold_until timestamptz
)
language plpgsql stable security definer
set search_path = ''
as $$
begin
  if not public.is_staff() then perform public.fail('staff_only'); end if;
  return query
  select b.id, c.id, c.full_name, c.phone, c.preferred_contact, b.first_booking, b.unpaid, b.amount_due_vnd, b.source,
         b.free_trial, b.children, s.id, s.title, s.starts_at,
         b.contacted_at, cb.display_name, b.contacted_way,
         (select count(*)::int from public.contact_log l where l.booking_id = b.id and l.outcome = 'no_answer'),
         t.created_at, tr.display_name, t.way, b.cant_pay_at, b.pay_hold_until
  from public.bookings b
  join public.customers c on c.id = b.customer_id
  join public.sessions s on s.id = b.session_id
  join public.session_types st on st.id = s.session_type_id
  left join public.staff_roles cb on cb.user_id = b.contacted_by
  left join lateral (
    select l.created_at, l.staff_id, l.way from public.contact_log l
    where l.booking_id = b.id and l.outcome = 'no_answer' order by l.created_at desc, l.id desc limit 1
  ) t on true
  left join public.staff_roles tr on tr.user_id = t.staff_id
  where (b.status = 'booked' or (b.status = 'pending_payment' and b.cant_pay_at is not null)) and s.starts_at > now()
    and (b.contacted_at is null or public.vn_date(b.contacted_at) = public.vn_date(now()))
    and (b.first_booking or (b.unpaid and b.paid_at is null))
    and public.staff_can_see_customer(c.id)
    -- Change #63: someone who books Open Play within an hour of the start is just popping in: no call to confirm.
    and not (st.kind = 'open_play' and b.created_at >= s.starts_at - interval '1 hour')
  order by (b.cant_pay_at is null), (b.contacted_at is not null), s.starts_at;
end;
$$;

revoke execute on function public.say_cant_pay(uuid), public.confirm_pending_booking(uuid), public.contact_list(),
  public.says_paid_to_check(), public.save_pay_details(jsonb) from public, anon, authenticated;
grant execute on function public.say_cant_pay(uuid), public.confirm_pending_booking(uuid), public.contact_list(),
  public.says_paid_to_check(), public.save_pay_details(jsonb) to authenticated;
revoke execute on function public.guest_say_cant_pay(uuid), public.guest_say_paid(uuid) from public, anon, authenticated;
grant execute on function public.guest_say_cant_pay(uuid), public.guest_say_paid(uuid) to service_role;

-- Every 5 minutes.
do $$
begin
  if exists (select 1 from pg_extension where extname = 'pg_cron') then
    perform cron.schedule('release-payment-holds', '*/5 * * * *', 'select public.release_payment_holds()');
  end if;
end;
$$;
