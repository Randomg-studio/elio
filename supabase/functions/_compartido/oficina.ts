// ELIO · Lectura de Word (.docx), Excel (.xlsx) y texto (.txt, .csv, .md) en el servidor («Adjuntos 2»).
// Se copia igual dentro de elio-chat (el panel despliega un archivo por función).
// Nunca se confía en la extensión: se revisa la firma real (un .docx/.xlsx es un ZIP con word/ o xl/; el texto debe ser UTF-8 válido).
// Contra «bombas ZIP»: solo se descomprimen los archivos necesarios y con un tope de tamaño.
import { unzipSync, strFromU8 } from "npm:fflate@0.8.2";

export const TIPOS_OFICINA: Record<string, "docx" | "xlsx" | "texto"> = {
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document": "docx",
  "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet": "xlsx",
  "text/plain": "texto", "text/csv": "texto", "text/markdown": "texto",
};
const MAX_DESCOMPRIMIDO = 25 * 1024 * 1024, MAX_TEXTO = 60000;
const entidades = (x: string) => x.replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&apos;/g, "'")
  .replace(/&#(\d+);/g, (_m, n) => String.fromCodePoint(Number(n))).replace(/&#x([0-9a-f]+);/gi, (_m, n) => String.fromCodePoint(parseInt(n, 16))).replace(/&amp;/g, "&");

function abrirZip(bytes: Uint8Array, quiero: (nombre: string) => boolean): Record<string, string> {
  if (!(bytes[0] === 0x50 && bytes[1] === 0x4b)) throw new Error("firma");
  let total = 0;
  const archivos = unzipSync(bytes, {
    filter: (f) => { if (!quiero(f.name)) return false; total += f.originalSize; if (total > MAX_DESCOMPRIMIDO) throw new Error("grande"); return true; },
  });
  const r: Record<string, string> = {};
  for (const [n, d] of Object.entries(archivos)) r[n] = strFromU8(d);
  return r;
}

function leerDocx(bytes: Uint8Array): string {
  const z = abrirZip(bytes, (n) => n === "word/document.xml");
  const xml = z["word/document.xml"]; if (!xml) throw new Error("firma");
  return entidades(xml.replace(/<w:tab\/>/g, "\t").replace(/<w:br[^>]*\/>/g, "\n").replace(/<\/w:p>/g, "\n").replace(/<[^>]+>/g, ""))
    .replace(/\n{3,}/g, "\n\n").trim();
}

function leerXlsx(bytes: Uint8Array): string {
  const z = abrirZip(bytes, (n) => n === "xl/sharedStrings.xml" || n === "xl/workbook.xml" || /^xl\/worksheets\/sheet\d+\.xml$/.test(n));
  if (!z["xl/workbook.xml"]) throw new Error("firma");
  const compartidos = [...(z["xl/sharedStrings.xml"] ?? "").matchAll(/<si>([\s\S]*?)<\/si>/g)]
    .map((m) => entidades([...m[1].matchAll(/<t[^>]*>([\s\S]*?)<\/t>/g)].map((t) => t[1]).join("")));
  const nombres = [...z["xl/workbook.xml"].matchAll(/<sheet [^>]*name="([^"]*)"/g)].map((m) => entidades(m[1]));
  const hojas = Object.keys(z).filter((n) => /^xl\/worksheets\/sheet\d+\.xml$/.test(n)).sort((a, b) => Number(a.match(/\d+/)![0]) - Number(b.match(/\d+/)![0]));
  const salida: string[] = [];
  hojas.forEach((h, i) => {
    const filas: string[] = [];
    for (const fila of z[h].matchAll(/<row[^>]*>([\s\S]*?)<\/row>/g)) {
      const celdas = [...fila[1].matchAll(/<c ([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g)].map((c) => {
        const attrs = c[1], dentro = c[2] ?? "";
        if (/t="s"/.test(attrs)) return compartidos[Number((dentro.match(/<v>([\s\S]*?)<\/v>/) ?? [])[1])] ?? "";
        if (/t="inlineStr"/.test(attrs)) return entidades([...dentro.matchAll(/<t[^>]*>([\s\S]*?)<\/t>/g)].map((t) => t[1]).join(""));
        return entidades((dentro.match(/<v>([\s\S]*?)<\/v>/) ?? [])[1] ?? "");
      });
      if (celdas.some((x) => x.trim())) filas.push(celdas.join(" | "));
      if (filas.length >= 2000) break;
    }
    salida.push(`## Hoja: ${nombres[i] ?? `Hoja ${i + 1}`}\n${filas.join("\n")}`);
  });
  return salida.join("\n\n").trim();
}

// Devuelve el texto (recortado) o lanza Error("firma" | "grande" | "vacio")
export function leerOficina(tipo: string, base64: string): { texto: string; recortado: boolean } {
  const clase = TIPOS_OFICINA[tipo]; if (!clase) throw new Error("firma");
  const bytes = Uint8Array.from(atob(base64), (ch) => ch.charCodeAt(0));
  let t: string;
  if (clase === "docx") t = leerDocx(bytes);
  else if (clase === "xlsx") t = leerXlsx(bytes);
  else {
    if (bytes.length >= 2 && bytes[0] === 0x50 && bytes[1] === 0x4b) throw new Error("firma");   // un ZIP disfrazado de texto
    t = new TextDecoder("utf-8", { fatal: true }).decode(bytes);   // lanza si no es UTF-8 válido
    if (/[\u0000-\u0008\u000e-\u001f]/.test(t.slice(0, 2000))) throw new Error("firma");   // binario disfrazado
  }
  t = t.replace(/\r\n/g, "\n").trim();
  if (!t) throw new Error("vacio");
  return { texto: t.slice(0, MAX_TEXTO), recortado: t.length > MAX_TEXTO };
}
