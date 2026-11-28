-- ELIO · Versión 36 (28-nov-2026): eliminar una cuenta desde la consola (R-201), con código al correo del dueño.
--  Pedido del usuario: «eliminar … pero que sea con un código que llega a mi correo … al institucional. El correo propio de Randy».
--  - El código (6 dígitos) llega SIEMPRE a rrios@flexgogroup.com: está fijo aquí, la consola no puede cambiar el destino.
--  - Vence en 10 minutos, 5 intentos como máximo, un código a la vez por cuenta. Se guarda solo su huella (hash).
--  - No se pueden eliminar cuentas de administrador. Todo queda en admin_registro (con el correo tapado).
--  - Eliminar borra la cuenta y todo lo suyo (chats, memoria, archivos, pagos), porque las tablas están en «cascada».
-- Se ejecuta en el SQL Editor del proyecto «elio». Se puede repetir sin daño.

alter table public.admin_registro drop constraint if exists admin_registro_accion_check;
alter table public.admin_registro add constraint admin_registro_accion_check
  check (accion in ('activar_plan', 'extender', 'creditos', 'pausar', 'reactivar', 'invitar', 'eliminar_pedido', 'eliminar'));

create table if not exists public.eliminaciones_pendientes (
  usuario uuid primary key references auth.users on delete cascade,
  codigo_hash text not null,
  vence timestamptz not null,
  intentos int not null default 0,
  creado timestamptz not null default now()
);
alter table public.eliminaciones_pendientes enable row level security;   -- sin políticas: solo el servidor

-- Paso 1: pedir el código (llega al correo institucional del dueño)
create or replace function public.elio_puente_eliminar_pedir(u uuid, quien text, id_peticion text) returns json
language plpgsql security definer set search_path = public as $$
declare correo text; tapado text; nombre_u text; cod text; destino constant text := 'rrios@flexgogroup.com';
begin
  select au.email, p.nombre into correo, nombre_u from auth.users au join public.perfiles p on p.id = au.id where au.id = u;
  if correo is null then raise exception 'USUARIO'; end if;
  if (select es_admin from public.perfiles where id = u) then raise exception 'ADMIN'; end if;
  if exists (select 1 from public.eliminaciones_pendientes where usuario = u and creado > now() - interval '1 minute') then raise exception 'ESPERA'; end if;
  tapado := left(split_part(correo, '@', 1), 2) || '***@' || split_part(correo, '@', 2);
  cod := lpad(((('x' || encode(extensions.gen_random_bytes(4), 'hex'))::bit(32)::bigint) % 1000000)::text, 6, '0');
  insert into public.eliminaciones_pendientes (usuario, codigo_hash, vence)
    values (u, encode(extensions.digest('elio-eliminar|' || u::text || '|' || cod, 'sha256'), 'hex'), now() + interval '10 minutes')
    on conflict (usuario) do update set codigo_hash = excluded.codigo_hash, vence = excluded.vence, intentos = 0, creado = now();
  perform public.elio_correo(destino, 'Código para eliminar una cuenta de Elio: ' || cod,
    '<div style="font-family:Arial,Helvetica,sans-serif;max-width:560px;margin:0 auto;color:#102449;line-height:1.55"><p>Se pidió <b>eliminar</b> esta cuenta de Elio desde la consola:</p><p><b>' || public.elio_html(coalesce(nombre_u, '')) || '</b> · ' || public.elio_html(tapado) || '</p><p style="font-size:28px;letter-spacing:6px;font-weight:bold">' || cod || '</p><p>El código vence en 10 minutos. Al confirmarlo se borran la cuenta y todo lo suyo (chats, memoria y archivos), y no se puede deshacer.</p><p style="font-size:12px;color:#5b6b85">Si no fuiste tú, no hagas nada: sin este código no se elimina nada.</p></div>',
    'Se pidió eliminar esta cuenta de Elio desde la consola: ' || coalesce(nombre_u, '') || ' · ' || tapado || E'\n\nCódigo: ' || cod || E'\n\nVence en 10 minutos. Al confirmarlo se borra todo y no se puede deshacer. Si no fuiste tú, no hagas nada.',
    'elio-eliminar');
  insert into public.admin_registro (quien, accion, usuario, detalle, id_peticion)
    values (left(quien, 80), 'eliminar_pedido', u, json_build_object('correo', tapado), id_peticion)
    on conflict (id_peticion) do nothing;
  return json_build_object('ok', true, 'enviado_a', 'rr***@flexgogroup.com', 'vence', now() + interval '10 minutes');
end $$;
revoke all on function public.elio_puente_eliminar_pedir(uuid, text, text) from public, anon, authenticated;

-- Paso 2: confirmar con el código. Si es correcto, devuelve ok y el servidor borra la cuenta (auth) en ese momento.
create or replace function public.elio_puente_eliminar_validar(u uuid, codigo text, quien text, id_peticion text) returns json
language plpgsql security definer set search_path = public as $$
declare e public.eliminaciones_pendientes; tapado text;
begin
  select * into e from public.eliminaciones_pendientes where usuario = u for update;
  if not found then raise exception 'SIN_CODIGO'; end if;
  if e.vence < now() then delete from public.eliminaciones_pendientes where usuario = u; raise exception 'CODIGO_VENCIDO'; end if;
  if e.intentos >= 5 then delete from public.eliminaciones_pendientes where usuario = u; raise exception 'INTENTOS'; end if;
  if coalesce(codigo, '') !~ '^\d{6}$' or encode(extensions.digest('elio-eliminar|' || u::text || '|' || codigo, 'sha256'), 'hex') <> e.codigo_hash then
    update public.eliminaciones_pendientes set intentos = intentos + 1 where usuario = u;
    raise exception 'CODIGO';
  end if;
  if (select es_admin from public.perfiles where id = u) then raise exception 'ADMIN'; end if;
  select left(split_part(email, '@', 1), 2) || '***@' || split_part(email, '@', 2) into tapado from auth.users where id = u;
  delete from public.eliminaciones_pendientes where usuario = u;
  insert into public.admin_registro (quien, accion, usuario, detalle, id_peticion)
    values (left(quien, 80), 'eliminar', null, json_build_object('correo', tapado, 'id', u), id_peticion)
    on conflict (id_peticion) do nothing;
  return json_build_object('ok', true, 'correo', tapado);
end $$;
revoke all on function public.elio_puente_eliminar_validar(uuid, text, text, text) from public, anon, authenticated;

-- Comprobación: 4 filas en «true»
select 'pendientes_rls' as que, (select rowsecurity from pg_tables where schemaname='public' and tablename='eliminaciones_pendientes') as ok
union all select 'registro_acepta_eliminar', pg_get_constraintdef((select oid from pg_constraint where conname='admin_registro_accion_check')) like '%eliminar%'
union all select 'pedir_no_publico', not has_function_privilege('authenticated', 'public.elio_puente_eliminar_pedir(uuid,text,text)', 'execute')
union all select 'destino_fijo', pg_get_functiondef('public.elio_puente_eliminar_pedir(uuid,text,text)'::regprocedure) like '%rrios@flexgogroup.com%';
