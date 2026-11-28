-- ELIO · Versión 27 (28-nov-2026): corrige la devolución de créditos.
--  Error encontrado en la prueba de la búsqueda web: en elio_cobrar_consumo, el parámetro «creditos» tenía el mismo nombre
--  que la columna, y SQL usaba la columna. Resultado: siempre quedaba la reserva estimada, y si la respuesta fallaba,
--  los créditos NO se devolvían. Ahora se usa el parámetro de la función.
-- Se ejecuta en el SQL Editor del proyecto «elio». Se puede repetir sin daño.

create or replace function public.elio_cobrar_consumo(c bigint, costo numeric, creditos int) returns void
language sql security definer set search_path = public as $$
  update public.consumo set costo_usd = elio_cobrar_consumo.costo, creditos = greatest(0, elio_cobrar_consumo.creditos) where id = elio_cobrar_consumo.c
$$;
revoke all on function public.elio_cobrar_consumo(bigint, numeric, int) from public, anon, authenticated;

-- Devuelve los créditos de los intentos que fallaron (sin respuesta y sin costo) en las últimas 48 horas
update public.consumo set creditos = 0
where funcion = 'chat' and costo_usd = 0 and creditos > 0 and creado > now() - interval '48 hours';

-- Comprobación: 1 fila en «true»
select 'cobro_usa_parametro' as que, pg_get_functiondef('public.elio_cobrar_consumo(bigint, numeric, integer)'::regprocedure) like '%elio_cobrar_consumo.creditos%' as ok;
