// ELIO · Descargar una respuesta o un chat completo en PDF o Word (28-nov-2026).
// Todo se arma en el navegador de la persona: el contenido no viaja a ningún servidor.
// PDF: se usa «Imprimir › Guardar como PDF» del propio navegador (texto real, se puede copiar y buscar).
// Word: se arma un .docx real con la librería «docx», que se carga solo al usarla.

const ESTILO = `
  @page { margin: 18mm 16mm; }
  * { box-sizing: border-box; }
  body { font-family: Manrope, "Segoe UI", system-ui, -apple-system, sans-serif; color: #18283F; background: #fff; line-height: 1.55; font-size: 11.5pt; margin: 0; }
  header { display: flex; align-items: center; gap: 10px; border-bottom: 2px solid #0756D8; padding-bottom: 8px; margin-bottom: 14px; }
  header img { width: 34px; height: 34px; border-radius: 8px; }
  header b { font-size: 13pt; } header span { color: #5b6b82; font-size: 9.5pt; }
  h1.titulo { font-size: 17pt; margin: 0 0 2px; } .fecha { color: #5b6b82; font-size: 9.5pt; margin: 0 0 14px; }
  .msg { margin: 0 0 12px; padding: 10px 12px; border: 1px solid #dbe5f1; border-radius: 10px; break-inside: avoid-page; }
  .msg.yo { background: #eef5fe; } .quien { font-size: 9pt; font-weight: 700; color: #5b6b82; text-transform: uppercase; letter-spacing: .04em; margin-bottom: 4px; }
  .msg > :last-child { margin-bottom: 0; } p { margin: 0 0 8px; }
  h1, h2, h3, h4 { margin: 10px 0 6px; line-height: 1.25; } h2 { font-size: 14pt; } h3 { font-size: 12.5pt; }
  pre { background: #f3f6fa; border: 1px solid #dbe5f1; padding: 8px 10px; border-radius: 8px; white-space: pre-wrap; overflow-wrap: anywhere; font-size: 9.5pt; }
  code { font-family: ui-monospace, Menlo, Consolas, monospace; font-size: .92em; }
  table { border-collapse: collapse; width: 100%; margin: 6px 0 10px; font-size: 10pt; } th, td { border: 1px solid #c9d6e6; padding: 5px 7px; text-align: left; vertical-align: top; } th { background: #eef3f9; }
  blockquote { margin: 6px 0; padding: 4px 12px; border-left: 3px solid #0756D8; color: #3b4b63; }
  a { color: #0756D8; } img { max-width: 100%; }
  footer { margin-top: 18px; padding-top: 8px; border-top: 1px solid #dbe5f1; color: #5b6b82; font-size: 8.5pt; }
`;

const fechaHoy = () => new Date().toLocaleString('es-PE', { dateStyle: 'long', timeStyle: 'short' });
export const nombreArchivo = (t) => (String(t || 'Elio').replace(/[^\p{L}\p{N} _-]+/gu, '').replace(/\s+/g, ' ').trim().slice(0, 60) || 'Elio');

// ---------- PDF (imprimir › guardar como PDF) ----------
// mensajes: [{ rol: 'user'|'assistant', html }] ya convertidos y saneados por la app.
export function exportarPDF({ titulo, mensajes, escapar }) {
  const cuerpo = mensajes.map((m) => `<section class="msg ${m.rol === 'user' ? 'yo' : ''}"><div class="quien">${m.rol === 'user' ? 'Tú' : 'Elio'}</div>${m.html}</section>`).join('');
  const doc = `<!doctype html><html lang="es"><head><meta charset="utf-8"><title>${escapar(titulo)}</title><style>${ESTILO}</style></head><body>
    <header><img src="${new URL('img/Elio_Icono-192.png', location.href).href}" alt=""><div><b>Elio</b><br><span>La IA de FlexGo Group</span></div></header>
    <h1 class="titulo">${escapar(titulo)}</h1><p class="fecha">Descargado el ${escapar(fechaHoy())}</p>
    ${cuerpo}
    <footer>Hecho con Elio · elio.flexgogroup.com · Elio puede equivocarse: revisa la información importante.</footer>
  </body></html>`;
  const marco = document.createElement('iframe');
  marco.setAttribute('aria-hidden', 'true'); marco.tabIndex = -1;
  Object.assign(marco.style, { position: 'fixed', right: '0', bottom: '0', width: '0', height: '0', border: '0', opacity: '0' });
  document.body.append(marco);
  const w = marco.contentWindow;
  w.document.open(); w.document.write(doc); w.document.close();
  const imprimir = () => {
    try { w.focus(); w.print(); } finally { setTimeout(() => marco.remove(), 60000); }
  };
  // Espera a que cargue el logo (máximo 1,5 s) para que salga en el PDF
  const logo = w.document.querySelector('header img');
  if (logo && !logo.complete) { let hecho = false; const ir = () => { if (!hecho) { hecho = true; imprimir(); } }; logo.onload = ir; logo.onerror = ir; setTimeout(ir, 1500); }
  else setTimeout(imprimir, 50);
}

// ---------- Word (.docx real) ----------
let D = null;
async function cargarDocx() {
  if (!D) D = await import('https://cdn.jsdelivr.net/npm/docx@9.0.2/+esm');
  return D;
}

// Texto en línea de marked (negrita, cursiva, código, enlaces) → TextRun / ExternalHyperlink
function enLinea(tokens, est = {}) {
  const { TextRun, ExternalHyperlink } = D;
  const out = [];
  for (const t of tokens || []) {
    if (t.type === 'strong') out.push(...enLinea(t.tokens, { ...est, bold: true }));
    else if (t.type === 'em') out.push(...enLinea(t.tokens, { ...est, italics: true }));
    else if (t.type === 'del') out.push(...enLinea(t.tokens, { ...est, strike: true }));
    else if (t.type === 'codespan') out.push(new TextRun({ text: decodificar(t.text), font: 'Consolas', ...est }));
    else if (t.type === 'br') out.push(new TextRun({ text: '', break: 1 }));
    else if (t.type === 'link' && /^https?:\/\//i.test(t.href)) out.push(new ExternalHyperlink({ link: t.href, children: [new TextRun({ text: textoPlano(t.tokens) || t.href, style: 'Hyperlink', ...est })] }));
    else if (t.tokens?.length) out.push(...enLinea(t.tokens, est));
    else out.push(new TextRun({ text: decodificar(t.text ?? t.raw ?? ''), ...est }));
  }
  return out;
}
const textoPlano = (tokens) => (tokens || []).map((t) => t.tokens ? textoPlano(t.tokens) : decodificar(t.text ?? '')).join('');
function decodificar(s) { const e = document.createElement('textarea'); e.innerHTML = String(s); return e.value; }

// Bloques de marked → párrafos, listas, tablas y código de Word
function bloques(tokens, nivelLista = 0) {
  const { Paragraph, TextRun, HeadingLevel, Table, TableRow, TableCell, WidthType, ShadingType, BorderStyle } = D;
  const H = [HeadingLevel.HEADING_1, HeadingLevel.HEADING_2, HeadingLevel.HEADING_3, HeadingLevel.HEADING_4];
  const out = [];
  for (const t of tokens || []) {
    if (t.type === 'heading') out.push(new Paragraph({ heading: H[Math.min(t.depth, 4) - 1], children: enLinea(t.tokens) }));
    else if (t.type === 'paragraph' || t.type === 'text') out.push(new Paragraph({ children: enLinea(t.tokens || [{ type: 'text', text: t.text }]), spacing: { after: 120 } }));
    else if (t.type === 'list') {
      t.items.forEach((it, i) => {
        const [primero, ...resto] = it.tokens || [];
        const marca = t.ordered ? `${(Number(t.start) || 1) + i}. ` : (it.task ? (it.checked ? '☑ ' : '☐ ') : '');
        const hijos = primero && (primero.type === 'text' || primero.type === 'paragraph') ? enLinea(primero.tokens || [{ type: 'text', text: primero.text }]) : [];
        out.push(new Paragraph({ ...(t.ordered || it.task ? { indent: { left: 360 * (nivelLista + 1), hanging: 260 } } : { bullet: { level: Math.min(nivelLista, 8) } }), children: [...(marca ? [new TextRun({ text: marca })] : []), ...hijos] }));
        const sub = primero && (primero.type === 'text' || primero.type === 'paragraph') ? resto : it.tokens;
        out.push(...bloques(sub, nivelLista + 1));
      });
    } else if (t.type === 'code') {
      t.text.split('\n').forEach((linea, i, todas) => out.push(new Paragraph({
        children: [new TextRun({ text: linea || ' ', font: 'Consolas', size: 19 })],
        shading: { type: ShadingType.CLEAR, color: 'auto', fill: 'F3F6FA' },
        spacing: { after: i === todas.length - 1 ? 160 : 0 },
      })));
    } else if (t.type === 'table') {
      const borde = { style: BorderStyle.SINGLE, size: 4, color: 'C9D6E6' };
      const celda = (c, cabecera) => new TableCell({
        children: [new Paragraph({ children: enLinea(c.tokens, cabecera ? { bold: true } : {}) })],
        ...(cabecera ? { shading: { type: ShadingType.CLEAR, color: 'auto', fill: 'EEF3F9' } } : {}),
        borders: { top: borde, bottom: borde, left: borde, right: borde },
        margins: { top: 60, bottom: 60, left: 100, right: 100 },
      });
      out.push(new Table({
        width: { size: 100, type: WidthType.PERCENTAGE },
        rows: [new TableRow({ tableHeader: true, children: t.header.map((c) => celda(c, true)) }), ...t.rows.map((f) => new TableRow({ children: f.map((c) => celda(c, false)) }))],
      }));
      out.push(new Paragraph({ children: [] }));
    } else if (t.type === 'blockquote') {
      for (const p of bloques(t.tokens, nivelLista)) out.push(p);
    } else if (t.type === 'hr') out.push(new Paragraph({ border: { bottom: { style: BorderStyle.SINGLE, size: 6, color: 'DBE5F1', space: 1 } }, children: [] }));
    else if (t.type === 'html') out.push(new Paragraph({ children: [new TextRun({ text: decodificar(t.text.replace(/<[^>]+>/g, '')) })] }));
  }
  return out;
}

// mensajes: [{ rol, texto }] en Markdown; lexer: marked.lexer
export async function exportarWord({ titulo, mensajes, lexer }) {
  await cargarDocx();
  const { Document, Packer, Paragraph, TextRun, HeadingLevel, AlignmentType } = D;
  const hijos = [
    new Paragraph({ children: [new TextRun({ text: 'Elio · la IA de FlexGo Group', color: '0756D8', bold: true, size: 20 })] }),
    new Paragraph({ heading: HeadingLevel.TITLE, children: [new TextRun({ text: titulo })] }),
    new Paragraph({ children: [new TextRun({ text: 'Descargado el ' + fechaHoy(), color: '5B6B82', size: 18 })], spacing: { after: 240 } }),
  ];
  const varios = mensajes.length > 1;
  for (const m of mensajes) {
    if (varios) hijos.push(new Paragraph({ spacing: { before: 240, after: 80 }, children: [new TextRun({ text: m.rol === 'user' ? 'TÚ' : 'ELIO', bold: true, color: m.rol === 'user' ? '5B6B82' : '0756D8', size: 18 })] }));
    hijos.push(...bloques(lexer(m.texto || '')));
  }
  hijos.push(new Paragraph({ alignment: AlignmentType.LEFT, spacing: { before: 360 }, children: [new TextRun({ text: 'Hecho con Elio · elio.flexgogroup.com · Elio puede equivocarse: revisa la información importante.', color: '5B6B82', size: 16 })] }));
  const doc = new Document({
    creator: 'Elio · FlexGo Group', title: titulo,
    styles: { default: { document: { run: { font: 'Calibri', size: 22 } } } },
    sections: [{ children: hijos }],
  });
  const blob = await Packer.toBlob(doc);
  const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = nombreArchivo(titulo) + '.docx';
  document.body.append(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 4000);
}
