// ELIO by FlexGo Group · Función «resenas-puente» (Supabase Edge Function, Deno). Verify JWT APAGADO: la autoriza la firma.
// La usa la Consola de FlexGo (Consola › Reseñas), que primero comprueba que quien pide es el Dueño y luego firma.
// El navegador nunca ve el secreto.
//   Cabeceras: x-puente-ts (ms) y x-puente-firma = hex(HMAC-SHA256(RESENAS_PUENTE_SECRETO, ts + "." + cuerpo)). Margen de ±5 min.
//   { accion: "listar", estado: "pendiente"|"aprobada"|"rechazada"|"todas" }
//       → { ok, resenas: [{ id, estrellas, texto, nombre, plan, estado, publicar, fecha, correo_vista }] } (máx. 100, más recientes primero)
//   { accion: "moderar", id, estado: "aprobada"|"rechazada", motivo? } → { ok }
//   { accion: "por_cobrar" } → formato común R-190 { ok, producto: "elio", generado, items: [...] }
//   { accion: "pagos", desde: "AAAA-MM-DD" } → { ok, producto: "elio", desde, pagos: [{ id, fecha, monto, moneda: "PEN", medio, plan_o_concepto, correo_vista, id_peticion }] }
//     (R-206.1, SQL 37: solo aprobados con monto > 0, máx. 500; id_peticion solo si el pago vino de la consola, si no null)
//   Administrar Elio (R-201, SQL 34). Las acciones que cambian algo exigen id_peticion único (8-70 de [A-Za-z0-9_-]) y aceptan quien.
//   { accion: "usuarios", q?, pagina? } → { ok, total, pagina, usuarios: [{ id, nombre, correo_vista, plan, plan_propio, vence, estado, creditos_semana, creditos_usados, creado }] } (50 por página)
//   { accion: "usuario", id } → { ok, id, nombre, correo, plan, plan_propio, vence, estado, pausado_motivo, creado, creditos, pagos[10], uso_30_dias, registro[20] }
//   { accion: "activar_plan", id, plan: impulso|pro|ultra, meses 1-12, pago: { monto, medio: yape|plin|efectivo|otro, operacion }, id_peticion, quien? } → { ok, plan, vence }
//     (R-248) si el pago es de monto > 0, avisa al puente de canjes de Logrin (premio al amigo que invitó); si falla, queda en cola y se reintenta. Nunca hace fallar la activación.
//   { accion: "anular_pago", pago (id del pago de Elio), motivo, id_peticion, quien? } → { ok, pago_ref }  (R-248, SQL 50: el pago pasa a «anulado» y se quita el premio que no se usó)
//   { accion: "extender", id, dias 1-90, motivo, id_peticion, quien? } → { ok, vence }
//   { accion: "creditos", id, cantidad 1-5000, motivo, id_peticion, quien? } → { ok, cantidad, validos_hasta }
//   { accion: "pausar" | "reactivar", id, motivo, id_peticion, quien? } → { ok, estado }
//   { accion: "invitar", correo, plan: libre|impulso|pro|ultra, meses?, id_peticion, quien? } → { ok, id, cuenta_nueva, correo_enviado, plan, vence }
//   { accion: "eliminar_pedir", id, id_peticion, quien? } → { ok, enviado_a: "rr***@flexgogroup.com", vence }  (código de 6 dígitos al correo del dueño, 10 min)
//   { accion: "eliminar_confirmar", id, codigo, id_peticion, quien? } → { ok, eliminado: true, correo }  (borra archivos y cuenta; no se puede deshacer)
//   Modo pruebas del Dueño (R-246, SQL 49). La cuenta del Dueño es la única con es_admin; la consola nunca manda id ni correo.
//   { accion: "pruebas_ver" } → { ok, limites: [{id,nombre}], libres: [], hasta, tope_dia_usd, gastado_hoy_usd, activo, registro: [{quien,que,cuando}] }
//   { accion: "pruebas_guardar", libres: [ids], horas? 1-72 (24), tope_dia_usd? 1-20 (5), id_peticion, quien? } → { ok, activo, libres, hasta, tope_dia_usd } (libres vacío = apagar)
//   { accion: "pruebas_apagar", id_peticion, quien? } → { ok, activo: false }
//   Errores: { ok: false, motivo: limite|horas|tope|plan|meses|medio|monto|operacion|operacion_repetida|usuario|dias|motivo|sin_plan|cantidad|correo|invitacion|admin|espera|sin_codigo|codigo_vencido|intentos|codigo|id_peticion|pago|estado|invalido|error }
// Secreto (lo pone el usuario en Edge Functions › Secrets): RESENAS_PUENTE_SECRETO. Nunca en el código.
import { createClient } from "jsr:@supabase/supabase-js@2";
import type { SupabaseClient } from "jsr:@supabase/supabase-js@2";
// ---- Copia de _compartido/canje.ts (el editor del panel despliega un solo archivo). Si cambias canje.ts, copia aquí. ----
// ELIO by FlexGo Group · ayudas de los códigos de canje (R-248). Para Deno (Edge Functions).
// Secretos (los crea el Dueño en Elio › Edge Functions › Secrets; nunca van en el código):
//   CANJE_HMAC → mismo valor que CANJE_HMAC_ELIO en Logrin. Firma Elio→canje-puente y Kivo→Elio (con el prefijo «verif.»).
//   CANJE_SAL  → cadena larga al azar, solo de Elio, para la huella del celular y del correo.
// Nunca se registra en logs ni un secreto, ni un celular, ni un correo.

const PUENTE = Deno.env.get("CANJE_PUENTE_URL") ?? "https://owtweebqlmoarbsvtiau.supabase.co/functions/v1/canje-puente";
const enc = new TextEncoder();
const hex = (b: ArrayBuffer) => [...new Uint8Array(b)].map((x) => x.toString(16).padStart(2, "0")).join("");

async function hmacHex(secreto: string, mensaje: string): Promise<string> {
  const k = await crypto.subtle.importKey("raw", enc.encode(secreto), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  return hex(await crypto.subtle.sign("HMAC", k, enc.encode(mensaje)));
}

// Comparación en tiempo constante
function igualCanje(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let d = 0;
  for (let i = 0; i < a.length; i++) d |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return d === 0;
}

const canjeConfigurado = () => (Deno.env.get("CANJE_HMAC") ?? "").length >= 32 && (Deno.env.get("CANJE_SAL") ?? "").length >= 16;

// Celular en formato internacional (+51…). Devuelve null si no parece un celular.
function normalizarCel(v: unknown): string | null {
  let s = String(v ?? "").trim().replace(/[\s().-]/g, "");
  if (s.startsWith("00")) s = "+" + s.slice(2);
  const mas = s.startsWith("+");
  const d = s.replace(/\D/g, "");
  if (!d || (mas ? s.slice(1) !== d : s !== d)) return null;
  if (mas) return d.length >= 8 && d.length <= 15 ? "+" + d : null;
  if (d.length === 9 && d.startsWith("9")) return "+51" + d;       // celular de Perú sin código de país
  if (d.length === 11 && d.startsWith("51")) return "+" + d;       // WhatsApp entrega «51917952528»
  return d.length >= 10 && d.length <= 15 ? "+" + d : null;
}
// Correo normalizado para la huella: minúsculas; en gmail.com y googlemail.com se quitan los puntos y el «+…» (todo es el mismo buzón)
const normalizarCorreo = (v: unknown): string => {
  const s = String(v ?? "").trim().toLowerCase();
  const i = s.lastIndexOf("@");
  if (i < 1) return s;
  let local = s.slice(0, i);
  const dom = s.slice(i + 1);
  if (dom === "gmail.com" || dom === "googlemail.com") { local = local.split("+")[0].replace(/\./g, ""); return local + "@gmail.com"; }
  return s;
};

// Correos desechables conocidos (lista corta; se rechazan antes de llamar al puente)
const DOMINIOS_DESECHABLES = new Set([
  "mailinator.com", "10minutemail.com", "10minutemail.net", "guerrillamail.com", "guerrillamail.net", "guerrillamail.org", "guerrillamailblock.com", "sharklasers.com",
  "grr.la", "temp-mail.org", "temp-mail.io", "tempmail.com", "tempmail.net", "tempmailo.com", "yopmail.com", "yopmail.net", "yopmail.fr", "trashmail.com",
  "trashmail.net", "throwawaymail.com", "getnada.com", "nada.email", "dispostable.com", "maildrop.cc", "mailnesia.com", "fakeinbox.com", "mintemail.com",
  "mohmal.com", "emailondeck.com", "burnermail.io", "spamgourmet.com", "mytemp.email", "tempail.com", "discard.email", "mailcatch.com", "moakt.com",
  "inboxkitten.com", "harakirimail.com", "tmpmail.org", "tmpmail.net", "linshiyouxiang.net", "emailfake.com", "fakemail.net", "33mail.com",
]);
const correoDesechable = (v: unknown): boolean => {
  const s = String(v ?? "").trim().toLowerCase();
  const dom = s.slice(s.lastIndexOf("@") + 1);
  return DOMINIOS_DESECHABLES.has(dom);
};

// Texto corto y limpio (strings ≤ 200)
const texto200 = (v: unknown): string => String(v ?? "").slice(0, 200);

// Rasgos estables del equipo en JSON canónico (claves ordenadas). Devuelve null si el objeto no es válido o pasa de 2 KB.
function equipoCanonico(v: unknown): string | null {
  if (!v || typeof v !== "object" || Array.isArray(v)) return null;
  const o = v as Record<string, unknown>;
  const claves = Object.keys(o).sort();
  if (claves.length === 0 || claves.length > 20) return null;
  const limpio: Record<string, string | number | boolean | string[]> = {};
  for (const k of claves) {
    const x = o[k];
    if (typeof x === "string") limpio[k] = texto200(x);
    else if (typeof x === "number" && isFinite(x)) limpio[k] = x;
    else if (typeof x === "boolean") limpio[k] = x;
    else if (Array.isArray(x)) limpio[k] = x.slice(0, 10).map((y) => texto200(y));
  }
  const s = JSON.stringify(limpio);   // las claves ya van en orden porque se insertaron ordenadas
  return s.length > 2048 || Object.keys(limpio).length === 0 ? null : s;
}

// Huella = HMAC-SHA256(CANJE_SAL, valor normalizado), 64 letras/números hexadecimales
async function huella(valor: string): Promise<string> {
  const sal = Deno.env.get("CANJE_SAL") ?? "";
  if (sal.length < 16) throw new Error("sin_sal");
  return hmacHex(sal, valor);
}

// Llama al puente de Logrin (solo desde el servidor). Devuelve null si falla o no responde en 8 s.
async function llamarPuente(cuerpo: Record<string, unknown>): Promise<Record<string, unknown> | null> {
  const secreto = Deno.env.get("CANJE_HMAC") ?? "";
  if (secreto.length < 32) return null;
  const texto = JSON.stringify(cuerpo);
  const hora = String(Date.now());
  const ctl = new AbortController();
  const corte = setTimeout(() => ctl.abort(), 8000);
  try {
    const r = await fetch(PUENTE, {
      method: "POST",
      headers: { "Content-Type": "application/json", "x-producto": "elio", "x-hora": hora, "x-firma": await hmacHex(secreto, hora + "." + texto) },
      body: texto,
      signal: ctl.signal,
    });
    if (!r.ok) { console.warn("canje-puente respondió", r.status); return null; }
    const d = await r.json();
    return d && typeof d === "object" ? d as Record<string, unknown> : null;
  } catch (_) {
    console.warn("canje-puente no respondió");
    return null;
  } finally { clearTimeout(corte); }
}

// Verifica la firma de Kivo/Logrin → Elio: HMAC(CANJE_HMAC, "verif." + hora + "." + cuerpo), ±5 minutos
async function firmaVerifValida(hora: string, firma: string, cuerpo: string): Promise<boolean> {
  const secreto = Deno.env.get("CANJE_HMAC") ?? "";
  if (secreto.length < 32) return false;
  if (!/^\d{13}$/.test(hora) || Math.abs(Date.now() - Number(hora)) > 5 * 60_000) return false;
  if (!/^[0-9a-f]{64}$/.test(firma)) return false;
  return igualCanje(await hmacHex(secreto, "verif." + hora + "." + cuerpo), firma);
}

// ---------- Avisos de pago al puente (cola en la base, con reintentos) ----------
type Aviso = { id: number; accion: "pago" | "pago_anulado"; pago_ref: string; invitado: string | null };

// Envía un aviso y aplica la respuesta en la base de Elio. Devuelve true si quedó resuelto.
async function procesarAviso(admin: SupabaseClient, a: Aviso): Promise<boolean> {
  const cuerpo = a.accion === "pago"
    ? { accion: "pago", invitado_ext: a.invitado ?? "", pago_ref: a.pago_ref }
    : { accion: "pago_anulado", pago_ref: a.pago_ref };
  const d = await llamarPuente(cuerpo);
  if (!d || d.ok === false) return false;
  if (a.accion === "pago" && d.premiar === true && d.tipo === "creditos") {
    const cantidad = Math.round(Number(d.cantidad));
    const vence = new Date(String(d.vence_en ?? ""));
    const quien = String(d.invita_ext ?? "");
    if (/^[0-9a-f-]{36}$/i.test(quien) && cantidad >= 1 && cantidad <= 1000 && !isNaN(vence.getTime())) {
      const { error } = await admin.rpc("elio_premio_dar", { u: quien, p_pago_ref: a.pago_ref, p_cantidad: cantidad, p_vence: vence.toISOString() });
      if (error) { console.warn("premio no aplicado"); return false; }
    }
  }
  if (a.accion === "pago_anulado" && d.quitar === true) {
    const { error } = await admin.rpc("elio_premio_quitar", { p_pago_ref: a.pago_ref });
    if (error) { console.warn("premio no quitado"); return false; }
  }
  return true;
}

// Procesa hasta 5 avisos pendientes. La base los encola dentro de elio_puente_activar / elio_puente_anular_pago (misma transacción).
// Nunca lanza error. Si algo falla, el aviso queda pendiente y se reintenta en la siguiente acción de escritura.
async function reintentarAvisos(admin: SupabaseClient): Promise<void> {
  try {
    if (!canjeConfigurado()) return;
    const { data } = await admin.rpc("elio_canje_avisos_pendientes");
    for (const a of (Array.isArray(data) ? data : []) as Aviso[]) {
      const hecho = await procesarAviso(admin, a);
      await admin.rpc("elio_canje_aviso_marcar", { p_id: a.id, p_hecho: hecho });
    }
  } catch (_) { console.warn("reintento de avisos de canje falló"); }
}
// ---- fin de la copia de canje.ts ----

const SECRETO = Deno.env.get("RESENAS_PUENTE_SECRETO") ?? "";
const admin = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, { auth: { persistSession: false } });
const r = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

async function firmar(ts: string, cuerpo: string) {
  const k = await crypto.subtle.importKey("raw", new TextEncoder().encode(SECRETO), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const f = await crypto.subtle.sign("HMAC", k, new TextEncoder().encode(ts + "." + cuerpo));
  return [...new Uint8Array(f)].map((x) => x.toString(16).padStart(2, "0")).join("");
}
function igual(a: string, b: string) {   // comparación en tiempo constante
  if (a.length !== b.length) return false;
  let d = 0; for (let i = 0; i < a.length; i++) d |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return d === 0;
}
// «an***@gmail.com»: solo las 2 primeras letras y el dominio
function taparCorreo(c?: string | null) {
  if (!c || !c.includes("@")) return null;
  const [u, d] = c.split("@");
  return `${u.slice(0, 2)}***@${d}`;
}

Deno.serve(async (req) => {
  if (req.method !== "POST") return r(405, { ok: false, motivo: "metodo" });
  if (!SECRETO) return r(503, { ok: false, motivo: "sin_configurar" });
  const ts = req.headers.get("x-puente-ts") ?? "", firma = (req.headers.get("x-puente-firma") ?? "").toLowerCase();
  const cuerpo = await req.text();
  if (cuerpo.length > 4000) return r(400, { ok: false, motivo: "invalido" });
  if (!/^\d{13}$/.test(ts) || Math.abs(Date.now() - Number(ts)) > 5 * 60_000) return r(401, { ok: false, motivo: "tiempo" });
  if (!igual(await firmar(ts, cuerpo), firma)) return r(401, { ok: false, motivo: "firma" });
  let b: Record<string, unknown>;
  try { b = JSON.parse(cuerpo); } catch { return r(400, { ok: false, motivo: "invalido" }); }

  if (b.accion === "listar") {
    const estado = String(b.estado ?? "todas");
    if (!["pendiente", "aprobada", "rechazada", "todas"].includes(estado)) return r(400, { ok: false, motivo: "invalido" });
    let q = admin.from("resenas").select("usuario,estrellas,texto,nombre_publico,plan,estado,actualizado,moderado").order("actualizado", { ascending: false }).limit(100);
    if (estado !== "todas") q = q.eq("estado", estado);
    const { data, error } = await q;
    if (error) return r(500, { ok: false, motivo: "error" });
    const resenas = [];
    for (const x of data ?? []) {
      const { data: u } = await admin.auth.admin.getUserById(x.usuario);
      resenas.push({
        id: x.usuario, estrellas: x.estrellas, texto: x.texto, nombre: x.nombre_publico, plan: x.plan, estado: x.estado,
        publicar: true,   // Elio exige el permiso de publicar para guardar la reseña
        fecha: x.actualizado, correo_vista: taparCorreo(u?.user?.email),
      });
    }
    return r(200, { ok: true, resenas });
  }

  if (b.accion === "moderar") {
    const id = String(b.id ?? ""), estado = String(b.estado ?? "");
    if (!UUID.test(id) || !["aprobada", "rechazada"].includes(estado)) return r(400, { ok: false, motivo: "invalido" });
    const { data, error } = await admin.from("resenas").update({ estado, moderado: new Date().toISOString() }).eq("usuario", id).select("usuario");
    if (error) return r(500, { ok: false, motivo: "error" });
    if (!data?.length) return r(404, { ok: false, motivo: "no_existe" });
    return r(200, { ok: true });
  }

  // Lista común «Por cobrar» (R-190): por vencer, vencidos, pausados y recuperados. Sin celular, id ni comprobante.
  if (b.accion === "por_cobrar") {
    const { data, error } = await admin.rpc("elio_puente_por_cobrar");
    if (error) return r(500, { ok: false, motivo: "error" });
    return r(200, data);
  }

  // Libro único de cobros (R-206.1, SQL 37): pagos aprobados desde una fecha. Solo lectura, correo tapado.
  if (b.accion === "pagos") {
    const desde = String(b.desde ?? "");
    const d = new Date(desde + "T00:00:00Z");
    if (!/^\d{4}-\d{2}-\d{2}$/.test(desde) || isNaN(d.getTime()) || d.toISOString().slice(0, 10) !== desde || d.getTime() > Date.now() + 86_400_000) return r(400, { ok: false, motivo: "desde" });
    const { data, error } = await admin.rpc("elio_puente_pagos", { desde });
    if (error) return r(500, { ok: false, motivo: "error" });
    return r(200, data);
  }

  // ---------- Administrar Elio desde la consola (R-201, SQL 34). Nunca se exponen conversaciones. ----------
  const quien = String(b.quien ?? "Dueño").replace(/[<>]/g, "").slice(0, 80);
  const idPet = String(b.id_peticion ?? "");
  const escribe = ["activar_plan", "anular_pago", "extender", "creditos", "pausar", "reactivar", "invitar", "eliminar_pedir", "eliminar_confirmar", "pruebas_guardar", "pruebas_apagar"].includes(String(b.accion));
  if (escribe && !/^[A-Za-z0-9_-]{8,70}$/.test(idPet)) return r(400, { ok: false, motivo: "id_peticion" });
  // Canjes (R-248): en cada acción de escritura se reintentan los avisos pendientes, sin esperar y sin afectar la respuesta
  if (escribe) { const p = reintentarAvisos(admin).catch(() => {}); try { (globalThis as { EdgeRuntime?: { waitUntil(p: Promise<unknown>): void } }).EdgeRuntime?.waitUntil(p); } catch (_) { /* sigue solo */ } }
  const errorDe = (e: { message?: string } | null) => {
    const m = String(e?.message ?? "");
    const c = ["PLAN", "MESES", "MEDIO", "MONTO", "OPERACION_REPETIDA", "OPERACION", "USUARIO", "DIAS", "MOTIVO", "SIN_PLAN", "CANTIDAD", "ADMIN", "ESPERA", "SIN_CODIGO", "CODIGO_VENCIDO", "INTENTOS", "CODIGO", "LIMITE", "HORAS", "TOPE", "PAGO", "ESTADO"].find((k) => m.includes(k));
    return r(c === "USUARIO" ? 404 : c ? 400 : 500, { ok: false, motivo: c ? c.toLowerCase() : "error" });
  };

  if (b.accion === "usuarios") {
    const pagina = Math.min(1000, Math.max(1, Math.round(Number(b.pagina) || 1)));
    const { data, error } = await admin.rpc("elio_puente_usuarios", { q: String(b.q ?? "").slice(0, 80), pagina });
    return error ? errorDe(error) : r(200, data);
  }
  if (b.accion === "usuario") {
    const id = String(b.id ?? ""); if (!UUID.test(id)) return r(400, { ok: false, motivo: "invalido" });
    const { data, error } = await admin.rpc("elio_puente_usuario", { u: id });
    if (error) return errorDe(error);
    return data ? r(200, data) : r(404, { ok: false, motivo: "usuario" });
  }
  if (b.accion === "activar_plan") {
    const id = String(b.id ?? ""), pago = (b.pago ?? {}) as Record<string, unknown>;
    if (!UUID.test(id)) return r(400, { ok: false, motivo: "invalido" });
    const { data, error } = await admin.rpc("elio_puente_activar", { u: id, plan_n: String(b.plan ?? ""), meses: Math.round(Number(b.meses) || 0), monto: Number(pago.monto), medio: String(pago.medio ?? ""), operacion: String(pago.operacion ?? "").slice(0, 30), quien, id_peticion: idPet });
    if (error) return errorDe(error);
    // R-248: la base ya dejó el aviso del pago en la cola (misma transacción); aquí solo se procesa. Nunca falla la activación por esto.
    await reintentarAvisos(admin);
    return r(200, data);
  }
  if (b.accion === "anular_pago") {
    const pago = Number(b.pago);
    if (!Number.isInteger(pago) || pago < 1) return r(400, { ok: false, motivo: "invalido" });
    const { data, error } = await admin.rpc("elio_puente_anular_pago", { p_pago: pago, p_motivo: String(b.motivo ?? "").slice(0, 200), quien, id_peticion: idPet });
    if (error) return String(error.message).includes("PAGO") ? r(404, { ok: false, motivo: "pago" }) : errorDe(error);
    await reintentarAvisos(admin);   // el aviso «pago_anulado» ya está en la cola
    return r(200, { ok: true, pago_ref: "elio-pago-" + pago });
  }
  if (b.accion === "extender") {
    const id = String(b.id ?? ""); if (!UUID.test(id)) return r(400, { ok: false, motivo: "invalido" });
    const { data, error } = await admin.rpc("elio_puente_extender", { u: id, dias: Math.round(Number(b.dias) || 0), motivo: String(b.motivo ?? "").slice(0, 200), quien, id_peticion: idPet });
    return error ? errorDe(error) : r(200, data);
  }
  if (b.accion === "creditos") {
    const id = String(b.id ?? ""); if (!UUID.test(id)) return r(400, { ok: false, motivo: "invalido" });
    const { data, error } = await admin.rpc("elio_puente_creditos", { u: id, cantidad: Math.round(Number(b.cantidad) || 0), motivo: String(b.motivo ?? "").slice(0, 200), quien, id_peticion: idPet });
    return error ? errorDe(error) : r(200, data);
  }
  if (b.accion === "pausar" || b.accion === "reactivar") {
    const id = String(b.id ?? ""); if (!UUID.test(id)) return r(400, { ok: false, motivo: "invalido" });
    const { data, error } = await admin.rpc("elio_puente_pausar", { u: id, pausar: b.accion === "pausar", motivo: String(b.motivo ?? "").slice(0, 200), quien, id_peticion: idPet });
    return error ? errorDe(error) : r(200, data);
  }
  // Invitar: la cuenta se crea con una invitación por correo (la persona pone su propia contraseña). Nunca se crea ni se envía una contraseña.
  if (b.accion === "invitar") {
    const correo = String(b.correo ?? "").trim().toLowerCase();
    if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(correo) || correo.length > 120) return r(400, { ok: false, motivo: "correo" });
    const plan = String(b.plan ?? "libre"), meses = Math.round(Number(b.meses) || 0);
    if (!["libre", "impulso", "pro", "ultra"].includes(plan) || (plan !== "libre" && (meses < 1 || meses > 12))) return r(400, { ok: false, motivo: "plan" });
    let uid: string | null = null, nueva = false;
    const { data: ya } = await admin.rpc("elio_id_por_correo", { correo });
    if (ya) uid = String(ya);
    else {
      const { data: inv, error: eInv } = await admin.auth.admin.inviteUserByEmail(correo, { redirectTo: "https://elio.flexgogroup.com/" });
      if (eInv || !inv?.user?.id) { console.error("invitar", eInv?.message); return r(502, { ok: false, motivo: "invitacion" }); }
      uid = inv.user.id; nueva = true;
    }
    await admin.rpc("elio_puente_registrar_invitacion", { u: uid, correo, quien, id_peticion: idPet });
    let vence: string | null = null;
    if (plan !== "libre") {
      const { data, error } = await admin.rpc("elio_puente_activar", { u: uid, plan_n: plan, meses, monto: 0, medio: "cortesia", operacion: "", quien, id_peticion: idPet + "-plan" });
      if (error) return errorDe(error);
      vence = (data as { vence?: string })?.vence ?? null;
    }
    return r(200, { ok: true, id: uid, cuenta_nueva: nueva, correo_enviado: nueva, plan, vence });
  }

  // ---------- Modo pruebas del Dueño (R-246, SQL 49): el Dueño es la única cuenta con es_admin, no se manda id ----------
  if (b.accion === "pruebas_ver") {
    const { data, error } = await admin.rpc("elio_puente_pruebas_ver");
    return error ? errorDe(error) : r(200, data);
  }
  if (b.accion === "pruebas_guardar") {
    if (!Array.isArray(b.libres) || b.libres.length > 20 || b.libres.some((x) => typeof x !== "string")) return r(400, { ok: false, motivo: "invalido" });
    const num = (v: unknown, def: number) => v === undefined || v === null ? def : Number(v);
    const horas = num(b.horas, 24), tope = num(b.tope_dia_usd, 5);
    if (!Number.isInteger(horas)) return r(400, { ok: false, motivo: "horas" });
    if (!Number.isFinite(tope)) return r(400, { ok: false, motivo: "tope" });
    const { data, error } = await admin.rpc("elio_puente_pruebas_guardar", { libres: (b.libres as string[]).map((x) => x.slice(0, 40)), horas, tope, quien, id_peticion: idPet });
    return error ? errorDe(error) : r(200, data);
  }
  if (b.accion === "pruebas_apagar") {
    const { data, error } = await admin.rpc("elio_puente_pruebas_apagar", { quien, id_peticion: idPet });
    return error ? errorDe(error) : r(200, data);
  }

  // Eliminar cuenta (SQL 36): 1) pedir código → llega SIEMPRE a rrios@flexgogroup.com (fijo en la base); 2) confirmar con el código.
  if (b.accion === "eliminar_pedir") {
    const id = String(b.id ?? ""); if (!UUID.test(id)) return r(400, { ok: false, motivo: "invalido" });
    const { data, error } = await admin.rpc("elio_puente_eliminar_pedir", { u: id, quien, id_peticion: idPet });
    return error ? errorDe(error) : r(200, data);
  }
  if (b.accion === "eliminar_confirmar") {
    const id = String(b.id ?? ""); if (!UUID.test(id)) return r(400, { ok: false, motivo: "invalido" });
    const { data, error } = await admin.rpc("elio_puente_eliminar_validar", { u: id, codigo: String(b.codigo ?? "").trim(), quien, id_peticion: idPet });
    if (error) return errorDe(error);
    // Archivos de la Biblioteca (carpeta con el id de la persona) y luego la cuenta: lo demás se borra en cascada
    try {
      const { data: archivos } = await admin.storage.from("biblioteca").list(id, { limit: 1000 });
      if (archivos?.length) await admin.storage.from("biblioteca").remove(archivos.map((a) => `${id}/${a.name}`));
    } catch (e) { console.warn("eliminar archivos", String(e)); }
    // Imágenes creadas por Elio (carpeta privada «imagenes/<id>/»)
    try {
      const { data: imgs } = await admin.storage.from("imagenes").list(id, { limit: 1000 });
      if (imgs?.length) await admin.storage.from("imagenes").remove(imgs.map((a) => `${id}/${a.name}`));
    } catch (e) { console.warn("eliminar imagenes", String(e)); }
    const { error: eDel } = await admin.auth.admin.deleteUser(id);
    if (eDel) { console.error("eliminar cuenta", eDel.message); return r(500, { ok: false, motivo: "error" }); }
    return r(200, { ok: true, eliminado: true, correo: (data as { correo?: string })?.correo ?? null });
  }

  return r(400, { ok: false, motivo: "invalido" });
});
