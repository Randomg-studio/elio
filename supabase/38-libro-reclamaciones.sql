-- ELIO · Versión 38 (29-nov-2026): Libro de Reclamaciones virtual.
--  Base: Código de Protección y Defensa del Consumidor (Ley 29571, art. 150) y su Reglamento del Libro de Reclamaciones
--  (D.S. 011-2011-PCM y modificatorias, entre ellas el D.S. 101-2022-PCM: respuesta en 15 días hábiles improrrogables
--  y conservación de las hojas por 2 años).
--  - Cualquier persona (con o sin cuenta) registra su reclamo o queja desde libro-reclamaciones.html.
--  - Número correlativo LR-AAAA-000001. Copia inmediata al correo del consumidor y aviso a reclamos@flexgogroup.com.
--  - Los datos del proveedor (razón social, RUC, domicilio) se completan cuando existan: NADA inventado.
--  - La respuesta la da el dueño con elio_libro_responder (SQL Editor o consola), y le llega al consumidor por correo.
--  - Tabla con RLS y sin políticas: nadie la lee desde la web.
-- Se ejecuta en el SQL Editor del proyecto «elio». Se puede repetir sin daño.

-- 1) Datos del proveedor (una sola fila). Vacíos hasta tener el RUC.
create table if not exists public.libro_proveedor (
  id int primary key default 1 check (id = 1),
  nombre_comercial text not null default 'FlexGo Group (Elio)',
  razon_social text,
  ruc text check (ruc is null or ruc ~ '^(10|20)\d{9}$'),
  domicilio text,
  actualizado timestamptz not null default now()
);
insert into public.libro_proveedor (id) values (1) on conflict (id) do nothing;
alter table public.libro_proveedor enable row level security;

-- 2) Hojas de reclamación
create table if not exists public.reclamaciones (
  id bigserial primary key,
  codigo text unique,
  creado timestamptz not null default now(),
  tipo text not null check (tipo in ('reclamo', 'queja')),
  nombre text not null,
  tipo_doc text not null check (tipo_doc in ('DNI', 'CE', 'Pasaporte', 'RUC')),
  num_doc text not null,
  domicilio text not null,
  telefono text,
  correo text not null,
  menor boolean not null default false,
  apoderado text,
  bien text not null check (bien in ('producto', 'servicio')),
  bien_detalle text not null,
  monto numeric(10,2) check (monto is null or monto >= 0),
  detalle text not null,
  pedido text not null,
  usuario uuid references auth.users on delete set null,
  vence date not null,
  estado text not null default 'pendiente' check (estado in ('pendiente', 'respondido')),
  respuesta text,
  respondido timestamptz,
  proveedor_vista json
);
alter table public.reclamaciones enable row level security;   -- sin políticas: solo el servidor
create index if not exists reclamaciones_correo_dia on public.reclamaciones (lower(correo), creado);

-- 3) Suma días hábiles (lunes a viernes). No descuenta feriados: así la fecha límite nunca queda más tarde de lo debido.
create or replace function public.elio_dias_habiles(desde date, n int) returns date
language plpgsql immutable as $$
declare d date := desde; k int := 0;
begin
  while k < n loop
    d := d + 1;
    if extract(isodow from d) < 6 then k := k + 1; end if;
  end loop;
  return d;
end $$;

-- 4) Datos del proveedor para mostrar en la página (públicos por ley)
create or replace function public.elio_libro_proveedor() returns json
language sql stable security definer set search_path = public as $$
  select json_build_object('nombre_comercial', nombre_comercial, 'razon_social', razon_social, 'ruc', ruc, 'domicilio', domicilio)
  from public.libro_proveedor where id = 1
$$;
revoke all on function public.elio_libro_proveedor() from public;
grant execute on function public.elio_libro_proveedor() to anon, authenticated;

-- 5) Registrar una hoja (lo llama la página, con o sin sesión)
create or replace function public.elio_libro_registrar(d json) returns json
language plpgsql security definer set search_path = public as $$
declare
  r public.reclamaciones; p json; hoy date := (now() at time zone 'America/Lima')::date;
  v_tipo text := lower(trim(d->>'tipo')); v_nombre text := left(trim(d->>'nombre'), 120);
  v_tdoc text := trim(d->>'tipo_doc'); v_ndoc text := left(regexp_replace(coalesce(d->>'num_doc', ''), '\s', '', 'g'), 20);
  v_dom text := left(trim(d->>'domicilio'), 250); v_tel text := left(regexp_replace(coalesce(d->>'telefono', ''), '[^0-9+ ]', '', 'g'), 20);
  v_correo text := lower(left(trim(d->>'correo'), 160)); v_menor boolean := coalesce((d->>'menor')::boolean, false);
  v_apod text := left(trim(d->>'apoderado'), 120); v_bien text := lower(trim(d->>'bien'));
  v_bdet text := left(trim(d->>'bien_detalle'), 200); v_monto numeric; v_det text := left(trim(d->>'detalle'), 3000);
  v_ped text := left(trim(d->>'pedido'), 1500);
  tit text; cuerpo_html text; cuerpo_txt text; prov_txt text;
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
  if (select count(*) from public.reclamaciones where lower(correo) = v_correo and creado > now() - interval '1 day') >= 3 then raise exception 'LIMITE'; end if;
  if (select count(*) from public.reclamaciones where creado > now() - interval '1 day') >= 200 then raise exception 'LIMITE'; end if;

  select public.elio_libro_proveedor() into p;
  insert into public.reclamaciones (tipo, nombre, tipo_doc, num_doc, domicilio, telefono, correo, menor, apoderado, bien, bien_detalle, monto, detalle, pedido, usuario, vence, proveedor_vista)
  values (v_tipo, v_nombre, v_tdoc, v_ndoc, v_dom, nullif(v_tel, ''), v_correo, v_menor, case when v_menor then v_apod end, v_bien, v_bdet, v_monto, v_det, v_ped, auth.uid(), public.elio_dias_habiles(hoy, 15), p)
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

  perform public.elio_correo(r.correo, 'Copia de tu ' || lower(tit) || ' · Libro de Reclamaciones de Elio', cuerpo_html, cuerpo_txt, 'elio-libro');
  perform public.elio_correo('reclamos@flexgogroup.com', 'Nuevo ' || lower(tit) || ' en Elio · responder antes del ' || to_char(r.vence, 'DD/MM/YYYY'), cuerpo_html, cuerpo_txt, 'elio-libro-aviso');
  return json_build_object('ok', true, 'codigo', r.codigo, 'fecha', r.creado, 'vence', r.vence, 'correo', left(split_part(r.correo, '@', 1), 2) || '***@' || split_part(r.correo, '@', 2));
end $$;
revoke all on function public.elio_libro_registrar(json) from public;
grant execute on function public.elio_libro_registrar(json) to anon, authenticated;

-- 6) Responder (solo el dueño, desde el SQL Editor o la consola). Envía la respuesta al consumidor.
create or replace function public.elio_libro_responder(cod text, texto text) returns json
language plpgsql security definer set search_path = public as $$
declare r public.reclamaciones;
begin
  if length(coalesce(trim(texto), '')) < 10 then raise exception 'RESPUESTA'; end if;
  update public.reclamaciones set respuesta = left(trim(texto), 4000), respondido = now(), estado = 'respondido'
    where codigo = cod and estado = 'pendiente' returning * into r;
  if not found then raise exception 'NO_PENDIENTE'; end if;
  perform public.elio_correo(r.correo, 'Respuesta a tu ' || r.tipo || ' ' || r.codigo || ' · Elio',
    '<div style="font-family:Arial,Helvetica,sans-serif;max-width:600px;margin:0 auto;color:#102449;line-height:1.55"><h2 style="margin:0 0 8px">Respuesta a la hoja ' || r.codigo || '</h2><p>Hola, ' || public.elio_html(r.nombre) || ':</p><p>' || replace(public.elio_html(r.respuesta), E'\n', '<br>') || '</p><p style="font-size:12px;color:#5b6b85">Si no estás de acuerdo, puedes acudir al INDECOPI. Responder este reclamo no impide usar otras vías de solución.</p></div>',
    'Respuesta a la hoja ' || r.codigo || E'\n\nHola, ' || r.nombre || E':\n\n' || r.respuesta || E'\n\nSi no estás de acuerdo, puedes acudir al INDECOPI.',
    'elio-libro-respuesta');
  return json_build_object('ok', true, 'codigo', r.codigo, 'respondido', r.respondido);
end $$;
revoke all on function public.elio_libro_responder(text, text) from public, anon, authenticated;

-- 7) Ver pendientes (solo el dueño)
create or replace function public.elio_libro_pendientes() returns table (codigo text, creado timestamptz, tipo text, nombre text, bien_detalle text, vence date, dias_que_quedan int)
language sql stable security definer set search_path = public as $$
  select codigo, creado, tipo, nombre, bien_detalle, vence, (vence - (now() at time zone 'America/Lima')::date)::int
  from public.reclamaciones where estado = 'pendiente' order by vence
$$;
revoke all on function public.elio_libro_pendientes() from public, anon, authenticated;

-- Cuando tengas tu RUC (lo escribes tú):
-- update public.libro_proveedor set razon_social = 'TU NOMBRE COMPLETO', ruc = '10XXXXXXXXX', domicilio = 'TU DOMICILIO FISCAL', actualizado = now() where id = 1;

-- Comprobación: 6 filas en «true»
select 'tabla_rls' as que, (select rowsecurity from pg_tables where schemaname='public' and tablename='reclamaciones') as ok
union all select 'proveedor_rls', (select rowsecurity from pg_tables where schemaname='public' and tablename='libro_proveedor')
union all select 'registrar_publico', has_function_privilege('anon', 'public.elio_libro_registrar(json)', 'execute')
union all select 'responder_no_publico', not has_function_privilege('anon', 'public.elio_libro_responder(text,text)', 'execute') and not has_function_privilege('authenticated', 'public.elio_libro_responder(text,text)', 'execute')
union all select 'pendientes_no_publico', not has_function_privilege('authenticated', 'public.elio_libro_pendientes()', 'execute')
union all select 'plazo_15_habiles', public.elio_dias_habiles('2026-11-27'::date, 15) = '2026-12-18'::date;
