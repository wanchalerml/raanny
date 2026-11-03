-- R0 foundation: bkk_date, staff roles, settings with history, audit log, RLS.
begin;
insert into auth.users (id, email) values
  ('00000000-0000-0000-0000-0000000000a1', 'admin@example.test'),
  ('00000000-0000-0000-0000-0000000000b2', 'partner@example.test');
insert into public.staff_roles (user_id, role) values ('00000000-0000-0000-0000-0000000000a1', 'admin');

do $$ begin
  assert public.bkk_date('2026-11-03 16:59:59+00') = date '2026-11-03', 'before Bangkok midnight';
  assert public.bkk_date('2026-11-03 17:00:00+00') = date '2026-11-04', 'Bangkok midnight is 17:00 UTC';
end $$;
select 'ok - FR-R21 bkk_date turns over at 17:00 UTC';

do $$ begin
  assert public.setting('carry_days') = '30'::jsonb, 'carry_days default';
  assert public.setting('attribution_days') = '30'::jsonb, 'attribution_days default';
  assert public.setting('bind_months') = 'null'::jsonb, 'bind_months default';
  assert (public.setting('anomaly_hold') ->> 'min_satang')::bigint = 1000000, 'anomaly_hold default';
end $$;
select 'ok - FR-R47 spec defaults are seeded';

-- A partner (no staff role) cannot change settings or read the audit log.
set local role authenticated;
set local request.jwt.claim.sub = '00000000-0000-0000-0000-0000000000b2';
do $$ begin
  assert not public.has_staff_role('admin'), 'partner is not admin';
  begin
    perform public.set_setting('carry_days', '45');
    raise exception 'partner changed a setting';
  exception when insufficient_privilege then null;
  end;
  begin
    insert into public.settings (key, value) values ('carry_days', '99');
    raise exception 'partner inserted a setting directly';
  exception when insufficient_privilege then null;
  end;
  begin
    insert into public.audit_log (action) values ('forged');
    raise exception 'partner wrote the audit log directly';
  exception when insufficient_privilege then null;
  end;
  begin
    perform public.write_audit('forged', null, null);
    raise exception 'partner called write_audit';
  exception when insufficient_privilege then null;
  end;
  assert (select count(*) from public.audit_log) = 0, 'partner sees no audit rows';
  assert (select count(*) from public.staff_roles) = 0, 'partner sees no staff rows';
end $$;
select 'ok - FR-R54 partner cannot change settings or touch the audit log';

-- The admin changes a setting: history is kept, the newest value wins, the change is audited.
set local request.jwt.claim.sub = '00000000-0000-0000-0000-0000000000a1';
do $$ begin
  assert public.has_staff_role('reviewer'), 'admin holds every staff role';
  perform public.set_setting('attribution_days', '60', 'test');
  assert public.setting('attribution_days') = '60'::jsonb, 'newest value wins';
  assert public.setting('attribution_days', '2026-11-03 12:00+07') = '30'::jsonb, 'old value still answers the past';
  assert (select count(*) from public.settings where key = 'attribution_days') = 2, 'history kept';
  assert (select count(*) from public.audit_log where action = 'setting.set' and target_id = 'attribution_days'
            and actor = '00000000-0000-0000-0000-0000000000a1') = 1, 'audited';
  begin
    perform public.set_setting('carry_days', '10', null, now() - interval '1 day');
    raise exception 'retroactive setting accepted';
  exception when invalid_parameter_value then null;
  end;
end $$;
select 'ok - FR-R47 admin changes are versioned, audited and never retroactive';

reset role;
select 'ALL_FOUNDATION_PASSED';
rollback;
