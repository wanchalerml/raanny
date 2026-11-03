-- R0 foundation (spec: สเปก Raanny, หัวข้อ "ตารางฐานข้อมูล" และ FR-R47, FR-R54).
-- Raanny's own Supabase project; nothing here is shared with Bisedd.
-- Rules: money is bigint satang; tax/commission dates use Asia/Bangkok (bkk_date); state changes go through
-- security definer functions, never direct insert/update from clients.

-- Bangkok calendar date of a moment (FR-R21: the day a sale counts for is bkk_date(paid_at)).
create function public.bkk_date(ts timestamptz) returns date
language sql immutable parallel safe
as $$ select (ts at time zone 'Asia/Bangkok')::date $$;

-- Staff roles: reviewer (identity/bank/violations), payout_approver (approves payout batches), admin (settings).
create table public.staff_roles (
  user_id    uuid not null references auth.users (id) on delete cascade,
  role       text not null check (role in ('reviewer', 'payout_approver', 'admin')),
  granted_by uuid references auth.users (id),
  granted_at timestamptz not null default now(),
  primary key (user_id, role)
);
alter table public.staff_roles enable row level security;

create function public.has_staff_role(p_role text) returns boolean
language sql stable security definer set search_path = ''
as $$
  select exists (
    select 1 from public.staff_roles s
    where s.user_id = auth.uid() and (s.role = p_role or s.role = 'admin')
  )
$$;

create policy staff_roles_read on public.staff_roles for select to authenticated
  using (user_id = auth.uid() or public.has_staff_role('admin'));

-- Append-only audit trail for money, status and settings changes (FR-R33, FR-R47).
create table public.audit_log (
  id           bigint generated always as identity primary key,
  at           timestamptz not null default now(),
  actor        uuid,
  action       text not null,
  target_table text,
  target_id    text,
  detail       jsonb not null default '{}'
);
alter table public.audit_log enable row level security;
create index audit_log_target on public.audit_log (target_table, target_id);

create policy audit_log_read on public.audit_log for select to authenticated
  using (public.has_staff_role('admin'));

create function public.write_audit(p_action text, p_table text, p_id text, p_detail jsonb default '{}')
returns bigint
language sql security definer set search_path = ''
as $$
  insert into public.audit_log (actor, action, target_table, target_id, detail)
  values (auth.uid(), p_action, p_table, p_id, coalesce(p_detail, '{}'))
  returning id
$$;
revoke execute on function public.write_audit(text, text, text, jsonb) from public, anon, authenticated;

-- Settings with history: a new value is a new row; the newest row whose effective_from has passed wins.
create table public.settings (
  key            text not null,
  value          jsonb not null,
  effective_from timestamptz not null default now(),
  set_by         uuid,
  note           text,
  primary key (key, effective_from)
);
alter table public.settings enable row level security;

create policy settings_read on public.settings for select to authenticated using (true);

create function public.setting(p_key text, p_at timestamptz default now()) returns jsonb
language sql stable security definer set search_path = ''
as $$
  select s.value from public.settings s
  where s.key = p_key and s.effective_from <= p_at
  order by s.effective_from desc
  limit 1
$$;

create function public.set_setting(p_key text, p_value jsonb, p_note text default null,
                                   p_effective_from timestamptz default now())
returns void
language plpgsql security definer set search_path = ''
as $$
begin
  if not public.has_staff_role('admin') then
    raise exception 'only admin can change settings' using errcode = '42501';
  end if;
  if p_effective_from < now() - interval '1 minute' then
    raise exception 'settings cannot be changed retroactively' using errcode = '22023';
  end if;
  insert into public.settings (key, value, effective_from, set_by, note)
  values (p_key, p_value, p_effective_from, auth.uid(), p_note);
  perform public.write_audit('setting.set', 'settings', p_key,
    jsonb_build_object('value', p_value, 'effective_from', p_effective_from, 'note', p_note));
end
$$;
revoke execute on function public.set_setting(text, jsonb, text, timestamptz) from public, anon;

-- Defaults from the spec. Values still waiting on Kelvin are marked in `note`.
insert into public.settings (key, value, effective_from, note) values
  ('attribution_days', '30',   '2026-11-03 00:00+07', 'FR-R19 · default until brand-08 is decided'),
  ('bind_months',      'null', '2026-11-03 00:00+07', 'FR-R19 · null = no end · default until brand-07 is decided'),
  ('carry_days',       '30',   '2026-11-03 00:00+07', 'FR-R24 · Kelvin 3 Nov 2569: per sale, 30 closes'),
  ('refund_policy',    '"deduct_next"', '2026-11-03 00:00+07', 'FR-R26 · default until brand-06 is decided'),
  ('anomaly_hold',     '{"min_satang": 1000000, "multiple": 5, "lookback_days": 30}', '2026-11-03 00:00+07',
                       'FR-R27 · Kelvin approved 3 Nov 2569');
