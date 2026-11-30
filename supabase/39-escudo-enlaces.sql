-- ELIO · Versión 39 (29-nov-2026): escudo de enlaces (R-219) en el registro de seguridad.
--  Pedido del usuario: «si alguien entró a Elio y mandó un link virus, automáticamente este agente lo detecte y lo bloquee».
--  - Nuevo código ENLACE_BLOQUEADO (enlace peligroso o persona en pausa: Elio no llama a la IA ni guarda el mensaje).
--  - Nuevo flujo «agente» (Modo agente: presentación, datos e investigación).
--  - El detalle guarda solo el motivo y el dominio (sin ruta ni parámetros), nunca el mensaje.
-- Se ejecuta en el SQL Editor del proyecto «elio». Se puede repetir sin daño.

alter table public.eventos_seguridad drop constraint if exists eventos_seguridad_codigo_check;
alter table public.eventos_seguridad add constraint eventos_seguridad_codigo_check
  check (codigo in ('SECRET_BLOCK','PRIVACY_REDACT','RATE_LIMIT','BUSY_LIMIT','OUTPUT_BLOCK','CANARY_LEAK','CRISIS_SUPPORT','FILE_REJECT','ACCESS_DENIED','POLICY_UNAVAILABLE','ENLACE_BLOQUEADO'));
alter table public.eventos_seguridad drop constraint if exists eventos_seguridad_flujo_check;
alter table public.eventos_seguridad add constraint eventos_seguridad_flujo_check
  check (flujo in ('chat','invitado','biblioteca','memoria','logrin','admin','agente'));

-- Comprobación: 2 filas en «true»
select 'acepta_enlace_bloqueado' as que, pg_get_constraintdef((select oid from pg_constraint where conname = 'eventos_seguridad_codigo_check')) like '%ENLACE_BLOQUEADO%' as ok
union all select 'acepta_agente', pg_get_constraintdef((select oid from pg_constraint where conname = 'eventos_seguridad_flujo_check')) like '%agente%';
