-- ELIO · Versión 45 (3-dic-2026): plan nuevo «Pro» (id interno 'pro', S/ 99.99 con IGV). SE CORRE DESPUÉS DE LA 44.
--  Orden de planes: Libre · Plus (id 'impulso') · Pro (id 'pro') · Ultra. Los ids y precios de los planes que ya existen NO cambian.
--  Pro: 100 créditos cada 5 h y 540 por semana · los 4 niveles (incluye Ultra Pro 4.1) · imágenes 20 por día y 70 por semana (solo Básica, 14 créditos)
--       presentaciones 6 · revisar Excel 5 · investigación profunda 5 · debates 3 · temas de tesis 8 por semana · 3 dispositivos · sin Ultra para 2 ni Mis proyectos.
--  Lo que la ficha no fija (tareas de Mi día, referencias, aprendizajes, recuerdos) queda igual que Plus.
--  La prueba gratis (3 días de Plus), la gracia de 3 días y los avisos de pago NO cambian: ya sirven con 'pro'.
--  Se parte siempre de la ÚLTIMA versión de cada función (limites: 13 · max_dispositivos: 15 · precio: 14 · cupo_agente y cupo_imagen: 44 ·
--  cupo_juicios: 30 · cupo_tesis: 31 · puente_activar: 34 · mi_dia: 6 · recuerdos: 29 · referencias: 13 · aprendizajes: 7).
-- Se ejecuta en el SQL Editor del proyecto «elio». Se puede repetir sin daño.

-- ---------- 1) Los checks de «plan» aceptan 'pro' ----------
do $$
declare r record;
begin
  for r in
    select c.conrelid::regclass::text as t, c.conname
    from pg_constraint c
    where c.contype = 'c'
      and c.conrelid in (select oid from pg_class where oid in (to_regclass('public.perfiles'), to_regclass('public.pagos'), to_regclass('public.mejora_muestras')))
      and pg_get_constraintdef(c.oid) like '%plan%' and pg_get_constraintdef(c.oid) like '%impulso%'
  loop
    execute format('alter table %s drop constraint %I', r.t, r.conname);
  end loop;
end $$;
alter table public.perfiles add constraint perfiles_plan_check check (plan in ('libre','impulso','pro','ultra'));
alter table public.pagos add constraint pagos_plan_check check (plan in ('impulso','pro','ultra'));
do $$
begin
  if to_regclass('public.mejora_muestras') is not null then
    alter table public.mejora_muestras add constraint mejora_muestras_plan_check check (plan in ('libre','impulso','pro','ultra'));
  end if;
end $$;

-- ---------- 2) Precio (el monto de cada aviso de pago lo pone la base) ----------
create or replace function public.elio_precio(p text) returns numeric
language sql immutable as $$ select case p when 'ultra' then 159.99 when 'pro' then 99.99 when 'impulso' then 56.99 else 0 end $$;

-- ---------- 3) Créditos y niveles ----------
create or replace function public.elio_limites(p text) returns json
language sql immutable as $$
  select case p
    when 'ultra' then '{"ventana":150,"semana":780,"motores":["chispa","pulso","orbita","cumbre"]}'::json
    when 'pro' then '{"ventana":100,"semana":540,"motores":["chispa","pulso","orbita","cumbre"]}'::json
    when 'impulso' then '{"ventana":60,"semana":340,"motores":["chispa","pulso","orbita"]}'::json
    else '{"ventana":10,"semana":40,"motores":["chispa"]}'::json end
$$;

-- ---------- 4) Dispositivos ----------
create or replace function public.elio_max_dispositivos(u uuid) returns int
language sql stable security definer set search_path = public as $$
  select case public.elio_plan(u) when 'ultra' then 2 when 'pro' then 3 when 'impulso' then 3 else 2 end
$$;
revoke all on function public.elio_max_dispositivos(uuid) from public, anon, authenticated;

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
      when t = 'imagen' then (case p.plan when 'ultra' then 120 when 'pro' then 70 when 'impulso' then 40 else 4 end)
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
    'semana', json_build_object('usadas', c.semana, 'tope', case p.plan when 'ultra' then 120 when 'pro' then 70 when 'impulso' then 40 else 4 end,
      'renueva', t.sem_ini + interval '7 days'),
    'alta', json_build_object('usadas', c.alta, 'tope', case p.plan when 'ultra' then 3 else 0 end,
      'renueva', t.sem_ini + interval '7 days'))
  from p, t, c
$$;
revoke all on function public.elio_cupo_imagen(uuid) from public, anon, authenticated;
-- elio_reservar_imagen (44) NO cambia: solo 'ultra' puede pedir 'pro' o 'pro_alta'; Pro recibe 'basica' (14 créditos).

-- ---------- 7) Debates y temas de tesis (por semana) ----------
create or replace function public.elio_cupo_juicios(u uuid) returns json
language sql stable security definer set search_path = public as $$
  with p as (select public.elio_plan(u) as plan),
  semana as (select (date_trunc('week', (now() at time zone 'America/Lima')) at time zone 'America/Lima') as ini)
  select json_build_object(
    'plan', p.plan,
    'tope', case p.plan when 'ultra' then 5 when 'pro' then 3 when 'impulso' then 2 else 0 end,
    'usados', (select count(*) from public.juicios j, semana s where j.usuario = u and j.creado >= s.ini and j.estado <> 'fallo'),
    'renueva', (select (ini + interval '7 days') from semana))
  from p
$$;
revoke all on function public.elio_cupo_juicios(uuid) from public, anon, authenticated;

create or replace function public.elio_cupo_tesis(u uuid) returns json
language sql stable security definer set search_path = public as $$
  with p as (select public.elio_plan(u) as plan),
  semana as (select (date_trunc('week', (now() at time zone 'America/Lima')) at time zone 'America/Lima') as ini)
  select json_build_object(
    'plan', p.plan,
    'tope', case p.plan when 'ultra' then 10 when 'pro' then 8 when 'impulso' then 5 else 1 end,
    'usados', (select count(*) from public.temas_tesis t, semana s where t.usuario = u and t.creado >= s.ini and t.estado <> 'fallo'),
    'renueva', (select (ini + interval '7 days') from semana))
  from p
$$;
revoke all on function public.elio_cupo_tesis(uuid) from public, anon, authenticated;

-- ---------- 8) Topes que la ficha no fija: Pro igual que Plus ----------
create or replace function public.elio_tope_recuerdos(u uuid) returns int
language sql stable security definer set search_path = public as $$
  select case public.elio_plan(u) when 'ultra' then 150 when 'pro' then 60 when 'impulso' then 60 else 15 end
$$;
revoke all on function public.elio_tope_recuerdos(uuid) from public, anon, authenticated;

create or replace function public.elio_cupo_referencias() returns trigger
language plpgsql security definer set search_path = public as $$
declare tope int := (case public.elio_plan(new.usuario) when 'ultra' then 1000 when 'pro' then 300 when 'impulso' then 300 else 10 end);
begin
  if (select count(*) from public.referencias where usuario = new.usuario) >= tope then
    raise exception 'Llegaste a % referencias guardadas, el máximo de tu plan. Borra alguna o sube de plan.', tope;
  end if;
  return new;
end $$;
revoke all on function public.elio_cupo_referencias() from public, anon, authenticated;

create or replace function public.elio_cupo_aprendizajes() returns trigger
language plpgsql security definer set search_path = public as $$
declare tope int := case public.elio_plan(new.usuario) when 'ultra' then 1000 when 'pro' then 300 when 'impulso' then 300 else 20 end;
begin
  if (select count(*) from public.aprendizajes where usuario = new.usuario) >= tope then
    raise exception 'Llegaste a % aprendizajes guardados, el máximo de tu plan. Borra alguno o sube de plan.', tope;
  end if;
  return new;
end $$;
revoke all on function public.elio_cupo_aprendizajes() from public, anon, authenticated;

create or replace function public.elio_cupo_tareas() returns trigger
language plpgsql security definer set search_path = public as $$
declare tope int := case public.elio_plan(new.usuario) when 'ultra' then 500 when 'pro' then 200 when 'impulso' then 200 else 20 end;
begin
  if (select count(*) from public.tareas where usuario = new.usuario and not hecha) >= tope then
    raise exception 'Tienes % tareas pendientes, el máximo de tu plan. Marca algunas como hechas o bórralas.', tope;
  end if;
  return new;
end $$;
revoke all on function public.elio_cupo_tareas() from public, anon, authenticated;

-- Mi día: el correo de la mañana y el estado también para Pro
create or replace function public.elio_mi_dia_correo(activar boolean) returns void
language plpgsql security definer set search_path = public as $$
begin
  if activar and public.elio_plan(auth.uid()) not in ('impulso','pro','ultra') then
    raise exception 'El resumen de cada mañana está en los planes Plus, Pro y Ultra.';
  end if;
  update public.perfiles set mi_dia_correo = activar where id = auth.uid();
end $$;
revoke all on function public.elio_mi_dia_correo(boolean) from public, anon;
grant execute on function public.elio_mi_dia_correo(boolean) to authenticated;

create or replace function public.elio_mi_dia_estado() returns json
language sql stable security definer set search_path = public as $$
  select json_build_object(
    'correo', p.mi_dia_correo,
    'plan', public.elio_plan(p.id),
    'tope', case public.elio_plan(p.id) when 'ultra' then 500 when 'pro' then 200 when 'impulso' then 200 else 20 end,
    'hoy', public.elio_hoy())
  from public.perfiles p where p.id = auth.uid()
$$;
revoke all on function public.elio_mi_dia_estado() from public, anon;
grant execute on function public.elio_mi_dia_estado() to authenticated;

-- El resumen de las 7:00 (SQL 6): se toma la definición que está en la base y solo se agrega 'pro' a la lista de planes
do $$
declare d text := pg_get_functiondef('public.elio_enviar_mi_dia()'::regprocedure);
begin
  if d like '%in (''impulso'',''ultra'')%' then
    execute replace(d, 'in (''impulso'',''ultra'')', 'in (''impulso'',''pro'',''ultra'')');
  end if;
end $$;
revoke all on function public.elio_enviar_mi_dia() from public, anon, authenticated;

-- ---------- 9) Consola: activar un plan (SQL 34) acepta 'pro' ----------
create or replace function public.elio_puente_activar(u uuid, plan_n text, meses int, monto numeric, medio text, operacion text, quien text, id_peticion text) returns json
language plpgsql security definer set search_path = public as $$
declare pf public.perfiles; nuevo date; op text := left(trim(coalesce(operacion, '')), 30);
begin
  if plan_n not in ('impulso', 'pro', 'ultra') then raise exception 'PLAN'; end if;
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

-- Comprobación: 14 filas en «true»
select 'check_perfiles_acepta_pro' as que, pg_get_constraintdef((select oid from pg_constraint where conname = 'perfiles_plan_check' and conrelid = 'public.perfiles'::regclass)) like '%''pro''%' as ok
union all select 'check_pagos_acepta_pro', pg_get_constraintdef((select oid from pg_constraint where conname = 'pagos_plan_check' and conrelid = 'public.pagos'::regclass)) like '%''pro''%'
union all select 'precio_pro_99_99', public.elio_precio('pro') = 99.99 and public.elio_precio('impulso') = 56.99 and public.elio_precio('ultra') = 159.99
union all select 'limites_pro_100_540_cumbre',
  (public.elio_limites('pro')->>'ventana')::int = 100 and (public.elio_limites('pro')->>'semana')::int = 540 and (public.elio_limites('pro')->'motores')::jsonb ? 'cumbre'
union all select 'limites_plus_ultra_sin_cambio',
  (public.elio_limites('impulso')->>'semana')::int = 340 and not (public.elio_limites('impulso')->'motores')::jsonb ? 'cumbre' and (public.elio_limites('ultra')->>'semana')::int = 780
union all select 'dispositivos_pro_3', pg_get_functiondef('public.elio_max_dispositivos(uuid)'::regprocedure) like '%when ''pro'' then 3%'
union all select 'cupo_agente_pro',
  pg_get_functiondef('public.elio_cupo_agente(uuid,text)'::regprocedure) like '%when ''ultra'' then 10 when ''pro'' then 6 when ''impulso'' then 3 else 0%'
  and pg_get_functiondef('public.elio_cupo_agente(uuid,text)'::regprocedure) like '%when ''ultra'' then 10 when ''pro'' then 5 else 0%'
  and pg_get_functiondef('public.elio_cupo_agente(uuid,text)'::regprocedure) like '%when ''ultra'' then 120 when ''pro'' then 70 when ''impulso'' then 40 else 4%'
union all select 'cupo_imagen_pro_20_70',
  pg_get_functiondef('public.elio_cupo_imagen(uuid)'::regprocedure) like '%when ''ultra'' then 30 when ''pro'' then 20 when ''impulso'' then 10 else 2%'
  and pg_get_functiondef('public.elio_cupo_imagen(uuid)'::regprocedure) like '%when ''ultra'' then 120 when ''pro'' then 70 when ''impulso'' then 40 else 4%'
union all select 'pro_alta_y_pro_solo_ultra',
  pg_get_functiondef('public.elio_cupo_imagen(uuid)'::regprocedure) like '%when ''ultra'' then 3 else 0%'
  and pg_get_functiondef('public.elio_reservar_imagen(uuid,text,text)'::regprocedure) like '%when plan = ''ultra'' and calidad in (''pro_alta'', ''high'')%'
union all select 'debates_3_tesis_8',
  pg_get_functiondef('public.elio_cupo_juicios(uuid)'::regprocedure) like '%when ''ultra'' then 5 when ''pro'' then 3 when ''impulso'' then 2%'
  and pg_get_functiondef('public.elio_cupo_tesis(uuid)'::regprocedure) like '%when ''ultra'' then 10 when ''pro'' then 8 when ''impulso'' then 5%'
union all select 'mi_dia_y_consola_con_pro',
  pg_get_functiondef('public.elio_enviar_mi_dia()'::regprocedure) like '%''impulso'',''pro'',''ultra''%'
  and pg_get_functiondef('public.elio_puente_activar(uuid,text,integer,numeric,text,text,text,text)'::regprocedure) like '%(''impulso'', ''pro'', ''ultra'')%'
union all select 'permisos_cerrados_cupos',
  not has_function_privilege('authenticated', 'public.elio_cupo_agente(uuid,text)', 'execute') and not has_function_privilege('anon', 'public.elio_cupo_agente(uuid,text)', 'execute')
  and not has_function_privilege('authenticated', 'public.elio_cupo_imagen(uuid)', 'execute') and not has_function_privilege('anon', 'public.elio_cupo_imagen(uuid)', 'execute')
  and not has_function_privilege('authenticated', 'public.elio_reservar_imagen(uuid,text,text)', 'execute') and not has_function_privilege('anon', 'public.elio_reservar_imagen(uuid,text,text)', 'execute')
  and not has_function_privilege('authenticated', 'public.elio_cupo_juicios(uuid)', 'execute') and not has_function_privilege('authenticated', 'public.elio_cupo_tesis(uuid)', 'execute')
union all select 'permisos_cerrados_consola',
  not has_function_privilege('authenticated', 'public.elio_puente_activar(uuid,text,integer,numeric,text,text,text,text)', 'execute')
  and not has_function_privilege('anon', 'public.elio_puente_activar(uuid,text,integer,numeric,text,text,text,text)', 'execute')
union all select 'permisos_cerrados_otros',
  not has_function_privilege('authenticated', 'public.elio_max_dispositivos(uuid)', 'execute') and not has_function_privilege('authenticated', 'public.elio_enviar_mi_dia()', 'execute')
  and not has_function_privilege('authenticated', 'public.elio_tope_recuerdos(uuid)', 'execute');
