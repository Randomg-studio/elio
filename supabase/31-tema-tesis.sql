-- ELIO · Versión 31 (28-nov-2026): «Elegir tema de tesis» (dentro de Trabajos académicos).
--  - La persona cuenta su carrera y 2 o 3 temas que le gustan; cada tema pasa por 3 filtros (interés, conocimiento,
--    acceso a datos) y Elio propone 3 temas acotados con pregunta, objetivos, tipo de estudio y DÓNDE buscar
--    (nunca inventa autores, DOI ni enlaces).
--  - Cupo semanal cerrado: Libre 1 · Impulso 5 · Ultra 10. Gasta créditos del mismo saldo del plan según el costo real.
-- Se ejecuta en el SQL Editor del proyecto «elio». Se puede repetir sin daño.

alter table public.consumo drop constraint if exists consumo_funcion_check;
alter table public.consumo add constraint consumo_funcion_check check (funcion in ('chat','invitado','biblioteca','busqueda','imagen','probadita','inventario','tribunal','tesis'));

create table if not exists public.temas_tesis (
  id bigserial primary key,
  usuario uuid not null references auth.users on delete cascade,
  carrera text not null check (length(carrera) between 2 and 160),
  estado text not null default 'en_curso' check (estado in ('en_curso', 'listo', 'fallo')),
  entrada jsonb not null default '{}'::jsonb,   -- carrera, universidad, nivel y temas con sus 3 filtros
  resultado jsonb,
  creditos int not null default 0,
  creado timestamptz not null default now()
);
create index if not exists temas_tesis_usuario on public.temas_tesis (usuario, creado desc);
alter table public.temas_tesis enable row level security;
drop policy if exists "temas propios ver" on public.temas_tesis;
create policy "temas propios ver" on public.temas_tesis for select using (usuario = auth.uid());
drop policy if exists "temas propios borrar" on public.temas_tesis;
create policy "temas propios borrar" on public.temas_tesis for delete using (usuario = auth.uid());

create or replace function public.elio_cupo_tesis(u uuid) returns json
language sql stable security definer set search_path = public as $$
  with p as (select public.elio_plan(u) as plan),
  semana as (select (date_trunc('week', (now() at time zone 'America/Lima')) at time zone 'America/Lima') as ini)
  select json_build_object(
    'plan', p.plan,
    'tope', case p.plan when 'ultra' then 10 when 'impulso' then 5 else 1 end,
    'usados', (select count(*) from public.temas_tesis t, semana s where t.usuario = u and t.creado >= s.ini and t.estado <> 'fallo'),
    'renueva', (select (ini + interval '7 days') from semana))
  from p
$$;
revoke all on function public.elio_cupo_tesis(uuid) from public, anon, authenticated;

create or replace function public.elio_mi_cupo_tesis() returns json
language sql stable security definer set search_path = public as $$
  select public.elio_cupo_tesis(auth.uid()) where auth.uid() is not null
$$;
revoke all on function public.elio_mi_cupo_tesis() from public, anon;
grant execute on function public.elio_mi_cupo_tesis() to authenticated;

-- Lo usa el servidor (elio-tesis): revisa cupo y créditos y aparta la consulta. Devuelve {tema, consumo}.
create or replace function public.elio_reservar_tesis(u uuid, carrera text, entrada jsonb, m text, cr int) returns json
language plpgsql security definer set search_path = public as $$
declare e json; q json; tid bigint; cid bigint;
begin
  perform pg_advisory_xact_lock(hashtext('elio_creditos_' || u::text));
  q := public.elio_cupo_tesis(u);
  if (q->>'usados')::int >= (q->>'tope')::int then raise exception 'CUPO|%', q->>'renueva'; end if;
  if exists (select 1 from public.temas_tesis where usuario = u and estado = 'en_curso' and creado > now() - interval '3 minutes') then raise exception 'OCUPADO|'; end if;
  e := public.elio_creditos(u);
  if (e->>'ventana_usado')::int + cr > (e->>'ventana_max')::int then raise exception 'VENTANA|%', coalesce(e->>'ventana_renueva', ''); end if;
  if (e->>'semana_usado')::int + cr > (e->>'semana_max')::int then raise exception 'SEMANA|%', e->>'semana_renueva'; end if;
  insert into public.consumo (usuario, motor, funcion, creditos) values (u, m, 'tesis', cr) returning consumo.id into cid;
  insert into public.temas_tesis (usuario, carrera, entrada) values (u, left(carrera, 160), entrada) returning temas_tesis.id into tid;
  return json_build_object('tema', tid, 'consumo', cid);
end $$;
revoke all on function public.elio_reservar_tesis(uuid, text, jsonb, text, int) from public, anon, authenticated;

-- Comprobación: 5 filas en «true»
select 'temas_rls' as que, (select rowsecurity from pg_tables where schemaname='public' and tablename='temas_tesis') as ok
union all select 'consumo_tesis', pg_get_constraintdef((select oid from pg_constraint where conname='consumo_funcion_check')) like '%tesis%'
union all select 'reservar_no_publico', not has_function_privilege('authenticated', 'public.elio_reservar_tesis(uuid,text,jsonb,text,integer)', 'execute')
union all select 'cupo_si_usuario', has_function_privilege('authenticated', 'public.elio_mi_cupo_tesis()', 'execute')
union all select 'anon_no_cupo', not has_function_privilege('anon', 'public.elio_mi_cupo_tesis()', 'execute');
