-- Last-minute classes and Open Play as a drop-in (Jack, 29 Nov; change #63).
-- Classes: unchanged here (online booking still closes 1 hour before the start); the customer site now says
--   "Message us" instead of "Closed" in the last hour, in the app only.
-- Open Play: bookable until a set time before it ends (a studio setting, 30 minutes at first), also after it has
--   started, so people can pop in for the second half. Capacity still applies. Staff can still override.
-- The call-to-confirm list leaves out Open Play bookings made within an hour of the start.

alter table public.studio_settings
  add column open_play_close_before_end interval not null default '30 minutes'
  check (open_play_close_before_end between interval '0' and interval '12 hours');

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
    where session_id = p_session_id and customer_id = p_customer_id and status in ('booked', 'attended', 'no_show')
  ) then perform public.fail('already_booked'); end if;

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
      insert into public.bookings (session_id, customer_id, status, source, parents, children, unpaid, amount_due_vnd, first_booking, created_by)
      values (p_session_id, p_customer_id, v_status, p_source, p_parents, v_children,
              coalesce(v_drop_in, 0) > 0, coalesce(v_drop_in, 0) * v_units, v_first, auth.uid())
      returning id into v_booking_id;
    end if;
  end if;

  if cardinality(p_child_ids) > 0 then
    insert into public.booking_children (booking_id, child_id) select v_booking_id, unnest(p_child_ids);
  end if;

  return v_booking_id;
end;
$$;

create or replace function public.manager_save_settings(p jsonb) returns void
language plpgsql security definer
set search_path = ''
as $$
declare
  v_before public.studio_settings;
  v_window interval;
  v_latest interval;
  v_url text;
  v_key text;
begin
  if not public.is_manager() then perform public.fail('managers_only'); end if;
  select * into v_before from public.studio_settings for update;

  if coalesce(trim(p ->> 'name'), '') = '' or coalesce(trim(p ->> 'address'), '') = ''
     or coalesce(trim(p ->> 'opening_hours'), '') = '' or coalesce(trim(p ->> 'opening_hours_vi'), '') = '' then
    perform public.fail('settings_required');
  end if;
  if (p ->> 'contact_email') !~* '^[^@\s]+@[^@\s]+\.[^@\s]+$' then perform public.fail('invalid_email'); end if;
  if coalesce(p ->> 'alert_email', '') <> '' and (p ->> 'alert_email') !~* '^[^@\s]+@[^@\s]+\.[^@\s]+$' then perform public.fail('invalid_email'); end if;
  if (p ->> 'contact_phone') !~ '^\+[1-9][0-9]{7,14}$' then perform public.fail('invalid_phone'); end if;
  foreach v_key in array array['whatsapp_url', 'zalo_url', 'messenger_url', 'facebook_url', 'instagram_url', 'maps_url'] loop
    v_url := nullif(trim(coalesce(p ->> v_key, '')), '');
    if v_url is not null and v_url !~ '^https://[^\s]+$' then perform public.fail('invalid_link'); end if;
  end loop;

  -- Booking rules, within sensible limits.
  v_window := (p ->> 'booking_window')::interval;
  v_latest := (p ->> 'latest_booking')::interval;
  if v_window < interval '1 day' or v_window > interval '6 months' then perform public.fail('invalid_booking_window'); end if;
  if v_latest < interval '0' or v_latest > interval '2 days' then perform public.fail('invalid_latest_booking'); end if;
  if (p ->> 'hire_max_group')::int not between 1 and 200 then perform public.fail('invalid_group'); end if;
  if (p ->> 'places_hint_at')::int not between 0 and 50 then perform public.fail('invalid_places_hint'); end if;
  if p ? 'min_signups' and (p ->> 'min_signups')::int not between 0 and 50 then perform public.fail('invalid_min_signups'); end if;
  if p ? 'open_play_close_before_end' and (p ->> 'open_play_close_before_end')::interval not between interval '0' and interval '12 hours' then perform public.fail('invalid_open_play_close'); end if;

  update public.studio_settings set
    name = trim(p ->> 'name'),
    address = trim(p ->> 'address'),
    opening_hours = trim(p ->> 'opening_hours'),
    opening_hours_vi = trim(p ->> 'opening_hours_vi'),
    contact_email = lower(trim(p ->> 'contact_email')),
    contact_phone = p ->> 'contact_phone',
    alert_email = nullif(lower(trim(coalesce(p ->> 'alert_email', ''))), ''),
    whatsapp_url = nullif(trim(coalesce(p ->> 'whatsapp_url', '')), ''),
    zalo_url = nullif(trim(coalesce(p ->> 'zalo_url', '')), ''),
    messenger_url = nullif(trim(coalesce(p ->> 'messenger_url', '')), ''),
    facebook_url = nullif(trim(coalesce(p ->> 'facebook_url', '')), ''),
    instagram_url = nullif(trim(coalesce(p ->> 'instagram_url', '')), ''),
    maps_url = nullif(trim(coalesce(p ->> 'maps_url', '')), ''),
    cancel_cutoff_time = (p ->> 'cancel_cutoff_time')::time,
    booking_window = v_window,
    latest_booking = v_latest,
    hire_max_group = (p ->> 'hire_max_group')::int,
    places_hint_at = (p ->> 'places_hint_at')::int,
    min_signups = coalesce((p ->> 'min_signups')::int, min_signups), -- missing: keep (an older app version)
    open_play_close_before_end = coalesce((p ->> 'open_play_close_before_end')::interval, open_play_close_before_end), -- missing: keep
    updated_at = now();

  perform public.audit('change_settings', 'studio_settings', 'studio', to_jsonb(v_before),
    (select to_jsonb(s) from public.studio_settings s));
exception
  when invalid_datetime_format or invalid_text_representation or datetime_field_overflow or not_null_violation then
    perform public.fail('invalid_setting');
end;
$$;

create or replace function public.contact_list()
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
  last_try_way public.contact_way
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
         t.created_at, tr.display_name, t.way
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
  where b.status = 'booked' and s.starts_at > now()
    and (b.contacted_at is null or public.vn_date(b.contacted_at) = public.vn_date(now()))
    and (b.first_booking or (b.unpaid and b.paid_at is null))
    and public.staff_can_see_customer(c.id)
    -- Change #63: someone who books Open Play within an hour of the start is just popping in: no call to confirm.
    and not (st.kind = 'open_play' and b.created_at >= s.starts_at - interval '1 hour')
  order by (b.contacted_at is not null), s.starts_at;
end;
$$;
