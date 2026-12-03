-- ELIO · Versión 42 (2-dic-2026): «Crear imágenes» (fase 1) y panel «Mi uso».
--  - Tarea 'imagen' en tareas_agente. Cupos cerrados (día / semana / calidad alta), con la semana desde el lunes en hora de Lima:
--      Libre: calidad baja · 3 créditos · 1 por día · 3 por semana
--      Impulso: calidad media · 22 créditos · 2 por día · 5 por semana
--      Ultra: calidad media (22 créditos) o alta (85 créditos, máx. 3 por semana) · 4 por día · 10 por semana
--  - Además cada imagen gasta créditos de la ventana de 5 horas y de la semana (revisa elio_reservar_agente).
--  - Carpeta privada «imagenes» en Storage: sin políticas, solo el servidor da enlaces firmados.
-- Se ejecuta en el SQL Editor del proyecto «elio». Se puede repetir sin daño.

alter table public.tareas_agente drop constraint if exists tareas_agente_tipo_check;
alter table public.tareas_agente add constraint tareas_agente_tipo_check check (tipo in ('presentacion', 'datos', 'investigacion', 'imagen'));

-- Cupo semanal por tipo de tarea (se conservan las ramas anteriores y se agrega 'imagen')
create or replace function public.elio_cupo_agente(u uuid, t text) returns json
language sql stable security definer set search_path = public as $$
  with p as (select public.elio_plan(u) as plan),
  semana as (select (date_trunc('week', (now() at time zone 'America/Lima')) at time zone 'America/Lima') as ini)
  select json_build_object(
    'plan', p.plan, 'tipo', t,
    'tope', case
      when t = 'presentacion' then (case p.plan when 'ultra' then 10 when 'impulso' then 3 else 0 end)
      when t in ('datos', 'investigacion') then (case p.plan when 'ultra' then 10 else 0 end)
      when t = 'imagen' then (case p.plan when 'ultra' then 10 when 'impulso' then 5 else 3 end)
      else 0 end,
    'usados', (select count(*) from public.tareas_agente a, semana s where a.usuario = u and a.tipo = t and a.creado >= s.ini and a.estado <> 'fallo'),
    'renueva', (select (ini + interval '7 days') from semana))
  from p
$$;
revoke all on function public.elio_cupo_agente(uuid, text) from public, anon, authenticated;

-- Cada tarea guarda el id de su consumo, para poder devolver los créditos si se queda trabada
alter table public.tareas_agente add column if not exists consumo bigint;

-- Igual que en el SQL 32, pero guarda el consumo dentro de la tarea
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
  insert into public.tareas_agente (usuario, tipo, titulo, entrada, consumo) values (u, t, left(titulo, 200), entrada, cid) returning tareas_agente.id into tid;
  return json_build_object('tarea', tid, 'consumo', cid);
end $$;
revoke all on function public.elio_reservar_agente(uuid, text, text, jsonb, text, int) from public, anon, authenticated;

-- Barrido: tareas que se quedaron «en_curso» más de 10 minutos pasan a «fallo» y devuelven sus créditos
create or replace function public.elio_barrer_agente(u uuid) returns int
language plpgsql security definer set search_path = public as $$
declare r record; n int := 0;
begin
  for r in select id, consumo from public.tareas_agente where usuario = u and estado = 'en_curso' and creado < now() - interval '10 minutes' loop
    update public.tareas_agente set estado = 'fallo' where id = r.id;
    if r.consumo is not null then perform public.elio_cobrar_consumo(r.consumo, 0, 0); end if;
    n := n + 1;
  end loop;
  return n;
end $$;
revoke all on function public.elio_barrer_agente(uuid) from public, anon, authenticated;

create or replace function public.elio_barrer_agente() returns int
language plpgsql security definer set search_path = public as $$
declare r record; n int := 0;
begin
  for r in select id, consumo from public.tareas_agente where estado = 'en_curso' and creado < now() - interval '10 minutes' loop
    update public.tareas_agente set estado = 'fallo' where id = r.id;
    if r.consumo is not null then perform public.elio_cobrar_consumo(r.consumo, 0, 0); end if;
    n := n + 1;
  end loop;
  return n;
end $$;
revoke all on function public.elio_barrer_agente() from public, anon, authenticated;

-- Estado de los cupos de imágenes de una persona (lo usa el servidor y «Mi uso»)
create or replace function public.elio_cupo_imagen(u uuid) returns json
language sql stable security definer set search_path = public as $$
  with p as (select public.elio_plan(u) as plan),
  t as (select
    (date_trunc('day', (now() at time zone 'America/Lima')) at time zone 'America/Lima') as hoy_ini,
    (date_trunc('week', (now() at time zone 'America/Lima')) at time zone 'America/Lima') as sem_ini),
  c as (select
    count(a.id) filter (where a.creado >= t.hoy_ini) as dia,
    count(a.id) as semana,
    count(a.id) filter (where a.entrada->>'calidad' = 'high') as alta
    from t left join public.tareas_agente a on a.usuario = u and a.tipo = 'imagen' and a.estado <> 'fallo' and a.creado >= t.sem_ini)
  select json_build_object(
    'plan', p.plan,
    'calidad', case p.plan when 'libre' then 'low' else 'medium' end,
    'creditos', case p.plan when 'libre' then 3 else 22 end,
    'creditos_alta', case p.plan when 'ultra' then 85 else null end,
    'dia', json_build_object('usadas', c.dia, 'tope', case p.plan when 'ultra' then 4 when 'impulso' then 2 else 1 end,
      'renueva', t.hoy_ini + interval '1 day'),
    'semana', json_build_object('usadas', c.semana, 'tope', case p.plan when 'ultra' then 10 when 'impulso' then 5 else 3 end,
      'renueva', t.sem_ini + interval '7 days'),
    'alta', json_build_object('usadas', c.alta, 'tope', case p.plan when 'ultra' then 3 else 0 end,
      'renueva', t.sem_ini + interval '7 days'))
  from p, t, c
$$;
revoke all on function public.elio_cupo_imagen(uuid) from public, anon, authenticated;

-- Panel «Mi uso»: créditos y cupos de imágenes de la persona que entró
create or replace function public.elio_mi_uso() returns json
language sql stable security definer set search_path = public as $$
  select json_build_object('creditos', public.elio_creditos(auth.uid()), 'imagenes', public.elio_cupo_imagen(auth.uid()))
  where auth.uid() is not null
$$;
revoke all on function public.elio_mi_uso() from public, anon;
grant execute on function public.elio_mi_uso() to authenticated;

-- Lo usa el servidor (elio-agente): revisa día, semana y calidad alta, y aparta los créditos. Devuelve {tarea, consumo, calidad, creditos}.
-- La calidad la decide el plan; solo Ultra puede pedir 'high'.
create or replace function public.elio_reservar_imagen(u uuid, calidad text, prompt_corto text) returns json
language plpgsql security definer set search_path = public as $$
declare q json; plan text; cal text; cr int; r json;
begin
  perform pg_advisory_xact_lock(hashtext('elio_creditos_' || u::text));
  perform public.elio_barrer_agente(u);   -- libera tareas trabadas de esta persona antes de contar sus cupos
  q := public.elio_cupo_imagen(u);
  plan := q->>'plan';
  cal := case when plan = 'ultra' and calidad = 'high' then 'high' when plan = 'libre' then 'low' else 'medium' end;
  cr := case cal when 'high' then 85 when 'low' then 3 else 22 end;
  if (q->'dia'->>'usadas')::int >= (q->'dia'->>'tope')::int then raise exception 'CUPO_DIA|%', q->'dia'->>'renueva'; end if;
  if (q->'semana'->>'usadas')::int >= (q->'semana'->>'tope')::int then raise exception 'CUPO|%', q->'semana'->>'renueva'; end if;
  if cal = 'high' and (q->'alta'->>'usadas')::int >= (q->'alta'->>'tope')::int then raise exception 'ALTA|%', q->'alta'->>'renueva'; end if;
  r := public.elio_reservar_agente(u, 'imagen', coalesce(nullif(left(prompt_corto, 200), ''), 'Imagen'), jsonb_build_object('calidad', cal), 'orbita', cr);
  return json_build_object('tarea', r->>'tarea', 'consumo', r->>'consumo', 'calidad', cal, 'creditos', cr);
end $$;
revoke all on function public.elio_reservar_imagen(uuid, text, text) from public, anon, authenticated;

-- «¿Te sirvió?» de una imagen: solo la persona dueña de la tarea; guarda la valoración y suma una métrica anónima
create or replace function public.elio_valorar_imagen(id bigint, util boolean) returns void
language plpgsql security definer set search_path = public as $$
declare u uuid := auth.uid(); n int;
begin
  if u is null then raise exception 'Inicia sesión.'; end if;
  update public.tareas_agente t set resultado = coalesce(t.resultado, '{}'::jsonb) || jsonb_build_object('valoracion', util, 'valorado', now())
    where t.id = elio_valorar_imagen.id and t.usuario = u and t.tipo = 'imagen' and t.estado = 'listo';
  get diagnostics n = row_count;
  if n = 0 then raise exception 'No encontré esa imagen.'; end if;
  begin   -- la métrica nunca debe deshacer la valoración
    perform public.elio_metrica(public.elio_plan(u), 'orbita', 'tema', case when util then 'imagen_buena' else 'imagen_mala' end);
  exception when others then null;
  end;
end $$;
revoke all on function public.elio_valorar_imagen(bigint, boolean) from public, anon;
grant execute on function public.elio_valorar_imagen(bigint, boolean) to authenticated;

-- Carpeta privada de imágenes (10 MB, PNG o WebP). SIN políticas para anon ni authenticated: solo el servidor da enlaces firmados.
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('imagenes', 'imagenes', false, 10485760, array['image/png', 'image/webp'])
on conflict (id) do update set public = false, file_size_limit = 10485760, allowed_mime_types = array['image/png', 'image/webp'];

-- Comprobación: 12 filas en «true»
select 'tipo_imagen' as que, pg_get_constraintdef((select oid from pg_constraint where conname = 'tareas_agente_tipo_check')) like '%imagen%' as ok
union all select 'cupo_agente_imagen', public.elio_cupo_agente('00000000-0000-0000-0000-000000000000'::uuid, 'imagen')->>'tope' = '3'
union all select 'cupo_no_publico', not has_function_privilege('authenticated', 'public.elio_cupo_agente(uuid,text)', 'execute')
union all select 'cupo_imagen_no_publico', not has_function_privilege('authenticated', 'public.elio_cupo_imagen(uuid)', 'execute')
union all select 'reservar_imagen_no_publico', not has_function_privilege('authenticated', 'public.elio_reservar_imagen(uuid,text,text)', 'execute')
union all select 'mi_uso_si_usuario', has_function_privilege('authenticated', 'public.elio_mi_uso()', 'execute')
union all select 'anon_no_mi_uso', not has_function_privilege('anon', 'public.elio_mi_uso()', 'execute')
union all select 'valorar_imagen_solo_usuarios', has_function_privilege('authenticated', 'public.elio_valorar_imagen(bigint,boolean)', 'execute') and not has_function_privilege('anon', 'public.elio_valorar_imagen(bigint,boolean)', 'execute')
union all select 'barrer_no_publico', not has_function_privilege('authenticated', 'public.elio_barrer_agente(uuid)', 'execute') and not has_function_privilege('authenticated', 'public.elio_barrer_agente()', 'execute')
union all select 'tarea_guarda_consumo', exists(select 1 from information_schema.columns where table_schema = 'public' and table_name = 'tareas_agente' and column_name = 'consumo')
union all select 'carpeta_privada', exists(select 1 from storage.buckets where id = 'imagenes' and not public and file_size_limit = 10485760)
union all select 'sin_politicas_imagenes', not exists(select 1 from pg_policies where schemaname = 'storage' and tablename = 'objects' and (coalesce(qual, '') like '%imagenes%' or coalesce(with_check, '') like '%imagenes%'));
