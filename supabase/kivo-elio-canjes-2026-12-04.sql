-- Kivo conoce «Mi código» de Elio (R-248, 4-dic-2026).
-- Se corre en el SQL Editor de LOGRIN (owtweebqlmoarbsvtiau). Se puede correr más de una vez.
-- PASO 1 (hoy, mientras Elio está apagado en Consola › Códigos de canje): se deja en 'muy_pronto'.
-- PASO 2 (el día que el Dueño active Elio en la consola): volver a correr cambiando 'muy_pronto' por 'disponible'.
-- Las cifras deben coincidir con la tarjeta de Elio en Consola › Códigos de canje (hoy: Ultra 7 días, +200 créditos que vencen a los 90 días).
insert into kivo_ecosistema (id, nombre, que_es, precios, enlace, estado, orden)
values (
  'elio-codigo-canje', 'Elio · Mi código (invita a un amigo)',
  'En Elio, «🎁 Mi código» (menú de tu cuenta) te da un código para invitar amigos, con botones Copiar y Compartir por WhatsApp. Primero verificas tu celular enviando un mensaje de WhatsApp al 917 952 528 desde Elio. Tu amigo, con una cuenta nueva de Elio (de 7 días o menos), escribe el código o abre tu enlace y prueba Elio Ultra 7 días gratis, sin cobro: al terminar vuelve solo a su plan. Una prueba por celular y por cuenta; no se puede usar el propio código.',
  'Gratis. Quien invita recibe +200 créditos cuando su amigo paga su primer mes; esos créditos vencen a los 90 días. Si el pago se anula, se quita lo que no se usó. FlexGo puede pausar esta promoción.',
  'https://elio.flexgogroup.com', 'muy_pronto',
  (select coalesce(max(orden), 0) + 1 from kivo_ecosistema)
)
on conflict (id) do update set
  nombre = excluded.nombre, que_es = excluded.que_es, precios = excluded.precios,
  enlace = excluded.enlace, estado = excluded.estado, actualizado = now();

-- Comprobación: 1 fila en «true»
select 'elio_codigo_canje' as que, exists (select 1 from kivo_ecosistema where id = 'elio-codigo-canje' and char_length(que_es) <= 700) as ok;
