-- ELIO · Versión 32 (28-nov-2026): «Modo agente», tarea 1: crear presentaciones.
--  - Antes de empezar se muestra el plan y el MÁXIMO de créditos; la persona lo aprueba.
--  - Elio arma el esquema (diapositivas, viñetas y notas); la persona lo corrige y el .pptx se arma en su equipo.
--  - Cupo semanal cerrado por tipo de tarea: presentaciones Impulso 3 · Ultra 10 · Libre no tiene.
--  - Gasta créditos del mismo saldo del plan según el costo real (nunca más que el máximo mostrado).
-- Se ejecuta en el SQL Editor del proyecto «elio». Se puede repetir sin daño.

alter table public.consumo drop constraint if exists consumo_funcion_check;
alter table public.consumo add constraint consumo_funcion_check check (funcion in ('chat','invitado','biblioteca','busqueda','imagen','probadita','inventario','tribunal','tesis','agente'));

create table if not exists public.tareas_agente (
  id bigserial primary key,
  usuario uuid not null references auth.users on delete cascade,
  tipo text not null check (tipo in ('presentacion')),
  titulo text not null check (length(titulo) between 2 and 200),
  estado text not null default 'en_curso' check (estado in ('en_curso', 'listo', 'fallo')),
  entrada jsonb not null default '{}'::jsonb,
  resultado jsonb,
  creditos int not null default 0,
  creado timestamptz not null default now()
);
create index if not exists tareas_agente_usuario on public.tareas_agente (usuario, creado desc);
alter table public.tareas_agente enable row level security;
drop policy if exists "tareas propias ver" on public.tareas_agente;
create policy "tareas propias ver" on public.tareas_agente for select using (usuario = auth.uid());
drop policy if exists "tareas propias borrar" on public.tareas_agente;
create policy "tareas propias borrar" on public.tareas_agente for delete using (usuario = auth.uid());

create or replace function public.elio_cupo_agente(u uuid, t text) returns json
language sql stable security definer set search_path = public as $$
  with p as (select public.elio_plan(u) as plan),
  semana as (select (date_trunc('week', (now() at time zone 'America/Lima')) at time zone 'America/Lima') as ini)
  select json_build_object(
    'plan', p.plan, 'tipo', t,
    'tope', case when t = 'presentacion' then (case p.plan when 'ultra' then 10 when 'impulso' then 3 else 0 end) else 0 end,
    'usados', (select count(*) from public.tareas_agente a, semana s where a.usuario = u and a.tipo = t and a.creado >= s.ini and a.estado <> 'fallo'),
    'renueva', (select (ini + interval '7 days') from semana))
  from p
$$;
revoke all on function public.elio_cupo_agente(uuid, text) from public, anon, authenticated;

create or replace function public.elio_mi_cupo_agente(t text) returns json
language sql stable security definer set search_path = public as $$
  select public.elio_cupo_agente(auth.uid(), t) where auth.uid() is not null
$$;
revoke all on function public.elio_mi_cupo_agente(text) from public, anon;
grant execute on function public.elio_mi_cupo_agente(text) to authenticated;

-- Lo usa el servidor (elio-agente): revisa cupo y créditos y aparta el MÁXIMO aprobado. Devuelve {tarea, consumo}.
create or replace function public.elio_reservar_agente(u uuid, t text, titulo text, entrada jsonb, m text, cr int) returns json
language plpgsql security definer set search_path = public as $$
declare e json; q json; tid bigint; cid bigint;
begin
  perform pg_advisory_xact_lock(hashtext('elio_creditos_' || u::text));
  q := public.elio_cupo_agente(u, t);
  if (q->>'tope')::int = 0 then raise exception 'PLAN|%', q->>'plan'; end if;
  if (q->>'usados')::int >= (q->>'tope')::int then raise exception 'CUPO|%', q->>'renueva'; end if;
  if exists (select 1 from public.tareas_agente where usuario = u and estado = 'en_curso' and creado > now() - interval '5 minutes') then raise exception 'OCUPADO|'; end if;
  e := public.elio_creditos(u);
  if (e->>'ventana_usado')::int + cr > (e->>'ventana_max')::int then raise exception 'VENTANA|%', coalesce(e->>'ventana_renueva', ''); end if;
  if (e->>'semana_usado')::int + cr > (e->>'semana_max')::int then raise exception 'SEMANA|%', e->>'semana_renueva'; end if;
  insert into public.consumo (usuario, motor, funcion, creditos) values (u, m, 'agente', cr) returning consumo.id into cid;
  insert into public.tareas_agente (usuario, tipo, titulo, entrada) values (u, t, left(titulo, 200), entrada) returning tareas_agente.id into tid;
  return json_build_object('tarea', tid, 'consumo', cid);
end $$;
revoke all on function public.elio_reservar_agente(uuid, text, text, jsonb, text, int) from public, anon, authenticated;

-- Comprobación: 5 filas en «true»
select 'tareas_rls' as que, (select rowsecurity from pg_tables where schemaname='public' and tablename='tareas_agente') as ok
union all select 'consumo_agente', pg_get_constraintdef((select oid from pg_constraint where conname='consumo_funcion_check')) like '%agente%'
union all select 'reservar_no_publico', not has_function_privilege('authenticated', 'public.elio_reservar_agente(uuid,text,text,jsonb,text,integer)', 'execute')
union all select 'cupo_si_usuario', has_function_privilege('authenticated', 'public.elio_mi_cupo_agente(text)', 'execute')
union all select 'anon_no_cupo', not has_function_privilege('anon', 'public.elio_mi_cupo_agente(text)', 'execute');
