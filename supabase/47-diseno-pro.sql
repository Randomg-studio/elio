-- ELIO · Versión 47 (3-dic-2026): calidad «diseno_pro» para flyers, afiches y diseños en Pro y Ultra.
--  Cuesta 56 créditos fijos (el costo medido es de US$ 0,134 por imagen; 0,134 / 0,0025 = 53,6, redondeado con margen).
--  Cuenta en los mismos topes de día y semana que las demás imágenes. Solo Pro y Ultra pueden pedirla; los demás reciben la Básica.
-- Se corre DESPUÉS de la 46. Parte de elio_cupo_imagen (46) y elio_reservar_imagen (44); conserva todo lo anterior.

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
    'creditos_diseno', case when p.plan in ('pro', 'ultra') then 56 else null end,
    'dia', json_build_object('usadas', c.dia, 'tope', case p.plan when 'ultra' then 30 when 'pro' then 20 when 'impulso' then 10 else 2 end,
      'renueva', t.hoy_ini + interval '1 day'),
    'semana', json_build_object('usadas', c.semana, 'tope', case p.plan when 'ultra' then 55 when 'pro' then 38 when 'impulso' then 24 else 4 end,
      'renueva', t.sem_ini + interval '7 days'),
    'alta', json_build_object('usadas', c.alta, 'tope', case p.plan when 'ultra' then 3 else 0 end,
      'renueva', t.sem_ini + interval '7 days'))
  from p, t, c
$$;
revoke all on function public.elio_cupo_imagen(uuid) from public, anon, authenticated;

create or replace function public.elio_reservar_imagen(u uuid, calidad text, prompt_corto text) returns json
language plpgsql security definer set search_path = public as $$
declare q json; plan text; cal text; cr int; r json;
begin
  perform pg_advisory_xact_lock(hashtext('elio_creditos_' || u::text));
  perform public.elio_barrer_agente(u);   -- libera tareas trabadas de esta persona antes de contar sus cupos
  q := public.elio_cupo_imagen(u);
  plan := q->>'plan';
  cal := case
    when plan in ('pro', 'ultra') and calidad = 'diseno_pro' then 'diseno_pro'
    when plan = 'ultra' and calidad in ('pro_alta', 'high') then 'pro_alta'
    when plan = 'ultra' and calidad in ('pro', 'medium') then 'pro'
    else 'basica' end;
  cr := case cal when 'diseno_pro' then 56 when 'pro_alta' then 85 when 'pro' then 22 else (case when plan = 'libre' then 8 else 14 end) end;
  if (q->'dia'->>'usadas')::int >= (q->'dia'->>'tope')::int then raise exception 'CUPO_DIA|%', q->'dia'->>'renueva'; end if;
  if (q->'semana'->>'usadas')::int >= (q->'semana'->>'tope')::int then raise exception 'CUPO|%', q->'semana'->>'renueva'; end if;
  if cal = 'pro_alta' and (q->'alta'->>'usadas')::int >= (q->'alta'->>'tope')::int then raise exception 'ALTA|%', q->'alta'->>'renueva'; end if;
  r := public.elio_reservar_agente(u, 'imagen', coalesce(nullif(left(prompt_corto, 200), ''), 'Imagen'), jsonb_build_object('calidad', cal), 'orbita', cr);
  return json_build_object('tarea', r->>'tarea', 'consumo', r->>'consumo', 'calidad', cal, 'creditos', cr);
end $$;
revoke all on function public.elio_reservar_imagen(uuid, text, text) from public, anon, authenticated;

-- Comprobación: 6 filas en «true»
select 'cupo_con_diseno_56' as que, pg_get_functiondef('public.elio_cupo_imagen(uuid)'::regprocedure) like '%when p.plan in (''pro'', ''ultra'') then 56%' as ok
union all select 'reservar_con_diseno_pro', pg_get_functiondef('public.elio_reservar_imagen(uuid,text,text)'::regprocedure) like '%when ''diseno_pro'' then 56%'
union all select 'topes_intactos', pg_get_functiondef('public.elio_cupo_imagen(uuid)'::regprocedure) like '%when ''ultra'' then 55 when ''pro'' then 38 when ''impulso'' then 24 else 4%'
union all select 'pro_y_alta_solo_ultra', pg_get_functiondef('public.elio_reservar_imagen(uuid,text,text)'::regprocedure) like '%when plan = ''ultra'' and calidad in (''pro_alta'', ''high'') then ''pro_alta''%'
  and pg_get_functiondef('public.elio_reservar_imagen(uuid,text,text)'::regprocedure) like '%when plan = ''ultra'' and calidad in (''pro'', ''medium'') then ''pro''%'
union all select 'tope_alta_3_solo_ultra', pg_get_functiondef('public.elio_cupo_imagen(uuid)'::regprocedure) like '%''tope'', case p.plan when ''ultra'' then 3 else 0 end%'
union all select 'permisos_cerrados', not has_function_privilege('authenticated','public.elio_cupo_imagen(uuid)','execute') and not has_function_privilege('authenticated','public.elio_reservar_imagen(uuid,text,text)','execute');
