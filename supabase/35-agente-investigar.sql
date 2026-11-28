-- ELIO · Versión 35 (28-nov-2026): «Modo agente», tarea 3: investigar en la web con fuentes.
--  - Rápida (hasta 4 búsquedas) o completa (hasta 8). Antes se muestra el plan y el MÁXIMO de créditos; la persona aprueba.
--  - El informe cita cada dato con su fuente; los enlaces salen solo de las páginas que la búsqueda encontró de verdad.
--  - Cupo semanal cerrado: Ultra 10 · Impulso y Libre no tienen. Créditos según el costo real, nunca más que el máximo.
-- Se ejecuta en el SQL Editor del proyecto «elio». Se puede repetir sin daño.

alter table public.tareas_agente drop constraint if exists tareas_agente_tipo_check;
alter table public.tareas_agente add constraint tareas_agente_tipo_check check (tipo in ('presentacion', 'datos', 'investigacion'));

create or replace function public.elio_cupo_agente(u uuid, t text) returns json
language sql stable security definer set search_path = public as $$
  with p as (select public.elio_plan(u) as plan),
  semana as (select (date_trunc('week', (now() at time zone 'America/Lima')) at time zone 'America/Lima') as ini)
  select json_build_object(
    'plan', p.plan, 'tipo', t,
    'tope', case
      when t = 'presentacion' then (case p.plan when 'ultra' then 10 when 'impulso' then 3 else 0 end)
      when t in ('datos', 'investigacion') then (case p.plan when 'ultra' then 10 else 0 end)
      else 0 end,
    'usados', (select count(*) from public.tareas_agente a, semana s where a.usuario = u and a.tipo = t and a.creado >= s.ini and a.estado <> 'fallo'),
    'renueva', (select (ini + interval '7 days') from semana))
  from p
$$;
revoke all on function public.elio_cupo_agente(uuid, text) from public, anon, authenticated;

-- Comprobación: 2 filas en «true»
select 'tipo_investigacion' as que, pg_get_constraintdef((select oid from pg_constraint where conname='tareas_agente_tipo_check')) like '%investigacion%' as ok
union all select 'cupo_no_publico', not has_function_privilege('authenticated', 'public.elio_cupo_agente(uuid,text)', 'execute');
