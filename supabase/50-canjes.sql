-- ELIO · Versión 50 (4-dic-2026): códigos de canje R-248 (prueba Ultra de 7 días con cupo cerrado, premio de +200 créditos que vence a los 90 días, verificación del celular por WhatsApp).
--  Plan: docs/R-248-canjes-elio-PLAN.md. Guía de Logrin: R-248 Códigos de canje › GUIA-conectar-producto.md.
--  - Tablas nuevas (RLS activado y SIN políticas: solo las usan funciones del servidor): elio_celular, elio_verif_wa, elio_prueba_canje,
--    elio_premios, elio_premio_uso, elio_canje_avisos.
--  - Prueba: elio_plan_propio devuelve 'ultra' mientras now() < hasta (si el plan propio era libre o impulso). Al pasar «hasta» vuelve sola. No cobra, no toca perfiles.
--    Durante la prueba NO cuenta como pagada y NO habilita «Ultra para 2». Cupo cerrado en créditos (elio_creditos) y en Diseños Pro (elio_cupo_imagen).
--  - Premio: créditos extra que se gastan primero en orden de vencimiento (disparador sobre consumo) y se pierden al vencer o al anularse el pago (solo lo no usado).
--  - pagos.estado acepta 'anulado'. elio_puente_activar devuelve el id del pago creado (para el aviso al puente de Logrin).
--  - Reemplaza (última versión + solo lo necesario): elio_plan_propio (34), elio_plan (18), elio_comparte (18), elio_creditos (49), elio_cupo_imagen (48), elio_puente_activar (45).
-- Se corre en el SQL Editor del proyecto «elio». Se puede repetir sin daño.

-- ---------- 1) Tablas ----------
create table if not exists public.elio_celular (
  usuario uuid primary key references public.perfiles on delete cascade,
  cel_huella text not null check (cel_huella ~ '^[0-9a-f]{64}$'),
  ultimos3 text check (ultimos3 is null or ultimos3 ~ '^[0-9]{3}$'),
  verificado timestamptz not null default now()
);
alter table public.elio_celular enable row level security;   -- sin políticas: solo el servidor
revoke all on table public.elio_celular from public, anon, authenticated;

create table if not exists public.elio_verif_wa (
  id bigserial primary key,
  usuario uuid not null references public.perfiles on delete cascade,
  codigo text not null check (codigo ~ '^[0-9]{6}$'),
  creado timestamptz not null default now(),
  vence timestamptz not null default now() + interval '15 minutes',
  usado timestamptz
);
create unique index if not exists elio_verif_wa_codigo_libre on public.elio_verif_wa (codigo) where usado is null;
create index if not exists elio_verif_wa_usuario on public.elio_verif_wa (usuario, creado desc);
alter table public.elio_verif_wa enable row level security;
revoke all on table public.elio_verif_wa from public, anon, authenticated;

create table if not exists public.elio_prueba_canje (
  usuario uuid primary key references public.perfiles on delete cascade,
  codigo text,
  plan text not null default 'ultra' check (plan = 'ultra'),
  desde timestamptz not null default now(),
  hasta timestamptz not null,
  cupo_creditos int not null check (cupo_creditos >= 0),
  cupo_disenos int not null check (cupo_disenos >= 0),
  creado timestamptz not null default now()
);
alter table public.elio_prueba_canje enable row level security;
revoke all on table public.elio_prueba_canje from public, anon, authenticated;

create table if not exists public.elio_premios (
  id bigserial primary key,
  usuario uuid not null references public.perfiles on delete cascade,
  pago_ref text not null unique,
  cantidad int not null check (cantidad between 1 and 1000),
  vence timestamptz not null,
  quitado timestamptz,
  creado timestamptz not null default now()
);
create index if not exists elio_premios_usuario on public.elio_premios (usuario, vence);
alter table public.elio_premios enable row level security;
revoke all on table public.elio_premios from public, anon, authenticated;

create table if not exists public.elio_premio_uso (
  consumo bigint not null references public.consumo on delete cascade,
  premio bigint not null references public.elio_premios on delete cascade,
  creditos int not null check (creditos > 0),
  primary key (consumo, premio)
);
create index if not exists elio_premio_uso_premio on public.elio_premio_uso (premio);
alter table public.elio_premio_uso enable row level security;
revoke all on table public.elio_premio_uso from public, anon, authenticated;

create table if not exists public.elio_canje_avisos (
  id bigserial primary key,
  accion text not null check (accion in ('pago', 'pago_anulado')),
  pago_ref text not null,
  invitado text,
  estado text not null default 'pendiente' check (estado in ('pendiente', 'hecho')),
  intentos int not null default 0,
  creado timestamptz not null default now(),
  unique (accion, pago_ref)
);
alter table public.elio_canje_avisos enable row level security;
revoke all on table public.elio_canje_avisos from public, anon, authenticated;

-- Canje aprobado por el puente cuyo plan de prueba no se pudo dar: se aplica en el siguiente «estado» o «canjear», sin volver a llamar al puente
create table if not exists public.elio_prueba_pendiente (
  usuario uuid primary key references public.perfiles on delete cascade,
  codigo text, hasta timestamptz not null, fraccion text not null, creado timestamptz not null default now()
);
alter table public.elio_prueba_pendiente enable row level security;
revoke all on table public.elio_prueba_pendiente from public, anon, authenticated;

-- ---------- 2) Pagos: estado 'anulado'; registro de la consola acepta 'anular_pago' ----------
alter table public.pagos drop constraint if exists pagos_estado_check;
alter table public.pagos add constraint pagos_estado_check check (estado in ('pendiente', 'aprobado', 'rechazado', 'anulado'));

alter table public.admin_registro drop constraint if exists admin_registro_accion_check;
alter table public.admin_registro add constraint admin_registro_accion_check
  check (accion in ('activar_plan', 'extender', 'creditos', 'pausar', 'reactivar', 'invitar', 'eliminar_pedido', 'eliminar', 'pruebas_guardar', 'pruebas_apagar', 'anular_pago'));

-- ---------- 3) Planes: la prueba se calcula al leer ----------
-- Plan propio SIN la prueba (es la versión del SQL 34, con otro nombre)
create or replace function public.elio_plan_base(u uuid) returns text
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
revoke all on function public.elio_plan_base(uuid) from public, anon, authenticated;

-- ¿La prueba de canje está viva y es lo que le da el Ultra?
create or replace function public.elio_en_prueba(u uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.elio_prueba_canje c where c.usuario = u and now() < c.hasta)
     and public.elio_plan_base(u) = 'libre'                                        -- si pagó un plan, la prueba deja de valer
     and not coalesce((select p.pausado from public.perfiles p where p.id = u), false)   -- pausado = libre, aun con prueba
$$;
revoke all on function public.elio_en_prueba(uuid) from public, anon, authenticated;

create or replace function public.elio_plan_propio(u uuid) returns text
language sql stable security definer set search_path = public as $$
  select case
    when b.plan_base = 'libre'
      and not coalesce((select p.pausado from public.perfiles p where p.id = u), false)
      and exists (select 1 from public.elio_prueba_canje c where c.usuario = u and now() < c.hasta) then 'ultra'
    else b.plan_base end
  from (select public.elio_plan_base(u) as plan_base) b
$$;
revoke all on function public.elio_plan_propio(uuid) from public, anon, authenticated;

-- Plan efectivo (versión del SQL 18): la 2.ª persona de un Ultra solo cuenta si el titular tiene Ultra de verdad (no de prueba)
create or replace function public.elio_plan(u uuid) returns text
language sql stable security definer set search_path = public as $$
  select case
    when public.elio_plan_propio(u) = 'ultra' then 'ultra'
    when public.elio_plan_logrin(u) = 'ultra' then 'ultra'
    when public.elio_plan_propio(u) <> 'libre' then public.elio_plan_propio(u)
    when exists (select 1 from public.ultra_compartido c where c.invitado = u and c.estado = 'activa' and public.elio_plan_base(c.titular) = 'ultra') then 'ultra'
    else 'libre' end
$$;
revoke all on function public.elio_plan(uuid) from public, anon, authenticated;

-- ¿Comparte Ultra? (versión del SQL 18): el titular en prueba NO comparte
create or replace function public.elio_comparte(u uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.ultra_compartido c where c.estado = 'activa' and c.invitado is not null
                   and ((c.titular = u and not public.elio_en_prueba(u)) or c.invitado = u))
      or (public.elio_plan_base(u) <> 'ultra' and coalesce(public.elio_plan_logrin(u), '') = 'ultra')
$$;
revoke all on function public.elio_comparte(uuid) from public, anon, authenticated;

-- ---------- 4) Premios: saldo y vencimiento ----------
create or replace function public.elio_premio_saldo(u uuid) returns int
language sql stable security definer set search_path = public as $$
  select coalesce(sum(greatest(0, p.cantidad - coalesce((select sum(x.creditos) from public.elio_premio_uso x where x.premio = p.id), 0))), 0)::int
  from public.elio_premios p where p.usuario = u and p.quitado is null and p.vence > now()
$$;
revoke all on function public.elio_premio_saldo(uuid) from public, anon, authenticated;

create or replace function public.elio_premio_vence(u uuid) returns timestamptz
language sql stable security definer set search_path = public as $$
  select min(p.vence) from public.elio_premios p
  where p.usuario = u and p.quitado is null and p.vence > now()
    and p.cantidad > coalesce((select sum(x.creditos) from public.elio_premio_uso x where x.premio = p.id), 0)
$$;
revoke all on function public.elio_premio_vence(uuid) from public, anon, authenticated;

-- Límite semanal SIN premios y SIN tope de la prueba: plan (mitad si comparte) + cortesía de la semana
create or replace function public.elio_base_semana(u uuid) returns int
language plpgsql stable security definer set search_path = public as $$
declare p text := public.elio_plan(u); smax int := (public.elio_limites(p)->>'semana')::int;
  ini timestamptz := public.elio_inicio_semana(); extra int;
begin
  if p = 'ultra' and public.elio_comparte(u) then smax := smax / 2; end if;
  select coalesce(sum(cantidad), 0) into extra from public.creditos_cortesia where usuario = u and semana = ini;
  return smax + extra;
end $$;
revoke all on function public.elio_base_semana(uuid) from public, anon, authenticated;

-- Lo que queda por gastar SIN premios: lo menor entre el resto de la semana y el resto del cupo cerrado de la prueba
create or replace function public.elio_resto_base(u uuid) returns int
language plpgsql stable security definer set search_path = public as $$
declare ini timestamptz := public.elio_inicio_semana(); s int; uso_s int; r int; pr public.elio_prueba_canje; g int; uso_g int;
begin
  select coalesce(sum(creditos), 0) into s from public.consumo where usuario = u and funcion in ('chat', 'tribunal', 'tesis', 'agente', 'imagen') and creado >= ini;
  select coalesce(sum(x.creditos), 0) into uso_s from public.elio_premio_uso x join public.consumo c on c.id = x.consumo
    where c.usuario = u and c.funcion in ('chat', 'tribunal', 'tesis', 'agente', 'imagen') and c.creado >= ini;
  r := public.elio_base_semana(u) - (s - uso_s);
  if public.elio_en_prueba(u) then
    select * into pr from public.elio_prueba_canje where usuario = u;
    select coalesce(sum(creditos), 0) into g from public.consumo where usuario = u and funcion in ('chat', 'tribunal', 'tesis', 'agente', 'imagen') and creado >= pr.desde;
    select coalesce(sum(x.creditos), 0) into uso_g from public.elio_premio_uso x join public.consumo c on c.id = x.consumo
      where c.usuario = u and c.funcion in ('chat', 'tribunal', 'tesis', 'agente', 'imagen') and c.creado >= pr.desde;
    r := least(r, pr.cupo_creditos - (g - uso_g));   -- cupo cerrado de la prueba
  end if;
  return r;
end $$;
revoke all on function public.elio_resto_base(uuid) from public, anon, authenticated;

-- Créditos (versión del SQL 49) + cupo de la prueba + saldo de premios
create or replace function public.elio_creditos(u uuid) returns json
language plpgsql stable security definer set search_path = public as $$
declare p text := public.elio_plan(u); l json := public.elio_limites(p);
  vmax int := (l->>'ventana')::int; smax int; comp boolean := false;
  v int; s int; prox timestamptz; ini timestamptz := public.elio_inicio_semana(); prob int; extra int;
  prem int := public.elio_premio_saldo(u); prem_vence timestamptz := public.elio_premio_vence(u); uso_v int;
begin
  if p = 'ultra' and public.elio_comparte(u) then vmax := vmax / 2; comp := true; end if;
  select coalesce(sum(cantidad), 0) into extra from public.creditos_cortesia where usuario = u and semana = ini;
  -- Ventana de 5 horas: SIN imágenes
  select coalesce(sum(creditos), 0), min(creado) + interval '5 hours' into v, prox
    from public.consumo where usuario = u and funcion in ('chat', 'tribunal', 'tesis', 'agente') and creado > now() - interval '5 hours';
  -- Semana: con imágenes
  select coalesce(sum(creditos), 0) into s from public.consumo where usuario = u and funcion in ('chat', 'tribunal', 'tesis', 'agente', 'imagen') and creado >= ini;
  -- Lo que ya se gastó de premios (sigue contando en lo gastado, así que se suma al máximo para no contarlo dos veces)
  select coalesce(sum(x.creditos), 0) into uso_v from public.elio_premio_uso x join public.consumo c on c.id = x.consumo
    where c.usuario = u and c.funcion in ('chat', 'tribunal', 'tesis', 'agente') and c.creado > now() - interval '5 hours';
  vmax := vmax + extra + prem + uso_v;
  smax := s + public.elio_resto_base(u) + prem;   -- lo gastado + lo que queda de la base (plan o cupo de la prueba) + saldo de premios
  select count(*) into prob from public.consumo where usuario = u and funcion = 'probadita' and creado >= ini;
  return json_build_object('plan', p, 'motores', l->'motores', 'compartido', comp,
    'ventana_max', vmax, 'ventana_usado', v, 'ventana_renueva', prox,
    'semana_max', smax, 'semana_usado', s, 'semana_renueva', ini + interval '7 days',
    'cortesia', extra,
    'premio', prem, 'premio_vence', prem_vence,
    'probadita_restante', case when p = 'libre' then greatest(0, 3 - prob) else 0 end,
    'prueba_disponible', p = 'libre' and not exists (select 1 from public.pruebas_gratis where usuario = u),
    'titular_ultra', public.elio_plan_base(u) = 'ultra',
    'dispositivos_max', public.elio_max_dispositivos(u),
    'encuesta', coalesce((select encuesta_hecha from public.perfiles where id = u), false),
    'ventana_libre', public.elio_pruebas_libre(u, 'creditos_5h'),
    'semana_libre', public.elio_pruebas_libre(u, 'creditos_semana'));
end $$;
revoke all on function public.elio_creditos(uuid) from public, anon, authenticated;

-- Cupos de imagen (versión del SQL 48): durante la prueba, la bolsa de Diseños Pro es el cupo de la prueba (contado desde que empezó)
create or replace function public.elio_cupo_imagen(u uuid) returns json
language sql stable security definer set search_path = public as $$
  with p as (select public.elio_plan(u) as plan),
  pr as (select c.cupo_disenos, c.desde from public.elio_prueba_canje c where c.usuario = u and public.elio_en_prueba(u)),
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
    from t left join public.tareas_agente a on a.usuario = u and a.tipo = 'imagen' and a.estado <> 'fallo'
      and a.creado >= greatest(t.mes_ini, coalesce((select pr.desde from pr), t.mes_ini))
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
      'tope', case when exists (select 1 from pr) then (select pr.cupo_disenos from pr)
        else case p.plan when 'ultra' then (case when public.elio_comparte(u) then 20 else 40 end) when 'pro' then 20 else 0 end end,
      'renueva', t.mes_ini + interval '1 month'))
  from p, t, c, b
$$;
revoke all on function public.elio_cupo_imagen(uuid) from public, anon, authenticated;

-- ---------- 5) Prueba de canje ----------
-- fraccion: «7/30» = 7 días de un mes de 30. Cupo de créditos = semana de Ultra × 30/7 × fracción; diseños = bolsa de Ultra × fracción.
create or replace function public.elio_prueba_dar(u uuid, p_codigo text, p_hasta timestamptz, p_fraccion text) returns json
language plpgsql security definer set search_path = public as $$
declare n numeric; d numeric; cred int; dis int; r public.elio_prueba_canje;
begin
  if p_fraccion is null or p_fraccion !~ '^[0-9]{1,4}/[0-9]{1,4}$' then raise exception 'FRACCION'; end if;
  n := split_part(p_fraccion, '/', 1)::numeric; d := split_part(p_fraccion, '/', 2)::numeric;
  if d = 0 or n = 0 or n > d then raise exception 'FRACCION'; end if;
  if p_hasta is null or p_hasta <= now() or p_hasta > now() + interval '31 days' then raise exception 'HASTA'; end if;
  if not exists (select 1 from public.perfiles where id = u) then raise exception 'USUARIO'; end if;
  cred := round(((public.elio_limites('ultra')->>'semana')::numeric * 30 / 7) * n / d)::int;
  dis := floor(40 * n / d)::int;
  insert into public.elio_prueba_canje (usuario, codigo, hasta, cupo_creditos, cupo_disenos)
    values (u, left(p_codigo, 40), p_hasta, cred, dis)
    on conflict (usuario) do nothing;
  select * into r from public.elio_prueba_canje where usuario = u;
  return to_json(r);
end $$;
revoke all on function public.elio_prueba_dar(uuid, text, timestamptz, text) from public, anon, authenticated;

create or replace function public.elio_prueba_guardar_pendiente(u uuid, p_codigo text, p_hasta timestamptz, p_fraccion text) returns void
language sql security definer set search_path = public as $$
  insert into public.elio_prueba_pendiente (usuario, codigo, hasta, fraccion) values (u, left(p_codigo, 40), p_hasta, left(p_fraccion, 20))
  on conflict (usuario) do nothing
$$;
revoke all on function public.elio_prueba_guardar_pendiente(uuid, text, timestamptz, text) from public, anon, authenticated;

-- Aplica el canje pendiente (si lo hay y no venció). Devuelve «hasta» si quedó la prueba, si no null.
create or replace function public.elio_prueba_aplicar_pendiente(u uuid) returns timestamptz
language plpgsql security definer set search_path = public as $$
declare w public.elio_prueba_pendiente; r json;
begin
  select * into w from public.elio_prueba_pendiente where usuario = u for update;
  if not found then return null; end if;
  if w.hasta <= now() then delete from public.elio_prueba_pendiente where usuario = u; return null; end if;
  begin
    r := public.elio_prueba_dar(u, w.codigo, w.hasta, w.fraccion);
  exception when others then return null;   -- se reintenta la próxima vez
  end;
  delete from public.elio_prueba_pendiente where usuario = u;
  return (r->>'hasta')::timestamptz;
end $$;
revoke all on function public.elio_prueba_aplicar_pendiente(uuid) from public, anon, authenticated;

-- ---------- 6) Premios ----------
create or replace function public.elio_premio_dar(u uuid, p_pago_ref text, p_cantidad int, p_vence timestamptz) returns json
language plpgsql security definer set search_path = public as $$
declare nuevo int;
begin
  if p_pago_ref is null or length(p_pago_ref) not between 1 and 120 then raise exception 'REF'; end if;
  if p_cantidad is null or p_cantidad not between 1 and 1000 then raise exception 'CANTIDAD'; end if;
  if p_vence is null or p_vence <= now() or p_vence > now() + interval '120 days' then raise exception 'VENCE'; end if;
  if not exists (select 1 from public.perfiles where id = u) then raise exception 'USUARIO'; end if;
  insert into public.elio_premios (usuario, pago_ref, cantidad, vence) values (u, p_pago_ref, p_cantidad, p_vence)
    on conflict (pago_ref) do nothing;
  get diagnostics nuevo = row_count;
  return json_build_object('ok', true, 'nuevo', nuevo = 1);
end $$;
revoke all on function public.elio_premio_dar(uuid, text, int, timestamptz) from public, anon, authenticated;

-- Pago anulado: desaparece solo el saldo que no se usó; lo usado queda usado
create or replace function public.elio_premio_quitar(p_pago_ref text) returns json
language plpgsql security definer set search_path = public as $$
declare pr public.elio_premios; usado int;
begin
  select * into pr from public.elio_premios where pago_ref = p_pago_ref for update;
  if not found or pr.quitado is not null then return json_build_object('ok', true, 'quitado', false); end if;
  select coalesce(sum(creditos), 0) into usado from public.elio_premio_uso where premio = pr.id;
  update public.elio_premios set quitado = now() where id = pr.id;
  return json_build_object('ok', true, 'quitado', true, 'saldo_quitado', greatest(0, pr.cantidad - usado));
end $$;
revoke all on function public.elio_premio_quitar(text) from public, anon, authenticated;

-- Reparte lo gastado que pasa del límite del plan entre los premios vivos, el que vence primero
create or replace function public.elio_premio_consumir() returns trigger
language plpgsql security definer set search_path = public as $$
declare ini timestamptz := public.elio_inicio_semana(); s int; otros int; base int; falta int; pr record; saldo int; toma int;
  pc public.elio_prueba_canje; g int; exceso int; desde timestamptz := ini;
begin
  delete from public.elio_premio_uso where consumo = new.id;
  if new.usuario is null or new.creditos <= 0 or new.funcion not in ('chat', 'tribunal', 'tesis', 'agente', 'imagen') then return new; end if;
  if not exists (select 1 from public.elio_premios p where p.usuario = new.usuario and p.quitado is null and p.vence > now()) then return new; end if;
  perform pg_advisory_xact_lock(hashtext('elio_creditos_' || new.usuario::text));
  select coalesce(sum(creditos), 0) into s from public.consumo where usuario = new.usuario and funcion in ('chat', 'tribunal', 'tesis', 'agente', 'imagen') and creado >= ini;
  select coalesce(sum(x.creditos), 0) into otros from public.elio_premio_uso x join public.consumo c on c.id = x.consumo
    where c.usuario = new.usuario and c.id <> new.id and c.funcion in ('chat', 'tribunal', 'tesis', 'agente', 'imagen') and c.creado >= ini;
  base := public.elio_base_semana(new.usuario);
  exceso := s - base;                                    -- lo que pasa del límite del plan
  if public.elio_en_prueba(new.usuario) then             -- y lo que pasa del cupo cerrado de la prueba: también sale del premio
    select * into pc from public.elio_prueba_canje where usuario = new.usuario;
    select coalesce(sum(creditos), 0) into g from public.consumo where usuario = new.usuario and funcion in ('chat', 'tribunal', 'tesis', 'agente', 'imagen') and creado >= pc.desde;
    exceso := greatest(exceso, g - pc.cupo_creditos);
    desde := least(ini, pc.desde);
    select coalesce(sum(x.creditos), 0) into otros from public.elio_premio_uso x join public.consumo c on c.id = x.consumo
      where c.usuario = new.usuario and c.id <> new.id and c.funcion in ('chat', 'tribunal', 'tesis', 'agente', 'imagen') and c.creado >= desde;
  end if;
  falta := least(new.creditos, greatest(0, exceso - otros));
  if falta <= 0 then return new; end if;
  for pr in
    select p.id, p.cantidad - coalesce((select sum(x.creditos) from public.elio_premio_uso x where x.premio = p.id), 0) as saldo
    from public.elio_premios p where p.usuario = new.usuario and p.quitado is null and p.vence > now() order by p.vence, p.id
  loop
    exit when falta <= 0;
    saldo := pr.saldo;
    if saldo > 0 then
      toma := least(falta, saldo);
      insert into public.elio_premio_uso (consumo, premio, creditos) values (new.id, pr.id, toma);
      falta := falta - toma;
    end if;
  end loop;
  return new;
end $$;
revoke all on function public.elio_premio_consumir() from public, anon, authenticated;

drop trigger if exists elio_premio_consumir_trg on public.consumo;
create trigger elio_premio_consumir_trg after insert or update of creditos on public.consumo
  for each row execute function public.elio_premio_consumir();

-- ---------- 7) Pagos: anular ----------
create or replace function public.elio_pago_anular(p_pago bigint, p_motivo text) returns json
language plpgsql security definer set search_path = public as $$
declare g public.pagos;
begin
  select * into g from public.pagos where id = p_pago for update;
  if not found then raise exception 'PAGO'; end if;
  if g.estado = 'anulado' then return json_build_object('ok', true, 'repetido', true, 'usuario', g.usuario); end if;
  if g.estado <> 'aprobado' then raise exception 'ESTADO'; end if;
  update public.pagos set estado = 'anulado', nota = left(coalesce(nota, '') || ' · anulado: ' || coalesce(p_motivo, ''), 200) where id = p_pago;
  return json_build_object('ok', true, 'usuario', g.usuario);
end $$;
revoke all on function public.elio_pago_anular(bigint, text) from public, anon, authenticated;

-- Versión de la consola: pide id_peticion (no se repite) y deja huella en el registro del administrador
create or replace function public.elio_puente_anular_pago(p_pago bigint, p_motivo text, quien text, id_peticion text) returns json
language plpgsql security definer set search_path = public as $$
declare r json; u uuid;
begin
  if length(trim(coalesce(p_motivo, ''))) < 3 then raise exception 'MOTIVO'; end if;
  if exists (select 1 from public.admin_registro where admin_registro.id_peticion = elio_puente_anular_pago.id_peticion) then
    return json_build_object('ok', true, 'repetido', true, 'pago_ref', 'elio-pago-' || p_pago);
  end if;
  r := public.elio_pago_anular(p_pago, p_motivo);
  u := (r->>'usuario')::uuid;
  insert into public.admin_registro (quien, accion, usuario, detalle, id_peticion)
    values (left(quien, 80), 'anular_pago', u, json_build_object('pago', p_pago, 'motivo', left(p_motivo, 200)), id_peticion);
  insert into public.elio_canje_avisos (accion, pago_ref) values ('pago_anulado', 'elio-pago-' || p_pago) on conflict (accion, pago_ref) do nothing;
  return json_build_object('ok', true, 'pago_ref', 'elio-pago-' || p_pago, 'usuario', u);
end $$;
revoke all on function public.elio_puente_anular_pago(bigint, text, text, text) from public, anon, authenticated;

-- Activar plan (versión del SQL 45): igual, pero devuelve también el id del pago creado
create or replace function public.elio_puente_activar(u uuid, plan_n text, meses int, monto numeric, medio text, operacion text, quien text, id_peticion text) returns json
language plpgsql security definer set search_path = public as $$
declare pf public.perfiles; nuevo date; op text := left(trim(coalesce(operacion, '')), 30); pid bigint;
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
    values (u, plan_n, meses, monto, op, 'aprobado', left('Consola · ' || coalesce(quien, 'Dueño'), 200), now(), medio) returning pagos.id into pid;
  insert into public.admin_registro (quien, accion, usuario, detalle, id_peticion)
    values (left(quien, 80), 'activar_plan', u, json_build_object('plan', plan_n, 'meses', meses, 'monto', monto, 'medio', medio, 'operacion', op, 'vence', nuevo), id_peticion);
  -- R-248: el aviso de pago al puente de canjes queda en la cola en la misma transacción
  if monto > 0 then
    insert into public.elio_canje_avisos (accion, pago_ref, invitado) values ('pago', 'elio-pago-' || pid, u::text) on conflict (accion, pago_ref) do nothing;
  end if;
  return json_build_object('ok', true, 'plan', plan_n, 'vence', nuevo, 'pago', pid, 'monto', monto);
end $$;
revoke all on function public.elio_puente_activar(uuid, text, int, numeric, text, text, text, text) from public, anon, authenticated;

-- ---------- 8) Cola de avisos al puente de Logrin (si falla, se reintenta) ----------
create or replace function public.elio_canje_aviso_poner(p_accion text, p_pago_ref text, p_invitado text) returns bigint
language plpgsql security definer set search_path = public as $$
declare i bigint;
begin
  insert into public.elio_canje_avisos (accion, pago_ref, invitado) values (p_accion, left(p_pago_ref, 120), left(p_invitado, 80))
    on conflict (accion, pago_ref) do nothing returning id into i;
  if i is null then select id into i from public.elio_canje_avisos where accion = p_accion and pago_ref = left(p_pago_ref, 120); end if;
  return i;
end $$;
revoke all on function public.elio_canje_aviso_poner(text, text, text) from public, anon, authenticated;

create or replace function public.elio_canje_avisos_pendientes() returns json
language sql security definer set search_path = public as $$
  select coalesce(json_agg(x), '[]'::json) from (
    select id, accion, pago_ref, invitado from public.elio_canje_avisos
    where estado = 'pendiente' and intentos < 20 order by id limit 5) x
$$;
revoke all on function public.elio_canje_avisos_pendientes() from public, anon, authenticated;

create or replace function public.elio_canje_aviso_marcar(p_id bigint, p_hecho boolean) returns void
language sql security definer set search_path = public as $$
  update public.elio_canje_avisos set estado = case when p_hecho then 'hecho' else estado end, intentos = intentos + case when p_hecho then 0 else 1 end where id = p_id
$$;
revoke all on function public.elio_canje_aviso_marcar(bigint, boolean) from public, anon, authenticated;

-- ---------- 9) Celular verificado por WhatsApp ----------
create or replace function public.elio_verif_crear(u uuid) returns json
language plpgsql security definer set search_path = public as $$
declare c text; v timestamptz; intento int := 0;
begin
  if not exists (select 1 from public.perfiles where id = u) then raise exception 'USUARIO'; end if;
  perform pg_advisory_xact_lock(hashtext('elio_verif_' || u::text));
  if (select count(*) from public.elio_verif_wa where usuario = u and creado > now() - interval '1 hour') >= 5 then raise exception 'LIMITE'; end if;
  delete from public.elio_verif_wa where vence < now() - interval '1 day';
  loop
    intento := intento + 1;
    c := lpad((('x' || substr(replace(gen_random_uuid()::text, '-', ''), 1, 8))::bit(32)::bigint % 1000000)::text, 6, '0');
    update public.elio_verif_wa set usado = vence where codigo = c and usado is null and vence <= now();   -- libera códigos vencidos
    begin
      insert into public.elio_verif_wa (usuario, codigo) values (u, c) returning vence into v;
      return json_build_object('codigo', c, 'vence', v);
    exception when unique_violation then
      if intento >= 10 then raise exception 'REINTENTAR'; end if;
    end;
  end loop;
end $$;
revoke all on function public.elio_verif_crear(uuid) from public, anon, authenticated;

create or replace function public.elio_verif_confirmar(p_codigo text, p_cel_huella text, p_ultimos3 text) returns json
language plpgsql security definer set search_path = public as $$
declare w public.elio_verif_wa;
begin
  if p_codigo is null or p_codigo !~ '^[0-9]{6}$' or p_cel_huella is null or p_cel_huella !~ '^[0-9a-f]{64}$' then return json_build_object('ok', false); end if;
  select * into w from public.elio_verif_wa where codigo = p_codigo and usado is null and vence > now() for update;
  if not found then return json_build_object('ok', false); end if;
  update public.elio_verif_wa set usado = now() where id = w.id;
  insert into public.elio_celular (usuario, cel_huella, ultimos3, verificado)
    values (w.usuario, p_cel_huella, case when p_ultimos3 ~ '^[0-9]{3}$' then p_ultimos3 else null end, now())
    on conflict (usuario) do update set cel_huella = excluded.cel_huella, ultimos3 = excluded.ultimos3, verificado = now();
  return json_build_object('ok', true);
end $$;
revoke all on function public.elio_verif_confirmar(text, text, text) from public, anon, authenticated;

-- Estado para la ventana «Mi código» (solo datos propios)
create or replace function public.elio_canje_estado(u uuid) returns json
language plpgsql stable security definer set search_path = public as $$
declare c public.elio_celular; pr public.elio_prueba_canje;
begin
  select * into c from public.elio_celular where usuario = u;
  select * into pr from public.elio_prueba_canje where usuario = u;
  return json_build_object(
    'celular', json_build_object('verificado', c.usuario is not null, 'huella', c.cel_huella, 'ultimos3', c.ultimos3),
    'prueba', case when pr.usuario is null then null else json_build_object('desde', pr.desde, 'hasta', pr.hasta, 'activa', now() < pr.hasta,
      'cupo_creditos', pr.cupo_creditos, 'cupo_disenos', pr.cupo_disenos) end,
    'premios', json_build_object('saldo', public.elio_premio_saldo(u), 'vence', public.elio_premio_vence(u)),
    'ganados', (select count(*) from public.elio_premios where usuario = u and quitado is null),
    'pagado', public.elio_es_pagado(u));
end $$;
revoke all on function public.elio_canje_estado(uuid) from public, anon, authenticated;

-- Comprobación: 15 filas en «true»
select 'tablas_con_rls' as que, (select count(*) from pg_tables where schemaname = 'public' and rowsecurity
    and tablename in ('elio_celular', 'elio_verif_wa', 'elio_prueba_canje', 'elio_premios', 'elio_premio_uso', 'elio_canje_avisos')) = 6 as ok
union all select 'tablas_sin_politicas', not exists (select 1 from pg_policies where schemaname = 'public'
    and tablename in ('elio_celular', 'elio_verif_wa', 'elio_prueba_canje', 'elio_premios', 'elio_premio_uso', 'elio_canje_avisos'))
union all select 'tablas_sin_permisos_anon_auth', not exists (select 1 from unnest(array['elio_celular', 'elio_verif_wa', 'elio_prueba_canje', 'elio_premios', 'elio_premio_uso', 'elio_canje_avisos']) t
    where has_table_privilege('anon', 'public.' || t, 'select') or has_table_privilege('authenticated', 'public.' || t, 'select'))
union all select 'funciones_sin_permisos_anon_auth', not exists (select 1 from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public' and p.proname = any (array['elio_plan_base', 'elio_en_prueba', 'elio_plan_propio', 'elio_plan', 'elio_comparte', 'elio_premio_saldo', 'elio_premio_vence',
      'elio_base_semana', 'elio_creditos', 'elio_cupo_imagen', 'elio_prueba_dar', 'elio_premio_dar', 'elio_premio_quitar', 'elio_premio_consumir', 'elio_pago_anular',
      'elio_puente_anular_pago', 'elio_puente_activar', 'elio_canje_aviso_poner', 'elio_canje_avisos_pendientes', 'elio_canje_aviso_marcar',
      'elio_verif_crear', 'elio_verif_confirmar', 'elio_canje_estado', 'elio_resto_base', 'elio_prueba_guardar_pendiente', 'elio_prueba_aplicar_pendiente'])
      and (has_function_privilege('anon', p.oid, 'execute') or has_function_privilege('authenticated', p.oid, 'execute')))
union all select 'plan_propio_lee_prueba', pg_get_functiondef('public.elio_plan_propio(uuid)'::regprocedure) like '%elio_prueba_canje%'
union all select 'creditos_lee_premios', pg_get_functiondef('public.elio_creditos(uuid)'::regprocedure) like '%elio_premio_saldo%'
  and pg_get_functiondef('public.elio_creditos(uuid)'::regprocedure) like '%funcion in (''chat'', ''tribunal'', ''tesis'', ''agente'') and creado > now()%'
union all select 'disparador_premios', exists (select 1 from pg_trigger where tgname = 'elio_premio_consumir_trg' and tgrelid = 'public.consumo'::regclass and not tgisinternal)
union all select 'check_pagos_anulado', pg_get_constraintdef((select oid from pg_constraint where conname = 'pagos_estado_check' and conrelid = 'public.pagos'::regclass)) like '%anulado%'
union all select 'check_registro_anular_pago', pg_get_constraintdef((select oid from pg_constraint where conname = 'admin_registro_accion_check' and conrelid = 'public.admin_registro'::regclass)) like '%anular_pago%'
  and pg_get_constraintdef((select oid from pg_constraint where conname = 'admin_registro_accion_check' and conrelid = 'public.admin_registro'::regclass)) like '%pruebas_apagar%'
union all select 'comparte_no_en_prueba', pg_get_functiondef('public.elio_comparte(uuid)'::regprocedure) like '%not public.elio_en_prueba(u)%'
union all select 'bolsa_de_prueba_y_20_40', pg_get_functiondef('public.elio_cupo_imagen(uuid)'::regprocedure) like '%pr.cupo_disenos%'
  and pg_get_functiondef('public.elio_cupo_imagen(uuid)'::regprocedure) like '%when ''ultra'' then (case when public.elio_comparte(u) then 20 else 40 end) when ''pro'' then 20 else 0 end%'
union all select 'prueba_solo_si_libre_y_no_pausado', pg_get_functiondef('public.elio_en_prueba(uuid)'::regprocedure) like '%elio_plan_base(u) = ''libre''%'
  and pg_get_functiondef('public.elio_en_prueba(uuid)'::regprocedure) like '%pausado%' and pg_get_functiondef('public.elio_plan_propio(uuid)'::regprocedure) like '%pausado%'
union all select 'premio_sobre_cupo_de_prueba', pg_get_functiondef('public.elio_premio_consumir()'::regprocedure) like '%pc.cupo_creditos%' and pg_get_functiondef('public.elio_creditos(uuid)'::regprocedure) like '%elio_resto_base%'
union all select 'pendiente_con_rls', (select rowsecurity from pg_tables where schemaname = 'public' and tablename = 'elio_prueba_pendiente')
  and not has_function_privilege('authenticated', 'public.elio_prueba_aplicar_pendiente(uuid)', 'execute') and not has_function_privilege('anon', 'public.elio_prueba_guardar_pendiente(uuid,text,timestamptz,text)', 'execute')
union all select 'activar_devuelve_pago', pg_get_functiondef('public.elio_puente_activar(uuid,text,int,numeric,text,text,text,text)'::regprocedure) like '%''pago'', pid%';
