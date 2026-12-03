# Especificación: plan nuevo «Pro» de Elio (S/ 99.99)

Aprobado por el dueño el 2-dic-2026 («Sí, Pro a 99.99»). Hoy pidió construirlo («Sí, el plan Pro»). **No se publica sin su «sí, publica».**

Repositorio: `Elio Chat/elio-app`. Los planes de hoy tienen estos ids internos:
- `libre`: se muestra «Libre»;
- `impulso`: se muestra «Plus»;
- `ultra`: se muestra «Ultra».

El plan nuevo lleva el id interno **`pro`** y se muestra «Pro». En orden, va entre Plus y Ultra.

## Qué incluye Pro
| Tema | Plus (impulso), sin cambios | **Pro (nuevo)** | Ultra, sin cambios |
|---|---|---|---|
| Precio con IGV | S/ 56.99 | **S/ 99.99** | S/ 159.99 |
| Créditos: 5 h / semana | 60 / 340 | **100 / 540** | 150 / 780 (para 2) |
| Niveles | Básico, Intermedio, Pro 3.1 | **los 4 (incluye Ultra Pro 4.1)** | los 4 |
| Búsqueda web por mensaje | 4 | **5** | 6 |
| Imágenes: día / semana | 10 / 40 | **20 / 70** | 30 / 120 |
| Calidad de imagen | Básica (14 créditos) | **Básica (14 créditos)** | Básica, Pro y Pro alta |
| Presentaciones por semana (Modo agente) | 3 | **6** | 10 |
| Revisar datos de Excel por semana | 0 | **5** | 10 |
| Investigación profunda por semana | 0 | **5** | 10 |
| Debates por semana | 2 | **3** | 5 |
| Temas de tesis por semana | 5 | **8** | 10 |
| Biblioteca: documentos / tamaño / preguntas al día / páginas al mes | 100 / 500 MB / 40 / 600 | **200 / 1 GB / 60 / 1.200** | 400 / 2 GB / 100 / 2.000 |
| Dispositivos | 3 | **3** | 2 por persona |
| Proyectos con contraseña y Ultra para 2 | No | **No** | Sí |
| Adjuntos (fotos, PDF, Word, Excel, texto) | Sí | **Sí** | Sí |

## Qué hacer
1. **Buscar todos los lugares** donde se listan los planes, en SQL, funciones y web. Busca `'impulso'` y también `impulso` junto con `ultra`, en checks, `case`, objetos y listas. Agrega `pro` en cada uno con los valores de la tabla. Hay que revisar como mínimo:
   - los checks de `plan` en las tablas (perfiles, pagos, suscripciones o las que existan);
   - `elio_plan`, `elio_limites` (créditos), `elio_creditos`, `elio_cupo_agente`, `elio_cupo_imagen` y `elio_reservar_imagen` (la 44 es la última versión);
   - los límites de la biblioteca, de dispositivos, de debate y de tesis;
   - la prueba gratis de Plus, que NO cambia;
   - el aviso de pago vencido y la gracia;
   - las funciones de la consola en `resenas-puente`: `activar_plan`, `pagos`, `usuarios` y `por_cobrar`. Cada vez que se acepte o valide `impulso`, acepta `pro`;
   - el precio de Pro para validar montos, si se validan.
2. **SQL nuevo `supabase/45-plan-pro.sql`.** Debe poder correrse más de una vez sin daño. Redefine las funciones afectadas a partir de su ÚLTIMA versión (revisa el número más alto que tiene cada una). Termina con comprobaciones en «true»: que el check acepte `pro`, los límites de Pro, los cupos de imagen, el cupo del agente y que los permisos sigan revocados.
3. **Funciones** (`elio-chat`, `elio-agente`, `elio-tesis`, `elio-tribunal`, `elio-biblioteca` y `resenas-puente`):
   - `pro` debe funcionar en todos los `Record<Plan,…>` y en las listas de niveles permitidos (Pro puede usar `cumbre`);
   - agrega `pro: 'Pro'` a `NOMBRE_PLAN`;
   - Pro usa `orbita` y `cumbre` como Plus y Ultra (sin la «probadita»), y su búsqueda máxima es 5;
   - las calidades `pro` y `pro_alta` siguen siendo SOLO de Ultra.
4. **Web:**
   - el cuadro de planes y la pantalla de pago (Yape o Plin) muestran 4 planes: Libre, Plus, Pro y Ultra. Pro va con su precio y con lo que incluye, según la tabla;
   - el pago manda `plan:'pro'` y su monto;
   - `NOMBRE_PLAN` y `MOTORES_PLAN` incluyen `pro`;
   - en «Mi uso» y en los avisos, todo debe funcionar con `pro`;
   - sube las versiones de caché.
5. **Términos** (`terminos.html`):
   - agrega Pro en la sección 4, en 6.2 Biblioteca, 6.9 Debate, 6.11 Tesis, 6.12 Modo agente y 6.13 Imágenes, con los números de la tabla;
   - sube a 1.5 con la fecha de hoy.
   **Privacidad:** si nombra los planes, agrega Pro y sube la versión.
6. **Libro de Reclamaciones:** agrega la opción «Elio Pro».

## Reglas
- No cambies los ids ni los precios de los planes que ya existen.
- No nombres a los proveedores en textos visibles.
- No uses la palabra «ilimitado».
- No hagas commit, push ni despliegue.
- Comprueba la sintaxis: `node --experimental-strip-types --check` en cada index.ts cambiado y `node --check web/app.js`.
- Al final, entrega la lista de archivos con el cambio de cada uno, y lo que no encontraste o no pudiste hacer. Incluye también cualquier lugar de la **consola** (repositorio Logrin, fuera de este repositorio) que muestre los planes de Elio y que haya que avisar.
