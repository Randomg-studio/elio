// ELIO · Modo agente, tarea 2: revisar datos de un Excel o CSV (28-nov-2026).
// TODO se lee y se cuenta en el equipo de la persona: el archivo no se sube a ningún servidor.
// Al servidor solo viajan los conteos y los nombres de las columnas, para que Elio escriba el informe.
export const LIMITE_BYTES = 5 * 1024 * 1024, LIMITE_FILAS = 50000, LIMITE_COLS = 60;

// ---------- Lectura ----------
function decodificarTexto(buf) {
  const utf = new TextDecoder('utf-8').decode(buf);
  return utf.includes('�') ? new TextDecoder('windows-1252').decode(buf) : utf;   // archivos guardados por Excel en Windows
}
function leerCSV(texto) {
  texto = texto.replace(/^﻿/, '');
  const primera = texto.split(/\r?\n/, 1)[0] || '';
  const sep = [';', ',', '\t', '|'].map((s) => [s, primera.split(s).length]).sort((a, b) => b[1] - a[1])[0][0];
  const filas = []; let fila = [], campo = '', comillas = false;
  for (let i = 0; i < texto.length; i++) {
    const ch = texto[i];
    if (comillas) {
      if (ch === '"') { if (texto[i + 1] === '"') { campo += '"'; i++; } else comillas = false; }
      else campo += ch;
    } else if (ch === '"') comillas = true;
    else if (ch === sep) { fila.push(campo); campo = ''; }
    else if (ch === '\n' || ch === '\r') { if (ch === '\r' && texto[i + 1] === '\n') i++; fila.push(campo); filas.push(fila); fila = []; campo = ''; if (filas.length > LIMITE_FILAS + 1) break; }
    else campo += ch;
  }
  if (campo || fila.length) { fila.push(campo); filas.push(fila); }
  return { hoja: '', filas: filas.filter((f) => f.some((x) => x !== '')), textoComoNumero: null };
}
const ent = (x) => x.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&#(\d+);/g, (_m, n) => String.fromCodePoint(Number(n))).replace(/&amp;/g, '&');
const colIndice = (ref) => { const l = ref.replace(/\d+/g, ''); let n = 0; for (const ch of l) n = n * 26 + (ch.charCodeAt(0) - 64); return n - 1; };
async function leerXLSX(buf) {
  const { unzipSync, strFromU8 } = await import('https://cdn.jsdelivr.net/npm/fflate@0.8.2/+esm');
  let total = 0;
  const z = unzipSync(new Uint8Array(buf), { filter: (f) => { if (!/^xl\/(sharedStrings|workbook)\.xml$|^xl\/worksheets\/sheet\d+\.xml$/.test(f.name)) return false; total += f.originalSize; if (total > 60 * 1024 * 1024) throw new Error('grande'); return true; } });
  if (!z['xl/workbook.xml']) throw new Error('formato');
  const comp = [...strFromU8(z['xl/sharedStrings.xml'] || new Uint8Array()).matchAll(/<si>([\s\S]*?)<\/si>/g)].map((m) => ent([...m[1].matchAll(/<t[^>]*>([\s\S]*?)<\/t>/g)].map((t) => t[1]).join('')));
  const nombres = [...strFromU8(z['xl/workbook.xml']).matchAll(/<sheet [^>]*name="([^"]*)"/g)].map((m) => ent(m[1]));
  const hojas = Object.keys(z).filter((n) => /^xl\/worksheets\/sheet\d+\.xml$/.test(n)).sort((a, b) => Number(a.match(/\d+/)[0]) - Number(b.match(/\d+/)[0]));
  for (const [i, h] of hojas.entries()) {
    const xml = strFromU8(z[h]); const filas = [], textoNum = [];
    for (const f of xml.matchAll(/<row[^>]*>([\s\S]*?)<\/row>/g)) {
      const fila = [], tn = [];
      for (const c of f[1].matchAll(/<c ([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g)) {
        const attrs = c[1], dentro = c[2] || '', ref = (attrs.match(/r="([A-Z]+\d+)"/) || [])[1];
        const j = ref ? colIndice(ref) : fila.length;
        let v = '', esTexto = false;
        if (/t="s"/.test(attrs)) { v = comp[Number((dentro.match(/<v>([\s\S]*?)<\/v>/) || [])[1])] ?? ''; esTexto = true; }
        else if (/t="inlineStr"/.test(attrs)) { v = ent([...dentro.matchAll(/<t[^>]*>([\s\S]*?)<\/t>/g)].map((t) => t[1]).join('')); esTexto = true; }
        else if (/t="str"/.test(attrs)) { v = ent((dentro.match(/<v>([\s\S]*?)<\/v>/) || [])[1] || ''); esTexto = true; }
        else v = ent((dentro.match(/<v>([\s\S]*?)<\/v>/) || [])[1] || '');
        if (j < LIMITE_COLS) { fila[j] = v; tn[j] = esTexto; }
      }
      for (let k = 0; k < fila.length; k++) if (fila[k] === undefined) fila[k] = '';
      if (fila.some((x) => x !== '')) { filas.push(fila); textoNum.push(tn); }
      if (filas.length > LIMITE_FILAS + 1) break;
    }
    if (filas.length) return { hoja: nombres[i] || `Hoja ${i + 1}`, filas, textoComoNumero: textoNum };
  }
  return { hoja: nombres[0] || '', filas: [], textoComoNumero: null };
}
export async function leerArchivo(file) {
  if (file.size > LIMITE_BYTES) throw new Error('Tu archivo pesa más de 5 MB. Guarda solo la hoja que quieres revisar.');
  const buf = await file.arrayBuffer(), b = new Uint8Array(buf.slice(0, 4));
  const esZip = b[0] === 0x50 && b[1] === 0x4b;
  if (/\.xlsx$/i.test(file.name) || esZip) { if (!esZip) throw new Error('Ese archivo no es un Excel válido (.xlsx).'); return leerXLSX(buf); }
  if (/\.(xls)$/i.test(file.name)) throw new Error('Guarda el archivo como .xlsx (Excel moderno) o .csv y súbelo de nuevo.');
  return leerCSV(decodificarTexto(buf));
}

// ---------- Conteos (sin IA, gratis) ----------
const RE_NUM = /^-?\d+(?:\.\d+)?$/;
const RE_NUM_FORMATO = /^\s*(?:S\/\.?|US\$|\$|€)?\s*-?\d{1,3}(?:[.,\s']\d{3})*(?:[.,]\d+)?\s*%?\s*$/;
const FORMATOS_FECHA = [[/^\d{4}-\d{2}-\d{2}/, 'AAAA-MM-DD'], [/^\d{1,2}\/\d{1,2}\/\d{4}$/, 'DD/MM/AAAA'], [/^\d{1,2}-\d{1,2}-\d{4}$/, 'DD-MM-AAAA'], [/^\d{1,2}\/\d{1,2}\/\d{2}$/, 'DD/MM/AA'], [/^\d{1,2}\.\d{1,2}\.\d{4}$/, 'DD.MM.AAAA'], [/^\d{1,2} de [a-záéíóú]+( de \d{4})?$/i, 'texto']];
const formatoFecha = (v) => (FORMATOS_FECHA.find(([re]) => re.test(v)) || [])[1] || null;
const clave = (v) => v.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/\s+/g, ' ').trim();
export function analizar(lectura) {
  const [enc = [], ...filas] = lectura.filas;
  const nCols = Math.min(LIMITE_COLS, Math.max(enc.length, ...filas.slice(0, 500).map((f) => f.length)));
  const vistos = new Set(); let duplicados = 0;
  for (const f of filas) { const k = f.slice(0, nCols).map((x) => clave(String(x))).join('\u0001'); if (vistos.has(k)) duplicados++; else vistos.add(k); }
  const columnas = [];
  for (let j = 0; j < nCols; j++) {
    const nombre = String(enc[j] ?? '').trim() || `Columna ${j + 1}`;
    const vals = filas.map((f) => String(f[j] ?? ''));
    const llenos = vals.filter((v) => v.trim() !== '');
    let num = 0, fecha = 0, espacios = 0, textoNumero = 0; const formatos = {}, numeros = [], grupos = new Map();
    vals.forEach((v, idx) => {
      if (v.trim() === '') return;
      if (v !== v.trim() || /\s{2,}/.test(v)) espacios++;
      const t = v.trim(), ff = formatoFecha(t);
      if (RE_NUM.test(t)) { num++; numeros.push(Number(t)); if (lectura.textoComoNumero?.[idx + 1]?.[j]) textoNumero++; }
      else if (ff) { fecha++; formatos[ff] = (formatos[ff] || 0) + 1; }
      else if (RE_NUM_FORMATO.test(t) && /\d/.test(t)) { num++; textoNumero++; }
      else { const k = clave(t); if (!grupos.has(k)) grupos.set(k, new Set()); grupos.get(k).add(t); }
    });
    const n = llenos.length || 1;
    const tipo = !llenos.length ? 'vacia' : num / n >= 0.8 ? 'numero' : fecha / n >= 0.8 ? 'fecha' : (num + fecha) / n >= 0.3 ? 'mixto' : 'texto';
    let atipicos = 0;
    if (numeros.length >= 8) {
      const o = [...numeros].sort((a, b) => a - b), q = (p) => o[Math.floor(p * (o.length - 1))], q1 = q(0.25), q3 = q(0.75), r = q3 - q1;
      if (r > 0) atipicos = numeros.filter((x) => x < q1 - 3 * r || x > q3 + 3 * r).length;
    }
    const totalFormatos = Object.values(formatos), mayor = totalFormatos.length ? Math.max(...totalFormatos) : 0;
    let variantes = 0; for (const set of grupos.values()) if (set.size > 1) variantes += set.size;
    columnas.push({ nombre, tipo, vacios: vals.length - llenos.length, unicos: new Set(llenos.map((v) => v.trim())).size, espacios, texto_numero: textoNumero, fechas_mixtas: fecha ? fecha - mayor : 0, atipicos, variantes });
  }
  return { hoja: lectura.hoja, filas: filas.length, duplicados, columnas, recortado: filas.length >= LIMITE_FILAS };
}
// Puntaje simple de calidad (0 a 100) para mostrar de un vistazo
export function puntaje(r) {
  const celdas = Math.max(1, r.filas * r.columnas.length);
  const problemas = r.duplicados * r.columnas.length + r.columnas.reduce((s, c) => s + c.vacios + c.espacios + c.texto_numero + c.fechas_mixtas + c.atipicos + c.variantes, 0);
  return Math.max(0, Math.round(100 - (problemas / celdas) * 100));
}

// ---------- Versión limpia (gratis): sin espacios de más y sin filas repetidas, en CSV para Excel ----------
export function versionLimpia(lectura) {
  const [enc = [], ...filas] = lectura.filas;
  const limpiar = (v) => String(v ?? '').replace(/\s+/g, ' ').trim();
  const vistos = new Set(), salida = [enc.map(limpiar)];
  for (const f of filas) { const g = f.map(limpiar), k = g.map(clave).join('\u0001'); if (!vistos.has(k)) { vistos.add(k); salida.push(g); } }
  const csv = salida.map((f) => f.map((v) => /[";\n]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v).join(';')).join('\r\n');
  return { blob: new Blob(['﻿' + csv], { type: 'text/csv;charset=utf-8' }), quitadas: filas.length - (salida.length - 1) };
}
