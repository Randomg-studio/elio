# Especificación: Elio entiende y crea flyers, afiches y diseños (3-dic-2026)

## Pedido del dueño
Lo probó en Ultra con capturas. Estas son sus palabras:
- «Si yo le digo crea una imagen, debe de crear la imagen. Tiene que poder entender e interpretar.»
- «Crea un flyer… no le pido texto.»
- El flyer «ni siquiera es un flyer, ni siquiera vende… no ha razonado».
- «Quita la caja Crear imagen de arriba.»
- «Necesito que esté bien ya a nivel de ChatGPT.»

**No se publica sin su «sí, publica».**

## Causa encontrada
En `supabase/functions/elio-agente/index.ts`, `SISTEMA_MEJORA_IMAGEN` obliga a que todo salga como «real photograph», con «NO text». Por eso, cuando se pedía un flyer, salía una foto de un papel sobre una mesa, con texto falso.

## Cambios
### 1. Detección en el chat (`supabase/functions/elio-chat/index.ts`, `IMAGEN_FUERTE`, `IMAGEN_DEBIL` y `quiereImagen`)
- **Regla fuerte, gratis.**
  - Verbo + pieza gráfica: (crea | creame | haz | hazme | has | quiero | necesito | dise[ñn]a | diseñame | genera | arma | prepara | elabora | hace) seguido, a pocas palabras, de cualquiera de estas: un, una, mi, el, la, imagen, foto, flyer, flayer, flyers, afiche, póster/poster, banner, volante, post, publicación para redes, story/historia de Instagram, portada, logo, logotipo, invitación, tarjeta, infografía, ilustración, dibujo, caricatura, retrato, mockup, meme, sticker, fondo de pantalla, wallpaper o anuncio.
  - Un mensaje que **empieza** con «flyer/afiche/banner/póster/volante/logo/invitación de|para …» también cuenta como pedido de imagen.
  - Se mantienen las formas que ya funcionan, como «dibújame».
- **Lo que NO es imagen:** preguntas sobre cómo hacer algo («¿cómo hago un flyer?», «qué es un banner», «dame ideas para un flyer», «escríbeme el texto de un flyer», «redacta»). Si dice «texto», «redacta», «escribe el texto», «ideas», «copy» o «cómo», va al chat. En la duda, decide Haiku, como hoy, con el texto ≤ 200.
- **Probar con estas frases** (deben dar imagen):
  - «crea un flyer de publicidad de ventas y creación de páginas web»
  - «flyer de creacion de pagina webs»
  - «quiero un flyer para mi bodega»
  - «hazme un logo para mi pollería»
  - «diseña un post para Instagram de mi tienda»
  - «crea una imagen de flyer de ventas y creación de página web»
  - «dibújame un flyer de venta de páginas web»
- **Estas deben dar chat:**
  - «¿cómo hago un flyer?»
  - «escríbeme el texto para un flyer»
  - «dame ideas para un logo»
  - «qué es un banner»

### 2. Diseño gráfico vs. foto o ilustración (`elio-agente`)
- Antes de generar, Haiku hace **una sola llamada** que **clasifica y escribe el encargo** en JSON:
  `{tipo:"diseno"|"foto"|"ilustracion", formato:"1:1"|"3:4"|"4:5"|"9:16"|"16:9", titular, subtitulo, puntos:[máx 3], llamado, contacto|null, paleta, descripcion_en}`.
  - **diseno** es flyer, afiche, banner, post, volante, invitación, tarjeta, logo, infografía o anuncio.
  - Por defecto: flyer o afiche en 3:4; post en 1:1; story en 9:16; banner en 16:9.
  - Los **textos van en español**, cortos (titular de 6 palabras como máximo, 3 puntos de 4 palabras como máximo, llamado de 4 palabras como máximo) y salen de lo que pidió la persona.
  - **Nunca se inventan** teléfonos, precios, direcciones ni nombres de marca. Si la persona no los dio, no se ponen.
- **Instrucción de diseño (`diseno`)**, en inglés para el generador:
  - «Flat full-bleed graphic design (the flyer itself, edge to edge), NOT a photo of a paper, NO mockup, NO table/desk/hands.»
  - Composición profesional de agencia, jerarquía clara (titular grande, subtítulo, 3 puntos con iconos simples, botón o franja con el llamado), buen contraste y márgenes, tipografía sans moderna, paleta indicada o una coherente con el rubro, y elementos visuales del tema (por ejemplo, una laptop o pantallas con una web para «páginas web»).
  - Incluye EXACTAMENTE estos textos en español, bien escritos: titular «…», subtítulo «…», puntos «…» y llamado «…». No agregues ningún otro texto ni lorem ipsum.
- **`foto` e `ilustracion`** siguen usando las reglas de «que no parezca IA» que hay hoy, solo para ellas.
- **Formato:** pasa `aspectRatio` al generador según `formato`. Confirma que el modelo lo acepte; si no, usa 1:1.
- La **leyenda** debajo de la imagen sigue igual: solo Descargar y «¿Te sirvió?».

### 3. Mejor calidad en Pro y Ultra
- **Nueva calidad interna `diseno_pro`.** Para los planes `pro` y `ultra`, cuando `tipo` es «diseno», usa el modelo de imagen de Google de mejor texto. El id se lee de `Deno.env.get("MODELO_IMAGEN_PRO") ?? "gemini-3-pro-image"`; Opus pone el id confirmado.
  - Precio: US$ 0,134 (1K y 2K, nivel de pago; documentación oficial leída el 3-dic-2026) por imagen 1K. Créditos fijos: **56** (0,134 / 0,0025 = 53,6, redondeado con margen). Sus relaciones de aspecto: 1:1, 2:3, 3:2, 3:4, 4:3, 4:5, 5:4, 9:16, 16:9 y 21:9. La Básica (`gemini-nano-banana-2.1`) acepta 3:4, 4:5 y 9:16. El cuerpo REST es el mismo que el de la Básica.
  - Los demás planes, y las fotos o ilustraciones, usan la Imagen Básica como hoy.
  - Si el modelo pro falla por algo que no sea seguridad, vuelve a intentar con la Básica y cobra la Básica.
- `elio_reservar_imagen` y `elio_cupo_imagen` (SQL 47): agrega `diseno_pro` con sus créditos, solo para `pro` y `ultra`, contando en los mismos topes de día y semana. Conserva todo lo de la 46.

### 4. Quitar la caja «Crear imagen» de arriba (`web/app.js` y `web/index.html`)
- Quita el botón «🎨 Crear imagen» del menú lateral y la burbuja con campo y botón «Crear» (`armarTarjetaImagen` y `abrirCrearImagen`).
- Todo se pide desde el chat de abajo.
- Cambia el texto de ayuda o la tarjeta de inicio para sugerir: «Pídele “crea un flyer para mi negocio” o “dibújame…”».

### 5. Reglas de siempre
- Nunca nombrar proveedores ni modelos.
- Los filtros de contenido y de personas reales siguen igual.
- Español simple.
- Sin commit, push ni despliegue.
- Revisa la sintaxis de cada archivo cambiado.
