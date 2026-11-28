-- ELIO · Versión 33 (28-nov-2026): «Modo agente», tarea 2: revisar datos de un Excel o CSV.
--  - El archivo se lee y se cuenta en el EQUIPO de la persona (vacíos, duplicados, formatos, atípicos): no se sube.
--  - Al servidor solo llegan los conteos y los nombres de las columnas; Elio escribe el informe con eso.
--  - Cupo semanal cerrado: Ultra 10 · Impulso y Libre no tienen. Créditos según el costo real, nunca más que el máximo aprobado.
-- Se ejecuta en el SQL Editor del proyecto «elio». Se puede repetir sin daño.

alter table public.tareas_agente drop constraint if exists tareas_agente_tipo_check;
alter table public.tareas_agente add constraint tareas_agente_tipo_check check (tipo in ('presentacion', 'datos'));

create or replace function public.elio_cupo_agente(u uuid, t text) returns json
language sql stable security definer set search_path = public as $$
  with p as (select public.elio_plan(u) as plan),
  semana as (select (date_trunc('week', (now() at time zone 'America/Lima')) at time zone 'America/Lima') as ini)
  select json_build_object(
    'plan', p.plan, 'tipo', t,
    'tope', case
      when t = 'presentacion' then (case p.plan when 'ultra' then 10 when 'impulso' then 3 else 0 end)
      when t = 'datos' then (case p.plan when 'ultra' then 10 else 0 end)
      else 0 end,
    'usados', (select count(*) from public.tareas_agente a, semana s where a.usuario = u and a.tipo = t and a.creado >= s.ini and a.estado <> 'fallo'),
    'renueva', (select (ini + interval '7 days') from semana))
  from p
$$;
revoke all on function public.elio_cupo_agente(uuid, text) from public, anon, authenticated;

-- Comprobación: 3 filas en «true»
select 'tipo_datos' as que, pg_get_constraintdef((select oid from pg_constraint where conname='tareas_agente_tipo_check')) like '%datos%' as ok
union all select 'cupo_datos_ultra', (public.elio_cupo_agente('00000000-0000-0000-0000-000000000000', 'datos')->>'tope') is not null
union all select 'cupo_no_publico', not has_function_privilege('authenticated', 'public.elio_cupo_agente(uuid,text)', 'execute');
