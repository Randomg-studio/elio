-- ELIO · Versión 37 (28-nov-2026): lectura «pagos» para el libro único de cobros de la consola (R-206.1).
--  Pedido del usuario: «que lo vaya registrando… este 199 se cobró de Elio».
--  - Solo lectura. Solo pagos APROBADOS con monto mayor que 0 (las cortesías no son cobros).
--  - Correo tapado («an***@gmail.com»). Sin celular, sin número de operación, sin id de la persona.
--  - id_peticion va SOLO si el pago lo registró la consola (activar_plan), para que no se cuente dos veces.
-- Se ejecuta en el SQL Editor del proyecto «elio». Se puede repetir sin daño.

create or replace function public.elio_puente_pagos(desde date) returns json
language sql stable security definer set search_path = public as $$
  select json_build_object('ok', true, 'producto', 'elio', 'desde', desde, 'pagos', coalesce(json_agg(x order by x.fecha desc), '[]'::json))
  from (
    select
      g.id,
      coalesce(g.revisado, g.creado) as fecha,
      g.monto,
      'PEN' as moneda,
      g.medio,                                                     -- null en pagos antiguos hechos desde la app
      'Elio ' || initcap(g.plan) || ' · ' || g.meses || (case when g.meses = 1 then ' mes' else ' meses' end) as plan_o_concepto,
      left(split_part(au.email, '@', 1), 2) || '***@' || split_part(au.email, '@', 2) as correo_vista,
      (select ar.id_peticion from public.admin_registro ar
        where ar.accion = 'activar_plan' and ar.usuario = g.usuario and ar.detalle->>'operacion' = g.operacion
        order by ar.id desc limit 1) as id_peticion
    from public.pagos g
    left join auth.users au on au.id = g.usuario
    where g.estado = 'aprobado' and g.monto > 0
      and coalesce(g.revisado, g.creado) >= (desde::timestamp at time zone 'America/Lima')
    order by coalesce(g.revisado, g.creado) desc
    limit 500
  ) x
$$;
revoke all on function public.elio_puente_pagos(date) from public, anon, authenticated;

-- Comprobación: 2 filas en «true»
select 'pagos_no_publico' as que, not has_function_privilege('authenticated', 'public.elio_puente_pagos(date)', 'execute') as ok
union all select 'responde_ok', (public.elio_puente_pagos(current_date - 400) ->> 'ok')::boolean;
