# Elio × Códigos de canje R-248 — plan técnico (4-dic-2026)

Guía de Logrin: `FlexGo - ALL/Logrin Negocio/06 Entregas por versión/R-248 Códigos de canje (2026-12-04)/GUIA-conectar-producto.md`.
Decisión del dueño (4-dic): el celular se verifica **por WhatsApp al 917** (Kivo), sin SMS.
Nada se publica sin el «sí, publica» del dueño.

## Secretos (los crea el dueño en Elio › Edge Functions › Secrets; nunca en chat ni git)
- `CANJE_HMAC`: mismo valor que `CANJE_HMAC_ELIO` en Logrin. Firma Elio→canje-puente y también Kivo→Elio (verificación), con el prefijo `verif.` para separar direcciones.
- `CANJE_SAL`: cadena larga al azar, solo de Elio, para la huella del celular y del correo.

## A. SQL 50 (`supabase/50-canjes.sql`), repetible, termina con comprobaciones en true
Tablas (RLS activado y SIN políticas; solo las usan funciones security definer; revoke a anon/authenticated):
- `elio_celular(usuario uuid pk → perfiles, cel_huella text not null, ultimos3 text, verificado timestamptz not null)`.
- `elio_verif_wa(id bigserial, usuario uuid, codigo text (6 dígitos), creado, vence (15 min), usado timestamptz)`; único parcial por `codigo` entre los no usados y no vencidos (o se reintenta al crear). Máx. 5 creados por usuario por hora.
- `elio_prueba_canje(usuario uuid pk, codigo text, plan text 'ultra', desde timestamptz, hasta timestamptz, cupo_creditos int, cupo_disenos int, creado)`. Una por cuenta.
- `elio_premios(id bigserial, usuario uuid, pago_ref text unique, cantidad int, vence timestamptz, quitado timestamptz null, creado)`.
- `elio_premio_uso(consumo bigint, premio bigint, creditos int, pk(consumo, premio))`.
- `elio_canje_avisos(id bigserial, accion text check in ('pago','pago_anulado'), pago_ref text, invitado text, estado text 'pendiente'|'hecho', intentos int, creado, unique(accion, pago_ref))` — cola de reintentos si el puente falla.
- `pagos.estado` acepta además `'anulado'` (rehacer el check).

Reglas:
1. **Prueba Ultra 7 días con cupo cerrado.** `elio_plan_propio(u)`: si hay fila en `elio_prueba_canje` con `now() < hasta` y el plan propio calculado es `libre` o `impulso`, devuelve `'ultra'`. Al pasar `hasta` vuelve solo al plan anterior (se calcula al leer: sin cron, sin cobro, `perfiles` no se toca). La prueba NO cuenta como pagado y NO habilita «Ultra para 2» (`elio_comparte` = false durante la prueba; no se puede invitar a la 2.ª persona).
   - `cupo_creditos` = round(semana_ultra × 30/7 × fracción) con fracción del puente (`"7/30"` → 780 hoy). `cupo_disenos` = floor(bolsa_diseños_ultra × fracción) (40 → 9).
   - En `elio_creditos`: durante la prueba, `semana_max := least(semana_max, semana_usado + greatest(0, cupo_creditos − créditos gastados desde 'desde'))`. Así todo lo que gasta créditos (chat, tribunal, tesis, agente, imagen) queda dentro del cupo.
   - La bolsa de Diseños Pro (cr = 0) durante la prueba usa `cupo_disenos` como tope en `elio_cupo_imagen`.
   - `elio_prueba_dar(u, codigo, hasta, fraccion text)` (solo service_role): inserta si no existe; valida fracción `^[0-9]+/[0-9]+$` y ≤ 1; devuelve la fila.
2. **Premio +200 que vence a los 90 días.** `elio_premio_dar(u, pago_ref, cantidad, vence)` idempotente por `pago_ref` (cantidad 1..1000, vence ≤ 120 días).
   - `elio_creditos`: suma a `ventana_max` y `semana_max` el saldo de premios vivos (no quitados, `vence > now()`, cantidad − usados). Nuevo campo `premio` (saldo) y `premio_vence` (el más próximo).
   - Uso: trigger after insert or update of creditos en `consumo` (funciones que cuentan en la semana): borra las filas de `elio_premio_uso` de ese consumo y, si el gasto de la semana supera la base (límite del plan + cortesía), asigna el exceso (hasta los créditos de esa fila) a premios vivos, el que vence primero, sin pasar su saldo.
3. **Pago anulado.** `elio_premio_quitar(pago_ref)` marca `quitado = now()`: desaparece solo el saldo no usado; lo usado queda. `elio_pago_anular(pago bigint, motivo)` pasa un pago aprobado a `'anulado'` (y deja de contar en `elio_es_pagado`; el plan vuelve según reglas, el dueño decide si además baja `plan_vence`: aquí NO se toca).
4. Celular: `elio_verif_crear(u)` → código; `elio_verif_confirmar(codigo, cel_huella, ultimos3)` (service_role) marca `usado`, hace upsert en `elio_celular`. `elio_canje_estado(u)` para la web (vía función Deno): verificado + ultimos3, prueba activa (hasta, cupo), premios (saldo, vence), amigos que probaron = count de avisos/… (solo con datos propios: premios recibidos y si hay prueba).
5. Comprobaciones finales (patrón del SQL 49): tablas con RLS, sin permisos para anon/authenticated en todas las funciones nuevas, `elio_plan_propio` contiene `elio_prueba_canje`, `elio_creditos` contiene `elio_premios`, trigger existe, check de pagos con 'anulado'.

## B. Servidor
- `supabase/functions/_compartido/canje.ts`: `llamarPuente(cuerpo)` firma `HMAC-SHA256(CANJE_HMAC, hora + "." + cuerpo)` hex, cabeceras `x-producto: elio`, `x-hora`, `x-firma`, timeout 8 s; `huella(valor)` = HMAC-SHA256(CANJE_SAL, valor); `normalizarCel` (+51…), `normalizarCorreo`. Nunca registra secretos ni el número.
- Nueva función `supabase/functions/elio-canje/index.ts` (Verify JWT APAGADO; ella misma autentica):
  - Con `Authorization: Bearer <jwt>` (igual que elio-chat: `admin.auth.getUser`), cuerpo `{accion}`:
    - `estado` → `{ celular: {verificado, ultimos3}, codigo, activo, disponible, prueba: {hasta, cupo}|null, premios: {saldo, vence}, ganados }` (llama a `mi_codigo` solo si el celular está verificado; si el puente falla, `codigo: null` sin error técnico).
    - `verif_iniciar` → `{ codigo: "483920", enlace: "https://wa.me/51917952528?text=Verificar%20ELIO%20483920", vence }`.
    - `canjear {codigo}` → exige celular verificado; manda `canjear` con `registrado_en = auth.users.created_at`, `ya_pago = elio_es_pagado`; si ok → `elio_prueba_dar`; devuelve `{ok, hasta}` o `{ok:false, motivo}` (motivos de la guía + `sin_celular`, `error`).
  - Llamada de Kivo/Logrin (sin JWT): cabeceras `x-hora`, `x-firma = hex(HMAC(CANJE_HMAC, "verif." + hora + "." + cuerpo))`, ±5 min, comparación en tiempo constante, cuerpo ≤ 2 KB; `{accion:"verif_confirmar", codigo:"483920", telefono:"51917952528"}` → normaliza a `+51…`, calcula huella, `elio_verif_confirmar`. Respuesta `{ok:true}` o `{ok:false}` (sin detalles). Sin CORS para esta acción.
  - CORS solo para `https://elio.flexgogroup.com` (y localhost en pruebas) en las acciones de usuario.
- `resenas-puente`: después de que `activar_plan` (y `extender` si crea pago) apruebe un pago con monto > 0 → aviso `pago` con `pago_ref = "elio-pago-<id de pagos>"` e `invitado_ext = usuario`; si `premiar` → `elio_premio_dar`. Nueva acción de escritura `anular_pago {pago, motivo}` → `elio_pago_anular` + aviso `pago_anulado` → si `quitar` → `elio_premio_quitar`. Si el puente falla, queda en `elio_canje_avisos` como pendiente y se reintenta (máx. 5 pendientes) en la siguiente acción de escritura del puente. Nunca falla la aprobación del pago por esto.

## C. Web
- Menú del usuario: «Mi código» (`#ver-codigo`) abre la ventana `#mi-codigo`:
  1. Si el celular no está verificado: explica y botón «Verificar por WhatsApp» (abre el enlace de `verif_iniciar`); después «Ya lo envié» recarga el estado.
  2. Código grande, **Copiar**, **Compartir por WhatsApp** («Prueba Elio gratis con mi código ELIO-XXXXXX: https://elio.flexgogroup.com/?canje=ELIO-XXXXXX»). Si `activo=false`: «Los canjes están en pausa por ahora». Si `codigo=null`: no se muestra el bloque del código.
  3. Qué gana: «+200 créditos cuando tu amigo pague su primer mes (vencen a los 90 días)» y qué recibe el amigo: «Elio Ultra por 7 días, gratis». Premios ganados y saldo.
  4. Campo «¿Tienes un código de canje?» + botón Canjear (mensajes de la tabla de la guía).
- `?canje=XXX` → `sessionStorage` (`elio_canje`), en mayúsculas; al entrar con sesión abre «Mi código» con el código ya escrito (y si falta verificar, primero eso). Casilla opcional en el registro con el mismo campo.
- Durante la prueba, la tarjeta del plan dice «Ultra (prueba hasta dd/mm)».

## D. Términos y privacidad
- `terminos.html`: versión 1.8 · 4-dic-2026, sección **11. Códigos de canje** con el texto de la guía (sección 6).
- `privacidad.html`: el celular se verifica enviando un mensaje de WhatsApp al 917 de FlexGo; Elio guarda solo una huella cifrada y los 3 últimos dígitos.

## E. Kivo (Logrin) — lo hace el chat de Kivo
En `kivo_z_recibir`, antes de la IA y solo en la ficha 917: si el texto es `^\s*verificar\s+elio\s+([0-9]{6})\s*$` (sin importar mayúsculas), llamar a `https://dpipmmocrooizngopayz.supabase.co/functions/v1/elio-canje` con el contrato de B (firma `verif.`), responder fijo «Listo, tu celular quedó verificado. Vuelve a Elio.» (o «Ese código venció…» si `ok:false`) y no gastar cupo de IA. Mismo patrón para `CREA`/`NORM` cuando conecten.

## F. Para activar (dueño)
1. Secretos `CANJE_HMAC` y `CANJE_SAL` en Elio. 2. SQL 50 en Elio (todo true). 3. Desplegar `elio-canje` (Verify JWT apagado) y `resenas-puente`. 4. Kivo con el atajo de verificación. 5. Web publicada (términos 1.8). 6. Consola › Códigos de canje › Elio: Activo. 7. Actualizar `kivo_ecosistema` (fila elio) con «Mi código».

## Estado al 4-dic-2026 (sin publicar)
- Programado y revisado: SQL 50 (PGlite 66/66, 15 comprobaciones en true, corre 2 veces), `elio-canje`, `_compartido/canje.ts` (4/4), `resenas-puente` (aviso de pago en cola dentro de `elio_puente_activar`, acción `anular_pago`), web «🎁 Mi código», `?canje=`, términos 1.8, privacidad 2.12, sw elio-v3.
- Cambios tras el revisor: prueba + premio con tope total (cupo + premio), la prueba solo vale en plan base libre y no pausado, canje aprobado que no se pudo aplicar queda en `elio_prueba_pendiente`.
- `estado` con `ligero:true` no llama al puente (lo usa la tarjeta del plan).
- Kivo: pedido enviado al chat «Agentes KIVOs ALL» (atajo «Verificar ELIO 123456»). Fila Kivo lista: `supabase/kivo-elio-canjes-2026-12-04.sql`.
- Pendiente: la consola necesita un botón «Anular pago» que llame a `anular_pago` del puente de Elio; los textos fijos «+200» y «7 días» de la web se cambian a mano si cambia la consola.
- sw.js pasa a elio-v4 (la v3 la usó el commit 58b3ad5 del chat ELIO CHAT; no revertir sus líneas de pago Yape/Plin).
- Kivo: el chat «Agentes KIVOs ALL» lo hará como R-252 en la función Edge kivo-zernio (firma con CANJE_HMAC_ELIO, tope por remitente). Espera el visto bueno del dueño en ese chat y la revisión de seguridad; avisará para la prueba conjunta.
- Rebase hecho sobre dc76ba1 (publicado por ELIO CHAT): app.js?v=63, sw elio-v4; no pisar contextoReciente(), el manejador del ojito, resolverPedidoImagen ni ipCliente.

## PUBLICADO 4-dic-2026 («sí, publica» del dueño)
- main 4d79f01; gh-pages 58d40db. md5 en vivo = local: app.js bb50dc6c, index.html fec7bee7, sw.js 266d7adc, terminos dad1112c, privacidad b26b71d6.
- SQL 50 en Elio: 15/15 true. resenas-puente desplegada (POST sin firma 401). elio-canje creada, Verify JWT apagado (GET 405, sin sesión 401, Kivo sin firma 401).
- Logrin: fila kivo_ecosistema 'elio-codigo-canje' en 'muy_pronto' (comprobación true).
- Volver atrás: resenas-puente = git dc76ba1; gh-pages = d1c921c; las tablas nuevas no afectan si se borra la función elio-canje.

## v2 (4-dic)
Decisión del dueño: se quita la verificación por WhatsApp. Contrato: Logrin › R-248 › canjes-v2.
- **Quién invita:** plan Pro o Ultra PAGADO (no prueba), sin pausa, con el primer pago aprobado de 30 días o más (`elio_puede_invitar`: mínimo de `coalesce(revisado, creado)` en `pagos` con `estado='aprobado'` y `monto > 0`). 3 pases al mes, de un solo uso (los crea Logrin con la acción `mis_pases`).
- **Amigo:** prueba Pro 7 días (cupo 7/30: 540 créditos y 4 Diseños Pro). Si el puente dice `ultra`, se da Ultra (compatibilidad). SQL 52: `elio_prueba_canje.plan` y `elio_prueba_pendiente.plan` aceptan pro/ultra; `elio_prueba_dar(u, codigo, hasta, fraccion, plan)`.
- **Huellas** (HMAC con CANJE_SAL, en `elio-canje`): correo normalizado (Gmail sin puntos ni «+…»), equipo (JSON canónico de rasgos), navegador (uuid de localStorage) e IP real. Logrin las guarda; Elio no tiene tablas nuevas. La IP no se guarda ni se registra.
- **Antes del puente:** correos desechables (lista corta) y tamaños (strings ≤ 200, equipo ≤ 2 KB). Nuevo motivo `requiere_tarjeta` (etapa 2, apagada).
- **WhatsApp pausado:** `verif_iniciar` y `verif_confirmar` responden `{ok:false, motivo:'pausado'}` sin tocar la base; tablas y funciones quedan comentadas «pausado v2». Elio nunca llama a `mi_codigo` ni a `canjear` v1.
- **Web:** «Mi código» con lista de pases (Copiar / Compartir), «Te quedan N este mes», mensajes nuevos, plan Pro/Ultra en la tarjeta. app.js?v=65, sw elio-v6, términos 1.9 (sección 11), privacidad 2.13.
- **Despliegue:** SQL 52 → función elio-canje → resenas-puente (solo copia en línea de canje.ts, sin cambio de comportamiento) → web. Pruebas: canjes-50 66/66, canjes-52 28/28, canje.test.mjs 6/6.

