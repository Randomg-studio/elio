-- ELIO · Versión 52 (4-dic-2026): códigos de canje v2 (sin WhatsApp, pases de un solo uso, prueba Pro o Ultra según diga el puente).
--  Se corre ENCIMA del 50 en el SQL Editor del proyecto «elio». Se puede repetir sin daño. Contrato: Logrin › R-248 › canjes-v2.
--  - elio_prueba_canje.plan y elio_prueba_pendiente.plan: 'pro' (nuevo) o 'ultra' (compatibilidad). Los límites y la bolsa de Diseños Pro salen del plan de la prueba.
--  - elio_prueba_dar / elio_prueba_guardar_pendiente: ganan el parámetro p_plan (por defecto 'ultra', igual que antes).
--  - elio_plan_propio: durante la prueba devuelve el plan de la prueba (antes siempre 'ultra').
--  - elio_puede_invitar(u): plan pagado Pro o Ultra (no prueba), sin pausa, y primer pago aprobado con 30 días o más.
--  - WhatsApp (elio_celular, elio_verif_wa, elio_verif_crear, elio_verif_confirmar): PAUSADO v2. No se quita nada; no se usa.
--  - Sin tablas nuevas: las huellas las guarda Logrin; Elio solo las calcula y las envía.

-- ---------- 1) Plan de la prueba: 'pro' o 'ultra' ----------
alter table public.elio_prueba_canje drop constraint if exists elio_prueba_canje_plan_check;
alter table public.elio_prueba_canje add constraint elio_prueba_canje_plan_check check (plan in ('pro', 'ultra'));
alter table public.elio_prueba_pendiente add column if not exists plan text not null default 'ultra';
alter table public.elio_prueba_pendiente drop constraint if exists elio_prueba_pendiente_plan_check;
alter table public.elio_prueba_pendiente add constraint elio_prueba_pendiente_plan_check check (plan in ('pro', 'ultra'));

-- Plan propio: la prueba da el plan que tenga guardado (Pro o Ultra)
create or replace function public.elio_plan_propio(u uuid) returns text
language sql stable security definer set search_path = public as $$
  select case
    when b.plan_base = 'libre'
      and not coalesce((select p.pausado from public.perfiles p where p.id = u), false)
      and exists (select 1 from public.elio_prueba_canje c where c.usuario = u and now() < c.hasta)
      then (select c.plan from public.elio_prueba_canje c where c.usuario = u)
    else b.plan_base end
  from (select public.elio_plan_base(u) as plan_base) b
$$;
revoke all on function public.elio_plan_propio(uuid) from public, anon, authenticated;

-- ---------- 2) Dar la prueba con el plan del puente ----------
-- Se reemplazan las firmas viejas (4 parámetros) para que no choquen con las nuevas (p_plan con valor por defecto)
drop function if exists public.elio_prueba_dar(uuid, text, timestamptz, text);
drop function if exists public.elio_prueba_guardar_pendiente(uuid, text, timestamptz, text);

-- Cupo de créditos = semana del plan × 30/7 × fracción (7/30 = 7 días de un mes). Diseños = bolsa del plan (Pro 20, Ultra 40) × fracción.
create or replace function public.elio_prueba_dar(u uuid, p_codigo text, p_hasta timestamptz, p_fraccion text, p_plan text default 'ultra') returns json
language plpgsql security definer set search_path = public as $$
declare n numeric; d numeric; cred int; dis int; r public.elio_prueba_canje; pl text := lower(coalesce(p_plan, ''));
begin
  if pl not in ('pro', 'ultra') then raise exception 'PLAN'; end if;
  if p_fraccion is null or p_fraccion !~ '^[0-9]{1,4}/[0-9]{1,4}$' then raise exception 'FRACCION'; end if;
  n := split_part(p_fraccion, '/', 1)::numeric; d := split_part(p_fraccion, '/', 2)::numeric;
  if d = 0 or n = 0 or n > d then raise exception 'FRACCION'; end if;
  if p_hasta is null or p_hasta <= now() or p_hasta > now() + interval '31 days' then raise exception 'HASTA'; end if;
  if not exists (select 1 from public.perfiles where id = u) then raise exception 'USUARIO'; end if;
  cred := round(((public.elio_limites(pl)->>'semana')::numeric * 30 / 7) * n / d)::int;
  dis := floor((case pl when 'ultra' then 40 else 20 end) * n / d)::int;
  insert into public.elio_prueba_canje (usuario, codigo, plan, hasta, cupo_creditos, cupo_disenos)
    values (u, left(p_codigo, 40), pl, p_hasta, cred, dis)
    on conflict (usuario) do nothing;
  select * into r from public.elio_prueba_canje where usuario = u;
  return to_json(r);
end $$;
revoke all on function public.elio_prueba_dar(uuid, text, timestamptz, text, text) from public, anon, authenticated;

create or replace function public.elio_prueba_guardar_pendiente(u uuid, p_codigo text, p_hasta timestamptz, p_fraccion text, p_plan text default 'ultra') returns void
language sql security definer set search_path = public as $$
  insert into public.elio_prueba_pendiente (usuario, codigo, hasta, fraccion, plan)
  values (u, left(p_codigo, 40), p_hasta, left(p_fraccion, 20), case when lower(coalesce(p_plan, '')) = 'pro' then 'pro' else 'ultra' end)
  on conflict (usuario) do nothing
$$;
revoke all on function public.elio_prueba_guardar_pendiente(uuid, text, timestamptz, text, text) from public, anon, authenticated;

create or replace function public.elio_prueba_aplicar_pendiente(u uuid) returns timestamptz
language plpgsql security definer set search_path = public as $$
declare w public.elio_prueba_pendiente; r json;
begin
  select * into w from public.elio_prueba_pendiente where usuario = u for update;
  if not found then return null; end if;
  if w.hasta <= now() then delete from public.elio_prueba_pendiente where usuario = u; return null; end if;
  begin
    r := public.elio_prueba_dar(u, w.codigo, w.hasta, w.fraccion, w.plan);
  exception when others then return null;   -- se reintenta la próxima vez
  end;
  delete from public.elio_prueba_pendiente where usuario = u;
  return (r->>'hasta')::timestamptz;
end $$;
revoke all on function public.elio_prueba_aplicar_pendiente(uuid) from public, anon, authenticated;

-- ---------- 3) ¿Puede invitar? ----------
-- true si: el plan actual PAGADO es Pro o Ultra (elio_plan_base: no cuenta la prueba; vuelve a 'libre' si está pausado o vencido),
-- no está pausado y su primer pago aprobado (con monto > 0; fecha de revisión o, si falta, de creación) tiene 30 días o más.
create or replace function public.elio_puede_invitar(u uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select public.elio_plan_base(u) in ('pro', 'ultra')
     and not coalesce((select p.pausado from public.perfiles p where p.id = u), false)
     and coalesce((select min(coalesce(g.revisado, g.creado)) from public.pagos g where g.usuario = u and g.estado = 'aprobado' and g.monto > 0)
                  <= now() - interval '30 days', false)
$$;
revoke all on function public.elio_puede_invitar(uuid) from public, anon, authenticated;

-- ---------- 4) Estado para «Mi código»: incluye el plan de la prueba y puede_invitar ----------
create or replace function public.elio_canje_estado(u uuid) returns json
language plpgsql stable security definer set search_path = public as $$
declare c public.elio_celular; pr public.elio_prueba_canje;
begin
  select * into c from public.elio_celular where usuario = u;
  select * into pr from public.elio_prueba_canje where usuario = u;
  return json_build_object(
    'celular', json_build_object('verificado', c.usuario is not null, 'huella', c.cel_huella, 'ultimos3', c.ultimos3),
    'prueba', case when pr.usuario is null then null else json_build_object('desde', pr.desde, 'hasta', pr.hasta, 'activa', now() < pr.hasta,
      'plan', pr.plan, 'cupo_creditos', pr.cupo_creditos, 'cupo_disenos', pr.cupo_disenos) end,
    'premios', json_build_object('saldo', public.elio_premio_saldo(u), 'vence', public.elio_premio_vence(u)),
    'ganados', (select count(*) from public.elio_premios where usuario = u and quitado is null),
    'pagado', public.elio_es_pagado(u),
    'puede_invitar', public.elio_puede_invitar(u));
end $$;
revoke all on function public.elio_canje_estado(uuid) from public, anon, authenticated;

-- ---------- 5) WhatsApp: pausado v2 (no se quita nada) ----------
comment on table public.elio_celular is 'pausado v2: la verificación del celular por WhatsApp ya no se usa';
comment on table public.elio_verif_wa is 'pausado v2: la verificación del celular por WhatsApp ya no se usa';
comment on function public.elio_verif_crear(uuid) is 'pausado v2';
comment on function public.elio_verif_confirmar(text, text, text) is 'pausado v2';

-- ---------- Comprobación: todo en «true» ----------
select 'plan_prueba_pro_o_ultra' as que, pg_get_constraintdef((select oid from pg_constraint where conname = 'elio_prueba_canje_plan_check')) like '%pro%' as ok
union all select 'puede_invitar_existe', to_regprocedure('public.elio_puede_invitar(uuid)') is not null
union all select 'prueba_dar_5_parametros', to_regprocedure('public.elio_prueba_dar(uuid,text,timestamptz,text,text)') is not null
  and to_regprocedure('public.elio_prueba_dar(uuid,text,timestamptz,text)') is null
union all select 'sin_permisos_anon_auth', not has_function_privilege('authenticated', 'public.elio_puede_invitar(uuid)', 'execute')
  and not has_function_privilege('anon', 'public.elio_prueba_dar(uuid,text,timestamptz,text,text)', 'execute');
