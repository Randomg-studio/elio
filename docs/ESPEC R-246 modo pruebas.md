# Especificación R-246: «Modo pruebas del Dueño» (lado de Elio), 4-dic-2026

El dueño lo pidió: «sí, sigue con R-246». **No se publica sin su «sí, publica».** El contrato ya está acordado con el chat de la consola, así que no se cambian nombres ni formas.

## Contrato
- **Dueño:** la cuenta de Elio con `perfiles.es_admin = true`. La consola nunca manda un id ni un correo. Si hay 0 cuentas con `es_admin`, o más de 1, las acciones responden un error claro y no hacen nada.
- **ids de límites, con su nombre visible:**
  - `creditos_5h`: «Créditos cada 5 horas»
  - `creditos_semana`: «Créditos de la semana»
  - `imagenes_dia`: «Imágenes de hoy»
  - `imagenes_semana`: «Imágenes de la semana»
  - `agente_semana`: «Modo agente (presentaciones, Excel e investigación) por semana»
  - `debates_semana`: «Debates por semana»
  - `tesis_semana`: «Temas de tesis por semana»
- **Tope:** en US$ de gasto real de IA por día, en hora de Lima. Vale 5 por defecto, mínimo 1 y máximo 20. `gastado_hoy_usd` es el gasto real que Elio ya registra para ESA cuenta hoy (en hora de Lima). Usa la fuente que ya exista, por ejemplo la tabla de consumo con su costo en US$; búscala. Si `gastado_hoy_usd >= tope`, vuelven los límites normales.
- **Acciones del puente firmado** (`supabase/functions/resenas-puente/index.ts`, con el mismo patrón y la misma firma que `activar_plan`, `pausar`, etc.):
  - `pruebas_ver` → `{ok, limites:[{id,nombre}], libres:[], hasta (ISO o null), tope_dia_usd, gastado_hoy_usd, activo (bool), registro:[{quien, que, cuando}]}`. El registro son los últimos 20 cambios del modo pruebas.
  - `pruebas_guardar` recibe `{libres:[ids], horas (entero de 1 a 72, por defecto 24), tope_dia_usd? (de 1 a 20, por defecto 5), quien, id_peticion}`. Rechaza ids desconocidos. `hasta = now() + horas`. Si `libres` llega vacío, equivale a apagar.
  - `pruebas_apagar` recibe `{quien, id_peticion}`. Vacía `libres` y deja `hasta` en null.
  - `id_peticion` es único, igual que en las otras acciones, para no repetir un cambio. Cada cambio queda en `admin_registro`: amplía el check de `accion` para que acepte `pruebas_guardar` y `pruebas_apagar`, conservando TODOS los valores que hoy acepta. Revisa también las versiones posteriores a la 34 que hayan tocado ese check. En `detalle` van libres, horas, tope y hasta.

## Base de datos: `supabase/49-modo-pruebas.sql`
Debe poder correrse más de una vez sin daño.
- **Tabla `elio_modo_pruebas`:** una sola fila (id = 1), con `libres text[]`, `hasta timestamptz`, `tope_dia_usd numeric`, `actualizado`. RLS activo, sin políticas.
- **Función `elio_pruebas_libre(u uuid, limite text) returns boolean`:** security definer, con search_path fijo. Da true solo si se cumplen las cuatro condiciones:
  1. `u` es la única cuenta con `es_admin`;
  2. `now() < hasta`;
  3. `limite = any(libres)`;
  4. lo gastado hoy por `u` es menor que el tope.
  Revoca su uso a public, anon y authenticated.
- **Funciones del puente:** `elio_puente_pruebas_ver()`, `elio_puente_pruebas_guardar(libres text[], horas int, tope numeric, quien text, id_peticion text)` y `elio_puente_pruebas_apagar(quien text, id_peticion text)`, con el mismo estilo y los mismos permisos que las `elio_puente_*` de la 34, la 37 o la 45. Solo las usa el servidor.
- **Funciones que revisan límites:** redefínelas a partir de su ÚLTIMA versión, copiándolas exactas y agregando solo el salto. Estas son las últimas versiones:
  - `elio_creditos` (48);
  - `elio_reservar` (13; revisa si alguna versión posterior la redefine);
  - `elio_reservar_agente` (48);
  - `elio_cupo_imagen` y `elio_reservar_imagen` (48);
  - `elio_cupo_agente` (46);
  - `elio_reservar_juicio` (30) y `elio_cupo_juicios` (45);
  - `elio_reservar_tesis` (31) y `elio_cupo_tesis` (45);
  - y cualquier otra que bloquee por créditos o por cupos de imagen, agente, debate o tesis. Búscalas con grep.

  En cada una, el bloqueo correspondiente se omite si `elio_pruebas_libre(u, '<id>')`:
  - `creditos_5h`: la revisión de la ventana de 5 horas;
  - `creditos_semana`: la de la semana;
  - `imagenes_dia` e `imagenes_semana`: los topes de imagen;
  - `agente_semana`: el cupo del agente;
  - `debates_semana`: el cupo de juicios o debates;
  - `tesis_semana`: el de tesis.

  **El consumo se sigue registrando igual**, porque así el gasto cuenta para el tope. Lo único que cambia es que no se bloquea. Si la función devuelve cupos para la web, la web puede seguir mostrando los números reales; no hace falta tocarla.
- **Lo que NO se salta nunca:** los filtros de contenido, el gasto global diario de Libre, la bolsa de diseños (que no aplica al dueño de otra forma), los permisos y los topes de dispositivos.
- **Comprobaciones finales en «true»:**
  - la tabla existe con RLS;
  - `elio_pruebas_libre` devuelve false para un uuid al azar;
  - las funciones del puente y `elio_pruebas_libre` no se pueden ejecutar como anon ni como authenticated;
  - el check de `admin_registro` acepta las acciones nuevas;
  - se mantienen las comprobaciones clave de la 48: topes de imagen intactos y bolsa 20/40.

## Funciones de Deno
Si alguna función de Deno (`elio-chat`, `elio-agente`, `elio-tribunal`, `elio-tesis`) bloquea por su cuenta antes de llamar a la base (por ejemplo, revisa el cupo en TS), aplica el mismo salto llamando a `elio_pruebas_libre` con el cliente admin. Si todo el bloqueo está en SQL, no las toques.

## Reglas
- Sin commit, push ni despliegue.
- Comprueba la sintaxis con `node --experimental-strip-types --check` en cada index.ts que cambies.
- Al final, entrega la lista de archivos con el cambio de cada uno, las funciones redefinidas y su versión base, y lo que no encontraste.
