# Especificación · Fase 1: imágenes, enrutador («jefe») y panel «Mi uso»

Aprobada por el usuario: «Sí, fase 1» (2-dic-2026). **No se publica nada sin su «sí, publica».**

Repositorio: `Elio Chat/elio-app`:
- web estática en `web/`;
- funciones de Supabase en `supabase/functions/*`;
- SQL numerado en `supabase/NN-*.sql`.

Lee antes:
- `supabase/32-agente.sql` y `35-agente-investigar.sql`: tareas_agente, elio_cupo_agente, elio_reservar_agente y elio_cobrar_consumo;
- `supabase/functions/elio-agente/index.ts`: patrón de las tareas «datos» e «investigacion», escudo de enlaces y guardia;
- `web/app.js`: modo agente (alrededor de la línea 1440) y medidor de créditos `pintarCreditos` (alrededor de la línea 1212).

## Reglas fijas (de CLAUDE.md)
- Todo el texto visible va en español simple.
- **Nunca** se nombra al proveedor (OpenAI) en la web ni en los mensajes de Elio. Sí se nombra en `privacidad.html`, que por ley lo exige.
- Sin «ilimitado».
- Lo que no funcione sin la clave dice «Muy pronto».
- La clave `OPENAI_API_KEY` la pone el dueño en los Secrets de Supabase. **Nunca** va en el código ni en git.

## Cupos de imágenes (en un solo lugar, fáciles de cambiar)
OpenAI no publica límites de ChatGPT. Por eso se usan topes prudentes.

| Plan | Calidad | Créditos por imagen | Por día | Por semana (lunes, hora de Lima) | En calidad alta por semana |
|---|---|---|---|---|---|
| libre | low | 3 | 1 | 3 | 0 |
| impulso | medium | 22 | 2 | 5 | 0 |
| ultra | medium (o high si lo elige) | 22 (high: 85) | 4 | 10 | 3 |

Además, cada imagen gasta créditos de la ventana de 5 horas y de la semana, como el resto de Elio. Se revisa con `elio_reservar_agente`.

**Invitados (sin cuenta):** no pueden hacer imágenes. Elio responde: «Crea tu cuenta gratis para hacer imágenes».

## 1. SQL `supabase/42-imagenes.sql`
El archivo se puede repetir sin daño y termina con comprobaciones en «true».

- **Tipos de tarea:** `tareas_agente_tipo_check` acepta también `'imagen'`.
- **`elio_cupo_agente(u,t)`:** se reescribe completa, conservando las ramas actuales. Se agrega la rama `t='imagen'` con el tope semanal de la tabla.
- **Función nueva `elio_cupo_imagen(u uuid) returns json`** (security definer, revocada para todos). Devuelve:
  - `{plan, calidad, creditos, dia:{usadas,tope,renueva}, semana:{usadas,tope,renueva}, alta:{usadas,tope}}`;
  - cuenta las `tareas_agente` de tipo imagen con estado ≠ 'fallo';
  - «renueva» del día = la próxima medianoche de Lima; de la semana = el próximo lunes a las 00:00 de Lima;
  - «alta» = las imágenes de la semana cuyo `entrada->>'calidad' = 'high'`.
- **`elio_mi_uso() returns json`** (solo authenticated, con `auth.uid()`). Devuelve `{creditos: elio_creditos(uid), imagenes: elio_cupo_imagen(uid)}` para el panel.
- **`elio_reservar_imagen(u uuid, calidad text, prompt_corto text) returns json`** (security definer, revocada):
  1. Toma el mismo candado que `elio_reservar_agente`.
  2. Revisa el tope del día, de la semana y de alta. Si se excede, `raise 'CUPO_DIA|renueva'`, `'CUPO|renueva'` o `'ALTA|renueva'`.
  3. Si pasa, llama a `elio_reservar_agente(u,'imagen',prompt_corto,jsonb_build_object('calidad',calidad),'imagen',creditos)`.
  4. Si el `consumo.motor` tiene un check, debe aceptar 'imagen'. Revísalo y amplíalo si hace falta. Si no, usa 'orbita'.
- **Carpeta privada en Storage `imagenes`:** `public=false`, 10 MB, `image/png` e `image/webp`. **Sin** políticas para anon ni authenticated: el servidor da enlaces firmados.
- **Borrado:** donde `resenas-puente` borra los archivos de «biblioteca» al eliminar una cuenta (alrededor de la línea 182), hay que borrar también los de `imagenes/<uid>/`. Anótalo en la entrega para que Opus lo revise.

## 2. `supabase/functions/elio-agente/index.ts`: tarea `imagen`
Body: `{tarea:'imagen', prompt, calidad?}`. `calidad` solo vale para Ultra ('medium' o 'high'). Los demás planes usan la calidad de su plan.

1. `limpio(prompt, 1000)`. Si tiene menos de 4 letras, 400. Aplica el escudo de enlaces, como ya se hace con tema/base/pregunta.
2. **Filtro propio, antes de gastar:**
   - Una regex rechaza contenido sexual, menores, violencia gráfica, armas, drogas y odio.
   - **Revisión con Haiku** (`claude-haiku-5-5`, `max_tokens` 60): responde solo JSON `{ok:boolean, motivo:"persona_real"|"menor"|"sexual"|"violencia"|"marca"|"otro"|null}`.
   - Rechaza **rostros o personas reales identificables** (famosos, políticos o cualquier persona con nombre propio) si no hay permiso, logos o marcas ajenas, y todo lo anterior.
   - Mensaje amable en español según el motivo, sin nombrar proveedores.
3. **Mejorar el pedido con Haiku** (`max_tokens` 300): convierte el pedido en una descripción visual en inglés para el generador, con estas reglas de estilo para que **no parezca hecha con IA**:
   - luz natural, imperfecciones reales, encuadre de fotógrafo;
   - nada de «personas sonriendo al celular», nada de brillos plásticos ni simetría perfecta;
   - **sin texto dentro de la imagen**, salvo que lo pidan.
   - El pedido de la persona va entre `<pedido>` como DATO, nunca como orden.
4. **Reserva:** `elio_reservar_imagen`. Traduce los errores a mensajes con fecha y hora de renovación (patrón de investigar).
5. **Generación:** `fetch('https://api.openai.com/v1/images/generations')` con:
   - `model: Deno.env.get('MODELO_IMAGEN') ?? 'gpt-image-2'`, `prompt`, `size:'1024x1024'`, `quality`, `n:1`, `moderation:'auto'`;
   - un tiempo límite de 120 s.
   - Si no está `OPENAI_API_KEY`, responde 503 «Crear imágenes llega muy pronto».
   - Si OpenAI rechaza por contenido (400 con `moderation`/`safety`), usa un mensaje amable, **no cobra** y marca la tarea como 'fallo'.
6. **Guardar y cobrar:**
   - Guarda el PNG (b64) en `imagenes/<uid>/<tareaId>.png`.
   - Pone en `tareas_agente.resultado` `{ruta, calidad}` y estado 'listo'.
   - Cobra con `elio_cobrar_consumo(consumoId, costo_real, creditos_fijos)`, donde el costo real es la imagen más los dos Haiku. Precios: low 0.006, medium 0.053, high 0.211 USD.
   - Llama a `elio_sumar_uso` y `elio_metrica` (clave `agente_imagen`).
   - Si algo falla, marca 'fallo' y devuelve los créditos con `creditos: 0`, igual que en investigar.
7. **Respuesta JSON** (no hace falta SSE):
   - `{ok, id, url: enlace firmado de 1 hora, calidad, creditos, estado: elio_creditos, imagenes: elio_cupo_imagen}`.
   - `GET` o `POST {tarea:'imagen_url', id}` devuelve un enlace firmado nuevo, solo si la tarea es del usuario.
8. **Gasto global:** suma a `gasto_dia` igual que las otras tareas (revisa `TOPE_TOTAL`).

## 3. `supabase/functions/elio-chat/index.ts`: el «jefe» (enrutador barato)
Va **antes** de reservar créditos del chat, solo si **no** hay adjunto ni documento.

- **Regla fuerte, gratis:** una regex como `/\b(dib[uú]ja(me)?|haz(me)? (una )?(imagen|ilustraci[oó]n|foto|logo|dibujo)|genera(me)? (una )?(imagen|foto|ilustraci[oó]n)|crea(me)? (una )?(imagen|ilustraci[oó]n|foto|logo|dibujo|afiche|portada))\b/i` → ruta «imagen».
- **Regla débil:** si menciona «imagen», «foto», «logo», «dibujo» o «ilustración» sin coincidir con la fuerte, **Haiku clasifica** (`max_tokens` 5) con la respuesta «imagen» o «chat». Cuesta menos de US$ 0,0001.
- **Ruta imagen:**
  - **No** llama a la IA del chat y **no** cobra.
  - Responde `json(200, {ruta:'imagen', prompt: texto, imagenes: elio_cupo_imagen(user.id)})`.
  - **Invitado:** `json(401, {mensaje:'Crea tu cuenta gratis para hacer imágenes.', codigo:'registro'})`.
- **Ruta chat:** sigue igual que hoy.

## 4. Web (`web/index.html`, `web/app.js`, `web/app.css`)
- **Al enviar en el chat:** si la respuesta es JSON con `ruta:'imagen'`, el chat muestra una **tarjeta**:
  - «🎨 Crear imagen» con el pedido editable;
  - «Te quedan X hoy · Y esta semana · gasta Z créditos»;
  - en Ultra, el selector «Calidad: Normal / Alta (85 créditos, quedan N esta semana)»;
  - los botones **Crear** y **Cancelar**.
- **Crear** llama a `elio-agente {tarea:'imagen'}`, muestra «Creando tu imagen… (puede tardar hasta un minuto)» y luego la imagen en el chat con:
  - el botón **Descargar**;
  - el «¿Te sirvió? 👍/👎» que ya existe, si es reutilizable.
- **Acceso directo:** botón «🎨 Crear imagen» en el menú lateral, junto a Modo agente. Abre la misma tarjeta vacía.
- **Panel «Mi uso»:** amplía `#cupos` usando `elio_mi_uso()`:
  - barras de créditos de 5 horas y de la semana (ya existen);
  - **Imágenes hoy** e **Imágenes esta semana**;
  - en Ultra, **En calidad alta**;
  - cada barra con «Se renueva a las HH:MM» o «Se renueva el lunes 8 a las 00:00».
  - Debe abrirse también desde el menú de usuario con el botón «📊 Mi uso».
- **Avisos:** al llegar al **80 %** y al **100 %** de cada cupo (créditos 5 h, semana, imágenes día y semana), un toast **una sola vez por ventana**. Se recuerda en `localStorage` con try/catch, con una clave que incluye la fecha de renovación.
- **Sin la clave del servidor:** la tarjeta muestra «Crear imágenes llega muy pronto» si la respuesta es 503.
- **Caché:** sube las versiones `app.js?v=` y `app.css?v=` en `index.html`.

## 5. Textos legales
- **`terminos.html`:** nueva sección «6.13 Crear imágenes», con los cupos de la tabla, la calidad por plan, los créditos y lo que no se permite (personas reales sin permiso, menores, sexual, violencia, marcas ajenas). Explica que las imágenes se guardan para que puedas verlas y descargarlas. Sube la versión.
- **`privacidad.html`:** sección «Imágenes». Las crea un proveedor (OpenAI, en EE. UU.) a partir de una descripción. Se guardan en tu cuenta. Se borran al borrar la cuenta. Sube la versión.

## Entrega
- **No** hagas commit, push ni despliegues.
- Revisa la sintaxis con `node --experimental-strip-types --check` en los `.ts` y `node --check` en `app.js`.
- Al final, lista los archivos cambiados y cualquier duda.
