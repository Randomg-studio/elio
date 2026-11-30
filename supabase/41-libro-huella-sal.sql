-- ELIO · Versión 41 (30-nov-2026): huella del Libro con sal secreta y cierre de permisos.
--  Revisión del chat de seguridad sobre la v40:
--  1) La huella era sha256('elio-libro|IP|día') sin sal: con solo ~4.300 millones de IPv4 se podía revertir y recuperar la IP.
--     Ahora es HMAC-SHA256 con una sal secreta guardada en el Vault (se crea aquí, al azar, y nadie la ve).
--  2) Si PostgREST no entrega la IP, la huella queda vacía y ese tope no se aplica (antes todos compartían «sin-ip» y el tope
--     de 6 por día habría sido para todos los clientes juntos). Siguen los demás topes: 3 por correo y la copia hasta 30 al día.
--  3) Las tablas del Libro quedan sin ningún permiso para anon y authenticated (además de RLS sin políticas).
-- Se ejecuta en el SQL Editor del proyecto «elio». Se puede repetir sin daño.

do $$ begin
  if not exists (select 1 from vault.secrets where name = 'elio_libro_sal') then
    perform vault.create_secret(encode(extensions.gen_random_bytes(32), 'hex'), 'elio_libro_sal', 'Sal de la huella de conexión del Libro de Reclamaciones de Elio');
  end if;
end $$;

create or replace function public.elio_libro_huella(ip text, dia date) returns text
language plpgsql stable security definer set search_path = public as $$
declare sal text;
begin
  if coalesce(trim(ip), '') in ('', 'sin-ip') then return null; end if;
  select decrypted_secret into sal from vault.decrypted_secrets where name = 'elio_libro_sal' limit 1;
  if sal is null then raise exception 'SIN_SAL'; end if;
  return encode(extensions.hmac(trim(ip) || '|' || dia::text, sal, 'sha256'), 'hex');
end $$;
revoke all on function public.elio_libro_huella(text, date) from public, anon, authenticated;

-- Las huellas guardadas con la fórmula vieja (sin sal) se borran: no sirven y podrían revertirse.
update public.reclamaciones set huella_ip = null where huella_ip is not null and creado < now();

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
  v_ip text := coalesce(nullif(hdr->>'cf-connecting-ip', ''), nullif(split_part(coalesce(hdr->>'x-forwarded-for', ''), ',', 1), ''), 'sin-ip');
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

revoke all on table public.reclamaciones, public.libro_proveedor from anon, authenticated;
revoke all on sequence public.reclamaciones_id_seq from anon, authenticated;

-- Comprobación: 5 filas en «true»
select 'sal_en_vault' as que, exists (select 1 from vault.secrets where name = 'elio_libro_sal') as ok
union all select 'huella_con_sal', public.elio_libro_huella('203.0.113.7', current_date) is not null and public.elio_libro_huella('203.0.113.7', current_date) <> encode(extensions.digest('elio-libro|203.0.113.7|' || current_date::text, 'sha256'), 'hex')
union all select 'sin_ip_sin_huella', public.elio_libro_huella('sin-ip', current_date) is null
union all select 'registrar_usa_sal', pg_get_functiondef('public.elio_libro_registrar(json)'::regprocedure) like '%elio_libro_huella(v_ip, hoy)%'
union all select 'tabla_sin_permisos', not has_table_privilege('anon', 'public.reclamaciones', 'select') and not has_table_privilege('authenticated', 'public.reclamaciones', 'insert');
