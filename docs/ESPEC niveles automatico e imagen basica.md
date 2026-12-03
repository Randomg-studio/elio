# Especificación: niveles con nombre nuevo, modo «Automático» e Imagen Básica (Google)

Aprobada por el dueño el 2-dic-2026: «dale», con los nombres Básico 1.1, Intermedio 2.1, Pro 3.1 y Ultra Pro 4.1. **No se publica nada sin su «sí, publica».**

El repositorio es `Elio Chat/elio-app`. Ya existe la fase 1 de imágenes (sin publicar): SQL 42, tarea `imagen` en `elio-agente`, el «jefe» `quiereImagen` en `elio-chat` y la tarjeta y el panel «Mi uso» en `web/app.js`. Hoy esa fase está apagada: `IMAGENES_ON` en elio-chat depende de `OPENAI_API_KEY`, y en la web depende de `CFG.IMAGENES`. Lee `docs/ESPEC fase 1 imagenes y enrutador.md`.

Reglas:
- Nunca nombres al proveedor en la web, en los mensajes de Elio ni en `terminos.html`. Solo en `privacidad.html`, y aun ahí hoy se habla de «nuestro servicio de inteligencia artificial».
- Sin «ilimitado».
- Español simple.
- Las claves no van en el código.

## A. Nombres visibles de los niveles
Los ids internos NO cambian: `chispa`, `pulso`, `orbita` y `cumbre` siguen en el código y en la base.

| id | Nombre visible | Descripción corta |
|---|---|---|
| chispa | **Básico 1.1** | Rápido para lo diario |
| pulso | **Intermedio 2.1** | Tareas de varios pasos |
| orbita | **Pro 3.1** | Análisis, documentos e investigación |
| cumbre | **Ultra Pro 4.1** | Lo más difícil, a fondo |

Cambia el texto visible en `web/app.js` (`MOTORES` y cualquier texto con Chispa, Pulso, Órbita o Cumbre), en `web/index.html`, en `web/terminos.html` (sección 4 y donde aparezcan) y en `web/privacidad.html`, si aparecen.

En `supabase/functions/*/index.ts`, cambia los textos que vea la persona, como «Órbita» en mensajes de cupo o «probadita de Órbita». Ahí debe decir «Pro 3.1».

Deja los comentarios internos como estén. Busca con grep, sin distinguir mayúsculas, «chispa», «pulso», «órbita», «orbita» y «cumbre» en los textos visibles. Cuidado: no cambies los ids.

## B. Modo «Automático» (el «jefe» elige el nivel)
- **Web:** en el selector de nivel, agrega como primera opción **«Automático · Elio elige el mejor nivel para tu pedido»**. Será la opción por defecto para personas nuevas. La elección se recuerda como hoy, en localStorage con try/catch. Cuando está en Automático, el cuerpo que se envía lleva `motor: "auto"`. Al llegar la respuesta, la burbuja muestra discretamente «Respondió: Pro 3.1». Para eso, el servidor manda el evento SSE `{tipo:"nivel", motor}`.
- **Servidor (`elio-chat`)**, cuando `motor === "auto"`, ANTES de reservar créditos:
  1. Lee los niveles permitidos del plan (la misma lógica que hoy valida el motor).
  2. **Reglas gratis:**
     - texto corto (menos de 120 letras) sin palabras de análisis → `chispa`;
     - adjunto PDF, documento o texto largo (más de 1.500 letras), o palabras como «analiza», «compara», «estrategia», «tesis», «plan de negocio», «código», «investiga a fondo», «paso a paso detallado» → `orbita`, y `cumbre` si el plan lo permite y dice «a fondo», «lo más completo» o «experto»;
     - matemáticas o varios pasos → `pulso`.
  3. **Si hay duda**, Haiku clasifica (`max_tokens` 16, effort low) en una palabra: basico, intermedio, pro o ultra. Suma su costo a `gasto_dia` con `elio_sumar_gasto`, igual que el clasificador de imágenes.
  4. Baja al mejor nivel **permitido** por el plan y con **créditos suficientes** en la ventana y en la semana. Si no alcanza, baja un nivel. Si nada alcanza, usa el mensaje de cupo de siempre.
  5. Sigue con el `motor` elegido, como si la persona lo hubiera elegido, y manda `{tipo:"nivel", motor}`.
  6. Los invitados usan siempre `chispa`, como hoy.
- El pedido de imagen sigue yendo al «jefe» de imágenes de antes.

## C. Imagen Básica con Google (Nano Banana 2.1)
Todo lo de este bloque sale de la documentación oficial de Google, leída el 2-dic-2026.
- **Modelo:** `Deno.env.get("MODELO_IMAGEN_BASICA") ?? "gemini-nano-banana-2.1"`.
- **Llamada:**
  - `POST https://generativelanguage.googleapis.com/v1/models/${modelo}:generateContent`
  - encabezados: `x-goog-api-key: GEMINI_API_KEY` y `Content-Type: application/json`;
  - cuerpo: `{contents:[{parts:[{text: prompt}]}], generationConfig:{responseModalities:["TEXT","IMAGE"], imageConfig:{aspectRatio:"1:1", imageSize:"1K"}}}`;
  - tiempo límite de 120 s.
- **La imagen** está en `candidates[0].content.parts[]`: busca la parte que tenga `inlineData` y toma su `data` (base64) y su `mimeType`.
- **Bloqueo:** se considera bloqueado si existe `promptFeedback.blockReason`, si `finishReason` es distinto de «STOP», o si ninguna parte trae `inlineData`. En ese caso, mensaje amable, no se cobra y la tarea queda en 'fallo', igual que con el otro proveedor.
- **Nivel gratis:** el nivel gratuito de Google NO genera imágenes. Si la llamada falla por eso, es decir 4xx que no sea de seguridad, responde 503 «Crear imágenes llega muy pronto» y devuelve los créditos.
- **Costo:** US$ 0,034 por imagen. **14 créditos** fijos.
- **Calidades nuevas** en `elio_reservar_imagen` y `elio_cupo_imagen`:
  - `basica`: Google, 14 créditos. Es la de Libre, Impulso y la de Ultra por defecto.
  - `pro`: el otro proveedor, calidad media, 22 créditos. Solo Ultra.
  - `pro_alta`: el otro proveedor, calidad alta, 85 créditos. Solo Ultra, máximo 3 por semana.
  - Si no existe `OPENAI_API_KEY`, `pro` y `pro_alta` no se ofrecen y Ultra usa `basica`.
  - Mantén los mismos cupos de día y semana, **salvo Libre: 1 al día y 2 por semana**.
  - Crea `supabase/43-imagen-basica.sql`: redefine `elio_cupo_imagen` y `elio_reservar_imagen` con estos valores y con comprobaciones finales, y conserva todo lo demás de la 42. Revisa la 42 antes. La 43 se corre DESPUÉS de la 42.
- **Encendido:**
  - Servidor: `IMAGENES_ON = !!GEMINI_API_KEY || !!OPENAI_API_KEY`. Ya existe GEMINI_API_KEY en Secrets.
  - Web: `CFG.IMAGENES = true` en `web/config.js`.
  - En la tarjeta de Ultra, el selector dice «Calidad: Básica / Pro / Pro alta» y solo muestra lo disponible. El servidor debe informar si hay proveedor pro, por ejemplo con `pro_disponible` en `elio_cupo_imagen` o en la respuesta del jefe, calculado en la función con `!!OPENAI_API_KEY`.
- **Nombres visibles:** «Imagen Básica», «Imagen Pro» e «Imagen Pro alta».

## D. Textos legales
- `terminos.html`, sección 6.13: quita «(muy pronto)» y escribe los cupos y créditos nuevos, con los nombres de los niveles. Sube la versión a 1.3 con la fecha de hoy.
- `privacidad.html`, sección Imágenes: quita «(muy pronto)». Cambia la redacción a «se envía a un servicio de inteligencia artificial que crea las imágenes», sin nombres. Sube a 2.10 y anótalo en «Cambios en esta política».

## Entrega
- Sin commit, push ni despliegue.
- Revisa la sintaxis con `node --experimental-strip-types --check` en cada `index.ts` cambiado y con `node --check web/app.js`.
- Lista de archivos cambiados, dudas y lo que no pudiste hacer.
