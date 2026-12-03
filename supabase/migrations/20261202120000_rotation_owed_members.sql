-- Phase 19b, owner decision F11: owed turns are only for rotation members.
-- A Democrático turn-holder who is not in the rotation today (a viewer or a
-- system profile) is never added to the owed list. Before, they sat in it
-- hidden from the output, could be first in line and take the next F8 lapse,
-- so the real first owed member kept theirs one screening longer, and the
-- visible owed ranks could have gaps. The replay uses today's membership, so
-- someone who rejoins has their history count again as if they had stayed
-- (intended). Otherwise the same as 20261129120000_rotation_owed_lapse.sql.
-- Mirrors computeStandings in src/rotation/rotation.ts; checked by
-- supabase/functions/tests/rotation-standings.test.ts. Same signature, so the
-- view rotation_standings and its grant stay as they are.

create or replace function app.rotation_replay()
returns table (
  profile_id uuid,
  points integer,
  owed_rank integer,
  owed_since date,
  week_start date
)
language plpgsql
stable
security invoker
set search_path = ''
as $$
declare
  v_today date := (now() at time zone 'Europe/Lisbon')::date;
  v_epoch date;
  v_week date;
  v_points jsonb := '{}'::jsonb;
  v_owed uuid[] := '{}'::uuid[]; -- oldest first
  v_since jsonb := '{}'::jsonb;
  v_id uuid;
  v_lapsed uuid;
  v_members uuid[]; -- the rotation: not viewers, not system profiles
  ev record;
begin
  select (s.value #>> '{}')::date into v_epoch
  from public.app_settings s where s.key = 'rotation_epoch';
  if v_epoch is null or v_today < v_epoch then
    return;
  end if;
  v_week := app.rotation_coming_week();
  v_members := array(select p.id from public.profiles p where p.role <> 'viewer' and not p.is_system);

  for ev in
    select e.* from (
      select rp.week_start as d, 0 as ord, 0 as sub, 0::bigint as id,
             'pass' as kind, rp.profile_id as pid, null::integer as delta, null::integer as set_to,
             false as clear_owed, null::public.film_kind as film_kind, null::uuid as turn_holder,
             null::uuid[] as present
      from public.rotation_passes rp
      where rp.week_start between v_epoch and v_week
      union all
      select (a.effective_at at time zone 'Europe/Lisbon')::date, 1, 0, a.id,
             'adjustment', a.profile_id, a.delta, a.set_to, a.clear_owed_turn, null, null, null
      from public.rotation_adjustments a
      where (a.effective_at at time zone 'Europe/Lisbon')::date between v_epoch and v_today
      union all
      select f.screened_on, 2, f.day_order, f.id,
             'film', f.assigned_id, null, null, false, f.kind, f.turn_holder_id,
             array(select att.profile_id from public.attendance att where att.film_id = f.id)
      from public.films f
      where f.kind in ('normal', 'democratico') and f.screened_on between v_epoch and v_today
    ) e
    order by e.d, e.ord, e.sub, e.id
  loop
    if ev.kind = 'pass' then
      v_owed := array_remove(v_owed, ev.pid); -- passing clears an owed turn
    elsif ev.kind = 'adjustment' then
      if ev.set_to is not null then
        v_points := jsonb_set(v_points, array[ev.pid::text], to_jsonb(ev.set_to));
      elsif ev.delta is not null then
        v_points := jsonb_set(v_points, array[ev.pid::text],  -- never below 0 (R2)
          to_jsonb(greatest(0, coalesce((v_points ->> ev.pid::text)::integer, 0) + ev.delta)));
      end if;
      if ev.clear_owed then
        v_owed := array_remove(v_owed, ev.pid);
      end if;
    else
      -- F8: first in line and absent again: the owed turn lapses (points kept).
      v_lapsed := null;
      -- Only a known absence (someone in the rotation marked present), on a later day.
      if cardinality(v_owed) > 0 and not (v_owed[1] = any (ev.present))
        and ev.present && v_members
        and (v_since ->> v_owed[1]::text)::date < ev.d then
        v_lapsed := v_owed[1];
        v_owed := v_owed[2:];
      end if;
      foreach v_id in array ev.present loop
        v_points := jsonb_set(v_points, array[v_id::text],
          to_jsonb(coalesce((v_points ->> v_id::text)::integer, 0) + 1));
      end loop;
      if ev.film_kind = 'normal' then
        v_points := jsonb_set(v_points, array[ev.pid::text], to_jsonb(0)); -- after the +1, even if absent
        v_owed := array_remove(v_owed, ev.pid); -- they took their turn
      elsif ev.turn_holder = any (v_members) -- F11: only rotation members are owed
        and ev.turn_holder is distinct from v_lapsed -- just lapsed: not owed again
        and not (ev.turn_holder = any (v_owed)) then
        v_owed := v_owed || ev.turn_holder; -- nobody resets
        v_since := jsonb_set(v_since, array[ev.turn_holder::text], to_jsonb(ev.d));
      end if;
    end if;
  end loop;

  return query
  select
    p.id,
    coalesce((v_points ->> p.id::text)::integer, 0),
    array_position(v_owed, p.id),
    case when p.id = any (v_owed) then (v_since ->> p.id::text)::date end,
    v_week
  from public.profiles p
  where p.role <> 'viewer' and not p.is_system;
end;
$$;

revoke execute on function app.rotation_replay() from public;
grant execute on function app.rotation_replay() to authenticated, service_role;
