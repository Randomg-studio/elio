-- ELIO · Versión 44 (3-dic-2026): cupos de imágenes más altos. SE CORRE DESPUÉS DE LA 43.
--  Solo cambian los topes; el límite real lo ponen los créditos de cada plan.
--  Libre 2 por día y 4 por semana · Plus (impulso) 10 y 40 · Ultra 30 y 120.
--  Se conserva todo lo de la 43: calidades, créditos (Libre 8; Plus y Ultra 14; Pro 22; Pro alta 85, máximo 3 por semana), candado, barrido y permisos.
-- Se ejecuta en el SQL Editor del proyecto «elio». Se puede repetir sin daño.

-- Cupo semanal por tipo de tarea (igual que en la 42; solo cambia Libre en 'imagen': 2 por semana)
create or replace function public.elio_cupo_agente(u uuid, t text) returns json
language sql stable security definer set search_path = public as $$
  with p as (select public.elio_plan(u) as plan),
  semana as (select (date_trunc('week', (now() at time zone 'America/Lima')) at time zone 'America/Lima') as ini)
  select json_build_object(
    'plan', p.plan, 'tipo', t,
    'tope', case
      when t = 'presentacion' then (case p.plan when 'ultra' then 10 when 'impulso' then 3 else 0 end)
      when t in ('datos', 'investigacion') then (case p.plan when 'ultra' then 10 else 0 end)
      when t = 'imagen' then (case p.plan when 'ultra' then 120 when 'impulso' then 40 else 4 end)
      else 0 end,
    'usados', (select count(*) from public.tareas_agente a, semana s where a.usuario = u and a.tipo = t and a.creado >= s.ini and a.estado <> 'fallo'),
    'renueva', (select (ini + interval '7 days') from semana))
  from p
$$;
revoke all on function public.elio_cupo_agente(uuid, text) from public, anon, authenticated;

-- Estado de los cupos de imágenes de una persona (lo usa el servidor y «Mi uso»).
-- «pro_disponible» (si existe el servicio Pro) lo agrega la función del servidor; aquí no se sabe.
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
    'dia', json_build_object('usadas', c.dia, 'tope', case p.plan when 'ultra' then 30 when 'impulso' then 10 else 2 end,
      'renueva', t.hoy_ini + interval '1 day'),
    'semana', json_build_object('usadas', c.semana, 'tope', case p.plan when 'ultra' then 120 when 'impulso' then 40 else 4 end,
      'renueva', t.sem_ini + interval '7 days'),
    'alta', json_build_object('usadas', c.alta, 'tope', case p.plan when 'ultra' then 3 else 0 end,
      'renueva', t.sem_ini + interval '7 days'))
  from p, t, c
$$;
revoke all on function public.elio_cupo_imagen(uuid) from public, anon, authenticated;

-- Lo usa el servidor (elio-agente): revisa día, semana y Pro alta, y aparta los créditos. Devuelve {tarea, consumo, calidad, creditos}.
-- Solo Ultra puede pedir 'pro' o 'pro_alta' (también acepta los nombres viejos 'medium' y 'high'); los demás reciben 'basica'.
create or replace function public.elio_reservar_imagen(u uuid, calidad text, prompt_corto text) returns json
language plpgsql security definer set search_path = public as $$
declare q json; plan text; cal text; cr int; r json;
begin
  perform pg_advisory_xact_lock(hashtext('elio_creditos_' || u::text));
  perform public.elio_barrer_agente(u);   -- libera tareas trabadas de esta persona antes de contar sus cupos
  q := public.elio_cupo_imagen(u);
  plan := q->>'plan';
  cal := case
    when plan = 'ultra' and calidad in ('pro_alta', 'high') then 'pro_alta'
    when plan = 'ultra' and calidad in ('pro', 'medium') then 'pro'
    else 'basica' end;
  cr := case cal when 'pro_alta' then 85 when 'pro' then 22 else (case when plan = 'libre' then 8 else 14 end) end;
  if (q->'dia'->>'usadas')::int >= (q->'dia'->>'tope')::int then raise exception 'CUPO_DIA|%', q->'dia'->>'renueva'; end if;
  if (q->'semana'->>'usadas')::int >= (q->'semana'->>'tope')::int then raise exception 'CUPO|%', q->'semana'->>'renueva'; end if;
  if cal = 'pro_alta' and (q->'alta'->>'usadas')::int >= (q->'alta'->>'tope')::int then raise exception 'ALTA|%', q->'alta'->>'renueva'; end if;
  r := public.elio_reservar_agente(u, 'imagen', coalesce(nullif(left(prompt_corto, 200), ''), 'Imagen'), jsonb_build_object('calidad', cal), 'orbita', cr);
  return json_build_object('tarea', r->>'tarea', 'consumo', r->>'consumo', 'calidad', cal, 'creditos', cr);
end $$;
revoke all on function public.elio_reservar_imagen(uuid, text, text) from public, anon, authenticated;

-- Comprobación: 8 filas en «true»
select 'agente_imagen_libre_4' as que, public.elio_cupo_agente('00000000-0000-0000-0000-000000000000'::uuid, 'imagen')->>'tope' = '4' as ok
union all select 'libre_dia2_semana4_basica8',
  (public.elio_cupo_imagen('00000000-0000-0000-0000-000000000000'::uuid)->'dia'->>'tope') = '2'
  and (public.elio_cupo_imagen('00000000-0000-0000-0000-000000000000'::uuid)->'semana'->>'tope') = '4'
  and (public.elio_cupo_imagen('00000000-0000-0000-0000-000000000000'::uuid)->>'creditos') = '8'
union all select 'topes_plus_ultra_en_codigo',
  pg_get_functiondef('public.elio_cupo_imagen(uuid)'::regprocedure) like '%when ''ultra'' then 30 when ''impulso'' then 10 else 2%'
  and pg_get_functiondef('public.elio_cupo_imagen(uuid)'::regprocedure) like '%when ''ultra'' then 120 when ''impulso'' then 40 else 4%'
  and pg_get_functiondef('public.elio_cupo_agente(uuid,text)'::regprocedure) like '%when ''ultra'' then 120 when ''impulso'' then 40 else 4%'
union all select 'pro_alta_max_3_y_creditos',
  pg_get_functiondef('public.elio_cupo_imagen(uuid)'::regprocedure) like '%when ''ultra'' then 3 else 0%'
  and pg_get_functiondef('public.elio_reservar_imagen(uuid,text,text)'::regprocedure) like '%when ''pro_alta'' then 85 when ''pro'' then 22%'
union all select 'cupo_agente_no_publico', not has_function_privilege('authenticated', 'public.elio_cupo_agente(uuid,text)', 'execute') and not has_function_privilege('anon', 'public.elio_cupo_agente(uuid,text)', 'execute')
union all select 'cupo_imagen_no_publico', not has_function_privilege('authenticated', 'public.elio_cupo_imagen(uuid)', 'execute') and not has_function_privilege('anon', 'public.elio_cupo_imagen(uuid)', 'execute')
union all select 'reservar_imagen_no_publico', not has_function_privilege('authenticated', 'public.elio_reservar_imagen(uuid,text,text)', 'execute') and not has_function_privilege('anon', 'public.elio_reservar_imagen(uuid,text,text)', 'execute')
union all select 'barrer_no_publico', not has_function_privilege('authenticated', 'public.elio_barrer_agente(uuid)', 'execute');
