-- 51: la IP del cliente no se puede falsificar (se puede correr más de una vez)
-- Regla: cf-connecting-ip; si no viene, x-real-ip; si no, el ÚLTIMO valor de x-forwarded-for; si nada, 'sin-ip'.

create or replace function public.elio_ip_cliente() returns text
language plpgsql stable security definer set search_path = public as $$
declare
  hdr json := coalesce(nullif(current_setting('request.headers', true), '')::json, '{}'::json);
  v text;
begin
  v := nullif(trim(coalesce(hdr->>'cf-connecting-ip', '')), '');
  if v is not null then return v; end if;
  v := nullif(trim(coalesce(hdr->>'x-real-ip', '')), '');
  if v is not null then return v; end if;
  select nullif(trim(x), '') into v
    from unnest(string_to_array(coalesce(hdr->>'x-forwarded-for', ''), ',')) with ordinality t(x, n)
    where nullif(trim(x), '') is not null
    order by n desc limit 1;
  return coalesce(v, 'sin-ip');
end $$;
revoke all on function public.elio_ip_cliente() from public, anon, authenticated;

-- elio_activar_prueba: base 13-libre-nuevo.sql (única versión)
create or replace function public.elio_activar_prueba(dispositivo text) returns json
language plpgsql security definer set search_path = public as $$
declare
  u uuid := auth.uid();
  hdr json := coalesce(nullif(current_setting('request.headers', true), '')::json, '{}'::json);
  ip text := public.elio_ip_cliente();
  hip text := encode(extensions.digest('elio-prueba|' || ip, 'sha256'), 'hex');
  hdis text := encode(extensions.digest('elio-dispositivo|' || coalesce(dispositivo, ''), 'sha256'), 'hex');
  vence date := public.elio_hoy() + 2;   -- hoy y 2 días más = 3 días
begin
  if u is null then raise exception 'Inicia sesión para activar tu prueba.'; end if;
  if length(coalesce(dispositivo, '')) < 16 then raise exception 'No se pudo identificar tu dispositivo. Recarga la página e inténtalo de nuevo.'; end if;
  if public.elio_plan(u) <> 'libre' then raise exception 'La prueba gratis es para cuentas en el plan Libre.'; end if;
  if (select email_confirmed_at from auth.users where id = u) is null then raise exception 'Confirma tu correo antes de activar la prueba.'; end if;
  if exists (select 1 from public.pruebas_gratis where usuario = u) then raise exception 'Ya usaste tu prueba gratis de Impulso.'; end if;
  if exists (select 1 from public.pruebas_gratis where dispositivo = hdis) then raise exception 'En este dispositivo ya se usó una prueba gratis.'; end if;
  if (select count(*) from public.pruebas_gratis where huella_ip = hip and creado > now() - interval '30 days') >= 3 then
    raise exception 'Desde esta conexión ya se activaron varias pruebas este mes.';
  end if;
  insert into public.pruebas_gratis (usuario, dispositivo, huella_ip) values (u, hdis, hip);
  update public.perfiles set plan = 'impulso', plan_vence = vence where id = u;
  return json_build_object('plan', 'impulso', 'vence', vence);
end $$;
revoke all on function public.elio_activar_prueba(text) from public, anon;
grant execute on function public.elio_activar_prueba(text) to authenticated;

-- elio_libro_registrar: base 41-libro-huella-sal.sql (última versión; antes 38 y 40)
create or replace function public.elio_libro_registrar(d json) returns json
language plpgsql security definer set search_path = public as $$
declare
  r public.reclamaciones; p json; hoy date := (now() at time zone 'America/Lima')::date;
  inicio_dia timestamptz := ((now() at time zone 'America/Lima')::date)::timestamp at time zone 'America/Lima';
  v_tipo text := lower(trim(d->>'tipo')); v_nombre text := left(trim(d->>'nombre'), 120);
  v_tdoc text := trim(d->>'tipo_doc'); v_ndoc text := left(regexp_replace(coalesce(d->>'num_doc', ''), '\s', '', 'g'), 20);
  v_dom text := left(trim(d->>'domicilio'), 250); v_tel text := left(regexp_replace(coalesce(d->>'telefono', ''), '[^0-9+ ]', '', 'g'), 20);
  v_correo text := lower(left(trim(d->>'correo'), 160)); v_menor boolean := coalesce((d->>'menor')::boolean, false);
  v_apod text := left(trim(d->>'apoderado'), 120); v_bien text := lower(trim(d->>'bien'));
  v_bdet text := left(trim(d->>'bien_detalle'), 200); v_monto numeric; v_det text := left(trim(d->>'detalle'), 3000);
  v_ped text := left(trim(d->>'pedido'), 1500);
  hdr json := coalesce(nullif(current_setting('request.headers', true), ''), '{}')::json;
  v_ip text := public.elio_ip_cliente();
  v_huella text := public.elio_libro_huella(v_ip, hoy);   -- null si no llegó la IP: entonces no hay tope por conexión (no se juntan todos)
  n_hoy int; con_copia boolean; tit text; cuerpo_html text; cuerpo_txt text; prov_txt text;
begin
  if coalesce(d->>'web', '') <> '' then raise exception 'DATOS'; end if;                 -- casilla trampa contra robots
  if v_tipo not in ('reclamo', 'queja') or v_bien not in ('producto', 'servicio') or v_tdoc not in ('DNI', 'CE', 'Pasaporte', 'RUC') then raise exception 'DATOS'; end if;
  if length(coalesce(v_nombre, '')) < 3 or length(coalesce(v_dom, '')) < 5 or length(coalesce(v_bdet, '')) < 3
     or length(coalesce(v_det, '')) < 10 or length(coalesce(v_ped, '')) < 5 then raise exception 'DATOS'; end if;
  if v_correo !~ '^[^@\s]+@[^@\s]+\.[^@\s]+$' then raise exception 'CORREO'; end if;
  if (v_tdoc = 'DNI' and v_ndoc !~ '^\d{8}$') or (v_tdoc = 'RUC' and v_ndoc !~ '^(10|20)\d{9}$') or (v_tdoc in ('CE', 'Pasaporte') and v_ndoc !~ '^[A-Za-z0-9]{6,15}$') then raise exception 'DOCUMENTO'; end if;
  if v_menor and length(coalesce(v_apod, '')) < 3 then raise exception 'APODERADO'; end if;
  if coalesce(d->>'monto', '') <> '' then
    if (d->>'monto') !~ '^\d{1,7}(\.\d{1,2})?$' then raise exception 'MONTO'; end if;
    v_monto := (d->>'monto')::numeric;
  end if;
  perform pg_advisory_xact_lock(hashtext('elio-libro'));                                 -- los topes se cuentan de a uno
  if (select count(*) from public.reclamaciones where huella_ip = v_huella and creado > now() - interval '1 hour') >= 3 then raise exception 'LIMITE'; end if;
  if (select count(*) from public.reclamaciones where huella_ip = v_huella and creado >= inicio_dia) >= 6 then raise exception 'LIMITE'; end if;
  if (select count(*) from public.reclamaciones where lower(correo) = v_correo and creado > now() - interval '1 day') >= 3 then raise exception 'LIMITE'; end if;
  select count(*) into n_hoy from public.reclamaciones where creado >= inicio_dia;
  if n_hoy >= 1000 then raise exception 'LIMITE'; end if;
  con_copia := n_hoy < 30;

  select public.elio_libro_proveedor() into p;
  insert into public.reclamaciones (tipo, nombre, tipo_doc, num_doc, domicilio, telefono, correo, menor, apoderado, bien, bien_detalle, monto, detalle, pedido, usuario, vence, proveedor_vista, huella_ip, copia_enviada)
  values (v_tipo, v_nombre, v_tdoc, v_ndoc, v_dom, nullif(v_tel, ''), v_correo, v_menor, case when v_menor then v_apod end, v_bien, v_bdet, v_monto, v_det, v_ped, auth.uid(), public.elio_dias_habiles(hoy, 15), p, v_huella, con_copia)
  returning * into r;
  update public.reclamaciones set codigo = 'LR-' || extract(year from hoy)::int || '-' || lpad(r.id::text, 6, '0') where id = r.id returning * into r;

  prov_txt := coalesce(p->>'razon_social', p->>'nombre_comercial') || coalesce(' · RUC ' || (p->>'ruc'), '') || coalesce(' · ' || (p->>'domicilio'), '');
  tit := (case when r.tipo = 'reclamo' then 'Reclamo' else 'Queja' end) || ' ' || r.codigo;
  cuerpo_html := '<div style="font-family:Arial,Helvetica,sans-serif;max-width:600px;margin:0 auto;color:#102449;line-height:1.55">'
    || '<h2 style="margin:0 0 8px">Libro de Reclamaciones · Hoja ' || r.codigo || '</h2>'
    || '<p>Fecha: ' || to_char(r.creado at time zone 'America/Lima', 'DD/MM/YYYY HH24:MI') || ' (hora de Lima)<br>Proveedor: ' || public.elio_html(prov_txt) || '</p>'
    || '<p><b>1. Consumidor:</b> ' || public.elio_html(r.nombre) || ' · ' || r.tipo_doc || ' ' || public.elio_html(r.num_doc) || '<br>Domicilio: ' || public.elio_html(r.domicilio)
    || '<br>Teléfono: ' || public.elio_html(coalesce(r.telefono, '—')) || ' · Correo: ' || public.elio_html(r.correo)
    || case when r.menor then '<br>Menor de edad. Padre, madre o apoderado: ' || public.elio_html(r.apoderado) else '' end || '</p>'
    || '<p><b>2. Bien contratado:</b> ' || initcap(r.bien) || ' · ' || public.elio_html(r.bien_detalle) || '<br>Monto reclamado: ' || coalesce('S/ ' || to_char(r.monto, 'FM9999990.00'), '—') || '</p>'
    || '<p><b>3. Detalle:</b> ' || initcap(r.tipo) || '<br>' || public.elio_html(r.detalle) || '</p><p><b>Pedido:</b> ' || public.elio_html(r.pedido) || '</p>'
    || '<p><b>4. Respuesta del proveedor:</b> se enviará a este correo a más tardar el ' || to_char(r.vence, 'DD/MM/YYYY') || ' (15 días hábiles).</p>'
    || '<p style="font-size:12px;color:#5b6b85">Reclamo: disconformidad relacionada con los productos o servicios. Queja: disconformidad no relacionada con los productos o servicios, o malestar respecto a la atención al público. '
    || 'La formulación del reclamo no impide acudir a otras vías de solución de controversias ni es requisito previo para interponer una denuncia ante el INDECOPI.</p></div>';
  cuerpo_txt := 'Libro de Reclamaciones · Hoja ' || r.codigo || E'\nFecha: ' || to_char(r.creado at time zone 'America/Lima', 'DD/MM/YYYY HH24:MI') || E'\nProveedor: ' || prov_txt
    || E'\n\n1. Consumidor: ' || r.nombre || ' · ' || r.tipo_doc || ' ' || r.num_doc || E'\nDomicilio: ' || r.domicilio || E'\nTeléfono: ' || coalesce(r.telefono, '—') || ' · Correo: ' || r.correo
    || case when r.menor then E'\nMenor de edad. Padre, madre o apoderado: ' || r.apoderado else '' end
    || E'\n\n2. Bien contratado: ' || initcap(r.bien) || ' · ' || r.bien_detalle || E'\nMonto reclamado: ' || coalesce('S/ ' || to_char(r.monto, 'FM9999990.00'), '—')
    || E'\n\n3. ' || initcap(r.tipo) || ': ' || r.detalle || E'\nPedido: ' || r.pedido
    || E'\n\n4. Respuesta del proveedor: se enviará a este correo a más tardar el ' || to_char(r.vence, 'DD/MM/YYYY') || ' (15 días hábiles).'
    || E'\n\nLa formulación del reclamo no impide acudir a otras vías de solución de controversias ni es requisito previo para interponer una denuncia ante el INDECOPI.';

  if con_copia then
    perform public.elio_correo(r.correo, 'Copia de tu ' || lower(tit) || ' · Libro de Reclamaciones de Elio', cuerpo_html, cuerpo_txt, 'elio-libro');
    perform public.elio_correo('reclamos@flexgogroup.com', 'Nuevo ' || lower(tit) || ' en Elio · responder antes del ' || to_char(r.vence, 'DD/MM/YYYY'), cuerpo_html, cuerpo_txt, 'elio-libro-aviso');
  elsif n_hoy = 30 then
    perform public.elio_correo('reclamos@flexgogroup.com', 'Libro de Reclamaciones de Elio: más de 30 hojas hoy',
      '<p>Hoy ya hay más de 30 hojas en el Libro de Reclamaciones de Elio. Desde ahora y hasta mañana, las hojas nuevas se guardan sin copia por correo y sin aviso por cada una. Revísalas con <code>select * from elio_libro_pendientes();</code>. Si son de un robot, avisa al chat de seguridad.</p>',
      'Hoy ya hay más de 30 hojas en el Libro de Reclamaciones de Elio. Las nuevas se guardan sin copia por correo ni aviso por cada una. Revísalas con select * from elio_libro_pendientes();', 'elio-libro-tope');
  end if;
  return json_build_object('ok', true, 'codigo', r.codigo, 'fecha', r.creado, 'vence', r.vence, 'copia', con_copia,
    'correo', left(split_part(r.correo, '@', 1), 2) || '***@' || split_part(r.correo, '@', 2));
end $$;
revoke all on function public.elio_libro_registrar(json) from public;
grant execute on function public.elio_libro_registrar(json) to anon, authenticated;

-- elio_encuesta_responder: base 10-motores-encuesta.sql (única versión)
create or replace function public.elio_encuesta_responder(usa text[], para text[], falta text[], pagaria text, comentario text, vincular boolean) returns void
language plpgsql security definer set search_path = public as $$
declare
  hdr json := coalesce(nullif(current_setting('request.headers', true), '')::json, '{}'::json);
  ip text := public.elio_ip_cliente();
  h text := encode(extensions.digest('elio-encuesta|' || ip || '|' || public.elio_hoy()::text, 'sha256'), 'hex');
  ok_usa text[] := array['chatgpt','gemini','claude','copilot','meta','ninguna','otra'];
  ok_para text[] := array['estudiar','trabajo','redactar','investigar','imagenes','programar','organizar','negocio','otra'];
  ok_falta text[] := array['web','investigacion','imagenes','documentos','recordatorios','voz','video','otra'];
  ok_pago text[] := array['no','hasta20','20a40','40a90','mas90'];
  u uuid := auth.uid();
begin
  if (select count(*) from public.encuesta where huella = h) >= 20 then raise exception 'Demasiadas respuestas desde esta conexión hoy.'; end if;
  if u is not null and (select encuesta_hecha from public.perfiles where id = u) then return; end if;
  insert into public.encuesta (usuario, huella, usa, para, falta, pagaria, comentario)
  values (
    case when vincular and u is not null and coalesce((select aprende from public.perfiles where id = u), false) then u end,
    h,
    (select coalesce(array_agg(x), '{}') from unnest(usa) x where x = any(ok_usa)),
    (select coalesce(array_agg(x), '{}') from (select x from unnest(para) x where x = any(ok_para) limit 3) t),
    (select coalesce(array_agg(x), '{}') from (select x from unnest(falta) x where x = any(ok_falta) limit 3) t),
    case when pagaria = any(ok_pago) then pagaria end,
    nullif(left(trim(coalesce(comentario, '')), 500), ''));
  if u is not null then update public.perfiles set encuesta_hecha = true where id = u; end if;
end $$;
revoke all on function public.elio_encuesta_responder(text[], text[], text[], text, text, boolean) from public;
grant execute on function public.elio_encuesta_responder(text[], text[], text[], text, text, boolean) to anon, authenticated;

-- Comprobación: las 4 columnas deben salir en «true»
select
  (select count(*) = 1 from pg_proc where proname = 'elio_ip_cliente' and pronamespace = 'public'::regnamespace) as funcion_existe,
  not has_function_privilege('anon', 'public.elio_ip_cliente()', 'execute')
    and not has_function_privilege('authenticated', 'public.elio_ip_cliente()', 'execute') as ip_cerrada,
  not exists (select 1 from pg_proc
    where oid in ('public.elio_activar_prueba(text)'::regprocedure, 'public.elio_libro_registrar(json)'::regprocedure,
                  'public.elio_encuesta_responder(text[],text[],text[],text,text,boolean)'::regprocedure)
      and pg_get_functiondef(oid) ilike '%x-forwarded-for%') as sin_xff,
  has_function_privilege('authenticated', 'public.elio_activar_prueba(text)', 'execute')
    and not has_function_privilege('anon', 'public.elio_activar_prueba(text)', 'execute')
    and has_function_privilege('anon', 'public.elio_libro_registrar(json)', 'execute')
    and has_function_privilege('authenticated', 'public.elio_libro_registrar(json)', 'execute')
    and has_function_privilege('anon', 'public.elio_encuesta_responder(text[],text[],text[],text,text,boolean)', 'execute')
    and has_function_privilege('authenticated', 'public.elio_encuesta_responder(text[],text[],text[],text,text,boolean)', 'execute') as permisos_originales;
