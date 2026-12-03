-- ELIO · Versión 43 (2-dic-2026): «Imagen Básica» (Google) y calidades nuevas. SE CORRE DESPUÉS DE LA 42.
--  Calidades (se guardan en tareas_agente.entrada->>'calidad'):
--      basica   · Google · 14 créditos (Libre: 8) · Libre, Impulso (se muestra «Plus») y Ultra (por defecto)
--      pro      · el otro servicio, calidad media · 22 créditos · solo Ultra
--      pro_alta · el otro servicio, calidad alta · 85 créditos · solo Ultra, máximo 3 por semana
--  Cupos (día / semana): Libre 1 / 2 · Impulso 2 / 5 · Ultra 4 / 10 (Libre baja de 3 a 2 por semana).
--  Se conserva todo lo demás de la 42 (barrido, valoración, carpeta privada, «Mi uso»).
-- Se ejecuta en el SQL Editor del proyecto «elio». Se puede repetir sin daño (pero NO vuelvas a correr la 42 después).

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
      when t = 'imagen' then (case p.plan when 'ultra' then 10 when 'impulso' then 5 else 2 end)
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
    'dia', json_build_object('usadas', c.dia, 'tope', case p.plan when 'ultra' then 4 when 'impulso' then 2 else 1 end,
      'renueva', t.hoy_ini + interval '1 day'),
    'semana', json_build_object('usadas', c.semana, 'tope', case p.plan when 'ultra' then 10 when 'impulso' then 5 else 2 end,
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

-- Google puede devolver la imagen en JPEG: la carpeta privada también lo acepta (sigue privada y sin políticas)
update storage.buckets set allowed_mime_types = array['image/png', 'image/webp', 'image/jpeg'] where id = 'imagenes';

-- Comprobación: 10 filas en «true»
select 'cupo_agente_libre_2' as que, public.elio_cupo_agente('00000000-0000-0000-0000-000000000000'::uuid, 'imagen')->>'tope' = '2' as ok
union all select 'cupo_agente_no_publico', not has_function_privilege('authenticated', 'public.elio_cupo_agente(uuid,text)', 'execute')
union all select 'cupo_imagen_no_publico', not has_function_privilege('authenticated', 'public.elio_cupo_imagen(uuid)', 'execute')
union all select 'reservar_imagen_no_publico', not has_function_privilege('authenticated', 'public.elio_reservar_imagen(uuid,text,text)', 'execute')
union all select 'libre_dia1_semana2_basica8',
  (public.elio_cupo_imagen('00000000-0000-0000-0000-000000000000'::uuid)->'dia'->>'tope') = '1'
  and (public.elio_cupo_imagen('00000000-0000-0000-0000-000000000000'::uuid)->'semana'->>'tope') = '2'
  and (public.elio_cupo_imagen('00000000-0000-0000-0000-000000000000'::uuid)->>'creditos') = '8'
union all select 'calidad_basica', public.elio_cupo_imagen('00000000-0000-0000-0000-000000000000'::uuid)->>'calidad' = 'basica'
union all select 'mi_uso_si_usuario', has_function_privilege('authenticated', 'public.elio_mi_uso()', 'execute') and not has_function_privilege('anon', 'public.elio_mi_uso()', 'execute')
union all select 'carpeta_privada', exists(select 1 from storage.buckets where id = 'imagenes' and not public and file_size_limit = 10485760 and 'image/jpeg' = any(allowed_mime_types))
union all select 'sin_politicas_imagenes', not exists(select 1 from pg_policies where schemaname = 'storage' and tablename = 'objects' and (coalesce(qual, '') like '%imagenes%' or coalesce(with_check, '') like '%imagenes%'))
union all select 'barrer_no_publico', not has_function_privilege('authenticated', 'public.elio_barrer_agente(uuid)', 'execute');
