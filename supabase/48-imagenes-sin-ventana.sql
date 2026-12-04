-- ELIO · Versión 48 (4-dic-2026): las imágenes ya no gastan la ventana de 5 horas, solo la semana; y bolsa de diseños del mes.
--  Motivo: en Ultra (ventana de 150 créditos) un «Diseño Pro» de 56 créditos dejaba hacer solo 2 seguidos.
--  - elio_reservar_agente (parte de la versión del SQL 42): si t = 'imagen', NO revisa la ventana de 5 horas, solo la semana,
--    y el consumo se guarda con funcion = 'imagen' (antes 'agente'). Todo lo demás queda igual.
--  - elio_creditos (parte de la versión del SQL 34): la ventana suma chat, tribunal, tesis y agente (sin imagen);
--    la semana suma además 'imagen'.
--  - El check de consumo.funcion ya aceptaba 'imagen' (SQL 10); aquí se repite con la lista completa por seguridad.
--  - Revisado: ninguna otra función filtra consumo por funcion y pierde imágenes (el gasto de 30 días de la consola suma todo;
--    el reembolso del SQL 27 y las reseñas solo miran 'chat'/'probadita'; el barrido devuelve por id de consumo).
--  - Las imágenes creadas antes de este SQL quedaron como 'agente' y seguirán contando en la ventana hasta que pasen 5 horas.
-- Se corre en el SQL Editor del proyecto «elio». Se puede repetir sin daño.

alter table public.consumo drop constraint if exists consumo_funcion_check;
alter table public.consumo add constraint consumo_funcion_check check (funcion in ('chat','invitado','biblioteca','busqueda','imagen','probadita','inventario','tribunal','tesis','agente'));

create or replace function public.elio_creditos(u uuid) returns json
language plpgsql stable security definer set search_path = public as $$
declare p text := public.elio_plan(u); l json := public.elio_limites(p);
  vmax int := (l->>'ventana')::int; smax int := (l->>'semana')::int; comp boolean := false;
  v int; s int; prox timestamptz; ini timestamptz := public.elio_inicio_semana(); prob int; extra int;
begin
  if p = 'ultra' and public.elio_comparte(u) then vmax := vmax / 2; smax := smax / 2; comp := true; end if;
  select coalesce(sum(cantidad), 0) into extra from public.creditos_cortesia where usuario = u and semana = ini;
  vmax := vmax + extra; smax := smax + extra;
  -- Ventana de 5 horas: SIN imágenes
  select coalesce(sum(creditos), 0), min(creado) + interval '5 hours' into v, prox
    from public.consumo where usuario = u and funcion in ('chat', 'tribunal', 'tesis', 'agente') and creado > now() - interval '5 hours';
  -- Semana: con imágenes
  select coalesce(sum(creditos), 0) into s from public.consumo where usuario = u and funcion in ('chat', 'tribunal', 'tesis', 'agente', 'imagen') and creado >= ini;
  select count(*) into prob from public.consumo where usuario = u and funcion = 'probadita' and creado >= ini;
  return json_build_object('plan', p, 'motores', l->'motores', 'compartido', comp,
    'ventana_max', vmax, 'ventana_usado', v, 'ventana_renueva', prox,
    'semana_max', smax, 'semana_usado', s, 'semana_renueva', ini + interval '7 days',
    'cortesia', extra,
    'probadita_restante', case when p = 'libre' then greatest(0, 3 - prob) else 0 end,
    'prueba_disponible', p = 'libre' and not exists (select 1 from public.pruebas_gratis where usuario = u),
    'titular_ultra', public.elio_plan_propio(u) = 'ultra',
    'dispositivos_max', public.elio_max_dispositivos(u),
    'encuesta', coalesce((select encuesta_hecha from public.perfiles where id = u), false));
end $$;
revoke all on function public.elio_creditos(uuid) from public, anon, authenticated;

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
  -- Las imágenes no revisan la ventana de 5 horas, solo la semana
  if t <> 'imagen' and (e->>'ventana_usado')::int + cr > (e->>'ventana_max')::int then raise exception 'VENTANA|%', coalesce(e->>'ventana_renueva', ''); end if;
  if (e->>'semana_usado')::int + cr > (e->>'semana_max')::int then raise exception 'SEMANA|%', e->>'semana_renueva'; end if;
  insert into public.consumo (usuario, motor, funcion, creditos) values (u, m, case when t = 'imagen' then 'imagen' else 'agente' end, cr) returning consumo.id into cid;
  insert into public.tareas_agente (usuario, tipo, titulo, entrada, consumo) values (u, t, left(titulo, 200), entrada, cid) returning tareas_agente.id into tid;
  return json_build_object('tarea', tid, 'consumo', cid);
end $$;
revoke all on function public.elio_reservar_agente(uuid, text, text, jsonb, text, int) from public, anon, authenticated;

-- ===== Bolsa de diseños del mes (opción B, aprobada por el dueño el 4-dic-2026) =====
--  Pro: 20 «Diseño Pro» al mes y Ultra: 40 (si se comparte Ultra, 20 por persona) que NO gastan créditos.
--  Mes calendario, hora de Lima. Siguen contando en los topes de imágenes del día y de la semana.
--  Cuando la bolsa se acaba, el Diseño Pro vuelve a costar 56 créditos de la semana.
--  Ganancia mínima garantizada con la bolsa llena: Pro ≈ S/ 52,7 y Ultra ≈ S/ 83,8 al mes.
create or replace function public.elio_cupo_imagen(u uuid) returns json
language sql stable security definer set search_path = public as $$
  with p as (select public.elio_plan(u) as plan),
  t as (select
    (date_trunc('day', (now() at time zone 'America/Lima')) at time zone 'America/Lima') as hoy_ini,
    (date_trunc('week', (now() at time zone 'America/Lima')) at time zone 'America/Lima') as sem_ini,
    (date_trunc('month', (now() at time zone 'America/Lima')) at time zone 'America/Lima') as mes_ini),
  c as (select
    count(a.id) filter (where a.creado >= t.hoy_ini) as dia,
    count(a.id) as semana,
    count(a.id) filter (where a.entrada->>'calidad' in ('pro_alta', 'high')) as alta
    from t left join public.tareas_agente a on a.usuario = u and a.tipo = 'imagen' and a.estado <> 'fallo' and a.creado >= t.sem_ini),
  b as (select count(a.id) as bolsa
    from t left join public.tareas_agente a on a.usuario = u and a.tipo = 'imagen' and a.estado <> 'fallo' and a.creado >= t.mes_ini
      and a.entrada->>'bolsa' = 'true')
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
      'renueva', t.sem_ini + interval '7 days'),
    'bolsa', json_build_object('usadas', b.bolsa,
      'tope', case p.plan when 'ultra' then (case when public.elio_comparte(u) then 20 else 40 end) when 'pro' then 20 else 0 end,
      'renueva', t.mes_ini + interval '1 month'))
  from p, t, c, b
$$;
revoke all on function public.elio_cupo_imagen(uuid) from public, anon, authenticated;

create or replace function public.elio_reservar_imagen(u uuid, calidad text, prompt_corto text) returns json
language plpgsql security definer set search_path = public as $$
declare q json; plan text; cal text; cr int; r json; de_bolsa boolean := false;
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
  -- Bolsa del mes: el Diseño Pro sale sin créditos mientras quede bolsa
  if cal = 'diseno_pro' and (q->'bolsa'->>'usadas')::int < (q->'bolsa'->>'tope')::int then de_bolsa := true; cr := 0; end if;
  r := public.elio_reservar_agente(u, 'imagen', coalesce(nullif(left(prompt_corto, 200), ''), 'Imagen'),
    jsonb_build_object('calidad', cal, 'bolsa', de_bolsa), 'orbita', cr);
  return json_build_object('tarea', r->>'tarea', 'consumo', r->>'consumo', 'calidad', cal, 'creditos', cr, 'bolsa', de_bolsa);
end $$;
revoke all on function public.elio_reservar_imagen(uuid, text, text) from public, anon, authenticated;

-- Comprobación: 9 filas en «true»
select 'ventana_sin_imagen' as que, pg_get_functiondef('public.elio_creditos(uuid)'::regprocedure) like '%funcion in (''chat'', ''tribunal'', ''tesis'', ''agente'') and creado > now()%' as ok
union all select 'semana_con_imagen', pg_get_functiondef('public.elio_creditos(uuid)'::regprocedure) like '%funcion in (''chat'', ''tribunal'', ''tesis'', ''agente'', ''imagen'') and creado >= ini%'
union all select 'reservar_imagen_sin_ventana', pg_get_functiondef('public.elio_reservar_agente(uuid,text,text,jsonb,text,int)'::regprocedure) like '%if t <> ''imagen'' and (e->>''ventana_usado'')%'
  and pg_get_functiondef('public.elio_reservar_agente(uuid,text,text,jsonb,text,int)'::regprocedure) like '%then ''imagen'' else ''agente'' end%'
union all select 'check_acepta_imagen', pg_get_constraintdef((select oid from pg_constraint where conname = 'consumo_funcion_check' and conrelid = 'public.consumo'::regclass)) like '%imagen%'
union all select 'bolsa_20_40', pg_get_functiondef('public.elio_cupo_imagen(uuid)'::regprocedure) like '%when ''ultra'' then (case when public.elio_comparte(u) then 20 else 40 end) when ''pro'' then 20 else 0 end%'
union all select 'bolsa_sin_creditos', pg_get_functiondef('public.elio_reservar_imagen(uuid,text,text)'::regprocedure) like '%de_bolsa := true; cr := 0;%'
union all select 'topes_imagen_intactos', pg_get_functiondef('public.elio_cupo_imagen(uuid)'::regprocedure) like '%when ''ultra'' then 55 when ''pro'' then 38 when ''impulso'' then 24 else 4%'
union all select 'permisos_imagen_cerrados', not has_function_privilege('authenticated','public.elio_cupo_imagen(uuid)','execute') and not has_function_privilege('anon','public.elio_reservar_imagen(uuid,text,text)','execute') and not has_function_privilege('authenticated','public.elio_reservar_imagen(uuid,text,text)','execute')
union all select 'permisos_cerrados', not has_function_privilege('authenticated','public.elio_creditos(uuid)','execute') and not has_function_privilege('anon','public.elio_creditos(uuid)','execute')
  and not has_function_privilege('authenticated','public.elio_reservar_agente(uuid,text,text,jsonb,text,int)','execute') and not has_function_privilege('anon','public.elio_reservar_agente(uuid,text,text,jsonb,text,int)','execute');
