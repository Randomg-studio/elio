// ELIO by FlexGo Group · ayudas de los códigos de canje (R-248). Para Deno (Edge Functions).
// Secretos (los crea el Dueño en Elio › Edge Functions › Secrets; nunca van en el código):
//   CANJE_HMAC → mismo valor que CANJE_HMAC_ELIO en Logrin. Firma Elio→canje-puente y Kivo→Elio (con el prefijo «verif.»).
//   CANJE_SAL  → cadena larga al azar, solo de Elio, para la huella del celular y del correo.
// Nunca se registra en logs ni un secreto, ni un celular, ni un correo.
import type { SupabaseClient } from "jsr:@supabase/supabase-js@2";

const PUENTE = Deno.env.get("CANJE_PUENTE_URL") ?? "https://owtweebqlmoarbsvtiau.supabase.co/functions/v1/canje-puente";
const enc = new TextEncoder();
const hex = (b: ArrayBuffer) => [...new Uint8Array(b)].map((x) => x.toString(16).padStart(2, "0")).join("");

export async function hmacHex(secreto: string, mensaje: string): Promise<string> {
  const k = await crypto.subtle.importKey("raw", enc.encode(secreto), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  return hex(await crypto.subtle.sign("HMAC", k, enc.encode(mensaje)));
}

// Comparación en tiempo constante
export function igual(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let d = 0;
  for (let i = 0; i < a.length; i++) d |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return d === 0;
}

export const canjeConfigurado = () => (Deno.env.get("CANJE_HMAC") ?? "").length >= 32 && (Deno.env.get("CANJE_SAL") ?? "").length >= 16;

// Celular en formato internacional (+51…). Devuelve null si no parece un celular.
export function normalizarCel(v: unknown): string | null {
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
export const normalizarCorreo = (v: unknown): string => {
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
export const correoDesechable = (v: unknown): boolean => {
  const s = String(v ?? "").trim().toLowerCase();
  const dom = s.slice(s.lastIndexOf("@") + 1);
  return DOMINIOS_DESECHABLES.has(dom);
};

// Texto corto y limpio (strings ≤ 200)
export const texto200 = (v: unknown): string => String(v ?? "").slice(0, 200);

// Rasgos estables del equipo en JSON canónico (claves ordenadas). Devuelve null si el objeto no es válido o pasa de 2 KB.
export function equipoCanonico(v: unknown): string | null {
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
export async function huella(valor: string): Promise<string> {
  const sal = Deno.env.get("CANJE_SAL") ?? "";
  if (sal.length < 16) throw new Error("sin_sal");
  return hmacHex(sal, valor);
}

// Llama al puente de Logrin (solo desde el servidor). Devuelve null si falla o no responde en 8 s.
export async function llamarPuente(cuerpo: Record<string, unknown>): Promise<Record<string, unknown> | null> {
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
export async function firmaVerifValida(hora: string, firma: string, cuerpo: string): Promise<boolean> {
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
export async function reintentarAvisos(admin: SupabaseClient): Promise<void> {
  try {
    if (!canjeConfigurado()) return;
    const { data } = await admin.rpc("elio_canje_avisos_pendientes");
    for (const a of (Array.isArray(data) ? data : []) as Aviso[]) {
      const hecho = await procesarAviso(admin, a);
      await admin.rpc("elio_canje_aviso_marcar", { p_id: a.id, p_hecho: hecho });
    }
  } catch (_) { console.warn("reintento de avisos de canje falló"); }
}
