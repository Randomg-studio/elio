-- ELIO · Versión 30 (28-nov-2026): «Lleva tu idea a juicio» (Tribunal de ideas).
--  - La persona escribe una idea, un precio o una decisión. Fiscalía y defensa argumentan, 12 jurados con perfiles
--    distintos votan por separado y un juez da el veredicto: va / va con cambios / no va, con los 3 cambios más pedidos.
--  - Cupo semanal cerrado: Ultra 5 · Impulso 2 · Libre no tiene. Gasta créditos del mismo saldo del plan, según su
--    costo real, con un mínimo (Ultra 20 · Impulso 8). Nunca «ilimitado».
--  - Se guardan los juicios para que la persona los vuelva a ver; los borra cuando quiera.
-- Se ejecuta en el SQL Editor del proyecto «elio». Se puede repetir sin daño.

alter table public.consumo drop constraint if exists consumo_funcion_check;
alter table public.consumo add constraint consumo_funcion_check check (funcion in ('chat','invitado','biblioteca','busqueda','imagen','probadita','inventario','tribunal'));

create table if not exists public.juicios (
  id bigserial primary key,
  usuario uuid not null references auth.users on delete cascade,
  idea text not null check (length(idea) between 10 and 3000),
  estado text not null default 'en_curso' check (estado in ('en_curso', 'listo', 'fallo')),
  veredicto text check (veredicto in ('va', 'va_con_cambios', 'no_va')),
  resultado jsonb,                 -- fiscalía, defensa, votos del jurado y fallo del juez
  creditos int not null default 0,
  creado timestamptz not null default now()
);
create index if not exists juicios_usuario on public.juicios (usuario, creado desc);
alter table public.juicios enable row level security;
drop policy if exists "juicios propios ver" on public.juicios;
create policy "juicios propios ver" on public.juicios for select using (usuario = auth.uid());
drop policy if exists "juicios propios borrar" on public.juicios;
create policy "juicios propios borrar" on public.juicios for delete using (usuario = auth.uid());

create or replace function public.elio_cupo_juicios(u uuid) returns json
language sql stable security definer set search_path = public as $$
  with p as (select public.elio_plan(u) as plan),
  semana as (select (date_trunc('week', (now() at time zone 'America/Lima')) at time zone 'America/Lima') as ini)
  select json_build_object(
    'plan', p.plan,
    'tope', case p.plan when 'ultra' then 5 when 'impulso' then 2 else 0 end,
    'usados', (select count(*) from public.juicios j, semana s where j.usuario = u and j.creado >= s.ini and j.estado <> 'fallo'),
    'renueva', (select (ini + interval '7 days') from semana))
  from p
$$;
revoke all on function public.elio_cupo_juicios(uuid) from public, anon, authenticated;

create or replace function public.elio_mi_cupo_juicios() returns json
language sql stable security definer set search_path = public as $$
  select public.elio_cupo_juicios(auth.uid()) where auth.uid() is not null
$$;
revoke all on function public.elio_mi_cupo_juicios() from public, anon;
grant execute on function public.elio_mi_cupo_juicios() to authenticated;

-- Lo usa el servidor (elio-tribunal): revisa cupo y créditos, aparta el juicio y los créditos estimados. Devuelve {juicio, consumo}.
create or replace function public.elio_reservar_juicio(u uuid, idea text, m text, cr int) returns json
language plpgsql security definer set search_path = public as $$
declare e json; q json; jid bigint; cid bigint;
begin
  perform pg_advisory_xact_lock(hashtext('elio_creditos_' || u::text));
  q := public.elio_cupo_juicios(u);
  if (q->>'tope')::int = 0 then raise exception 'PLAN|libre'; end if;
  if (q->>'usados')::int >= (q->>'tope')::int then raise exception 'CUPO|%', q->>'renueva'; end if;
  if exists (select 1 from public.juicios where usuario = u and estado = 'en_curso' and creado > now() - interval '5 minutes') then raise exception 'OCUPADO|'; end if;
  e := public.elio_creditos(u);
  if (e->>'ventana_usado')::int + cr > (e->>'ventana_max')::int then raise exception 'VENTANA|%', coalesce(e->>'ventana_renueva', ''); end if;
  if (e->>'semana_usado')::int + cr > (e->>'semana_max')::int then raise exception 'SEMANA|%', e->>'semana_renueva'; end if;
  insert into public.consumo (usuario, motor, funcion, creditos) values (u, m, 'tribunal', cr) returning consumo.id into cid;
  insert into public.juicios (usuario, idea, creditos) values (u, left(idea, 3000), cr) returning juicios.id into jid;
  return json_build_object('juicio', jid, 'consumo', cid);
end $$;
revoke all on function public.elio_reservar_juicio(uuid, text, text, int) from public, anon, authenticated;

-- Comprobación: 5 filas en «true»
select 'juicios_rls' as que, (select rowsecurity from pg_tables where schemaname='public' and tablename='juicios') as ok
union all select 'consumo_tribunal', pg_get_constraintdef((select oid from pg_constraint where conname='consumo_funcion_check')) like '%tribunal%'
union all select 'reservar_no_publico', not has_function_privilege('authenticated', 'public.elio_reservar_juicio(uuid,text,text,integer)', 'execute')
union all select 'cupo_si_usuario', has_function_privilege('authenticated', 'public.elio_mi_cupo_juicios()', 'execute')
union all select 'anon_no_cupo', not has_function_privilege('anon', 'public.elio_mi_cupo_juicios()', 'execute');
