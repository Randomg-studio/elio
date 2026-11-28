// ELIO · Armar el PowerPoint (.pptx) en el navegador a partir del esquema que aprobó la persona (Modo agente, 28-nov-2026).
// Usa pptxgenjs (licencia MIT), que se carga solo al usarla. El contenido no se envía a ningún servidor para esto.
const ESTILOS = {
  elio: { portada: '0B1830', acento: '00C6EB', titulo: '0B1830', texto: '1F2A3D', claro: 'FFFFFF', suave: '9FB3CF' },
  sobrio: { portada: '1F2937', acento: '6B7280', titulo: '111827', texto: '1F2937', claro: 'FFFFFF', suave: 'D1D5DB' },
  calido: { portada: '7C2D12', acento: 'F59E0B', titulo: '7C2D12', texto: '292524', claro: 'FFFFFF', suave: 'FED7AA' },
};

let cargando = null;
function cargarPptx() {
  if (window.PptxGenJS) return Promise.resolve(window.PptxGenJS);
  if (!cargando) cargando = new Promise((ok, mal) => {
    const s = document.createElement('script');
    s.src = 'https://cdn.jsdelivr.net/npm/pptxgenjs@3.12.0/dist/pptxgen.bundle.js';
    s.onload = () => window.PptxGenJS ? ok(window.PptxGenJS) : mal(new Error('pptx'));
    s.onerror = () => { cargando = null; mal(new Error('pptx')); };
    document.head.append(s);
  });
  return cargando;
}

export const nombreSeguro = (t) => (String(t || 'Presentación').replace(/[^\p{L}\p{N} _-]+/gu, '').replace(/\s+/g, ' ').trim().slice(0, 60) || 'Presentación');

// esquema: { titulo, subtitulo, diapositivas: [{ titulo, puntos: [], notas }] }
export async function crearPptx(esquema, estilo = 'elio', soloBlob = false) {
  const PptxGenJS = await cargarPptx();
  const C = ESTILOS[estilo] || ESTILOS.elio;
  const pres = new PptxGenJS();
  pres.layout = 'LAYOUT_WIDE';   // 13,33 × 7,5 pulgadas
  pres.title = esquema.titulo || 'Presentación';
  const fuente = 'Calibri';

  // Portada
  const p = pres.addSlide();
  p.background = { color: C.portada };
  p.addShape(pres.ShapeType.rect, { x: 0.8, y: 3.05, w: 1.2, h: 0.09, fill: { color: C.acento }, line: { color: C.acento } });
  p.addText(esquema.titulo || 'Presentación', { x: 0.8, y: 1.3, w: 11.7, h: 1.7, fontFace: fuente, fontSize: 40, bold: true, color: C.claro, valign: 'bottom', fit: 'shrink' });
  if (esquema.subtitulo) p.addText(esquema.subtitulo, { x: 0.8, y: 3.35, w: 11.7, h: 1.2, fontFace: fuente, fontSize: 20, color: C.suave, valign: 'top', fit: 'shrink' });

  // Contenido
  (esquema.diapositivas || []).forEach((d, i) => {
    const s = pres.addSlide();
    s.background = { color: 'FFFFFF' };
    s.addShape(pres.ShapeType.rect, { x: 0, y: 0, w: 13.33, h: 0.16, fill: { color: C.acento }, line: { color: C.acento } });
    s.addText(d.titulo || '', { x: 0.7, y: 0.45, w: 11.9, h: 1.0, fontFace: fuente, fontSize: 30, bold: true, color: C.titulo, valign: 'middle', fit: 'shrink' });
    const puntos = (d.puntos || []).filter(Boolean);
    if (puntos.length) s.addText(puntos.map((t) => ({ text: t, options: { bullet: { indent: 22 }, breakLine: true } })),
      { x: 0.9, y: 1.7, w: 11.5, h: 5.0, fontFace: fuente, fontSize: puntos.length > 4 ? 20 : 22, color: C.texto, valign: 'top', paraSpaceAfter: 10, fit: 'shrink' });
    s.addText(String(i + 2), { x: 12.3, y: 6.95, w: 0.8, h: 0.4, fontFace: fuente, fontSize: 11, color: '9CA3AF', align: 'right' });
    if (d.notas) s.addNotes(d.notas);
  });

  if (soloBlob) return pres.write({ outputType: 'blob' });
  await pres.writeFile({ fileName: nombreSeguro(esquema.titulo) + '.pptx' });
  return true;
}
