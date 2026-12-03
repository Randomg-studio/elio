-- ELIO · Versión 46 (3-dic-2026): topes de imágenes que SÍ se pueden alcanzar.
--  Decisión del dueño: «Lo alcanzable (A)». Cada Imagen Básica descuenta 14 créditos (8 en Libre) del mismo cupo del plan,
--  así que el tope semanal anunciado es lo máximo que alcanza ese cupo: Libre 4 · Plus 24 · Pro 38 · Ultra 55
--  (Ultra compartido: cada persona tiene la mitad de créditos, unas 27). Los topes por día no cambian (2 · 10 · 20 · 30).
-- Se corre DESPUÉS de la 45. Repite las mismas funciones de la 45, solo con el tope semanal nuevo.

-- ---------- 5) Cupos del modo agente (igual que la 44; Pro: presentaciones 6, Excel 5, investigación 5, imágenes 70 por semana) ----------
create or replace function public.elio_cupo_agente(u uuid, t text) returns json
language sql stable security definer set search_path = public as $$
  with p as (select public.elio_plan(u) as plan),
  semana as (select (date_trunc('week', (now() at time zone 'America/Lima')) at time zone 'America/Lima') as ini)
  select json_build_object(
    'plan', p.plan, 'tipo', t,
    'tope', case
      when t = 'presentacion' then (case p.plan when 'ultra' then 10 when 'pro' then 6 when 'impulso' then 3 else 0 end)
      when t in ('datos', 'investigacion') then (case p.plan when 'ultra' then 10 when 'pro' then 5 else 0 end)
      when t = 'imagen' then (case p.plan when 'ultra' then 55 when 'pro' then 38 when 'impulso' then 24 else 4 end)
      else 0 end,
    'usados', (select count(*) from public.tareas_agente a, semana s where a.usuario = u and a.tipo = t and a.creado >= s.ini and a.estado <> 'fallo'),
    'renueva', (select (ini + interval '7 days') from semana))
  from p
$$;
revoke all on function public.elio_cupo_agente(uuid, text) from public, anon, authenticated;

-- ---------- 6) Cupos de imágenes (igual que la 44; Pro: 20 por día, 70 por semana, solo Básica de 14 créditos, sin Pro ni Pro alta) ----------
create or replace function public.elio_cupo_imagen(u uuid) returns json
language sql stable security definer set search_path = public as $$
  with p as (select public.elio_plan(u) as plan),
  t as (select
    (date_trunc('day', (now() at time zone 'America/Lima')) at time zone 'America/Lima') as hoy_ini,
    (date_trunc('week', (now() at time zone 'America/Lima')) at time zone 'America/Lima') as sem_ini),
  c as (select
    count(a.id) filter (where a.creado >= t.hoy_ini) as dia,
    count(a.id) as semana,
    count(a.id) filter (where a.entrada->>'calidad' in ('pro_alta', 'high')) as alta
    from t left join public.tareas_agente a on a.usuario = u and a.tipo = 'imagen' and a.estado <> 'fallo' and a.creado >= t.sem_ini)
  select json_build_object(
    'plan', p.plan,
    'calidad', 'basica',
    'creditos', case p.plan when 'libre' then 8 else 14 end,
    'creditos_pro', case p.plan when 'ultra' then 22 else null end,
    'creditos_alta', case p.plan when 'ultra' then 85 else null end,
    'dia', json_build_object('usadas', c.dia, 'tope', case p.plan when 'ultra' then 30 when 'pro' then 20 when 'impulso' then 10 else 2 end,
      'renueva', t.hoy_ini + interval '1 day'),
    'semana', json_build_object('usadas', c.semana, 'tope', case p.plan when 'ultra' then 55 when 'pro' then 38 when 'impulso' then 24 else 4 end,
      'renueva', t.sem_ini + interval '7 days'),
    'alta', json_build_object('usadas', c.alta, 'tope', case p.plan when 'ultra' then 3 else 0 end,
      'renueva', t.sem_ini + interval '7 days'))
  from p, t, c
$$;
revoke all on function public.elio_cupo_imagen(uuid) from public, anon, authenticated;
-- elio_reservar_imagen (44) NO cambia: solo 'ultra' puede pedir 'pro' o 'pro_alta'; Pro recibe 'basica' (14 créditos).


-- Comprobación: 3 filas en «true»
select 'cupo_imagen_alcanzable' as que, pg_get_functiondef('public.elio_cupo_imagen(uuid)'::regprocedure) like '%when ''ultra'' then 55 when ''pro'' then 38 when ''impulso'' then 24 else 4%' as ok
union all select 'cupo_agente_imagen_alcanzable', pg_get_functiondef('public.elio_cupo_agente(uuid,text)'::regprocedure) like '%when ''ultra'' then 55 when ''pro'' then 38 when ''impulso'' then 24 else 4%'
union all select 'permisos_cerrados', not has_function_privilege('authenticated','public.elio_cupo_imagen(uuid)','execute') and not has_function_privilege('authenticated','public.elio_cupo_agente(uuid,text)','execute');
