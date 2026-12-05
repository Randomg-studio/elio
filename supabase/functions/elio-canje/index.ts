// ELIO by FlexGo Group · Función «elio-canje» (Supabase Edge Function, Deno) · R-248 códigos de canje, v2 (4-dic): sin WhatsApp, pases de un solo uso.
// Verify JWT APAGADO: ella misma autentica (igual que elio-chat). Solo la llama la web de Elio, con «Authorization: Bearer <sesión>» y cuerpo { accion }:
//   estado               → { puede_invitar, pases: [{codigo, estado}], restantes_mes, renueva, activo, aviso, prueba: {hasta, plan, cupo_creditos, cupo_disenos}|null, premios, ganados }
//   canjear {codigo, equipo, navegador_id} → { ok: true, hasta, plan } | { ok: false, motivo, mensaje }
//   verif_iniciar / verif_confirmar        → { ok: false, motivo: "pausado" } (la verificación por WhatsApp quedó pausada en la v2; no toca la base)
// Huellas (todas con CANJE_SAL, nunca en claro): correo normalizado, equipo (rasgos en JSON canónico), navegador (id al azar) e IP real.
// Secretos (los crea el Dueño en Edge Functions › Secrets; nunca en el código): CANJE_HMAC, CANJE_SAL. Opcional: ORIGENES.
// Nunca se registra en logs un secreto, una IP, un celular ni un correo.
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

// IP real del cliente (copia de elio-chat): cf-connecting-ip, luego x-real-ip, luego el ULTIMO valor de x-forwarded-for (el primero lo puede inventar el atacante).
// La IP nunca se guarda en claro ni se escribe en logs: solo se envía su huella.
function ipCliente(req: Request): string {
  const cf = (req.headers.get("cf-connecting-ip") ?? "").trim();
  if (cf) return cf;
  const real = (req.headers.get("x-real-ip") ?? "").trim();
  if (real) return real;
  const partes = (req.headers.get("x-forwarded-for") ?? "").split(",").map((p) => p.trim()).filter(Boolean);
  return partes.length ? partes[partes.length - 1] : "sin-ip";
}

const admin = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, { auth: { persistSession: false } });
const ORIGENES = (Deno.env.get("ORIGENES") ?? "https://elio.flexgogroup.com,http://localhost:8790").split(",").map((s) => s.trim()).filter(Boolean);
const MAX_CUERPO = 4096;
const VERIF_ACTIVA = false;   // v2: la verificación del celular por WhatsApp está PAUSADA (no se usa)

const MENSAJES: Record<string, string> = {
  no_valido: "Este código no se puede usar.",
  ya_usado: "Este pase ya se usó o ya tuviste una prueba en este equipo o cuenta.",
  agotado_mes: "Este mes ya no hay pruebas disponibles.",
  requiere_tarjeta: "Para empezar tu prueba registra tu tarjeta (muy pronto).",
  pausado: "Los códigos de canje están en pausa por ahora.",
  intentos: "Probaste muchas veces. Intenta de nuevo en una hora.",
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
  prueba: { desde: string; hasta: string; activa: boolean; plan?: string; cupo_creditos: number; cupo_disenos: number } | null;
  premios: { saldo: number; vence: string | null };
  ganados: number;
  pagado: boolean;
  puede_invitar?: boolean;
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

  // ---------- v2: la verificación del celular por WhatsApp está pausada (Kivo ya no la usa). No toca la base. ----------
  if (!VERIF_ACTIVA && (accion === "verif_confirmar" || accion === "verif_iniciar" || (req.headers.get("x-firma") ?? "") !== "")) {
    return resp({ "Content-Type": "application/json" }, 200, { ok: false, motivo: "pausado" });
  }
  /* Código de la v1 (WhatsApp), retirado de aquí y guardado en git (commit anterior a la v2), por si se retoma:
     - verif_confirmar: firmaVerifValida + normalizarCel + rpc elio_verif_confirmar con la huella del celular.
     - verif_iniciar: rpc elio_verif_crear y enlace wa.me del Kivo.
     Las funciones normalizarCel y firmaVerifValida siguen arriba, sin uso. */

  // ---------- Usuario con sesión (igual que elio-chat) ----------
  const jwt = (req.headers.get("authorization") ?? "").replace(/^Bearer\s+/i, "");
  const user = jwt.split(".").length === 3 ? (await admin.auth.getUser(jwt)).data?.user ?? null : null;
  if (!user) return resp(c, 401, { mensaje: "Inicia sesión para continuar." });
  if (!["estado", "canjear"].includes(accion)) return resp(c, 400, { mensaje: "Pedido inválido." });

  const leerEstado = async (): Promise<EstadoBase | null> => {
    const { data, error } = await admin.rpc("elio_canje_estado", { u: user.id });
    return error || !data ? null : data as EstadoBase;
  };
  const configurado = canjeConfigurado();

  if (accion === "estado") {
    await admin.rpc("elio_prueba_aplicar_pendiente", { u: user.id });   // canje aprobado antes que no se pudo aplicar
    const e = await leerEstado();
    if (!e) return resp(c, 500, { mensaje: "No pudimos cargar tu código ahora. Inténtalo de nuevo." });
    const puedeLocal = e.puede_invitar === true;
    let pases: { codigo: string; estado: string }[] = [], restantes: number | null = null, renueva: string | null = null, activo = false, puede = puedeLocal, aviso: string | null = null;
    const AVISO = "No pudimos cargar tus pases ahora. Inténtalo de nuevo en unos minutos.";
    // ligero: solo para pintar la prueba en la tarjeta del plan; no gasta llamadas al puente de Logrin
    if (configurado && b.ligero !== true) {
      try {
        const d = await llamarPuente({
          accion: "mis_pases", usuario_ext: user.id, correo_huella: await huella(normalizarCorreo(user.email)), puede_invitar: puedeLocal,
        });
        if (d && d.ok === true) {
          activo = d.activo === true;
          puede = puedeLocal && d.puede_invitar !== false;
          if (Array.isArray(d.pases)) {
            pases = (d.pases as unknown[]).slice(0, 10).map((p) => p as Record<string, unknown>)
              .filter((p) => p && typeof p.codigo === "string" && /^[A-Z0-9-]{4,40}$/.test(p.codigo))
              .map((p) => ({ codigo: String(p.codigo), estado: ["libre", "usado", "vencido"].includes(String(p.estado)) ? String(p.estado) : "vencido" }));
          }
          if (Number.isFinite(Number(d.restantes_mes))) restantes = Math.max(0, Math.min(99, Math.round(Number(d.restantes_mes))));
          if (typeof d.renueva === "string" && !isNaN(new Date(d.renueva).getTime())) renueva = new Date(d.renueva).toISOString();
        } else {
          aviso = AVISO;   // error o acción desconocida en el puente: pases vacíos, sin error 500
        }
      } catch (_) { aviso = AVISO; }
    }
    return resp(c, 200, {
      puede_invitar: puede, pases, restantes_mes: restantes, renueva, activo, aviso,
      prueba: e.prueba && e.prueba.activa ? { hasta: e.prueba.hasta, plan: e.prueba.plan === "pro" ? "pro" : "ultra", cupo_creditos: e.prueba.cupo_creditos, cupo_disenos: e.prueba.cupo_disenos } : null,
      premios: e.premios, ganados: e.ganados,
    });
  }

  // canjear
  const fallo = (motivo: string) => resp(c, 200, { ok: false, motivo, mensaje: MENSAJES[motivo] ?? MENSAJES.error });
  const codigo = String(b.codigo ?? "").trim().toUpperCase();
  if (!/^[A-Z0-9-]{4,40}$/.test(codigo)) return fallo("no_valido");
  if (!configurado) return fallo("pausado");
  // Correos desechables: se rechazan antes de llamar al puente
  if (correoDesechable(user.email)) return fallo("no_valido");
  // Tamaños: strings ≤ 200, equipo ≤ 2 KB
  const equipoTxt = b.equipo !== undefined ? JSON.stringify(b.equipo) : "";
  if (!equipoTxt || equipoTxt.length > 2048) return fallo("error");
  const equipo = equipoCanonico(b.equipo);
  const navegador = texto200(b.navegador_id).trim().toLowerCase();
  if (!equipo || !/^[0-9a-f-]{36}$/.test(navegador)) return fallo("error");
  // Un canje ya aprobado por el puente que quedó sin aplicar se aplica ahora, sin volver a llamar al puente
  const { data: pendiente } = await admin.rpc("elio_prueba_aplicar_pendiente", { u: user.id });
  if (pendiente) return resp(c, 200, { ok: true, hasta: new Date(String(pendiente)).toISOString() });
  const e = await leerEstado();
  if (!e) return fallo("error");
  if (e.prueba) return fallo("ya_usado");   // una prueba por cuenta
  const confirmado = !!(user.email_confirmed_at ?? (user as { confirmed_at?: string }).confirmed_at);
  const d = await llamarPuente({
    accion: "canjear", codigo, invitado_ext: user.id,
    correo_huella: await huella(normalizarCorreo(user.email)), correo_confirmado: confirmado,
    equipo_huella: await huella("equipo|" + equipo), navegador_huella: await huella("navegador|" + navegador), ip_huella: ipCliente(req) === "sin-ip" ? null : await huella("ip|" + ipCliente(req)),
    tarjeta_huella: null,
    registrado_en: new Date(user.created_at).toISOString(), ya_pago: e.pagado === true,
  });
  if (!d) return fallo("error");
  if (d.ok !== true) return fallo(typeof d.motivo === "string" && d.motivo in MENSAJES ? d.motivo : "error");
  const hasta = new Date(String(d.prueba_hasta ?? ""));
  const dias = Math.round(Number(d.dias));
  const cupo = (d.cupo ?? {}) as Record<string, unknown>;
  const fraccion = typeof cupo.fraccion_creditos === "string" && /^[0-9]+\/[0-9]+$/.test(cupo.fraccion_creditos)
    ? cupo.fraccion_creditos : (dias >= 1 && dias <= 30 ? `${dias}/30` : "7/30");
  const planPrueba = String(d.plan ?? "").toLowerCase();
  if ((planPrueba !== "pro" && planPrueba !== "ultra") || isNaN(hasta.getTime())) return fallo("error");
  const args = { u: user.id, p_codigo: codigo, p_hasta: hasta.toISOString(), p_fraccion: fraccion, p_plan: planPrueba };
  let { error } = await admin.rpc("elio_prueba_dar", args);
  if (error) ({ error } = await admin.rpc("elio_prueba_dar", args));   // un reintento
  if (error) {
    // El puente ya aprobó (el código quedó usado): se guarda para aplicarlo en el próximo «estado» o «canjear»
    console.warn("no se pudo dar la prueba de canje; queda pendiente");
    const g = await admin.rpc("elio_prueba_guardar_pendiente", args);
    if (g.error) console.warn("no se pudo guardar el canje pendiente");
    return resp(c, 200, { ok: false, motivo: "error", mensaje: "Tu código fue aceptado, pero aún no pudimos activar la prueba. Abre «Mi código» en unos minutos y se activará sola." });
  }
  return resp(c, 200, { ok: true, hasta: hasta.toISOString(), plan: planPrueba });
});
