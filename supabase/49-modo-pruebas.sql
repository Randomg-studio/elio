-- ELIO · Versión 49 (4-dic-2026): R-246 «Modo pruebas del Dueño» (lado de Elio).
--  Pedido del dueño: probar Elio sin toparse con los límites, con un freno de gasto. Requiere el «sí» del dueño antes de salir en vivo.
--  - Dueño = la única cuenta con perfiles.es_admin = true (la consola nunca manda id ni correo). Si hay 0 o más de 1, el puente responde 'ADMIN'.
--  - Tabla elio_modo_pruebas (una fila): qué límites se saltan (libres), hasta cuándo y el tope de gasto real de IA por día (US$ 1 a 20, por defecto 5).
--  - elio_pruebas_libre(u, limite): true solo si u es el único admin, now() < hasta, limite está en libres y lo gastado hoy (hora de Lima) < tope.
--    Gasto de hoy = suma de consumo.costo_usd de esa cuenta desde las 00:00 de Lima (la tabla «consumo» registra todo lo que gasta IA).
--  - Límites que se pueden saltar: creditos_5h · creditos_semana · imagenes_dia · imagenes_semana · agente_semana · debates_semana · tesis_semana.
--  - Funciones redefinidas (copia exacta de su última versión + solo el salto):
--      elio_creditos (48: agrega 'ventana_libre' y 'semana_libre' al resultado; las cifras reales no cambian) ·
--      elio_reservar (13) · elio_reservar_agente (48) · elio_reservar_imagen (48) · elio_reservar_juicio (30) · elio_reservar_tesis (31).
--    El consumo se sigue registrando igual (así cuenta para el tope). NO se saltan: filtros de contenido, gasto global de Libre,
--    bolsa de diseños, permisos de plan (PLAN), motores permitidos, OCUPADO, dispositivos ni el tope de «Pro alta».
--    Las funciones elio_cupo_* NO cambian: solo informan a la web los números reales; el bloqueo ocurre en las reservar.
--  - Acciones del puente (resenas-puente): elio_puente_pruebas_ver / _guardar / _apagar. Todo cambio queda en admin_registro
--    (el check de accion ahora acepta también 'pruebas_guardar' y 'pruebas_apagar', conservando los 8 valores de la versión 36).
-- Se corre en el SQL Editor del proyecto «elio», DESPUÉS de la 48. Se puede repetir sin daño.

-- ---------- 1) Tabla de una sola fila ----------
create table if not exists public.elio_modo_pruebas (
  id int primary key check (id = 1),
  libres text[] not null default '{}',
  hasta timestamptz,
  tope_dia_usd numeric not null default 5 check (tope_dia_usd between 1 and 20),
  actualizado timestamptz not null default now()
);
alter table public.elio_modo_pruebas enable row level security;   -- sin políticas: solo el servidor
insert into public.elio_modo_pruebas (id) values (1) on conflict (id) do nothing;

-- ---------- 2) El check de admin_registro acepta las acciones nuevas (conserva todos los valores de la 36) ----------
alter table public.admin_registro drop constraint if exists admin_registro_accion_check;
alter table public.admin_registro add constraint admin_registro_accion_check
  check (accion in ('activar_plan', 'extender', 'creditos', 'pausar', 'reactivar', 'invitar', 'eliminar_pedido', 'eliminar', 'pruebas_guardar', 'pruebas_apagar'));

-- ---------- 3) Ayudas internas ----------
-- El Dueño: la única cuenta con es_admin (null si hay 0 o más de 1)
create or replace function public.elio_pruebas_dueno() returns uuid
language sql stable security definer set search_path = public as $$
  select case when (select count(*) from public.perfiles where es_admin) = 1 then (select id from public.perfiles where es_admin limit 1) end
$$;
revoke all on function public.elio_pruebas_dueno() from public, anon, authenticated;

-- Gasto real de IA de una cuenta hoy (hora de Lima), en US$
create or replace function public.elio_pruebas_gastado_hoy(u uuid) returns numeric
language sql stable security definer set search_path = public as $$
  select coalesce(sum(costo_usd), 0) from public.consumo
  where usuario = u and creado >= (date_trunc('day', (now() at time zone 'America/Lima')) at time zone 'America/Lima')
$$;
revoke all on function public.elio_pruebas_gastado_hoy(uuid) from public, anon, authenticated;

create or replace function public.elio_pruebas_libre(u uuid, limite text) returns boolean
language plpgsql stable security definer set search_path = public as $$
declare m public.elio_modo_pruebas;
begin
  if u is null or limite is null then return false; end if;
  if u is distinct from public.elio_pruebas_dueno() then return false; end if;
  select * into m from public.elio_modo_pruebas where id = 1;
  if not found or m.hasta is null or now() >= m.hasta then return false; end if;
  if not (limite = any(m.libres)) then return false; end if;
  return public.elio_pruebas_gastado_hoy(u) < m.tope_dia_usd;
end $$;
revoke all on function public.elio_pruebas_libre(uuid, text) from public, anon, authenticated;

-- ---------- 4) Funciones del puente (solo el servidor) ----------
create or replace function public.elio_puente_pruebas_ver() returns json
language plpgsql stable security definer set search_path = public as $$
declare d uuid := public.elio_pruebas_dueno(); m public.elio_modo_pruebas; g numeric;
begin
  if d is null then raise exception 'ADMIN'; end if;
  select * into m from public.elio_modo_pruebas where id = 1;
  g := public.elio_pruebas_gastado_hoy(d);
  return json_build_object('ok', true,
    'limites', json_build_array(
      json_build_object('id', 'creditos_5h', 'nombre', 'Créditos cada 5 horas'),
      json_build_object('id', 'creditos_semana', 'nombre', 'Créditos de la semana'),
      json_build_object('id', 'imagenes_dia', 'nombre', 'Imágenes de hoy'),
      json_build_object('id', 'imagenes_semana', 'nombre', 'Imágenes de la semana'),
      json_build_object('id', 'agente_semana', 'nombre', 'Modo agente (presentaciones, Excel e investigación) por semana'),
      json_build_object('id', 'debates_semana', 'nombre', 'Debates por semana'),
      json_build_object('id', 'tesis_semana', 'nombre', 'Temas de tesis por semana')),
    'libres', to_json(m.libres),
    'hasta', m.hasta,
    'tope_dia_usd', m.tope_dia_usd,
    'gastado_hoy_usd', round(g, 4),
    'activo', coalesce(m.hasta > now() and cardinality(m.libres) > 0 and g < m.tope_dia_usd, false),
    'registro', coalesce((select json_agg(json_build_object('quien', r.quien,
        'que', case r.accion when 'pruebas_apagar' then 'Apagó el modo pruebas'
          else 'Activó el modo pruebas: ' || coalesce(array_to_string(array(select jsonb_array_elements_text(r.detalle->'libres')), ', '), '')
            || ' · ' || coalesce(r.detalle->>'horas', '?') || ' h · tope US$ ' || coalesce(r.detalle->>'tope_dia_usd', '?') end,
        'cuando', r.creado) order by r.creado desc)
      from (select * from public.admin_registro where accion in ('pruebas_guardar', 'pruebas_apagar') order by creado desc limit 20) r), '[]'::json));
end $$;
revoke all on function public.elio_puente_pruebas_ver() from public, anon, authenticated;

create or replace function public.elio_puente_pruebas_guardar(libres text[], horas int, tope numeric, quien text, id_peticion text) returns json
language plpgsql security definer set search_path = public as $$
declare d uuid := public.elio_pruebas_dueno(); lib text[]; h int := coalesce(horas, 24); t numeric := coalesce(tope, 5); hasta_n timestamptz;
  validos constant text[] := array['creditos_5h', 'creditos_semana', 'imagenes_dia', 'imagenes_semana', 'agente_semana', 'debates_semana', 'tesis_semana'];
begin
  if d is null then raise exception 'ADMIN'; end if;
  lib := coalesce(array(select distinct x from unnest(elio_puente_pruebas_guardar.libres) x order by x), '{}');
  if exists (select 1 from unnest(lib) x where x <> all(validos)) then raise exception 'LIMITE'; end if;
  if h not between 1 and 72 then raise exception 'HORAS'; end if;
  if t < 1 or t > 20 then raise exception 'TOPE'; end if;
  if exists (select 1 from public.admin_registro where admin_registro.id_peticion = elio_puente_pruebas_guardar.id_peticion) then
    return json_build_object('ok', true, 'repetido', true);
  end if;
  if cardinality(lib) = 0 then   -- libres vacío equivale a apagar
    update public.elio_modo_pruebas set libres = '{}', hasta = null, actualizado = now() where id = 1;
    insert into public.admin_registro (quien, accion, usuario, detalle, id_peticion)
      values (left(quien, 80), 'pruebas_apagar', d, json_build_object('libres', '[]'::json, 'horas', null, 'tope_dia_usd', t, 'hasta', null), id_peticion);
    return json_build_object('ok', true, 'activo', false, 'libres', '[]'::json, 'hasta', null, 'tope_dia_usd', t);
  end if;
  hasta_n := now() + make_interval(hours => h);
  update public.elio_modo_pruebas set libres = lib, hasta = hasta_n, tope_dia_usd = t, actualizado = now() where id = 1;
  insert into public.admin_registro (quien, accion, usuario, detalle, id_peticion)
    values (left(quien, 80), 'pruebas_guardar', d, json_build_object('libres', lib, 'horas', h, 'tope_dia_usd', t, 'hasta', hasta_n), id_peticion);
  return json_build_object('ok', true, 'activo', true, 'libres', to_json(lib), 'hasta', hasta_n, 'tope_dia_usd', t);
end $$;
revoke all on function public.elio_puente_pruebas_guardar(text[], int, numeric, text, text) from public, anon, authenticated;

create or replace function public.elio_puente_pruebas_apagar(quien text, id_peticion text) returns json
language plpgsql security definer set search_path = public as $$
declare d uuid := public.elio_pruebas_dueno(); t numeric;
begin
  if d is null then raise exception 'ADMIN'; end if;
  if exists (select 1 from public.admin_registro where admin_registro.id_peticion = elio_puente_pruebas_apagar.id_peticion) then
    return json_build_object('ok', true, 'repetido', true);
  end if;
  update public.elio_modo_pruebas set libres = '{}', hasta = null, actualizado = now() where id = 1 returning tope_dia_usd into t;
  insert into public.admin_registro (quien, accion, usuario, detalle, id_peticion)
    values (left(quien, 80), 'pruebas_apagar', d, json_build_object('libres', '[]'::json, 'horas', null, 'tope_dia_usd', t, 'hasta', null), id_peticion);
  return json_build_object('ok', true, 'activo', false);
end $$;
revoke all on function public.elio_puente_pruebas_apagar(text, text) from public, anon, authenticated;

-- ---------- 5) Funciones que revisan límites: última versión + solo el salto ----------
-- elio_creditos (versión 48): igual; solo agrega 'ventana_libre' y 'semana_libre' (las cifras siguen siendo las reales)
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
    'encuesta', coalesce((select encuesta_hecha from public.perfiles where id = u), false),
    'ventana_libre', public.elio_pruebas_libre(u, 'creditos_5h'),
    'semana_libre', public.elio_pruebas_libre(u, 'creditos_semana'));
end $$;
revoke all on function public.elio_creditos(uuid) from public, anon, authenticated;

-- elio_reservar (versión 13): ventana y semana se saltan con creditos_5h / creditos_semana
create or replace function public.elio_reservar(u uuid, m text, cr int) returns bigint
language plpgsql security definer set search_path = public as $$
declare e json; nid bigint;
begin
  perform pg_advisory_xact_lock(hashtext('elio_creditos_' || u::text));
  e := public.elio_creditos(u);
  if e->>'plan' = 'libre' and m = 'orbita' then
    if (e->>'probadita_restante')::int <= 0 then raise exception 'PROBADITA|%', e->>'semana_renueva'; end if;
    insert into public.consumo (usuario, motor, funcion, creditos) values (u, m, 'probadita', 0) returning consumo.id into nid;
    return nid;
  end if;
  if not (e->'motores')::jsonb ? m then raise exception 'MOTOR|%', e->>'plan'; end if;
  if (e->>'ventana_usado')::int + cr > (e->>'ventana_max')::int and not public.elio_pruebas_libre(u, 'creditos_5h') then raise exception 'VENTANA|%', coalesce(e->>'ventana_renueva', ''); end if;
  if (e->>'semana_usado')::int + cr > (e->>'semana_max')::int and not public.elio_pruebas_libre(u, 'creditos_semana') then raise exception 'SEMANA|%', e->>'semana_renueva'; end if;
  insert into public.consumo (usuario, motor, funcion, creditos) values (u, m, 'chat', cr) returning consumo.id into nid;
  return nid;
end $$;
revoke all on function public.elio_reservar(uuid, text, int) from public, anon, authenticated;

-- elio_reservar_agente (versión 48): cupo se salta con agente_semana (o imagenes_semana si es imagen); ventana y semana con creditos_5h / creditos_semana
create or replace function public.elio_reservar_agente(u uuid, t text, titulo text, entrada jsonb, m text, cr int) returns json
language plpgsql security definer set search_path = public as $$
declare e json; q json; tid bigint; cid bigint;
begin
  perform pg_advisory_xact_lock(hashtext('elio_creditos_' || u::text));
  q := public.elio_cupo_agente(u, t);
  if (q->>'tope')::int = 0 then raise exception 'PLAN|%', q->>'plan'; end if;
  if (q->>'usados')::int >= (q->>'tope')::int and not public.elio_pruebas_libre(u, case when t = 'imagen' then 'imagenes_semana' else 'agente_semana' end) then raise exception 'CUPO|%', q->>'renueva'; end if;
  if exists (select 1 from public.tareas_agente where usuario = u and estado = 'en_curso' and creado > now() - interval '5 minutes') then raise exception 'OCUPADO|'; end if;
  e := public.elio_creditos(u);
  -- Las imágenes no revisan la ventana de 5 horas, solo la semana
  if t <> 'imagen' and (e->>'ventana_usado')::int + cr > (e->>'ventana_max')::int and not public.elio_pruebas_libre(u, 'creditos_5h') then raise exception 'VENTANA|%', coalesce(e->>'ventana_renueva', ''); end if;
  if (e->>'semana_usado')::int + cr > (e->>'semana_max')::int and not public.elio_pruebas_libre(u, 'creditos_semana') then raise exception 'SEMANA|%', e->>'semana_renueva'; end if;
  insert into public.consumo (usuario, motor, funcion, creditos) values (u, m, case when t = 'imagen' then 'imagen' else 'agente' end, cr) returning consumo.id into cid;
  insert into public.tareas_agente (usuario, tipo, titulo, entrada, consumo) values (u, t, left(titulo, 200), entrada, cid) returning tareas_agente.id into tid;
  return json_build_object('tarea', tid, 'consumo', cid);
end $$;
revoke all on function public.elio_reservar_agente(uuid, text, text, jsonb, text, int) from public, anon, authenticated;

-- elio_reservar_imagen (versión 48): tope del día y de la semana se saltan con imagenes_dia / imagenes_semana (el de «Pro alta» y la bolsa quedan igual)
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
  if (q->'dia'->>'usadas')::int >= (q->'dia'->>'tope')::int and not public.elio_pruebas_libre(u, 'imagenes_dia') then raise exception 'CUPO_DIA|%', q->'dia'->>'renueva'; end if;
  if (q->'semana'->>'usadas')::int >= (q->'semana'->>'tope')::int and not public.elio_pruebas_libre(u, 'imagenes_semana') then raise exception 'CUPO|%', q->'semana'->>'renueva'; end if;
  if cal = 'pro_alta' and (q->'alta'->>'usadas')::int >= (q->'alta'->>'tope')::int then raise exception 'ALTA|%', q->'alta'->>'renueva'; end if;
  -- Bolsa del mes: el Diseño Pro sale sin créditos mientras quede bolsa
  if cal = 'diseno_pro' and (q->'bolsa'->>'usadas')::int < (q->'bolsa'->>'tope')::int then de_bolsa := true; cr := 0; end if;
  r := public.elio_reservar_agente(u, 'imagen', coalesce(nullif(left(prompt_corto, 200), ''), 'Imagen'),
    jsonb_build_object('calidad', cal, 'bolsa', de_bolsa), 'orbita', cr);
  return json_build_object('tarea', r->>'tarea', 'consumo', r->>'consumo', 'calidad', cal, 'creditos', cr, 'bolsa', de_bolsa);
end $$;
revoke all on function public.elio_reservar_imagen(uuid, text, text) from public, anon, authenticated;

-- elio_reservar_juicio (versión 30): cupo con debates_semana; ventana y semana con creditos_5h / creditos_semana
create or replace function public.elio_reservar_juicio(u uuid, idea text, m text, cr int) returns json
language plpgsql security definer set search_path = public as $$
declare e json; q json; jid bigint; cid bigint;
begin
  perform pg_advisory_xact_lock(hashtext('elio_creditos_' || u::text));
  q := public.elio_cupo_juicios(u);
  if (q->>'tope')::int = 0 then raise exception 'PLAN|libre'; end if;
  if (q->>'usados')::int >= (q->>'tope')::int and not public.elio_pruebas_libre(u, 'debates_semana') then raise exception 'CUPO|%', q->>'renueva'; end if;
  if exists (select 1 from public.juicios where usuario = u and estado = 'en_curso' and creado > now() - interval '5 minutes') then raise exception 'OCUPADO|'; end if;
  e := public.elio_creditos(u);
  if (e->>'ventana_usado')::int + cr > (e->>'ventana_max')::int and not public.elio_pruebas_libre(u, 'creditos_5h') then raise exception 'VENTANA|%', coalesce(e->>'ventana_renueva', ''); end if;
  if (e->>'semana_usado')::int + cr > (e->>'semana_max')::int and not public.elio_pruebas_libre(u, 'creditos_semana') then raise exception 'SEMANA|%', e->>'semana_renueva'; end if;
  insert into public.consumo (usuario, motor, funcion, creditos) values (u, m, 'tribunal', cr) returning consumo.id into cid;
  insert into public.juicios (usuario, idea, creditos) values (u, left(idea, 3000), cr) returning juicios.id into jid;
  return json_build_object('juicio', jid, 'consumo', cid);
end $$;
revoke all on function public.elio_reservar_juicio(uuid, text, text, int) from public, anon, authenticated;

-- elio_reservar_tesis (versión 31): cupo con tesis_semana; ventana y semana con creditos_5h / creditos_semana
create or replace function public.elio_reservar_tesis(u uuid, carrera text, entrada jsonb, m text, cr int) returns json
language plpgsql security definer set search_path = public as $$
declare e json; q json; tid bigint; cid bigint;
begin
  perform pg_advisory_xact_lock(hashtext('elio_creditos_' || u::text));
  q := public.elio_cupo_tesis(u);
  if (q->>'usados')::int >= (q->>'tope')::int and not public.elio_pruebas_libre(u, 'tesis_semana') then raise exception 'CUPO|%', q->>'renueva'; end if;
  if exists (select 1 from public.temas_tesis where usuario = u and estado = 'en_curso' and creado > now() - interval '3 minutes') then raise exception 'OCUPADO|'; end if;
  e := public.elio_creditos(u);
  if (e->>'ventana_usado')::int + cr > (e->>'ventana_max')::int and not public.elio_pruebas_libre(u, 'creditos_5h') then raise exception 'VENTANA|%', coalesce(e->>'ventana_renueva', ''); end if;
  if (e->>'semana_usado')::int + cr > (e->>'semana_max')::int and not public.elio_pruebas_libre(u, 'creditos_semana') then raise exception 'SEMANA|%', e->>'semana_renueva'; end if;
  insert into public.consumo (usuario, motor, funcion, creditos) values (u, m, 'tesis', cr) returning consumo.id into cid;
  insert into public.temas_tesis (usuario, carrera, entrada) values (u, left(carrera, 160), entrada) returning temas_tesis.id into tid;
  return json_build_object('tema', tid, 'consumo', cid);
end $$;
revoke all on function public.elio_reservar_tesis(uuid, text, jsonb, text, int) from public, anon, authenticated;

-- Comprobación: todas en «true»
select 'tabla_con_rls' as que, (select rowsecurity from pg_tables where schemaname = 'public' and tablename = 'elio_modo_pruebas') as ok
union all select 'una_sola_fila', (select count(*) from public.elio_modo_pruebas) = 1
union all select 'libre_falso_uuid_al_azar', not public.elio_pruebas_libre(gen_random_uuid(), 'creditos_5h')
union all select 'sin_permisos_anon_auth',
  not has_function_privilege('anon', 'public.elio_pruebas_libre(uuid,text)', 'execute') and not has_function_privilege('authenticated', 'public.elio_pruebas_libre(uuid,text)', 'execute')
  and not has_function_privilege('anon', 'public.elio_puente_pruebas_ver()', 'execute') and not has_function_privilege('authenticated', 'public.elio_puente_pruebas_ver()', 'execute')
  and not has_function_privilege('anon', 'public.elio_puente_pruebas_guardar(text[],int,numeric,text,text)', 'execute') and not has_function_privilege('authenticated', 'public.elio_puente_pruebas_guardar(text[],int,numeric,text,text)', 'execute')
  and not has_function_privilege('anon', 'public.elio_puente_pruebas_apagar(text,text)', 'execute') and not has_function_privilege('authenticated', 'public.elio_puente_pruebas_apagar(text,text)', 'execute')
union all select 'check_registro_acepta_nuevas',
  pg_get_constraintdef((select oid from pg_constraint where conname = 'admin_registro_accion_check' and conrelid = 'public.admin_registro'::regclass)) like '%pruebas_guardar%'
  and pg_get_constraintdef((select oid from pg_constraint where conname = 'admin_registro_accion_check' and conrelid = 'public.admin_registro'::regclass)) like '%pruebas_apagar%'
  and pg_get_constraintdef((select oid from pg_constraint where conname = 'admin_registro_accion_check' and conrelid = 'public.admin_registro'::regclass)) like '%eliminar_pedido%'
  and pg_get_constraintdef((select oid from pg_constraint where conname = 'admin_registro_accion_check' and conrelid = 'public.admin_registro'::regclass)) like '%invitar%'
union all select 'reservas_con_salto',
  pg_get_functiondef('public.elio_reservar(uuid,text,int)'::regprocedure) like '%elio_pruebas_libre%'
  and pg_get_functiondef('public.elio_reservar_agente(uuid,text,text,jsonb,text,int)'::regprocedure) like '%elio_pruebas_libre%'
  and pg_get_functiondef('public.elio_reservar_imagen(uuid,text,text)'::regprocedure) like '%elio_pruebas_libre%'
  and pg_get_functiondef('public.elio_reservar_juicio(uuid,text,text,int)'::regprocedure) like '%elio_pruebas_libre%'
  and pg_get_functiondef('public.elio_reservar_tesis(uuid,text,jsonb,text,int)'::regprocedure) like '%elio_pruebas_libre%'
union all select 'topes_imagen_intactos', pg_get_functiondef('public.elio_cupo_imagen(uuid)'::regprocedure) like '%when ''ultra'' then 55 when ''pro'' then 38 when ''impulso'' then 24 else 4%'
union all select 'bolsa_20_40', pg_get_functiondef('public.elio_cupo_imagen(uuid)'::regprocedure) like '%when ''ultra'' then (case when public.elio_comparte(u) then 20 else 40 end) when ''pro'' then 20 else 0 end%'
union all select 'bolsa_sin_creditos', pg_get_functiondef('public.elio_reservar_imagen(uuid,text,text)'::regprocedure) like '%de_bolsa := true; cr := 0;%'
union all select 'ventana_sin_imagen', pg_get_functiondef('public.elio_creditos(uuid)'::regprocedure) like '%funcion in (''chat'', ''tribunal'', ''tesis'', ''agente'') and creado > now()%'
union all select 'permisos_reservar_cerrados', not has_function_privilege('authenticated', 'public.elio_reservar_imagen(uuid,text,text)', 'execute')
  and not has_function_privilege('authenticated', 'public.elio_creditos(uuid)', 'execute')
  and not has_function_privilege('authenticated', 'public.elio_reservar_agente(uuid,text,text,jsonb,text,int)', 'execute');
