// ESCUDO DE ENLACES de FlexGo · cliente común (R-219). Se copia IGUAL en Elio (elio-chat, elio-agente…), NormaGo y
// CreaGo (server/src/services). Funciona en Deno y en Node 18+ (solo usa fetch). No tiene reglas propias: las reglas y la
// lista viven en un solo lugar, escudo_revisar() de Logrin. Aquí solo hay:
//   · un filtro rápido: si el mensaje no trae nada parecido a un enlace, no se llama a la red (casi todos los mensajes);
//   · caché de 5 minutos para lo limpio y lo sospechoso (lo peligroso siempre se registra, para contar la pausa);
//   · modo seguro: si el escudo no responde en 1,5 s, los enlaces pasan como «[enlace no verificado]» y el chat sigue.
// Uso:
//   const e = await escudoRevisar(texto, { producto: "elio", quien: usuarioId, clave: Deno.env.get("ESCUDO_CLAVE") });
//   if (e.nivel === "peligroso" || e.nivel === "pausado") → responder e.respuesta, NO llamar a la IA, NO guardar el enlace.
//   si no → mandar a la IA e.texto_seguro (en vez del texto original).

export type NivelEscudo = "limpio" | "sospechoso" | "peligroso" | "pausado";
export type Veredicto = {
  nivel: NivelEscudo;
  motivos: string[];
  dominios: string[];
  texto_seguro: string | null;
  respuesta: string | null;
  pausar: boolean;
  pausado_hasta: string | null;
};
export type OpcionesEscudo = {
  producto: "elio" | "normago" | "creago" | "kivo-web" | "kivo-whatsapp";
  quien?: string | null;
  clave: string | undefined;
  url?: string;
  timeoutMs?: number;
  fetchFn?: typeof fetch;
};

const URL_ESCUDO = "https://owtweebqlmoarbsvtiau.supabase.co/functions/v1/escudo-enlaces";
// Algo con pinta de enlace: esquema, www., o palabra.palabra seguida de extensión de 2+ letras.
// También una IP suelta (192.168.1.5/app) y dominios con letras de otros alfabetos (yаpe.com con «а» cirílica).
const PARECE_ENLACE = /(?:[a-z][a-z0-9+.-]{1,9}:\/\/|www\d?\.|[^\s.。．｡][.。．｡][a-z]{2,}(?:[\/?#]|\b)|\d{1,3}(?:\.\d{1,3}){3})/i;
const ENLACE_LOCAL = /(?:[a-z][a-z0-9+.-]{1,9}:\/\/|www\d?\.)[^\s<>"'`(){}\[\]]+|\b\d{1,3}(?:\.\d{1,3}){3}(?::\d{1,5})?\/[^\s<>"'`(){}\[\]]*/gi;
// Respaldo (guardián 30-nov): sin escudo, también se tapan dominios sueltos como «estafa.top/x» o «yape。com», no solo http:// y www.
const ENLACE_AMPLIO = /(?<![^\s<>"'`(){}\[\]])[^\s<>"'`(){}\[\]@]+[.。．｡][a-z]{2,24}(?:[\/?#:][^\s<>"'`(){}\[\]]*)?(?=$|[\s<>"'`(){}\[\],;:!?.])/gi;
const cache = new Map<string, { v: Veredicto; hasta: number }>();

export function pareceEnlace(texto: string): boolean {
  return PARECE_ENLACE.test(String(texto ?? ""));
}

export async function escudoRevisar(texto: string, o: OpcionesEscudo): Promise<Veredicto> {
  const t = String(texto ?? "");
  if (!pareceEnlace(t)) {
    return { nivel: "limpio", motivos: [], dominios: [], texto_seguro: t, respuesta: null, pausar: false, pausado_hasta: null };
  }
  const clave = `${o.producto}|${o.quien ?? ""}|${t}`;
  const hit = cache.get(clave);
  if (hit && hit.hasta > Date.now()) return hit.v;

  const ctrl = new AbortController();
  const reloj = setTimeout(() => ctrl.abort(), o.timeoutMs ?? 1500);
  try {
    if (!o.clave) throw new Error("sin clave");
    const r = await (o.fetchFn ?? fetch)(o.url ?? URL_ESCUDO, {
      method: "POST",
      headers: { "Content-Type": "application/json", "x-escudo-clave": o.clave },
      body: JSON.stringify({ texto: t, producto: o.producto, quien: o.quien ?? null }),
      signal: ctrl.signal,
    });
    if (!r.ok) throw new Error(`escudo ${r.status}`);
    const v = (await r.json()) as Veredicto;
    if (v.nivel === "limpio" || v.nivel === "sospechoso") {
      cache.set(clave, { v, hasta: Date.now() + 5 * 60_000 });
      if (cache.size > 500) cache.delete(cache.keys().next().value as string);
    }
    return v;
  } catch (_) {
    // Modo seguro: sin escudo, ningún enlace se abre ni se procesa, pero la persona igual recibe respuesta.
    return {
      nivel: "sospechoso",
      motivos: ["escudo no disponible"],
      dominios: [],
      texto_seguro: t.replace(ENLACE_LOCAL, "[enlace no verificado]").replace(ENLACE_AMPLIO, "[enlace no verificado]"),
      respuesta: null,
      pausar: false,
      pausado_hasta: null,
    };
  } finally {
    clearTimeout(reloj);
  }
}
