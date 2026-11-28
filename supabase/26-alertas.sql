-- ELIO · Versión 26 (28-nov-2026): alertas automáticas desde la base de datos («siempre operativo»).
--  Cada 15 minutos revisa y avisa por correo a pagos@flexgogroup.com (una vez por día y por tipo):
--   - Gasto de IA del día al 80 % del tope total (y otra vez al 100 %: Elio deja de responder hasta mañana).
--   - Gasto del plan Libre al 80 % de su tope.
--   - Muchos errores al responder hoy (20 o más).
--   - Eventos del dato de control interno (alguien intentó sacar las instrucciones y algo se filtró).
--  Los topes son los mismos de la función elio-chat (TOPE_TOTAL_USD = 15 y TOPE_LIBRE_USD = 1 por defecto).
-- Se ejecuta en el SQL Editor del proyecto «elio». Se puede repetir sin daño.

create table if not exists public.alertas_enviadas (
  dia date not null default (now() at time zone 'America/Lima')::date,
  tipo text not null,
  enviado timestamptz not null default now(),
  primary key (dia, tipo)
);
alter table public.alertas_enviadas enable row level security;   -- sin políticas: solo el servidor

create or replace function public.elio_alertas_revisar(tope_total numeric default 15, tope_libre numeric default 1) returns int
language plpgsql security definer set search_path = public as $$
declare d date := (now() at time zone 'America/Lima')::date; g record; errores int; canario int; enviados int := 0;
  procedure_alerta text; asunto text; cuerpo text;
begin
  select coalesce(total_usd, 0) as total, coalesce(libre_usd, 0) as libre into g from public.gasto_dia where dia = d;
  select coalesce(sum(m0.n), 0) into errores from public.metricas_uso m0 where m0.dia = d and m0.tipo = 'error';
  select count(*) into canario from public.eventos_seguridad where codigo = 'CANARY_LEAK' and creado > now() - interval '1 day';
  for procedure_alerta, asunto, cuerpo in
    select * from (values
      ('gasto_100', '🔴 Elio llegó al tope de gasto de hoy', 'El gasto de IA de hoy llegó a US$ ' || round(coalesce(g.total,0), 2) || ' (tope US$ ' || tope_total || '). Elio deja de responder hasta mañana. Si fue por muchos clientes nuevos, se puede subir el tope (TOPE_TOTAL_USD).'),
      ('gasto_80', '🟠 Elio usó el 80 % del gasto de IA de hoy', 'El gasto de IA de hoy va en US$ ' || round(coalesce(g.total,0), 2) || ' de US$ ' || tope_total || '.'),
      ('libre_80', '🟠 El plan gratis de Elio usó el 80 % de su gasto de hoy', 'El plan Libre va en US$ ' || round(coalesce(g.libre,0), 2) || ' de US$ ' || tope_libre || '. Al llegar al tope, los usuarios gratis esperan hasta mañana.'),
      ('errores', '🟠 Elio tuvo muchos errores hoy', 'Hoy hubo ' || errores || ' errores al responder. Revisar el panel de Elio (Aprendizaje › Errores).'),
      ('canario', '🔴 Alerta de seguridad en Elio', 'Se detectó el dato de control interno en una respuesta (se bloqueó antes de mostrarse). Revisar el panel de Elio › Seguridad.')
    ) v(tipo, a, c)
    where (v.tipo = 'gasto_100' and coalesce(g.total,0) >= tope_total)
       or (v.tipo = 'gasto_80' and coalesce(g.total,0) >= tope_total * 0.8 and coalesce(g.total,0) < tope_total)
       or (v.tipo = 'libre_80' and coalesce(g.libre,0) >= tope_libre * 0.8)
       or (v.tipo = 'errores' and errores >= 20)
       or (v.tipo = 'canario' and canario > 0)
  loop
    if exists (select 1 from public.alertas_enviadas where dia = d and tipo = procedure_alerta) then continue; end if;
    perform public.elio_correo('pagos@flexgogroup.com', asunto, '<p>' || public.elio_html(cuerpo) || '</p><p style="color:#888">Vigilante de Elio · ' || to_char(now() at time zone 'America/Lima', 'DD/MM HH24:MI') || '</p>', cuerpo, 'elio-alerta');
    insert into public.alertas_enviadas (dia, tipo) values (d, procedure_alerta) on conflict do nothing;
    enviados := enviados + 1;
  end loop;
  return enviados;
end $$;
revoke all on function public.elio_alertas_revisar(numeric, numeric) from public, anon, authenticated;

select cron.unschedule('elio-alertas') where exists (select 1 from cron.job where jobname = 'elio-alertas');
select cron.schedule('elio-alertas', '*/15 * * * *', 'select public.elio_alertas_revisar()');

-- Limpieza semanal de lo vencido (eventos 90 días, muestras 18 meses, métricas 24 meses)
select cron.unschedule('elio-limpieza') where exists (select 1 from cron.job where jobname = 'elio-limpieza');
select cron.schedule('elio-limpieza', '30 8 * * 1', 'select public.elio_limpiar_eventos(); select public.elio_limpiar_muestras(); select public.elio_limpiar_metricas(); delete from public.alertas_enviadas where dia < current_date - 60;');

-- Comprobación: 3 filas en «true»
select 'alertas_rls' as que, (select rowsecurity from pg_tables where schemaname='public' and tablename='alertas_enviadas') as ok
union all select 'cron_alertas', exists (select 1 from cron.job where jobname = 'elio-alertas')
union all select 'cron_limpieza', exists (select 1 from cron.job where jobname = 'elio-limpieza');
