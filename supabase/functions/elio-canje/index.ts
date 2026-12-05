// ELIO by FlexGo Group · Función «elio-canje» (Supabase Edge Function, Deno) · R-248 códigos de canje.
// Verify JWT APAGADO: ella misma autentica (igual que elio-chat).
// Dos formas de llamarla:
//  1) Desde la web de Elio, con «Authorization: Bearer <sesión>» y cuerpo { accion }:
//       estado          → { celular: {verificado, ultimos3}, codigo, activo, disponible, prueba: {hasta, cupo_creditos, cupo_disenos}|null, premios: {saldo, vence}, ganados }
//       verif_iniciar   → { codigo: "483920", enlace: "https://wa.me/51917952528?text=Verificar%20ELIO%20483920", vence }
//       canjear {codigo}→ { ok: true, hasta } | { ok: false, motivo, mensaje }
//  2) Desde Kivo (WhatsApp 917), sin sesión, con x-hora y x-firma = hex(HMAC-SHA256(CANJE_HMAC, "verif." + x-hora + "." + cuerpo)), ±5 min:
//       { accion: "verif_confirmar", codigo: "483920", telefono: "51917952528" } → { ok: true } | { ok: false }  (sin detalles; sin CORS)
// Secretos (los crea el Dueño en Edge Functions › Secrets; nunca en el código): CANJE_HMAC, CANJE_SAL. Opcional: ORIGENES.
// Nunca se registra en logs un secreto, un celular ni un correo.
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
function igual(a: string, b: string): boolean {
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
const normalizarCorreo = (v: unknown) => String(v ?? "").trim().toLowerCase();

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
  return igual(await hmacHex(secreto, "verif." + hora + "." + cuerpo), firma);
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

const admin = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, { auth: { persistSession: false } });
const ORIGENES = (Deno.env.get("ORIGENES") ?? "https://elio.flexgogroup.com,http://localhost:8790").split(",").map((s) => s.trim()).filter(Boolean);
const NUMERO_KIVO = "51917952528";
const MAX_CUERPO = 2048;

const MENSAJES: Record<string, string> = {
  no_valido: "Este código no se puede usar.",
  ya_usado: "Ya usaste una prueba con canje en esta cuenta o con este celular.",
  agotado_mes: "Las pruebas de este mes se agotaron. Vuelve el primer día del mes siguiente.",
  pausado: "Los códigos de canje están en pausa por ahora.",
  intentos: "Probaste muchas veces. Intenta de nuevo en una hora.",
  sin_celular: "Primero verifica tu celular por WhatsApp.",
  error: "No pudimos usar el código ahora. Inténtalo de nuevo en unos minutos.",
};

function cors(origen: string | null): Record<string, string> {
  const ok = origen && ORIGENES.includes(origen) ? origen : ORIGENES[0];
  return {
    "Access-Control-Allow-Origin": ok,
    "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type, x-elio-dispositivo",
    "Access-Control-Allow-Methods": "POST, OPTIONS",
    "Vary": "Origin",
  };
}
const resp = (c: Record<string, string>, status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { ...c, "Content-Type": "application/json", "Cache-Control": "no-store" } });

type EstadoBase = {
  celular: { verificado: boolean; huella: string | null; ultimos3: string | null };
  prueba: { desde: string; hasta: string; activa: boolean; cupo_creditos: number; cupo_disenos: number } | null;
  premios: { saldo: number; vence: string | null };
  ganados: number;
  pagado: boolean;
};

Deno.serve(async (req) => {
  const origen = req.headers.get("origin");
  const c = cors(origen);
  if (req.method === "OPTIONS") return new Response("ok", { headers: c });
  if (req.method !== "POST") return resp(c, 405, { mensaje: "Método no permitido." });

  const texto = await req.text();
  if (texto.length > MAX_CUERPO) return resp(c, 413, { mensaje: "Pedido demasiado grande." });
  let b: Record<string, unknown>;
  try { b = JSON.parse(texto); } catch { return resp(c, 400, { mensaje: "Pedido inválido." }); }
  if (!b || typeof b !== "object" || Array.isArray(b)) return resp(c, 400, { mensaje: "Pedido inválido." });
  const accion = String(b.accion ?? "");

  // ---------- Kivo: confirma que el celular mandó el código por WhatsApp ----------
  const firma = (req.headers.get("x-firma") ?? "").toLowerCase();
  if (firma || accion === "verif_confirmar") {
    const sc: Record<string, string> = { "Content-Type": "application/json" };   // sin CORS
    const no = () => resp(sc, 200, { ok: false });
    if (accion !== "verif_confirmar" || !canjeConfigurado()) return resp(sc, 401, { ok: false });
    if (!(await firmaVerifValida(req.headers.get("x-hora") ?? "", firma, texto))) return resp(sc, 401, { ok: false });
    const cod = String(b.codigo ?? ""), cel = normalizarCel(b.telefono);
    if (!/^[0-9]{6}$/.test(cod) || !cel) return no();
    try {
      const { data, error } = await admin.rpc("elio_verif_confirmar", { p_codigo: cod, p_cel_huella: await huella(cel), p_ultimos3: cel.slice(-3) });
      if (error) return no();
      return resp(sc, 200, { ok: (data as { ok?: boolean })?.ok === true });
    } catch (_) { return no(); }
  }

  // ---------- Usuario con sesión (igual que elio-chat) ----------
  const jwt = (req.headers.get("authorization") ?? "").replace(/^Bearer\s+/i, "");
  const user = jwt.split(".").length === 3 ? (await admin.auth.getUser(jwt)).data?.user ?? null : null;
  if (!user) return resp(c, 401, { mensaje: "Inicia sesión para continuar." });
  if (!["estado", "verif_iniciar", "canjear"].includes(accion)) return resp(c, 400, { mensaje: "Pedido inválido." });

  const leerEstado = async (): Promise<EstadoBase | null> => {
    const { data, error } = await admin.rpc("elio_canje_estado", { u: user.id });
    return error || !data ? null : data as EstadoBase;
  };
  const configurado = canjeConfigurado();

  if (accion === "estado") {
    await admin.rpc("elio_prueba_aplicar_pendiente", { u: user.id });   // canje aprobado antes que no se pudo aplicar
    const e = await leerEstado();
    if (!e) return resp(c, 500, { mensaje: "No pudimos cargar tu código ahora. Inténtalo de nuevo." });
    let codigo: string | null = null, activo = false;
    // ligero: solo para pintar la prueba en la tarjeta del plan; no gasta llamadas al puente de Logrin
    if (configurado && b.ligero !== true && e.celular.verificado && e.celular.huella) {
      try {
        const d = await llamarPuente({
          accion: "mi_codigo", usuario_ext: user.id, cel_huella: e.celular.huella, correo_huella: await huella(normalizarCorreo(user.email)),
        });
        if (d && d.ok === true && typeof d.codigo === "string") { codigo = d.codigo; activo = d.activo === true; }
      } catch (_) { /* sin código, sin error técnico */ }
    }
    return resp(c, 200, {
      celular: { verificado: e.celular.verificado, ultimos3: e.celular.ultimos3 },
      codigo, activo, disponible: codigo !== null,
      prueba: e.prueba && e.prueba.activa ? { hasta: e.prueba.hasta, cupo_creditos: e.prueba.cupo_creditos, cupo_disenos: e.prueba.cupo_disenos } : null,
      premios: e.premios, ganados: e.ganados,
    });
  }

  if (accion === "verif_iniciar") {
    if (!configurado) return resp(c, 503, { mensaje: "Los canjes todavía no están disponibles." });
    const { data, error } = await admin.rpc("elio_verif_crear", { u: user.id });
    if (error) {
      if (String(error.message).includes("LIMITE")) return resp(c, 429, { mensaje: "Pediste muchos códigos. Intenta de nuevo en una hora." });
      return resp(c, 500, { mensaje: "No pudimos crear el código ahora. Inténtalo de nuevo." });
    }
    const d = data as { codigo: string; vence: string };
    return resp(c, 200, { codigo: d.codigo, enlace: `https://wa.me/${NUMERO_KIVO}?text=${encodeURIComponent("Verificar ELIO " + d.codigo)}`, vence: d.vence });
  }

  // canjear
  const fallo = (motivo: string) => resp(c, 200, { ok: false, motivo, mensaje: MENSAJES[motivo] ?? MENSAJES.error });
  const codigo = String(b.codigo ?? "").trim().toUpperCase();
  if (!/^[A-Z0-9-]{4,40}$/.test(codigo)) return fallo("no_valido");
  if (!configurado) return fallo("pausado");
  // Un canje ya aprobado por el puente que quedó sin aplicar se aplica ahora, sin volver a llamar al puente
  const { data: pendiente } = await admin.rpc("elio_prueba_aplicar_pendiente", { u: user.id });
  if (pendiente) return resp(c, 200, { ok: true, hasta: new Date(String(pendiente)).toISOString() });
  const e = await leerEstado();
  if (!e) return fallo("error");
  if (!e.celular.verificado || !e.celular.huella) return fallo("sin_celular");
  if (e.prueba) return fallo("ya_usado");   // una prueba por cuenta
  const d = await llamarPuente({
    accion: "canjear", codigo, invitado_ext: user.id, cel_huella: e.celular.huella, correo_huella: await huella(normalizarCorreo(user.email)),
    registrado_en: new Date(user.created_at).toISOString(), ya_pago: e.pagado,
  });
  if (!d) return fallo("error");
  if (d.ok !== true) return fallo(typeof d.motivo === "string" && d.motivo in MENSAJES ? d.motivo : "error");
  const hasta = new Date(String(d.prueba_hasta ?? ""));
  const dias = Math.round(Number(d.dias));
  const cupo = (d.cupo ?? {}) as Record<string, unknown>;
  const fraccion = typeof cupo.fraccion_creditos === "string" && /^[0-9]+\/[0-9]+$/.test(cupo.fraccion_creditos)
    ? cupo.fraccion_creditos : (dias >= 1 && dias <= 30 ? `${dias}/30` : "7/30");
  if (d.plan !== "ultra" || isNaN(hasta.getTime())) return fallo("error");
  const args = { u: user.id, p_codigo: codigo, p_hasta: hasta.toISOString(), p_fraccion: fraccion };
  let { error } = await admin.rpc("elio_prueba_dar", args);
  if (error) ({ error } = await admin.rpc("elio_prueba_dar", args));   // un reintento
  if (error) {
    // El puente ya aprobó (el código quedó usado): se guarda para aplicarlo en el próximo «estado» o «canjear»
    console.warn("no se pudo dar la prueba de canje; queda pendiente");
    const g = await admin.rpc("elio_prueba_guardar_pendiente", { u: user.id, p_codigo: codigo, p_hasta: args.p_hasta, p_fraccion: fraccion });
    if (g.error) console.warn("no se pudo guardar el canje pendiente");
    return resp(c, 200, { ok: false, motivo: "error", mensaje: "Tu código fue aceptado, pero aún no pudimos activar la prueba. Abre «Mi código» en unos minutos y se activará sola." });
  }
  return resp(c, 200, { ok: true, hasta: hasta.toISOString() });
});
