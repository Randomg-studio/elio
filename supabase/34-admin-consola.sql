-- ELIO · Versión 34 (28-nov-2026): administrar Elio desde la consola madre (R-201) + arreglo de créditos.
--  Pedido del usuario: «si yo quiero activar de un correo, de un usuario, su plan en Elio, debo de poder hacerlo…
--  si un usuario me yapea a mí, yo vengo y lo activo acá y no pasa por pasarela».
--  - Acciones para el puente firmado (resenas-puente): listar/buscar usuarios, ver detalle, activar plan con pago manual,
--    extender vencimiento, créditos de cortesía, pausar/reactivar e invitar por correo (sin contraseñas).
--  - Todo queda en «admin_registro» con actor «consola». Las acciones que cambian algo exigen un id de petición único
--    (si llega dos veces, no se repite). Nunca se exponen conversaciones.
--  - ARREGLO: los créditos del debate, el tema de tesis y el modo agente ahora sí se descuentan del saldo del plan.
--  - Los créditos de cortesía valen hasta el fin de la semana (se suman al cupo de 5 horas y al semanal).
--  - Pausar deja el plan en Libre hasta reactivar (no se pierde la fecha de vencimiento).
-- Se ejecuta en el SQL Editor del proyecto «elio». Se puede repetir sin daño.

alter table public.perfiles add column if not exists pausado boolean not null default false;
alter table public.perfiles add column if not exists pausado_motivo text check (length(pausado_motivo) <= 200);

create table if not exists public.admin_registro (
  id bigserial primary key,
  actor text not null default 'consola' check (actor in ('consola', 'elio_admin')),
  quien text check (length(quien) <= 80),
  accion text not null check (accion in ('activar_plan', 'extender', 'creditos', 'pausar', 'reactivar', 'invitar')),
  usuario uuid references auth.users on delete set null,
  detalle jsonb not null default '{}'::jsonb,
  id_peticion text unique check (length(id_peticion) between 8 and 80),
  creado timestamptz not null default now()
);
create index if not exists admin_registro_usuario on public.admin_registro (usuario, creado desc);
alter table public.admin_registro enable row level security;   -- sin políticas: solo el servidor

create table if not exists public.creditos_cortesia (
  id bigserial primary key,
  usuario uuid not null references auth.users on delete cascade,
  cantidad int not null check (cantidad between 1 and 5000),
  motivo text check (length(motivo) <= 200),
  semana timestamptz not null default public.elio_inicio_semana(),
  creado timestamptz not null default now()
);
create index if not exists cortesia_usuario on public.creditos_cortesia (usuario, semana);
alter table public.creditos_cortesia enable row level security;   -- sin políticas: solo el servidor

alter table public.pagos add column if not exists medio text check (medio in ('yape', 'plin', 'efectivo', 'otro', 'cortesia'));

-- Un plan pagado es el que tiene al menos un pago aprobado con monto (las cortesías no cuentan para la gracia)
create or replace function public.elio_es_pagado(u uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.pagos where usuario = u and estado = 'aprobado' and monto > 0)
$$;
revoke all on function public.elio_es_pagado(uuid) from public, anon, authenticated;

-- Plan propio: pausado = Libre hasta reactivar; con 3 días de gracia para planes pagados
create or replace function public.elio_plan_propio(u uuid) returns text
language sql stable security definer set search_path = public as $$
  select case
    when p.pausado then 'libre'
    when p.plan = 'libre' then 'libre'
    when p.plan_vence is null then 'libre'
    when p.plan_vence >= public.elio_hoy() then p.plan
    when public.elio_es_pagado(u) and p.plan_vence + 3 >= public.elio_hoy() then p.plan   -- gracia
    else 'libre' end
  from public.perfiles p where p.id = u
$$;
revoke all on function public.elio_plan_propio(uuid) from public, anon, authenticated;

-- Créditos: ARREGLO (también cuentan debate, tesis y agente) + cortesía de la semana
create or replace function public.elio_creditos(u uuid) returns json
language plpgsql stable security definer set search_path = public as $$
declare p text := public.elio_plan(u); l json := public.elio_limites(p);
  vmax int := (l->>'ventana')::int; smax int := (l->>'semana')::int; comp boolean := false;
  v int; s int; prox timestamptz; ini timestamptz := public.elio_inicio_semana(); prob int; extra int;
begin
  if p = 'ultra' and public.elio_comparte(u) then vmax := vmax / 2; smax := smax / 2; comp := true; end if;
  select coalesce(sum(cantidad), 0) into extra from public.creditos_cortesia where usuario = u and semana = ini;
  vmax := vmax + extra; smax := smax + extra;
  select coalesce(sum(creditos), 0), min(creado) + interval '5 hours' into v, prox
    from public.consumo where usuario = u and funcion in ('chat', 'tribunal', 'tesis', 'agente') and creado > now() - interval '5 hours';
  select coalesce(sum(creditos), 0) into s from public.consumo where usuario = u and funcion in ('chat', 'tribunal', 'tesis', 'agente') and creado >= ini;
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

-- ---------- Lectura para la consola (sin conversaciones) ----------
create or replace function public.elio_puente_estado_usuario(u uuid) returns text
language sql stable security definer set search_path = public as $$
  select case
    when p.pausado then 'pausado'
    when p.plan <> 'libre' and p.plan_vence is not null and public.elio_plan_propio(u) = 'libre' then 'vencido'
    when public.elio_plan(u) = 'libre' then 'libre'
    else 'activo' end
  from public.perfiles p where p.id = u
$$;
revoke all on function public.elio_puente_estado_usuario(uuid) from public, anon, authenticated;

create or replace function public.elio_puente_usuarios(q text, pagina int) returns json
language sql stable security definer set search_path = public as $$
  with base as (
    select p.id, p.nombre, u.email, p.plan, p.plan_vence, u.created_at
    from public.perfiles p join auth.users u on u.id = p.id
    where coalesce(trim(q), '') = '' or u.email ilike '%' || trim(q) || '%' or p.nombre ilike '%' || trim(q) || '%'
  ), pag as (
    select * from base order by created_at desc limit 50 offset greatest(0, coalesce(pagina, 1) - 1) * 50
  )
  select json_build_object('ok', true, 'total', (select count(*) from base), 'pagina', greatest(1, coalesce(pagina, 1)), 'usuarios', coalesce((select json_agg(json_build_object(
    'id', x.id, 'nombre', x.nombre,
    'correo_vista', left(split_part(x.email, '@', 1), 2) || '***@' || split_part(x.email, '@', 2),
    'plan', public.elio_plan(x.id), 'plan_propio', x.plan, 'vence', x.plan_vence,
    'estado', public.elio_puente_estado_usuario(x.id),
    'creditos_semana', (public.elio_creditos(x.id)->>'semana_max')::int,
    'creditos_usados', (public.elio_creditos(x.id)->>'semana_usado')::int,
    'creado', x.created_at) order by x.created_at desc) from pag x), '[]'::json))
$$;
revoke all on function public.elio_puente_usuarios(text, int) from public, anon, authenticated;

create or replace function public.elio_puente_usuario(u uuid) returns json
language sql stable security definer set search_path = public as $$
  select json_build_object('ok', true,
    'id', p.id, 'nombre', p.nombre, 'correo', au.email, 'plan', public.elio_plan(p.id), 'plan_propio', p.plan, 'vence', p.plan_vence,
    'estado', public.elio_puente_estado_usuario(p.id), 'pausado_motivo', p.pausado_motivo, 'creado', au.created_at,
    'creditos', public.elio_creditos(p.id),
    'pagos', coalesce((select json_agg(json_build_object('id', g.id, 'plan', g.plan, 'meses', g.meses, 'monto', g.monto, 'medio', g.medio, 'operacion', g.operacion, 'estado', g.estado, 'fecha', coalesce(g.revisado, g.creado)) order by g.creado desc)
                       from (select * from public.pagos where usuario = p.id order by creado desc limit 10) g), '[]'::json),
    'uso_30_dias', json_build_object(
      'creditos', (select coalesce(sum(creditos), 0) from public.consumo where usuario = p.id and creado > now() - interval '30 days'),
      'mensajes', (select count(*) from public.mensajes where usuario = p.id and rol = 'user' and creado > now() - interval '30 days'),
      'dias_activos', (select count(distinct (creado at time zone 'America/Lima')::date) from public.consumo where usuario = p.id and creado > now() - interval '30 days')),
    'registro', coalesce((select json_agg(json_build_object('accion', r.accion, 'quien', r.quien, 'detalle', r.detalle, 'fecha', r.creado) order by r.creado desc)
                          from (select * from public.admin_registro where usuario = p.id order by creado desc limit 20) r), '[]'::json))
  from public.perfiles p join auth.users au on au.id = p.id where p.id = u
$$;
revoke all on function public.elio_puente_usuario(uuid) from public, anon, authenticated;

-- ---------- Acciones (cada una: registro + id de petición único) ----------
create or replace function public.elio_puente_activar(u uuid, plan_n text, meses int, monto numeric, medio text, operacion text, quien text, id_peticion text) returns json
language plpgsql security definer set search_path = public as $$
declare pf public.perfiles; nuevo date; op text := left(trim(coalesce(operacion, '')), 30);
begin
  if plan_n not in ('impulso', 'ultra') then raise exception 'PLAN'; end if;
  if meses not between 1 and 12 then raise exception 'MESES'; end if;
  if medio not in ('yape', 'plin', 'efectivo', 'otro', 'cortesia') then raise exception 'MEDIO'; end if;
  if monto is null or monto < 0 or monto > 20000 then raise exception 'MONTO'; end if;
  if medio <> 'cortesia' and monto = 0 then raise exception 'MONTO'; end if;
  if length(op) < 4 then
    if medio in ('efectivo', 'cortesia') then op := upper(medio) || '-' || to_char(now() at time zone 'America/Lima', 'YYMMDDHH24MISS');
    else raise exception 'OPERACION'; end if;
  end if;
  if exists (select 1 from public.admin_registro where admin_registro.id_peticion = elio_puente_activar.id_peticion) then
    return json_build_object('ok', true, 'repetido', true, 'vence', (select plan_vence from public.perfiles where id = u));
  end if;
  if medio in ('yape', 'plin') and exists (select 1 from public.pagos where pagos.operacion = op and pagos.medio = elio_puente_activar.medio and estado = 'aprobado') then raise exception 'OPERACION_REPETIDA'; end if;
  select * into pf from public.perfiles where id = u for update;
  if not found then raise exception 'USUARIO'; end if;
  nuevo := greatest(coalesce(case when pf.plan = plan_n then pf.plan_vence end, public.elio_hoy()), public.elio_hoy()) + (30 * meses);
  update public.perfiles set plan = plan_n, plan_vence = nuevo, pausado = false, pausado_motivo = null where id = u;
  insert into public.pagos (usuario, plan, meses, monto, operacion, estado, nota, revisado, medio)
    values (u, plan_n, meses, monto, op, 'aprobado', left('Consola · ' || coalesce(quien, 'Dueño'), 200), now(), medio);
  insert into public.admin_registro (quien, accion, usuario, detalle, id_peticion)
    values (left(quien, 80), 'activar_plan', u, json_build_object('plan', plan_n, 'meses', meses, 'monto', monto, 'medio', medio, 'operacion', op, 'vence', nuevo), id_peticion);
  return json_build_object('ok', true, 'plan', plan_n, 'vence', nuevo);
end $$;
revoke all on function public.elio_puente_activar(uuid, text, int, numeric, text, text, text, text) from public, anon, authenticated;

create or replace function public.elio_puente_extender(u uuid, dias int, motivo text, quien text, id_peticion text) returns json
language plpgsql security definer set search_path = public as $$
declare pf public.perfiles; nuevo date;
begin
  if dias not between 1 and 90 then raise exception 'DIAS'; end if;
  if length(trim(coalesce(motivo, ''))) < 3 then raise exception 'MOTIVO'; end if;
  if exists (select 1 from public.admin_registro where admin_registro.id_peticion = elio_puente_extender.id_peticion) then
    return json_build_object('ok', true, 'repetido', true, 'vence', (select plan_vence from public.perfiles where id = u));
  end if;
  select * into pf from public.perfiles where id = u for update;
  if not found then raise exception 'USUARIO'; end if;
  if pf.plan = 'libre' then raise exception 'SIN_PLAN'; end if;
  nuevo := greatest(coalesce(pf.plan_vence, public.elio_hoy()), public.elio_hoy()) + dias;
  update public.perfiles set plan_vence = nuevo where id = u;
  insert into public.admin_registro (quien, accion, usuario, detalle, id_peticion)
    values (left(quien, 80), 'extender', u, json_build_object('dias', dias, 'motivo', left(motivo, 200), 'vence', nuevo), id_peticion);
  return json_build_object('ok', true, 'vence', nuevo);
end $$;
revoke all on function public.elio_puente_extender(uuid, int, text, text, text) from public, anon, authenticated;

create or replace function public.elio_puente_creditos(u uuid, cantidad int, motivo text, quien text, id_peticion text) returns json
language plpgsql security definer set search_path = public as $$
begin
  if cantidad not between 1 and 5000 then raise exception 'CANTIDAD'; end if;
  if length(trim(coalesce(motivo, ''))) < 3 then raise exception 'MOTIVO'; end if;
  if not exists (select 1 from public.perfiles where id = u) then raise exception 'USUARIO'; end if;
  if exists (select 1 from public.admin_registro where admin_registro.id_peticion = elio_puente_creditos.id_peticion) then return json_build_object('ok', true, 'repetido', true); end if;
  insert into public.creditos_cortesia (usuario, cantidad, motivo) values (u, cantidad, left(motivo, 200));
  insert into public.admin_registro (quien, accion, usuario, detalle, id_peticion)
    values (left(quien, 80), 'creditos', u, json_build_object('cantidad', cantidad, 'motivo', left(motivo, 200), 'validos_hasta', public.elio_inicio_semana() + interval '7 days'), id_peticion);
  return json_build_object('ok', true, 'cantidad', cantidad, 'validos_hasta', public.elio_inicio_semana() + interval '7 days');
end $$;
revoke all on function public.elio_puente_creditos(uuid, int, text, text, text) from public, anon, authenticated;

create or replace function public.elio_puente_pausar(u uuid, pausar boolean, motivo text, quien text, id_peticion text) returns json
language plpgsql security definer set search_path = public as $$
begin
  if length(trim(coalesce(motivo, ''))) < 3 then raise exception 'MOTIVO'; end if;
  if exists (select 1 from public.admin_registro where admin_registro.id_peticion = elio_puente_pausar.id_peticion) then return json_build_object('ok', true, 'repetido', true); end if;
  update public.perfiles set pausado = pausar, pausado_motivo = case when pausar then left(motivo, 200) end where id = u;
  if not found then raise exception 'USUARIO'; end if;
  insert into public.admin_registro (quien, accion, usuario, detalle, id_peticion)
    values (left(quien, 80), case when pausar then 'pausar' else 'reactivar' end, u, json_build_object('motivo', left(motivo, 200)), id_peticion);
  return json_build_object('ok', true, 'estado', public.elio_puente_estado_usuario(u));
end $$;
revoke all on function public.elio_puente_pausar(uuid, boolean, text, text, text) from public, anon, authenticated;

-- Invitar: el servidor crea la invitación de acceso (correo con enlace; nunca contraseñas) y luego llama a esto para el plan
create or replace function public.elio_puente_registrar_invitacion(u uuid, correo text, quien text, id_peticion text) returns void
language sql security definer set search_path = public as $$
  insert into public.admin_registro (quien, accion, usuario, detalle, id_peticion)
  values (left(quien, 80), 'invitar', u, json_build_object('correo', lower(correo)), id_peticion)
  on conflict (id_peticion) do nothing
$$;
revoke all on function public.elio_puente_registrar_invitacion(uuid, text, text, text) from public, anon, authenticated;

create or replace function public.elio_id_por_correo(correo text) returns uuid
language sql stable security definer set search_path = public as $$
  select id from auth.users where lower(email) = lower(trim(correo)) limit 1
$$;
revoke all on function public.elio_id_por_correo(text) from public, anon, authenticated;

-- Comprobación: 6 filas en «true»
select 'registro_rls' as que, (select rowsecurity from pg_tables where schemaname='public' and tablename='admin_registro') as ok
union all select 'cortesia_rls', (select rowsecurity from pg_tables where schemaname='public' and tablename='creditos_cortesia')
union all select 'creditos_cuentan_agente', pg_get_functiondef('public.elio_creditos(uuid)'::regprocedure) like '%''agente''%'
union all select 'pausa_en_plan', pg_get_functiondef('public.elio_plan_propio(uuid)'::regprocedure) like '%pausado%'
union all select 'activar_no_publico', not has_function_privilege('authenticated', 'public.elio_puente_activar(uuid,text,integer,numeric,text,text,text,text)', 'execute')
union all select 'usuarios_no_anon', not has_function_privilege('anon', 'public.elio_puente_usuarios(text,integer)', 'execute');
