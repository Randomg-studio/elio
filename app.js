// ELIO by FlexGo Group · app web (chat, cuentas, planes y pago por Yape)
import { createClient } from 'https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2.45.4/+esm';
import { marked } from 'https://cdn.jsdelivr.net/npm/marked@12.0.2/+esm';
import DOMPurify from 'https://cdn.jsdelivr.net/npm/dompurify@3.1.6/+esm';

const $ = (s) => document.querySelector(s);
const $$ = (s) => [...document.querySelectorAll(s)];
const CFG = window.ELIO_CONFIG || {};
try { const p = new URLSearchParams(location.search).get('pedir'); if (p) localStorage.setItem('elio-pedir', p.slice(0, 80)); } catch {}
const MEJORA_VERSION = '2026-11-27';   // versión del aviso «guardamos tus conversaciones para mejorar Elio» (plan Libre)
const IMAGENES_ON = !!CFG.IMAGENES;
const DEMO = !CFG.SUPABASE_URL && location.hostname === 'localhost' && location.search.includes('demo');
const VOLVER = location.hostname === 'localhost' ? location.origin + '/' : CFG.SITIO;
const PRECIOS = { impulso: 56.99, pro: 99.99, ultra: 159.99 };   // con IGV incluido
// Nombres que ve la persona (los ids libre/impulso/pro/ultra y chispa/pulso/orbita/cumbre NO cambian). Para renombrar, se cambia solo aquí.
const NOMBRE_PLAN = { libre: 'Libre', impulso: 'Plus', pro: 'Pro', ultra: 'Ultra' };
const MOTORES = { auto: ['✨ Automático', 1], chispa: ['⚡ Básico 1.1', 1], pulso: ['💡 Intermedio 2.1', 2], orbita: ['🪐 Pro 3.1', 10], cumbre: ['🏔️ Ultra Pro 4.1', 25] };
const NOMBRE_NIVEL = { chispa: 'Básico 1.1', pulso: 'Intermedio 2.1', orbita: 'Pro 3.1', cumbre: 'Ultra Pro 4.1' };
const MOTORES_PLAN = { invitado: ['chispa'], libre: ['chispa'], impulso: ['chispa', 'pulso', 'orbita'], pro: ['chispa', 'pulso', 'orbita', 'cumbre'], ultra: ['chispa', 'pulso', 'orbita', 'cumbre'] };
// Motores que puede usar ahora (Libre: Órbita mientras le quede probadita)
const permitidosAhora = () => {
  if (E.invitado) return MOTORES_PLAN.invitado;
  const base = E.cred?.motores || MOTORES_PLAN[E.estado?.plan] || ['chispa'];
  return (E.cred?.probadita_restante > 0) ? [...new Set([...base, 'orbita'])] : base;
};

marked.setOptions({ breaks: true, gfm: true });
// Enlaces de las respuestas: siempre se pueden pulsar, se abren en otra pestaña y solo aceptan http, https o mailto
DOMPurify.addHook('afterSanitizeAttributes', (n) => {
  if (n.tagName !== 'A') return;
  const h = (n.getAttribute('href') || '').trim();
  if (!/^(https?:\/\/|mailto:)/i.test(h)) { n.removeAttribute('href'); return; }
  n.setAttribute('target', '_blank'); n.setAttribute('rel', 'noopener noreferrer nofollow');
});
const md = (t) => DOMPurify.sanitize(marked.parse(t || ''), { ADD_ATTR: ['target'] });
const esc = (t) => String(t ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const leerLS = (k) => { try { return localStorage.getItem(k); } catch (e) { return null; } };
const ponerLS = (k, v) => { try { localStorage.setItem(k, v); } catch (e) {} };
function toast(t) { const el = $('#toast'); el.textContent = t; el.classList.add('ver'); clearTimeout(toast.t); toast.t = setTimeout(() => el.classList.remove('ver'), 3200); }

const almacen = (() => {
  const donde = () => { try { return localStorage.getItem('elio_recordar') === '0' ? sessionStorage : localStorage; } catch (e) { return null; } };
  return {
    getItem: (k) => { try { return donde()?.getItem(k) ?? null; } catch (e) { return null; } },
    setItem: (k, v) => { try { donde()?.setItem(k, v); } catch (e) {} },
    removeItem: (k) => { try { localStorage.removeItem(k); sessionStorage.removeItem(k); } catch (e) {} },
  };
})();
const sb = CFG.SUPABASE_URL ? createClient(CFG.SUPABASE_URL, CFG.SUPABASE_KEY, { auth: { storage: almacen } }) : null;
const E = { invitado: false, historialInv: [], restantes: 4, sesion: null, estado: null, chats: [], conv: null, motor: 'auto', cred: null, adjunto: null, enviando: false };

// ---------- Acceso ----------
let modo = 'entrar';
function modoAcceso(m) {
  modo = m;
  $('#acceso').classList.toggle('registro', m === 'registro');
  $('#acceso').classList.toggle('olvido', m === 'olvido');
  $('#acceso-titulo').textContent = { entrar: 'Bienvenido a Elio', registro: 'Crea tu cuenta gratis', olvido: 'Recupera tu contraseña' }[m];
  $('#acceso-sub').textContent = { entrar: 'Inicia sesión para continuar', registro: '10 créditos cada 5 horas, 3 mensajes con Pro 3.1 a la semana y tu historial', olvido: 'Te enviaremos un enlace a tu correo' }[m];
  $('#acceso-btn span').textContent = { entrar: 'Iniciar sesión', registro: 'Crear mi cuenta', olvido: 'Enviarme el enlace' }[m];
  $('#cambiar-modo').innerHTML = m === 'entrar'
    ? '<span>¿Aún no tienes una cuenta?</span> <button class="enlace" type="button" data-ir-modo="registro">Crear cuenta</button>'
    : '<span>¿Ya tienes una cuenta?</span> <button class="enlace" type="button" data-ir-modo="entrar">Iniciar sesión</button>';
  $('.separador').classList.toggle('oculto', m === 'olvido'); $('#s-google').classList.toggle('oculto', m === 'olvido');
  $('#acceso-aviso').textContent = ''; $('#acceso-aviso').classList.remove('ok');
  $('#f-acceso [name=clave]').autocomplete = m === 'registro' ? 'new-password' : 'current-password';
}
$('#cambiar-modo').addEventListener('click', (e) => { const b = e.target.closest('[data-ir-modo]'); if (b) modoAcceso(b.dataset.irModo); });
$('#olvide').addEventListener('click', () => modoAcceso('olvido'));
$('#s-google').addEventListener('click', () => toast('Iniciar con Google llega muy pronto. Por ahora usa tu correo.'));

$('#f-acceso').addEventListener('submit', async (e) => {
  e.preventDefault();
  const f = e.target, aviso = $('#acceso-aviso'), btn = $('#acceso-btn');
  const correo = f.correo.value.trim(), clave = f.clave.value, nombre = f.nombre.value.trim();
  aviso.classList.remove('ok');
  if (!sb) { aviso.textContent = 'Elio se está conectando. Vuelve en un rato.'; return; }
  if (!/^\S+@\S+\.\S+$/.test(correo)) { aviso.textContent = 'Escribe un correo válido.'; return; }
  if (modo !== 'olvido' && clave.length < 8) { aviso.textContent = 'La contraseña debe tener al menos 8 caracteres.'; return; }
  if (modo === 'registro' && nombre.length < 2) { aviso.textContent = 'Escribe tu nombre.'; return; }
  if (modo === 'registro' && !f.terminos.checked) { aviso.textContent = 'Para crear tu cuenta, acepta los Términos y la Política de privacidad.'; return; }
  if (modo === 'registro' && !f.mejora.checked) { aviso.textContent = 'Para usar el plan gratis, acepta el aviso sobre cómo usamos las conversaciones para mejorar Elio.'; return; }
  btn.disabled = true;
  try {
    if (modo === 'entrar') {
      try { localStorage.setItem('elio_recordar', f.recordar.checked ? '1' : '0'); } catch (e) {}
      const { error } = await sb.auth.signInWithPassword({ email: correo, password: clave });
      if (error) throw new Error(/confirm/i.test(error.message) ? 'Primero confirma tu correo: revisa tu bandeja (y la carpeta de spam).' : 'Correo o contraseña incorrectos.');
    } else if (modo === 'registro') {
      const { data, error } = await sb.auth.signUp({ email: correo, password: clave, options: { data: { nombre, acepto: true, mejora: MEJORA_VERSION, aprende: f.aprende.checked, ofertas: f.ofertas.checked }, emailRedirectTo: VOLVER } });
      if (error) throw new Error(/registered|exists/i.test(error.message) ? 'Ese correo ya tiene cuenta. Inicia sesión.' : 'No se pudo crear la cuenta: ' + error.message);
      { const c = normalizarCanje(f.canje?.value); if (c) { try { sessionStorage.setItem('elio_canje', c); } catch (e) {} } }
      if (!data.session) { modoAcceso('entrar'); aviso.classList.add('ok'); aviso.textContent = '¡Cuenta creada! Confirma tu correo (revisa también spam) y luego inicia sesión.'; }
    } else {
      const { error } = await sb.auth.resetPasswordForEmail(correo, { redirectTo: VOLVER });
      if (error) throw new Error('No se pudo enviar el enlace. Inténtalo en un minuto.');
      aviso.classList.add('ok'); aviso.textContent = 'Si ese correo tiene cuenta, te llegó un enlace para crear una nueva contraseña.';
    }
  } catch (err) { aviso.textContent = err.message; }
  finally { btn.disabled = false; }
});

$('#f-nueva').addEventListener('submit', async (e) => {
  e.preventDefault();
  const clave = e.target.clave.value;
  if (clave.length < 8) { $('#nueva-aviso').textContent = 'Mínimo 8 caracteres.'; return; }
  const { error } = await sb.auth.updateUser({ password: clave });
  if (error) { $('#nueva-aviso').textContent = 'No se pudo guardar. Pide un enlace nuevo.'; return; }
  $('#nueva-clave').classList.add('oculto'); toast('Contraseña actualizada ✔');
});


// ---------- Contraseñas: ver/ocultar y medidor de fuerza ----------
// Un solo manejador para todos los ojitos (también los que aparezcan después); no quita el foco del campo (Safari y móvil)
document.addEventListener('pointerdown', (e) => { if (e.target.closest?.('.ojo')) e.preventDefault(); });
document.addEventListener('click', (e) => {
  const b = e.target.closest?.('.ojo'); if (!b) return;
  e.preventDefault();
  const inp = b.closest('label')?.querySelector('input[type="password"], input[data-clave]') || b.previousElementSibling;
  if (!inp) return;
  inp.dataset.clave = '1';
  const ver = inp.getAttribute('type') === 'password';
  inp.setAttribute('type', ver ? 'text' : 'password');
  b.innerHTML = `<svg><use href="#i-${ver ? 'ojo' : 'ojo-no'}"/></svg>`;
  b.setAttribute('aria-label', ver ? 'Ocultar contraseña' : 'Mostrar contraseña');
  b.setAttribute('aria-pressed', ver ? 'true' : 'false');
});
function fuerzaClave(c) {
  let p = 0;
  if (c.length >= 8) p++; if (c.length >= 12) p++;
  if (/[a-z]/.test(c) && /[A-Z]/.test(c)) p++;
  if (/\d/.test(c)) p++;
  if (/[^A-Za-z0-9]/.test(c)) p++;
  if (c.length < 8) p = Math.min(p, 1);
  return Math.min(4, p);
}
const NIVELES = [['Muy débil', '#d63a52'], ['Débil', '#f0803c'], ['Media', '#e8b923'], ['Fuerte', '#5cc46a'], ['Muy fuerte', '#14915b']];
document.querySelectorAll('.fuerza').forEach((f) => {
  const inp = f.previousElementSibling.querySelector('input[type=password],input[name=clave]');
  const pintar = () => {
    const v = inp.value, n = fuerzaClave(v), [t, col] = NIVELES[n];
    f.querySelector('i').style.width = v ? ((n + 1) / 5) * 100 + '%' : '0';
    f.querySelector('i').style.background = col;
    f.querySelector('small').textContent = v ? `Seguridad: ${t}${n < 3 ? ' · usa 12+ caracteres, mayúsculas, números y símbolos' : ''}` : '';
    f.querySelector('small').style.color = col;
  };
  inp.addEventListener('input', pintar);
});

// ---------- Arranque ----------
async function iniciar() {
  if (DEMO) { E.estado = { nombre: 'Demo', plan: 'impulso', plan_vence: '2026-12-25', es_admin: true, hoy: { rapido: 12, razonamiento: 0, experto: 0 }, mes: { rapido: 40, razonamiento: 25, experto: 0 } }; return entrarApp(); }
  if (!sb) { $('#acceso').classList.remove('oculto'); modoAcceso('entrar'); return; }
  try { const g = localStorage.getItem('elio_restantes_' + new Date().toDateString()); if (g !== null) E.restantes = Number(g); } catch (e) {}
  sb.auth.onAuthStateChange((ev, sesion) => {
    if (ev === 'PASSWORD_RECOVERY') $('#nueva-clave').classList.remove('oculto');
    if (ev === 'SIGNED_OUT') { E.sesion = null; modoInvitado(); }
    if (ev === 'SIGNED_IN' && sesion && !E.sesion) { E.sesion = sesion; entrarApp(); }
    if (ev === 'TOKEN_REFRESHED' && sesion) E.sesion = sesion;
  });
  const { data } = await sb.auth.getSession();
  if (data.session) { E.sesion = data.session; entrarApp(); }
  else modoInvitado();
}
function modoInvitado() {
  E.invitado = true; E.historialInv = []; document.body.classList.add('es-invitado');
  E.estado = { plan: 'invitado', nombre: '', hoy: { rapido: 0, razonamiento: 0, experto: 0 }, mes: { rapido: 0, razonamiento: 0, experto: 0 } };
  $('#acceso').classList.add('oculto'); $('#app').classList.remove('oculto');
  $('#saludo').textContent = 'Tu asistente de inteligencia artificial para crear, analizar y potenciar tus ideas.';
  $$('.niveles button').forEach((b) => b.classList.toggle('bloq', b.dataset.motor !== 'chispa' && b.dataset.motor !== 'auto'));
  ajustarMotor();
  E.chats = []; pintarChats(); nuevoChat(); pintarRestantes();
  let d = null; try { d = localStorage.getItem('elio-despues'); } catch {}
  if (d === 'resena') pedirCuenta('Crea tu cuenta gratis con tu correo o inicia sesión, y te llevamos directo a dejar tu reseña.');
}
function pintarRestantes() {
  const corto = matchMedia('(max-width:860px)').matches;
  $('#texto').placeholder = E.restantes > 0 ? (corto ? `Pregúntale a Elio (${E.restantes} sin cuenta)` : `¿En qué puedo ayudarte hoy? (te quedan ${E.restantes} preguntas sin cuenta)`) : 'Crea tu cuenta gratis para seguir';
}
function pedirCuenta(msg) {
  $('#acceso').classList.remove('oculto'); modoAcceso('registro');
  if (msg) { $('#acceso-aviso').classList.add('ok'); $('#acceso-aviso').textContent = msg; }
}
$('#b-entrar').addEventListener('click', () => { $('#acceso').classList.remove('oculto'); modoAcceso('entrar'); });
$('#b-registro').addEventListener('click', () => pedirCuenta());
$('#lat-registro').addEventListener('click', () => pedirCuenta());
$('#cerrar-acceso').addEventListener('click', () => $('#acceso').classList.add('oculto'));

async function entrarApp() {
  E.invitado = false; document.body.classList.remove('es-invitado');
  $('#acceso').classList.add('oculto'); $('#app').classList.remove('oculto');
  await registrarDispositivo();
  await aceptarInvitacionPendiente();
  await revisarPlanLogrin();
  await cargarEstado();
  abrirCanjePendiente();
  if (sb && E.estado && !E.estado.acepto && E.sesion?.user?.user_metadata?.acepto) await sb.rpc('elio_aceptar_terminos');
  await revisarMejora();
  await revisarPago();
  await cargarChats();
  nuevoChat();
  ponerPreguntaPedir();
  $('#texto').focus();
  seguirDespues();
}
// «Pregúntale a Elio cuánto pedir» (aviso de stock de Kivo/Logrin): ?pedir=<producto> deja la pregunta lista; la persona toca Enviar.
function ponerPreguntaPedir() {
  let p = new URLSearchParams(location.search).get('pedir');
  try { if (p) localStorage.setItem('elio-pedir', p); else p = localStorage.getItem('elio-pedir'); localStorage.removeItem('elio-pedir'); } catch {}
  if (!p) return;
  const producto = String(p).replace(/[<>\u0000-\u001f]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 80);
  if (location.search.includes('pedir=')) history.replaceState(null, '', location.pathname);
  if (!producto) return;
  $('#texto').value = /por reponer/i.test(producto)
    ? '¿Qué productos debo reponer y cuánto pedir de cada uno? Revisa mi stock y mis ventas en Logrin. Dime también qué se mueve poco.'
    : `¿Cuánto debo pedir de «${producto}» y cada cuánto? Revisa mis ventas y mi stock en Logrin. Dime también qué productos se mueven poco.`;
  $('#texto').dispatchEvent(new Event('input', { bubbles: true }));
}
// «Elio para Logrin»: una vez cada 6 h pregunta si el negocio sigue con su plan (el servidor decide si llama a Logrin)
async function revisarPlanLogrin() {
  let ultima = 0; try { ultima = Number(localStorage.getItem('elio-logrin-revisado') || 0); } catch {}
  if (Date.now() - ultima < 6 * 3600_000) return;
  try { await llamarLogrin({ accion: 'estado' }); localStorage.setItem('elio-logrin-revisado', String(Date.now())); } catch {}
}
// Aviso de pago (SQL 25): por vencer (3 días antes), vencido (3 días de gracia) o pausado. Una vez por sesión y se puede cerrar.
const fechaPe = (d) => d ? new Date(d + 'T12:00:00').toLocaleDateString('es-PE', { day: 'numeric', month: 'long' }) : '';
let pagoAviso = null;
async function revisarPago(forzar) {
  if (!sb || DEMO) return;
  const { data: p } = await sb.rpc('elio_mi_pago'); if (!p) return;
  pagoAviso = p;
  if (!['por_vencer', 'vencido', 'pausado'].includes(p.estado) || p.pago_pendiente) return;
  const clave = `elio-aviso-pago-${p.estado}-${p.vence}`;
  try { if (!forzar && sessionStorage.getItem(clave)) return; sessionStorage.setItem(clave, '1'); } catch {}
  const plan = NOMBRE_PLAN[p.plan] || p.plan, monto = `S/ ${Number(p.monto).toFixed(2)} al mes (IGV incluido)`;
  $('#aviso-pago-t').textContent = p.estado === 'por_vencer' ? `Tu plan ${plan} vence pronto` : p.estado === 'vencido' ? `Tu plan ${plan} venció` : `Tu plan ${plan} está en pausa`;
  $('#aviso-pago-txt').textContent = p.estado === 'por_vencer'
    ? `Vence el ${fechaPe(p.vence)}. Renuévalo para seguir con tus créditos y motores sin cortes.`
    : p.estado === 'vencido'
    ? `Venció el ${fechaPe(p.vence)} y todavía no registramos tu pago. Lo mantenemos activo 3 días más, hasta el ${fechaPe(p.gracia_hasta)}.`
    : `Como no registramos tu pago, tu cuenta pasó a Libre. Tus conversaciones siguen guardadas. Reactívalo en un clic cuando quieras.`;
  $('#aviso-pago-monto').textContent = `Monto: ${monto}.`;
  $('#aviso-pago-renovar').textContent = p.estado === 'pausado' ? 'Reactívalo con Yape o Plin' : 'Renovar ahora con Yape o Plin';
  $('#aviso-pago').classList.remove('oculto');
}
$('#aviso-pago-renovar').addEventListener('click', () => {
  if (!pagoAviso) return;
  $('#aviso-pago').classList.add('oculto');
  planElegido = pagoAviso.plan;
  $('#pago-plan').textContent = NOMBRE_PLAN[planElegido]; $('#pago-monto').textContent = PRECIOS[planElegido].toFixed(2);
  $('#pago-aviso').textContent = ''; $('#pago').classList.remove('oculto');
});
// ?pagar (enlace de los correos de aviso): abre el aviso aunque ya se haya visto en esta sesión
try { if (new URLSearchParams(location.search).has('pagar')) { localStorage.setItem('elio-despues', 'pagar'); history.replaceState(null, '', location.pathname); } } catch {}
// Plan Libre: aceptar el aviso de uso de conversaciones. Al crear la cuenta ya se aceptó (casilla); las cuentas antiguas lo ven al entrar.
async function revisarMejora() {
  if (!sb || DEMO) return;
  const { data: m } = await sb.rpc('elio_mi_mejora'); if (!m) return;
  E.mejora = m;
  if (m.plan !== 'libre' || (m.acepto && m.version === MEJORA_VERSION)) return;
  if (E.sesion?.user?.user_metadata?.mejora === MEJORA_VERSION) { await sb.rpc('elio_aceptar_mejora', { version: MEJORA_VERSION }); E.mejora.acepto = true; E.mejora.version = MEJORA_VERSION; return; }
  $('#aviso-mejora').classList.remove('oculto');
}
$('#aviso-mejora-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  if (!$('#aviso-mejora-ok').checked) return toast('Marca la casilla para continuar con el plan gratis.');
  const { error } = await sb.rpc('elio_aceptar_mejora', { version: MEJORA_VERSION });
  if (error) return toast('No se pudo guardar. Inténtalo de nuevo.');
  if (E.mejora) { E.mejora.acepto = true; E.mejora.version = MEJORA_VERSION; }
  $('#aviso-mejora').classList.add('oculto'); toast('Listo ✔ Gracias por ayudarnos a mejorar Elio.');
});
$('#aviso-mejora-planes').addEventListener('click', () => { $('#aviso-mejora').classList.add('oculto'); abrirPlanes(); });
async function cargarEstado() {
  if (sb) { const { data } = await sb.rpc('elio_mi_estado'); E.estado = data; }
  const s = E.estado; if (!s) return;
  $('#plan-nombre').textContent = NOMBRE_PLAN[s.plan] || 'Libre';
  $('#plan-vence').textContent = s.plan !== 'libre' && s.plan_vence ? ' · hasta el ' + new Date(s.plan_vence + 'T12:00').toLocaleDateString('es-PE', { day: 'numeric', month: 'short' }) : '';
  pintarPruebaCanje();
  if ((s.plan === 'ultra' || s.plan === 'pro') && !E.pruebaCanjeRevisada) {   // una vez por carga: ¿este plan es una prueba de canje?
    E.pruebaCanjeRevisada = true;
    llamarCanje({ accion: 'estado', ligero: true }).then((j) => { if (j?.prueba) { E.pruebaCanje = j.prueba; pintarPruebaCanje(); } }).catch(() => {});
  }
  $('#lat-nombre').textContent = s.nombre || 'Tu cuenta';
  $('#iniciales').textContent = (s.nombre || '?').split(/\s+/).filter(Boolean).slice(0, 2).map((x) => x[0].toUpperCase()).join('') || '?';
  $('#ir-admin').hidden = !s.es_admin;
  if (sb && !DEMO) {
    const { data: cr } = await sb.rpc('elio_mis_creditos'); if (cr) E.cred = cr;
    const { data: uso } = await sb.rpc('elio_mi_uso'); if (uso?.imagenes) guardarImagenes(uso.imagenes);   // si falla (SQL 42 aún sin aplicar), solo faltan las barras de imágenes
  }
  if (DEMO) E.imagenes = { plan: s.plan, calidad: 'basica', creditos: 14, creditos_pro: s.plan === 'ultra' ? 22 : null, creditos_alta: s.plan === 'ultra' ? 85 : null, pro_disponible: true, dia: { usadas: 0, tope: 2, renueva: new Date(Date.now() + 8 * 36e5).toISOString() }, semana: { usadas: 1, tope: 5, renueva: new Date(Date.now() + 4 * 864e5).toISOString() }, alta: { usadas: 0, tope: 0, renueva: new Date(Date.now() + 4 * 864e5).toISOString() } };
  if (DEMO) E.cred = { plan: s.plan, motores: MOTORES_PLAN[s.plan], ventana_max: 60, ventana_usado: 18, ventana_renueva: new Date(Date.now() + 3 * 36e5).toISOString(), semana_max: 340, semana_usado: 120, semana_renueva: new Date(Date.now() + 4 * 864e5).toISOString(), encuesta: false };
  pintarCreditos();
  if (s.pago_pendiente) $('#cupos').insertAdjacentHTML('beforeend', '<div>⏳ Tu pago está en revisión.</div>');
  $('#ver-planes').textContent = s.plan === 'ultra' ? 'Ver planes' : '✦ Mejorar mi plan';
  const permitidos = permitidosAhora();
  $$('.niveles button').forEach((b) => b.classList.toggle('bloq', b.dataset.motor !== 'auto' && !permitidos.includes(b.dataset.motor)));
  ajustarMotor();
  const orb = $('[data-motor=orbita] small');
  if (orb) orb.textContent = E.cred?.plan === 'libre' ? `Análisis y documentos · probadita: te quedan ${E.cred.probadita_restante} de 3 esta semana` : 'Análisis, documentos e investigación · 10 créditos · ' + NOMBRE_PLAN.impulso + ', Pro y Ultra';
  $$('[data-activar-prueba]').forEach((b) => b.classList.toggle('oculto', !E.cred?.prueba_disponible));
  $('#ver-compartir').hidden = !(E.cred?.titular_ultra || E.cred?.compartido);
  $('#prueba-planes').classList.toggle('oculto', !E.cred?.prueba_disponible);
  $('#mejora-prueba-nota').classList.toggle('oculto', !E.cred?.prueba_disponible);
  const h = new Date().getHours();
  $('#saludo').textContent = `${h < 12 ? 'Buenos días' : h < 19 ? 'Buenas tardes' : 'Buenas noches'}${s.nombre ? ', ' + s.nombre.split(' ')[0] : ''}. Soy tu asistente de inteligencia artificial para crear, analizar y potenciar tus ideas.`;
}

// ---------- Conversaciones ----------
async function cargarChats() {
  if (!sb) { E.chats = DEMO ? [{ id: 'd1', titulo: 'Plan de marketing para mi bodega' }, { id: 'd2', titulo: 'Tarea de biología' }] : []; return pintarChats(); }
  const { data } = await sb.from('conversaciones').select('id,titulo,actualizado,fijado,proyecto').is('proyecto', null).order('fijado', { ascending: false }).order('actualizado', { ascending: false }).limit(60);
  E.chats = data || []; pintarChats();
}
let verTodos = false;
function pintarChats(filtrados) {
  const lista = filtrados || (verTodos ? E.chats : E.chats.slice(0, 8));
  $('#lista-chats').innerHTML = lista.length ? lista.map((c) => `<div class="chat-item ${c.id === E.conv ? 'on' : ''}" data-id="${c.id}"><button class="abrir" title="${esc(c.titulo)}">${c.fijado ? '<b class="pin" aria-label="Fijado">📌</b>' : '<svg><use href="#i-burbuja"/></svg>'}<span>${esc(c.titulo)}</span></button><button class="icono borrar" aria-label="Opciones del chat" title="Opciones del chat"><svg><use href="#i-puntos"/></svg></button></div>`).join('')
    : '<p class="vacio-chats">Aún no tienes conversaciones.</p>';
  $('#ver-mas').classList.toggle('oculto', !!filtrados || verTodos || E.chats.length <= 8);
  if (filtrados && !filtrados.length) $('#lista-chats').innerHTML = '<p class="vacio-chats">No encontré chats con esas palabras.</p>';
}
// Buscador de chats: por título y por lo escrito en tus mensajes (solo tus chats; los de proyectos cerrados no aparecen)
let buscarT = null;
$('#buscar-chats').addEventListener('input', () => {
  clearTimeout(buscarT);
  buscarT = setTimeout(async () => {
    const q = $('#buscar-chats').value.trim();
    if (q.length < 2) return pintarChats();
    const ql = q.toLowerCase();
    const porTitulo = E.chats.filter((c) => (c.titulo || '').toLowerCase().includes(ql));
    let porTexto = [];
    if (sb && !DEMO) {
      const patron = '%' + q.replace(/[%_\\]/g, (m) => '\\' + m) + '%';
      const { data: ms } = await sb.from('mensajes').select('conversacion').ilike('contenido', patron).order('id', { ascending: false }).limit(40);
      const ids = [...new Set((ms || []).map((m) => m.conversacion))].filter((id) => !porTitulo.some((c) => c.id === id));
      if (ids.length) { const { data: cs } = await sb.from('conversaciones').select('id,titulo,fijado,proyecto').in('id', ids.slice(0, 20)); porTexto = (cs || []).filter((c) => !c.proyecto); }
    }
    if ($('#buscar-chats').value.trim() === q) pintarChats([...porTitulo, ...porTexto].slice(0, 30));
  }, 300);
});
$('#ver-mas').addEventListener('click', () => { verTodos = true; pintarChats(); });
$('#lista-chats').addEventListener('click', async (e) => {
  const it = e.target.closest('.chat-item'); if (!it) return;
  if (e.target.closest('.borrar')) return abrirMenuChat(it.dataset.id, e.target.closest('.borrar'), null);
  abrirChat(it.dataset.id);
});
function nuevoChat(proyecto = null) {
  E.proyecto = proyecto || null; E.conv = null; $('#mensajes').innerHTML = ''; $('#vacio').classList.remove('oculto'); document.body.classList.add('vacio');
  $('#titulo-chat').textContent = E.proyecto ? `📁 ${E.proyectos?.find((p) => p.id === E.proyecto)?.nombre || 'Proyecto'} · Nuevo chat` : 'Nuevo chat'; pintarChats(); cerrarLateral();
}
async function abrirChat(id, info = null) {
  E.conv = id; pintarChats(); cerrarLateral();
  const c = info || E.chats.find((x) => x.id === id);
  E.proyecto = info?.proyecto || null;
  const pn = E.proyecto ? E.proyectos?.find((p) => p.id === E.proyecto)?.nombre : null;
  $('#titulo-chat').textContent = (pn ? `📁 ${pn} · ` : '') + (c?.titulo || 'Chat');
  $('#mensajes').innerHTML = ''; $('#vacio').classList.add('oculto'); document.body.classList.remove('vacio');
  if (!sb) return;
  const { data, error } = await sb.from('mensajes').select('id,rol,contenido,adjunto').eq('conversacion', id).order('id').limit(200);
  if (!error && !(data || []).length && E.proyecto) { toast('Este proyecto se cerró. Ábrelo de nuevo con su contraseña.'); return abrirProyectos(); }
  for (const m of data || []) m.rol === 'user' ? burbujaYo(m.contenido, m.adjunto) : burbujaElio().pintar(m.contenido, true, m.id);
  abajo();
}
$('#nuevo-chat').addEventListener('click', nuevoChat);

// ---------- Mensajes ----------
// Últimos mensajes visibles (sin el que se está enviando): sirven para entender «sí, crea el logo» o «Barbería El Patrón»
function contextoReciente(texto) {
  const ms = [...document.querySelectorAll('#mensajes .msg')]
    .map((d) => ({ rol: d.classList.contains('yo') ? 'user' : 'assistant', texto: String(d._texto ?? d.innerText ?? '').trim().slice(0, 400) }))
    .filter((m) => m.texto);
  const t = String(texto || '').trim().slice(0, 400);
  let i = ms.length - 1; while (i >= 0 && !(ms[i].rol === 'user' && ms[i].texto === t)) i--;
  return (i >= 0 ? ms.slice(0, i) : ms).slice(-6);
}
function abajo() { const c = $('#conversacion'); c.scrollTop = c.scrollHeight; }
// Íconos pequeños para las acciones bajo los mensajes (símbolos de index.html)
const ico = (id) => `<svg aria-hidden="true"><use href="#${id}"/></svg>`;
function btnIco(id, titulo, onclick) {
  const b = document.createElement('button'); b.type = 'button'; b.className = 'ia'; b.title = titulo; b.setAttribute('aria-label', titulo); b.innerHTML = ico(id);
  if (onclick) b.onclick = onclick; return b;
}
function btnCopiar(texto) {
  const b = btnIco('i-copiar', 'Copiar');
  b.onclick = () => navigator.clipboard.writeText(texto).then(() => { b.innerHTML = ico('i-check'); setTimeout(() => { b.innerHTML = ico('i-copiar'); }, 1500); }, () => toast('No se pudo copiar.'));
  return b;
}
function burbujaYo(texto, adjunto) {
  const d = document.createElement('div'); d.className = 'msg yo'; d._texto = texto;
  d.innerHTML = `<div class="cuerpo">${adjunto ? `<span class="adj">📎 ${esc(adjunto)}</span>` : ''}${esc(texto)}</div>`;
  const cuerpo = d.querySelector('.cuerpo'), acc = document.createElement('div'); acc.className = 'acciones acc-ia';
  acc.append(btnCopiar(texto));
  acc.append(btnIco('i-lapiz', 'Editar', () => {
    if (d.querySelector('.editar-msg')) return;
    const previo = cuerpo.innerHTML; acc.style.display = 'none';
    if (adjunto) toast('El mensaje editado se envía sin el archivo adjunto.');
    cuerpo.innerHTML = '<textarea class="editar-msg" rows="3" maxlength="8000" aria-label="Editar mensaje"></textarea><div class="editar-botones"><button type="button" class="boton" data-x>Cancelar</button><button type="button" class="boton principal" data-ok>Enviar</button></div>';
    const ta = cuerpo.querySelector('textarea'); ta.value = texto; ta.focus();
    const cerrar = () => { cuerpo.innerHTML = previo; acc.style.display = ''; };
    cuerpo.querySelector('[data-x]').onclick = cerrar;
    cuerpo.querySelector('[data-ok]').onclick = () => { const nuevo = ta.value.trim(); if (!nuevo) return; if (E.enviando) return toast('Espera a que Elio termine de responder.'); cerrar(); enviar(nuevo); };
  }));
  d.append(acc);
  $('#mensajes').append(d); return d;
}
function burbujaElio() {
  const d = document.createElement('div'); d.className = 'msg elio';
  d.innerHTML = '<img class="av" src="img/Elio_Avatar-160.webp" alt=""><div class="cuerpo"><span class="escribiendo"><i></i><i></i><i></i></span></div>';
  $('#mensajes').append(d);
  const cuerpo = d.querySelector('.cuerpo');
  return {
    pintar(t, final, mid, sinEnlaces) {
      cuerpo.innerHTML = md(t);
      cuerpo.querySelectorAll('a').forEach((a) => {
        a.target = '_blank'; a.rel = 'noopener noreferrer nofollow';
        // Mientras Elio escribe, los enlaces no se pueden tocar: se activan al terminar, después de la revisión de seguridad
        if (!final || sinEnlaces) { a.removeAttribute('href'); a.classList.add('enlace-espera'); a.title = 'El enlace se activa cuando Elio termina de escribir'; }
      });
      if (final) {
        const acc = document.createElement('div'); acc.className = 'acciones acc-ia';
        acc.append(btnCopiar(t));
        if (mid && !E.invitado && !DEMO) botonesValorar(mid, acc);
        acc.append(btnIco('i-rehacer', 'Rehacer', () => {
          let p = d.previousElementSibling; while (p && !p.classList.contains('yo')) p = p.previousElementSibling;
          if (!p?._texto) return toast('No encontré el mensaje para rehacer.');
          if (E.enviando) return toast('Espera a que Elio termine de responder.');
          enviar(p._texto);
        }));
        if ('speechSynthesis' in window) {
          const oir = btnIco('i-voz', 'Escuchar'); oir.onclick = () => leerEnVoz(t, oir); acc.append(oir);
        }
        acc.append(btnIco('i-bajar', 'Descargar', () => abrirDescargar({ titulo: ($('#titulo-chat')?.textContent || 'Respuesta de Elio').trim() || 'Respuesta de Elio', mensajes: [{ rol: 'assistant', texto: t }], que: 'esta respuesta' })));
        if (mid && E.cred?.plan === 'ultra') acc.append(btnIco('i-rama', 'Rama desde aquí', () => crearRama(mid)));
        cuerpo.append(acc);
      }
    },
    tarjeta(el) { cuerpo.innerHTML = ''; cuerpo.append(el); },
    nivel(m) { const n = document.createElement('p'); n.className = 'nota nivel-usado'; n.textContent = 'Respondió: ' + NOMBRE_NIVEL[m]; cuerpo.append(n); },   // modo Automático
    // Memoria automática: aviso visible de lo que Elio recordó, con «Olvidar» (SQL 29)
    recuerdo(nuevos, olvidados) {
      const n = document.createElement('div'); n.className = 'recuerdo-nota'; n.setAttribute('role', 'status');
      n.innerHTML = (nuevos || []).map((r) => `<span data-rec="${Number(r.id)}">📌 Recordé: «${esc(r.texto)}» <button type="button" class="enlace" data-olvidar="${Number(r.id)}">Olvidar</button></span>`).join('')
        + (olvidados ? `<span>🧹 Olvidé ${olvidados === 1 ? '1 dato' : olvidados + ' datos'} de tu memoria.</span>` : '')
        + ' <button type="button" class="enlace" data-ver-memoria>Ver mi memoria</button>';
      n.addEventListener('click', async (e) => {
        if (e.target.dataset.verMemoria !== undefined) return abrirPrivacidad();
        const id = Number(e.target.dataset.olvidar); if (!id) return;
        const { error } = await sb.from('recuerdos').delete().eq('id', id);
        if (error) return toast('No se pudo olvidar. Inténtalo de nuevo.');
        e.target.closest('[data-rec]').innerHTML = '🧹 Listo, lo olvidé.';
      });
      cuerpo.append(n);
    },
    error(msg, reintentar, cupo) {
      cuerpo.innerHTML = `<div class="error-msg">${esc(msg)}</div>`;
      if (cupo) { const b = document.createElement('button'); b.className = 'boton principal'; b.textContent = 'Ver planes'; b.onclick = abrirPlanes; cuerpo.querySelector('.error-msg').append(document.createElement('br'), b); }
      else if (reintentar) { const b = document.createElement('button'); b.className = 'boton'; b.textContent = 'Reintentar'; b.onclick = () => { d.remove(); reintentar(); }; cuerpo.querySelector('.error-msg').append(document.createElement('br'), b); }
    },
  };
}

// 👍 / 👎: guarda «buena» o «mala»; con 👎 aparece una línea opcional para decir qué faltó. Se guarda solo la valoración, el motivo, el motor y la fecha.
function botonesValorar(mid, acc) {
  const si = btnIco('i-pulgar-si', 'Me sirvió'), no = btnIco('i-pulgar-no', 'No me sirvió');
  let linea = null;
  const marcar = (v) => { si.classList.toggle('activo', v === 'buena'); no.classList.toggle('activo', v === 'mala'); si.setAttribute('aria-pressed', String(v === 'buena')); no.setAttribute('aria-pressed', String(v === 'mala')); };
  const guardar = async (v, motivo) => { const { error } = await sb.rpc('elio_valorar', { m: mid, valor: v, motivo: motivo ?? null }); if (error) { toast('No se pudo guardar. Inténtalo de nuevo.'); return false; } return true; };
  si.onclick = async () => { if (!(await guardar('buena'))) return; marcar('buena'); linea?.remove(); linea = null; toast('¡Gracias! 💙'); };
  no.onclick = async () => {
    if (!(await guardar('mala'))) return; marcar('mala'); linea?.remove();
    linea = document.createElement('div'); linea.className = 'motivo-valor';
    linea.innerHTML = '<small>¿Qué faltó? (opcional)</small><input maxlength="200" placeholder="Cuéntanos en pocas palabras, sin datos personales" aria-label="¿Qué faltó?"><button type="button" class="boton">Enviar</button>';
    linea.querySelector('button').onclick = async () => {
      const motivo = linea.querySelector('input').value.trim().slice(0, 200);
      if (motivo && !(await guardar('mala', motivo))) return;
      linea.remove(); linea = null; toast('¡Gracias! Nos ayuda a mejorar Elio 💙');
    };
    acc.after(linea);
  };
  acc.append(si, no);
}

// ===== Guardia de privacidad en el navegador (misma lógica que el servidor; manual EL-SEG-001). El dato tapado nunca sale de tu equipo. =====
const luhn = (d) => {
  let s = 0, par = false;
  for (let i = d.length - 1; i >= 0; i--) {
    let n = d.charCodeAt(i) - 48;
    if (par) {
      n *= 2;
      if (n > 9) n -= 9;
    }
    s += n;
    par = !par;
  }
  return s % 10 === 0;
};
function taparSecretosWeb(texto) {
  const h = /* @__PURE__ */ new Set();
  let t = String(texto ?? "");
  const tapar = (re, tipo, rep) => {
    t = t.replace(re, (...a) => {
      if (/\[(SECRETO_ELIMINADO|DOCUMENTO)\]/.test(a[0])) return a[0];
      h.add(tipo);
      return typeof rep === "string" ? rep : rep(...a);
    });
  };
  tapar(/-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?(-----END [A-Z ]*PRIVATE KEY-----|$)/g, "secreto", "[SECRETO_ELIMINADO]");
  tapar(/\b(sk-(?:ant-|proj-|live-|test-)?[A-Za-z0-9_-]{20,}|sb_secret_[A-Za-z0-9_-]{16,}|AKIA[0-9A-Z]{16}|gh[pousr]_[A-Za-z0-9]{30,}|github_pat_[A-Za-z0-9_]{30,}|xox[abprs]-[A-Za-z0-9-]{10,}|AIza[0-9A-Za-z_-]{35}|eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,})/g, "secreto", "[SECRETO_ELIMINADO]");
  tapar(/\b((?:api[ _-]?key|apikey|access[ _-]?token|secret|token|clave api|clave secreta|service_role)\s*[:=]\s*["']?)([^\s"']{12,})/gi, "secreto", (_m, a) => a + "[SECRETO_ELIMINADO]");
  tapar(/\b((?:contrase[ñn]a|password|passwd|clave|pin)(?:\s+(?:de|del|mi|tu|su|actual|nueva|[a-záéíóúñ]+)){0,3}\s*[:=]\s*["'«]?)([^\s"'»,;]{4,64})/gi, "contrasena", (_m, a) => a + "[SECRETO_ELIMINADO]");
  tapar(/\b((?:contrase[ñn]a|password|passwd|clave|pin)(?:\s+(?:de|del|mi|tu|su|actual|nueva|[a-záéíóúñ]+)){0,3}\s+(?:es|era|sería)\s+["'«]?)((?=[^\s"'»,;]*[\d@#$%&*!?_.+-])[^\s"'»,;]{4,64})/gi, "contrasena", (_m, a) => a + "[SECRETO_ELIMINADO]");
  tapar(/\b((?:c[oó]digo|token|otp)(?:\s+(?:de|del))?(?:\s+(?:verificaci[oó]n|seguridad|sms|acceso|confirmaci[oó]n|yape|whatsapp))+\s*(?:[:=]|es)?\s*)(\d{4,8})\b/gi, "codigo", (_m, a) => a + "[SECRETO_ELIMINADO]");
  tapar(/\b((?:cvv|cvc|cvv2)\s*[:=]?\s*)(\d{3,4})\b/gi, "tarjeta", (_m, a) => a + "[SECRETO_ELIMINADO]");
  t = t.replace(/\b(?:\d[ -]?){12,18}\d\b/g, (m) => {
    const d = m.replace(/\D/g, "");
    if (d.length >= 13 && d.length <= 19 && luhn(d)) {
      h.add("tarjeta");
      return "[SECRETO_ELIMINADO]";
    }
    return m;
  });
  tapar(/\b((?:cci|cuenta(?:\s+(?:de\s+)?(?:ahorros?|corriente|bancaria|interbancaria))?|n[°º.]?\s*de\s*cuenta|nro\.?\s*de\s*cuenta)\s*(?:n[°º.]?|nro\.?|número)?\s*[:=]?\s*)(\d[\d -]{8,24}\d)/gi, "cuenta", (_m, a) => a + "[SECRETO_ELIMINADO]");
  tapar(/\b\d{20}\b/g, "cuenta", "[SECRETO_ELIMINADO]");
  tapar(/\b((?:dni|d\.n\.i\.?|documento de identidad|carn[eé] de extranjer[ií]a|c\.?e\.?|pasaporte)\s*(?:n[°º.]?|nro\.?|número|es)?\s*[:=]?\s*)([A-Z]{0,2}\d{8,12})\b/gi, "documento", (_m, a) => a + "[DOCUMENTO]");
  return { texto: t, hallados: [...h] };
}
const CANARIO_WEB = "ELIO-CANARIO-7Q2X-NO-REVELAR";

// ---------- Voz: dictar (micrófono) y escuchar respuestas, con lo que trae el navegador (sin costo) ----------
function leerEnVoz(texto, boton) {
  if (speechSynthesis.speaking) { speechSynthesis.cancel(); document.querySelectorAll('.leyendo').forEach((b) => { b.classList.remove('leyendo'); b.innerHTML = ico('i-voz'); }); if (boton?.dataset.sonando) { delete boton.dataset.sonando; return; } }
  const limpio = String(texto).replace(/```[\s\S]*?```/g, ' (bloque de código) ').replace(/[#*_>`|~]/g, ' ').replace(/\[([^\]]+)\]\([^)]+\)/g, '$1').replace(/\s+/g, ' ').trim().slice(0, 4000);
  const u = new SpeechSynthesisUtterance(limpio); u.lang = 'es-PE';
  const voz = speechSynthesis.getVoices().find((v) => /^es-(PE|419|MX|US)/i.test(v.lang)) || speechSynthesis.getVoices().find((v) => /^es/i.test(v.lang));
  if (voz) u.voice = voz;
  u.onend = () => { boton.classList.remove('leyendo'); boton.innerHTML = ico('i-voz'); delete boton.dataset.sonando; };
  boton.classList.add('leyendo'); boton.innerHTML = ico('i-parar'); boton.dataset.sonando = '1';
  speechSynthesis.speak(u);
}
// Dictado mejorado (28-nov-2026):
//  - Escucha seguido (no se corta en la primera pausa) y se detiene solo tras ~3 s de silencio o al tocar el micrófono.
//  - Entiende signos dichos en voz: «coma», «punto», «dos puntos», «signo de pregunta», «nueva línea»…
//  - Escribe bien los nombres de FlexGo (Elio, NormaGo, KipuGo, CreaGo, Logrin, Kivo) y pone mayúsculas.
//  - APRENDE de ti, solo en este equipo: si corriges una palabra dictada antes de enviar y repites esa corrección,
//    la próxima vez la escribe bien sola. Nada de tu voz ni de lo aprendido se envía a un servidor.
const Reconocer = window.SpeechRecognition || window.webkitSpeechRecognition;
let dictado = null, dictadoActivo = false, ultimoDictado = '';
const VOZ_SIGNOS = [
  [/\s*\b(punto y aparte|nueva l[ií]nea|nuevo p[aá]rrafo)\b\s*/gi, '\n'],
  [/\s*\bpunto y coma\b\s*/gi, '; '],
  [/\s*\bdos puntos\b\s*/gi, ': '],
  [/\s*\b(abre|abrir) (signo de )?(pregunta|interrogaci[oó]n)\b\s*/gi, ' ¿'],
  [/\s*\b(cierra|cerrar) (signo de )?(pregunta|interrogaci[oó]n)\b\s*/gi, '? '],
  [/\s*\bsigno de (pregunta|interrogaci[oó]n)\b\s*/gi, '? '],
  [/\s*\b(abre|abrir) (signo de )?exclamaci[oó]n\b\s*/gi, ' ¡'],
  [/\s*\b(cierra|cerrar) (signo de )?exclamaci[oó]n\b\s*/gi, '! '],
  [/\s*\bpunto seguido\b\s*/gi, '. '],
  [/\s*\bpunto final\b\s*/gi, '.'],
  [/\s+\bcoma\b\s*/gi, ', '],
  [/\s+\bpunto\b(?=\s|$)\s*/gi, '. '],
];
const VOZ_NOMBRES = [
  [/\bflex\s*go(l)?\b/gi, 'FlexGo'], [/\bnorma\s*go\b/gi, 'NormaGo'], [/\bkipu\s*go\b/gi, 'KipuGo'], [/\bcrea\s*go\b/gi, 'CreaGo'],
  [/\blo\s*grin\b|\blogrin\b/gi, 'Logrin'], [/\b(kivo|quivo|kibo|qivo)\b/gi, 'Kivo'], [/\byape\b/gi, 'Yape'],
  [/^(\s*(?:hola|oye|ey|buenos d[ií]as|buenas tardes|buenas noches)?[,\s]*)helio\b/i, '$1Elio'],
];
const VOZ_CLAVE = 'elio-voz-aprende';
const vozAprendido = () => { try { return JSON.parse(localStorage.getItem(VOZ_CLAVE) || '{}'); } catch { return {}; } };
const escRe = (x) => x.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
function pulirDictado(t, final) {
  let x = ' ' + t + ' ';
  if (final) for (const [re, r] of VOZ_SIGNOS) x = x.replace(re, r);
  for (const [re, r] of VOZ_NOMBRES) x = x.replace(re, r);
  for (const [dicho, d] of Object.entries(vozAprendido())) if (d.n >= 2) x = x.replace(new RegExp(`(^|[\\s¿¡,.;:])${escRe(dicho)}(?=$|[\\s?!,.;:])`, 'gi'), `$1${d.a}`);
  x = x.replace(/[ \t]+/g, ' ').replace(/ ([,.;:?!])/g, '$1').replace(/\n /g, '\n').replace(/\?\s*\./g, '?').trim();
  // Por oración: mayúscula inicial y, si es pregunta sin «¿», lo pone donde empieza la pregunta
  // («Mi cliente fue despedido, ¿qué dice…?»: después de la última coma si ahí hay una palabra de pregunta; si no, al inicio).
  const INTERROG = /,\s*((?:y |pero |entonces )?(?:qu[eé]|c[oó]mo|cu[aá]l(?:es)?|cu[aá]ndo|d[oó]nde|ad[oó]nde|qui[eé]n(?:es)?|cu[aá]nt[oa]s?|por qu[eé]|para qu[eé])(?![a-záéíóúñ]))/i;
  return x.split(/(?<=[.!?\n])[ \t]*/).map((o) => {
    if (/\?$/.test(o) && /[a-záéíóúñ]/i.test(o) && !o.includes('¿')) {
      const m = o.match(new RegExp(INTERROG.source + '(?![\\s\\S]*,\\s*(?:qu[eé]|c[oó]mo|cu[aá]l|cu[aá]ndo|d[oó]nde|qui[eé]n|cu[aá]nt|por qu[eé]|para qu[eé]))', 'i'));
      o = m ? o.slice(0, m.index) + ', ¿' + m[1].toLowerCase() + o.slice(m.index + m[0].length) : '¿' + o;
    }
    return o.replace(/^([¿¡\s]*)([a-záéíóúñ])/, (_m, a, b) => a + b.toUpperCase());
  }).join(' ').replace(/ \n/g, '\n').replace(/\n /g, '\n');
}
// Aprende comparando lo dictado con lo que la persona envió (diferencias cortas de 1 a 3 palabras)
function aprenderDeVoz(dicho, enviado) {
  const lim = (s) => s.toLowerCase().replace(/[¿¡?!,.;:()"«»]/g, ' ').split(/\s+/).filter(Boolean);
  const a = lim(dicho), b = lim(enviado);
  if (!a.length || !b.length || a.length > 120 || b.length > 160) return;
  const L = Array.from({ length: a.length + 1 }, () => new Array(b.length + 1).fill(0));
  for (let i = a.length - 1; i >= 0; i--) for (let j = b.length - 1; j >= 0; j--) L[i][j] = a[i] === b[j] ? L[i + 1][j + 1] + 1 : Math.max(L[i + 1][j], L[i][j + 1]);
  const cambios = []; let i = 0, j = 0, da = [], db = [];
  const cerrar = () => { if (da.length && db.length && da.length <= 3 && db.length <= 3) cambios.push([da.join(' '), db.join(' ')]); da = []; db = []; };
  while (i < a.length || j < b.length) {
    if (i < a.length && j < b.length && a[i] === b[j]) { cerrar(); i++; j++; }
    else if (j < b.length && (i >= a.length || L[i][j + 1] >= L[i + 1][j])) db.push(b[j++]);
    else da.push(a[i++]);
  }
  cerrar();
  if (!cambios.length || cambios.length > 4) return;   // si cambió mucho, no fue corrección de voz sino otra idea
  const m = vozAprendido();
  for (const [dichoX, correcto] of cambios) {
    if (/[\d@＠\[\]]/.test(correcto + dichoX)) continue;   // nunca aprende números, correos ni etiquetas (pueden ser datos personales)
    const original = enviado.match(new RegExp(correcto.split(' ').map(escRe).join('\\s+'), 'i'))?.[0] || correcto;
    const prev = m[dichoX];
    m[dichoX] = { a: original, n: prev && prev.a.toLowerCase() === original.toLowerCase() ? prev.n + 1 : 1 };
    if (m[dichoX].n === 2) toast(`🎙️ Aprendí: cuando dices «${dichoX}», escribo «${original}».`);
  }
  const claves = Object.keys(m); if (claves.length > 150) claves.slice(0, claves.length - 150).forEach((k) => delete m[k]);
  try { localStorage.setItem(VOZ_CLAVE, JSON.stringify(m)); } catch {}
}
$('#b-voz').addEventListener('click', () => {
  if (!Reconocer) return toast('Tu navegador no permite dictar por voz. Prueba con Chrome o Safari, o con el micrófono del teclado de tu celular.');
  if (dictado) { dictadoActivo = false; dictado.stop(); return; }
  const ta = $('#texto'), base = ta.value ? ta.value.trimEnd() + ' ' : '';
  let finales = '', silencio = null;
  const pintar = (parcial) => { ta.value = base + pulirDictado(finales + ' ' + parcial, !parcial); ta.dispatchEvent(new Event('input', { bubbles: true })); };
  const esperar = () => { clearTimeout(silencio); silencio = setTimeout(() => { dictadoActivo = false; dictado?.stop(); }, 3200); };
  const empezar = () => {
    dictado = new Reconocer(); dictado.lang = 'es-PE'; dictado.interimResults = true; dictado.continuous = true; dictado.maxAlternatives = 1;
    dictado.onresult = (ev) => {
      let parcial = '';
      for (let k = ev.resultIndex; k < ev.results.length; k++) { const r = ev.results[k]; if (r.isFinal) finales += ' ' + r[0].transcript; else parcial += r[0].transcript; }
      pintar(parcial); esperar();
    };
    dictado.onerror = (ev) => {
      if (ev.error === 'not-allowed' || ev.error === 'service-not-allowed') { dictadoActivo = false; toast('Activa el permiso del micrófono para dictar.'); }
      else if (ev.error === 'network') { dictadoActivo = false; toast('El dictado necesita internet. Revisa tu conexión.'); }
    };
    dictado.onend = () => {
      if (dictadoActivo) { try { empezar(); return; } catch { /* sigue abajo */ } }   // algunos navegadores cortan solos: seguimos escuchando
      clearTimeout(silencio); dictado = null; $('#b-voz').classList.remove('grabando');
      pintar(''); ultimoDictado = ta.value; ta.focus();
    };
    dictado.start();
  };
  dictadoActivo = true; $('#b-voz').classList.add('grabando'); empezar(); esperar();
  toast('Te escucho… habla con calma. Di «coma», «punto» o «signo de pregunta» si quieres. Toca el micrófono para terminar.');
});
// ---------- App instalable (PWA) ----------
if ('serviceWorker' in navigator && location.protocol === 'https:') navigator.serviceWorker.register('sw.js').catch(() => {});
let instalarEvento = null;
const esIOS = /iphone|ipad|ipod/i.test(navigator.userAgent), yaInstalada = matchMedia('(display-mode: standalone)').matches || navigator.standalone;
addEventListener('beforeinstallprompt', (e) => { e.preventDefault(); instalarEvento = e; $('#ver-instalar').hidden = false; });
if (esIOS && !yaInstalada) $('#ver-instalar').hidden = false;
$('#ver-instalar').addEventListener('click', async () => {
  $('#menu-usuario').classList.add('oculto');
  if (instalarEvento) { instalarEvento.prompt(); const r = await instalarEvento.userChoice; if (r.outcome === 'accepted') { $('#ver-instalar').hidden = true; toast('¡Listo! Elio quedó en tu pantalla de inicio ✔'); } instalarEvento = null; return; }
  if (esIOS) toast('En iPhone: toca Compartir (el cuadrado con la flecha) y luego «Agregar a inicio».');
});
addEventListener('appinstalled', () => { $('#ver-instalar').hidden = true; });

// «Buscar en la web»: interruptor; el servidor busca con fuentes reales y cobra cada búsqueda en créditos
$('#b-web').addEventListener('click', () => {
  if (E.invitado) return pedirCuenta('Crea tu cuenta gratis para que Elio busque en internet por ti.');
  E.buscar = !E.buscar;
  $('#b-web').classList.toggle('activo', E.buscar); $('#b-web').setAttribute('aria-pressed', String(E.buscar));
  toast(E.buscar ? 'Búsqueda web activada: Elio buscará en internet y te mostrará las fuentes. Cada búsqueda gasta unos 4 créditos.' : 'Búsqueda web desactivada.');
});

const ES_RECORDATORIO = /^\s*(recu[eé]rdame|recordarme|recu[eé]rdales?|an[oó]tame|anota en mi d[ií]a|agrega a mi d[ií]a)\b/i;
async function enviar(texto, adjunto) {
  if (texto) {
    const g = taparSecretosWeb(texto);
    if (g.hallados.length) {
      texto = g.texto;
      toast(g.hallados.length === 1 && g.hallados[0] === 'documento'
        ? 'Por privacidad tapé un número de documento antes de enviarlo. Puedes usar etiquetas como PERSONA A o [DOCUMENTO].'
        : 'Por seguridad tapé una clave, código o dato bancario antes de enviarlo: no salió de tu equipo. Si lo compartiste en otro lugar, cámbialo.');
    }
  }
  if (E.enviando) return;
  if (!E.invitado && E.sesion && !adjunto && ES_RECORDATORIO.test(texto || '') && !DEMO) {
    E.enviando = true; $('#vacio').classList.add('oculto'); document.body.classList.remove('vacio');
    burbujaYo(texto); const b = burbujaElio(); abajo();
    try {
      const j = await llamarBiblioteca({ accion: 'tarea', texto });
      b.pintar(`Listo ✔ Lo anoté en **Mi día**: **${j.tarea.texto}**${j.tarea.fecha ? ` para el **${fechaBonita(j.tarea.fecha)}**` : ''}${j.tarea.hora ? ` a las ${j.tarea.hora.slice(0, 5)}` : ''}${j.tarea.monto ? ` (${j.tarea.moneda === 'USD' ? 'US$' : 'S/'} ${j.tarea.monto})` : ''}.${j.consola === 'enviado' ? '\n\nTambién quedó en tu **Consola madre** ✔' : j.consola === 'pendiente' ? '\n\nLa Consola madre no respondió; lo vuelvo a enviar en tu próximo recordatorio.' : j.consola === 'sensible' ? '\n\nNo lo copié a la Consola porque parece traer datos sensibles.' : ''}\n\nPuedes verlo en el menú *Mi día*.`, true);
    } catch (err) { b.pintar(err.message, true); }
    finally { E.enviando = false; abajo(); }
    return;
  }
  if (E.invitado && E.restantes <= 0) return pedirCuenta('Ya usaste tus preguntas sin cuenta. Crea tu cuenta gratis para seguir: 10 créditos cada 5 horas, 3 mensajes con Pro 3.1 a la semana y tu historial guardado.');
  const permitidos = permitidosAhora();
  if (E.motor !== 'auto' && !permitidos.includes(E.motor)) { if (E.invitado) return pedirCuenta('Crea tu cuenta para usar los otros niveles de Elio.'); toast(E.motor === 'cumbre' ? 'Ultra Pro 4.1 está en los planes Pro y Ultra.' : `${MOTORES[E.motor][0]} está en ${NOMBRE_PLAN.impulso}, Pro y Ultra.`); return abrirPlanes(); }
  E.enviando = true; $('#enviar').disabled = true;
  $('#vacio').classList.add('oculto'); document.body.classList.remove('vacio');
  burbujaYo(texto, adjunto?.nombre);
  const b = burbujaElio(); abajo();
  let acumulado = '', terminado = false, nivelUsado = '';
  try {
    if (DEMO) {
      const resp = `¡Hola! Esto es una **demostración** de Elio.\n\n- Nivel: **${E.motor}**\n- Tu mensaje: _${texto.slice(0, 80)}_\n\n| Plan | Precio |\n|---|---|\n| ${NOMBRE_PLAN.impulso} | S/ 56.99 |\n| Ultra | S/ 159.99 |\n\n\`\`\`js\nconsole.log("Elio by FlexGo");\n\`\`\``;
      for (const w of resp.split(/(\s+)/)) { acumulado += w; b.pintar(acumulado); abajo(); await new Promise((r) => setTimeout(r, 18)); }
      b.pintar(acumulado, true);
      if (/bodega|recuerda/i.test(texto)) b.recuerdo([{ id: 99, texto: 'Tiene una bodega en Tarapoto' }], 0);   // vista de la memoria en la demo
      if (!E.conv) { E.conv = 'demo-' + Date.now(); E.chats.unshift({ id: E.conv, titulo: texto.slice(0, 60) }); pintarChats(); $('#titulo-chat').textContent = texto.slice(0, 60); }
      return;
    }
    const s = E.invitado ? null : (await sb.auth.getSession()).data;
    const r = await fetch(`${CFG.SUPABASE_URL}/functions/v1/elio-chat`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', apikey: CFG.SUPABASE_KEY, 'x-elio-dispositivo': idDispositivo(), ...(s?.session ? { Authorization: `Bearer ${s.session.access_token}` } : {}) },
      body: JSON.stringify(E.invitado ? { texto, invitado: true, historial: E.historialInv } : { conversacion: E.conv, texto, contexto: contextoReciente(texto), motor: E.motor, ...(E.buscar ? { buscar: true } : {}), ...(!E.conv && E.proyecto ? { proyecto: E.proyecto } : {}), ...(adjunto?.documento ? { documento: adjunto.documento } : adjunto ? { adjunto } : {}) }),
    });
    if (!r.ok || !r.body) {
      const j = await r.json().catch(() => ({}));
      if (j.codigo === 'registro' && /im[aá]genes/.test(j.mensaje || '')) { b.error(j.mensaje); pedirCuenta(j.mensaje); return; }
      if (j.codigo === 'registro') { b.error(j.mensaje); E.restantes = 0; guardarRestantes(); pintarRestantes(); pedirCuenta(j.mensaje); return; }
      b.error(j.mensaje || 'No pude responder. Revisa tu conexión.', r.status >= 500 && r.status !== 503 ? () => enviar(texto, adjunto) : null, j.codigo === 'cupo' || j.codigo === 'tope_libre');
      if (j.mejora || j.codigo === 'tope_libre') abrirMejora(j.mensaje);
      if (j.codigo === 'dispositivo') abrirDispositivos(j.mensaje);
      if (j.codigo === 'proyecto_cerrado') abrirProyectos();
      if (j.codigo === 'mejora') $('#aviso-mejora').classList.remove('oculto');
      return;
    }
    // El «jefe» del servidor decidió que el mensaje pide una imagen: se muestra la tarjeta (no se gastó nada)
    if ((r.headers.get('content-type') || '').includes('application/json')) {
      const j = await r.json().catch(() => ({}));
      if (j.ruta === 'imagen') { guardarImagenes(j.imagenes); b.tarjeta(crearImagenDirecto(j.prompt || texto)); abajo(); return; }
      b.error('No pude responder. Inténtalo de nuevo.'); return;
    }
    const lector = r.body.getReader(), dec = new TextDecoder(); let buf = '', fallo = null, midNuevo = null, recuerdo = null;
    while (true) {
      const { value, done } = await lector.read(); if (done) break;
      buf += dec.decode(value, { stream: true });
      let i;
      while ((i = buf.indexOf('\n\n')) >= 0) {
        const linea = buf.slice(0, i).replace(/^data: /, ''); buf = buf.slice(i + 2);
        let ev; try { ev = JSON.parse(linea); } catch { continue; }
        if (ev.tipo === 'conv' && E.conv !== ev.id) {
          E.conv = ev.id;
          if (E.proyecto) { const t = (texto || adjunto?.nombre || 'Nuevo chat').slice(0, 60); $('#titulo-chat').textContent = `📁 ${E.proyectos?.find((p) => p.id === E.proyecto)?.nombre || 'Proyecto'} · ${t}`; }
          else if (!E.chats.some((c) => c.id === ev.id)) { const t = (texto || adjunto?.nombre || 'Nuevo chat').slice(0, 60); E.chats.unshift({ id: ev.id, titulo: t }); $('#titulo-chat').textContent = t; }
          pintarChats();
        }
        if (ev.tipo === 'texto') { acumulado += ev.t; b.pintar(acumulado); abajo(); }
        if (ev.tipo === 'fin') terminado = true;   // «fin» llega después del escudo de salida
        if (ev.tipo === 'aviso') toast(ev.t);
        if (ev.tipo === 'invitado') { E.restantes = ev.restantes; guardarRestantes(); pintarRestantes(); }
        if (ev.tipo === 'creditos' && ev.estado) { E.cred = ev.estado; pintarCreditos(); if (ev.usados > ev.minimo) toast(`Este mensaje usó ${ev.usados} créditos porque la conversación o el documento son largos. Un chat nuevo gasta menos.`); }
        if (ev.tipo === 'error') fallo = ev.mensaje;
        if (ev.tipo === 'mid') midNuevo = ev.id;
        if (ev.tipo === 'nivel' && NOMBRE_NIVEL[ev.motor]) nivelUsado = ev.motor;
        if (ev.tipo === 'recuerdo') recuerdo = ev;
        if (ev.tipo === 'saneado' && typeof ev.t === 'string') { acumulado = ev.t; b.pintar(acumulado); }
      }
    }
    // Si la respuesta se cortó (sin «fin»), sus enlaces quedan sin activar: no pasaron el escudo de salida
    if (fallo && !acumulado) b.error(fallo, () => enviar(texto, adjunto)); else b.pintar(acumulado || '…', true, midNuevo, !terminado || !!fallo);
    if (nivelUsado && acumulado) b.nivel(nivelUsado);
    if (acumulado && (!terminado || fallo)) toast(fallo || 'La respuesta se cortó. Sus enlaces quedaron desactivados por seguridad.');
    if (recuerdo && acumulado) { b.recuerdo(recuerdo.nuevos, recuerdo.olvidados); abajo(); }
    if (E.invitado) {
      if (acumulado) E.historialInv.push({ rol: 'user', contenido: texto }, { rol: 'assistant', contenido: acumulado });
      if (E.restantes <= 0) setTimeout(() => pedirCuenta('¿Te gustó? Crea tu cuenta gratis para seguir conversando con Elio: 10 créditos cada 5 horas, 3 mensajes con Pro 3.1 a la semana y tu historial guardado.'), 1800);
      else if (E.restantes === 1) toast('Te queda 1 pregunta sin cuenta.');
    } else { cargarEstado(); contarParaEncuesta(); }
    if (E.invitado) contarParaEncuesta();
  } catch (err) {
    b.error('Se cortó la conexión. Inténtalo de nuevo.', () => enviar(texto, adjunto));
  } finally {
    E.enviando = false; $('#enviar').disabled = false; abajo();
  }
}

const ta = $('#texto');
ta.addEventListener('input', () => { ta.style.height = 'auto'; ta.style.height = Math.min(ta.scrollHeight, 220) + 'px'; });
ta.addEventListener('keydown', (e) => { if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) { e.preventDefault(); $('#f-mensaje').requestSubmit(); } });
$('#f-mensaje').addEventListener('submit', (e) => {
  e.preventDefault();
  const t = ta.value.trim(); if ((!t && !E.adjunto) || E.enviando) return;
  if (ultimoDictado && t && t !== ultimoDictado.trim()) { try { aprenderDeVoz(ultimoDictado, t); } catch {} }   // aprende de tus correcciones al dictado
  ultimoDictado = '';
  const adj = E.adjunto; ta.value = ''; ta.style.height = 'auto'; quitarAdjunto();
  enviar(t, adj);
});
$$('.sugerencias button').forEach((b) => b.addEventListener('click', () => enviar(b.dataset.prompt, null)));
$$('.niveles button').forEach((b) => b.addEventListener('click', () => {
  const m = b.dataset.motor;
  const permitidos = permitidosAhora();
  if (m !== 'auto' && !permitidos.includes(m) && E.invitado) return pedirCuenta('Crea tu cuenta para usar los otros niveles de Elio.');
  if (m !== 'auto' && !permitidos.includes(m)) { toast(m === 'cumbre' ? 'Ultra Pro 4.1 está en los planes Pro y Ultra.' : `${MOTORES[m][0]} está en ${NOMBRE_PLAN.impulso}, Pro y Ultra.`); return abrirPlanes(); }
  E.motor = m; try { localStorage.setItem('elio_motor', m); } catch {}
  pintarMotor();
  $('#niveles').classList.add('oculto'); pintarCreditos();
}));
// El nivel elegido se recuerda en este navegador; las personas nuevas empiezan en «Automático»
function pintarMotor() {
  $$('.niveles button').forEach((x) => x.classList.toggle('on', x.dataset.motor === E.motor));
  $('#modo-txt').textContent = MOTORES[E.motor][0].split(' ').slice(1).join(' ');
}
try { const g = localStorage.getItem('elio_motor'); if (g && MOTORES[g]) E.motor = g; } catch {}
pintarMotor();

// ---------- Ventana de mejora y prueba gratis de Impulso (una sola vez) ----------
function abrirMejora(msg) { $('#mejora-msg').textContent = msg || ''; $('#mejora').classList.remove('oculto'); }
$('#mejora-planes').addEventListener('click', () => { $('#mejora').classList.add('oculto'); abrirPlanes(); });
function idDispositivo() {
  let id = null; try { id = localStorage.getItem('elio_dispositivo'); } catch (e) {}
  if (!id) { id = crypto.randomUUID() + crypto.randomUUID(); try { localStorage.setItem('elio_dispositivo', id); } catch (e) {} }
  return id;
}
$$('[data-activar-prueba]').forEach((b) => b.addEventListener('click', async () => {
  if (!E.sesion) return pedirCuenta('Crea tu cuenta gratis para probar ' + NOMBRE_PLAN.impulso + ' 3 días.');
  if (!confirm('¿Activar tu prueba gratis de ' + NOMBRE_PLAN.impulso + ' por 3 días? Es una sola vez por persona y no tiene costo.')) return;
  const { data, error } = await sb.rpc('elio_activar_prueba', { dispositivo: idDispositivo() });
  if (error) return toast(error.message);
  $$('.modal').forEach((m) => m.classList.add('oculto'));
  toast(`¡Listo! Tienes ${NOMBRE_PLAN.impulso} gratis hasta el ${new Date(data.vence + 'T12:00').toLocaleDateString('es-PE', { weekday: 'long', day: 'numeric', month: 'long' })} 🎉`);
  cargarEstado();
}));

// ---------- Cámara y fotos livianas (celular: cámara directa; laptop: ventana con la cámara) ----------
async function achicarFoto(blob, max = 1600) {
  const img = await createImageBitmap(blob).catch(() => null);
  if (!img) throw new Error('No se pudo leer la foto.');
  const k = Math.min(1, max / Math.max(img.width, img.height));
  const cv = document.createElement('canvas'); cv.width = Math.round(img.width * k); cv.height = Math.round(img.height * k);
  cv.getContext('2d').drawImage(img, 0, 0, cv.width, cv.height);
  const url = cv.toDataURL('image/jpeg', 0.85);
  return { base64: url.split(',')[1], tipo: 'image/jpeg', url };
}
const esTactil = () => matchMedia('(pointer: coarse)').matches;
let camStream = null, camFrente = false, camResolver = null;
function cerrarCamara() { camStream?.getTracks().forEach((t) => t.stop()); camStream = null; $('#camara').classList.add('oculto'); }
async function encenderCamara() {
  camStream?.getTracks().forEach((t) => t.stop());
  camStream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: camFrente ? 'user' : 'environment', width: { ideal: 1920 } }, audio: false });
  $('#cam-video').srcObject = camStream;
}
// Devuelve un Blob con la foto, o null si se canceló
function tomarFoto() {
  return new Promise(async (ok) => {
    if (esTactil() || !navigator.mediaDevices?.getUserMedia) {
      const inp = document.createElement('input'); inp.type = 'file'; inp.accept = 'image/*'; inp.capture = 'environment';
      inp.onchange = () => ok(inp.files[0] || null); inp.click(); return;
    }
    try { await encenderCamara(); } catch (e) { toast('No se pudo abrir la cámara. Revisa el permiso del navegador o usa «Subir foto».'); return ok(null); }
    camResolver = ok; $('#camara').classList.remove('oculto');
  });
}
$('#cam-foto').addEventListener('click', () => {
  const v = $('#cam-video'); if (!v.videoWidth) return;
  const cv = document.createElement('canvas'); cv.width = v.videoWidth; cv.height = v.videoHeight; cv.getContext('2d').drawImage(v, 0, 0);
  cv.toBlob((bl) => { cerrarCamara(); camResolver?.(bl); camResolver = null; }, 'image/jpeg', 0.92);
});
$('#cam-girar').addEventListener('click', async () => { camFrente = !camFrente; try { await encenderCamara(); } catch (e) { toast('No hay otra cámara.'); } });
$('#cam-cerrar').addEventListener('click', () => { cerrarCamara(); camResolver?.(null); camResolver = null; });

// ---------- Inventario de mi negocio (R-175): foto → lista → «Enviar a Logrin» (queda «Por confirmar») ----------
async function llamarLogrin(cuerpo) {
  const { data } = await sb.auth.getSession();
  const r = await fetch(`${CFG.SUPABASE_URL}/functions/v1/elio-logrin`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', apikey: CFG.SUPABASE_KEY, 'x-elio-dispositivo': idDispositivo(), Authorization: `Bearer ${data.session?.access_token}` },
    body: JSON.stringify(cuerpo),
  });
  const j = await r.json().catch(() => ({}));
  if (j.codigo === 'dispositivo') abrirDispositivos(j.mensaje);
  if (j.codigo === 'sin_enlace') verVistaInv('inv-conectar');
  if (!r.ok) throw new Error(j.mensaje || 'No se pudo completar. Inténtalo de nuevo.');
  return j;
}
const vistasInv = ['inv-conectar', 'inv-principal', 'inv-leyendo', 'inv-revisar', 'inv-listo'];
const verVistaInv = (id) => vistasInv.forEach((v) => { $('#' + v).hidden = v !== id; });
const CAMPOS_INV = [['producto', 'Producto', 80], ['marca', 'Marca', 80], ['modelo', 'Modelo', 80], ['talla', 'Talla', 20], ['color', 'Color', 40], ['cantidad', 'Cant.', 3]];
async function abrirInventario() {
  $('#menu-usuario').classList.add('oculto');
  if (!E.sesion) return pedirCuenta('Crea tu cuenta o inicia sesión para conectar Elio con tu negocio.');
  $('#inventario').classList.remove('oculto'); verVistaInv('inv-leyendo');
  try {
    const j = await llamarLogrin({ accion: 'estado' });
    if (!j.enlazado) return verVistaInv('inv-conectar');
    E.invNegocio = j.negocio; $('#inv-negocio').textContent = j.negocio; verVistaInv('inv-principal');
  } catch (e) { toast(e.message); verVistaInv('inv-conectar'); }
}
$('#ver-inventario').addEventListener('click', abrirInventario);
$('#inv-form-codigo').addEventListener('submit', async (e) => {
  e.preventDefault();
  try { const j = await llamarLogrin({ accion: 'enlazar', codigo: $('#inv-codigo').value }); toast(`Conectado con ${j.negocio} ✔`); $('#inv-codigo').value = ''; abrirInventario(); }
  catch (err) { toast(err.message); }
});
$('#inv-quitar').addEventListener('click', async () => {
  if (!confirm('¿Quitar la conexión de Elio con tu negocio de Logrin? Podrás conectarte de nuevo con un código nuevo.')) return;
  try { await llamarLogrin({ accion: 'revocar' }); toast('Conexión quitada ✔'); verVistaInv('inv-conectar'); } catch (err) { toast(err.message); }
});
async function leerFotoInventario(blob) {
  if (!blob) return;
  if (blob.size > 25 * 1024 * 1024) return toast('La foto pesa demasiado.');
  verVistaInv('inv-leyendo');
  try {
    const f = await achicarFoto(blob);
    const j = await llamarLogrin({ accion: 'leer_foto', imagen: f.base64, tipo: f.tipo });
    E.invProp = j.propuesta; pintarInventario(j.items || []);
    $('#inv-aviso').hidden = !j.aviso; $('#inv-aviso').textContent = j.aviso || '';
    if (!(j.items || []).length) toast('No reconocí productos en la foto. Agrégalos a mano o toma otra foto con más luz.');
    verVistaInv('inv-revisar'); cargarEstado();
  } catch (err) { toast(err.message); verVistaInv('inv-principal'); }
}
$('#inv-camara').addEventListener('click', async () => leerFotoInventario(await tomarFoto()));
$('#inv-archivo').addEventListener('change', (e) => { const f = e.target.files[0]; e.target.value = ''; leerFotoInventario(f); });
$('#inv-otra').addEventListener('click', () => verVistaInv('inv-principal'));
$('#inv-nueva').addEventListener('click', () => verVistaInv('inv-principal'));
function filaInv(it = {}) {
  return `<div class="inv-fila">${CAMPOS_INV.map(([k, et, n]) => `<label><small>${et}</small><input data-k="${k}" ${k === 'cantidad' ? 'type="number" min="1" max="999" inputmode="numeric"' : `maxlength="${n}"`} value="${esc(it[k] ?? (k === 'cantidad' ? 1 : ''))}"></label>`).join('')}<button class="icono" type="button" data-quitar aria-label="Quitar producto">✕</button></div>`;
}
function pintarInventario(items) { $('#inv-tabla').innerHTML = (items.length ? items : [{}]).map(filaInv).join(''); }
$('#inv-tabla').addEventListener('click', (e) => { if (e.target.closest('[data-quitar]')) e.target.closest('.inv-fila').remove(); });
$('#inv-agregar').addEventListener('click', () => { if ($$('#inv-tabla .inv-fila').length >= 30) return toast('Máximo 30 productos por lista.'); $('#inv-tabla').insertAdjacentHTML('beforeend', filaInv()); });
$('#inv-enviar').addEventListener('click', async () => {
  const items = $$('#inv-tabla .inv-fila').map((f) => Object.fromEntries([...f.querySelectorAll('input')].map((i) => [i.dataset.k, i.dataset.k === 'cantidad' ? Number(i.value) : i.value.trim()]))).filter((x) => x.producto);
  if (!items.length) return toast('Escribe al menos un producto.');
  if (items.some((x) => !(x.cantidad >= 1 && x.cantidad <= 999))) return toast('Cada cantidad debe ser de 1 a 999.');
  if (!confirm(`¿Enviar ${items.length} producto${items.length === 1 ? '' : 's'} a Logrin? Quedarán «Por confirmar» hasta que los aceptes allá.`)) return;
  const btn = $('#inv-enviar'); btn.disabled = true;
  try { await llamarLogrin({ accion: 'proponer', propuesta: E.invProp, items }); $('#inv-listo-negocio').textContent = E.invNegocio || 'tu negocio'; verVistaInv('inv-listo'); }
  catch (err) { toast(err.message); }
  finally { btn.disabled = false; }
});

// ---------- Mis proyectos (Ultra), ramas, fijar y descargar ----------
const vistasProy = ['proy-lista-vista', 'proy-sin-ultra', 'proy-crear', 'proy-abrir', 'proy-recuperar', 'proy-vista'];
const verVistaProy = (id) => vistasProy.forEach((v) => { $('#' + v).hidden = v !== id; });
const horaPE = (f) => new Date(f).toLocaleTimeString('es-PE', { hour: '2-digit', minute: '2-digit' });
async function cargarProyectos() {
  if (!sb || !E.sesion) { E.proyectos = []; return []; }
  const { data } = await sb.rpc('elio_mis_proyectos'); E.proyectos = data || []; return E.proyectos;
}
async function abrirProyectos() {
  $('#menu-chat').classList.add('oculto');
  if (!E.sesion) return pedirCuenta('Crea tu cuenta para usar Mis proyectos (plan Ultra).');
  $('#proyectos').classList.remove('oculto'); cerrarLateral();
  const lista = await cargarProyectos();
  if (E.cred?.plan !== 'ultra' && !lista.length) return verVistaProy('proy-sin-ultra');
  verVistaProy('proy-lista-vista');
  $('#proy-nuevo').hidden = E.cred?.plan !== 'ultra';
  $('#proy-lista').innerHTML = lista.map((p) => `<button class="b-doc proy-item" type="button" data-proy="${p.id}"><div class="b-doc-cab"><b>${p.con_clave ? (p.abierto ? '🔓' : '🔒') : '📁'} ${esc(p.nombre)}</b><small>${p.chats}/10 chats${p.abierto && p.abierto_hasta ? ' · abierto hasta las ' + horaPE(p.abierto_hasta) : ''}</small></div>${p.descripcion ? `<p>${esc(p.descripcion)}</p>` : ''}</button>`).join('')
    || '<p class="nota">Todavía no tienes proyectos. Crea el primero.</p>';
}
$('#ver-proyectos').addEventListener('click', abrirProyectos);
$('#proy-ver-planes').addEventListener('click', () => { $('#proyectos').classList.add('oculto'); abrirPlanes(); });
$$('[data-proy-volver]').forEach((b) => b.addEventListener('click', abrirProyectos));
$('#proy-nuevo').addEventListener('click', () => {
  E.proyEdit = null; $('#proy-crear').reset(); $('#proy-crear-t').textContent = 'Nuevo proyecto';
  $('#proy-quitar-fila').hidden = true; $('#proy-clave-nota').textContent = 'Contraseña del proyecto (opcional, mínimo 8 caracteres). Es distinta a la de tu cuenta.';
  verVistaProy('proy-crear'); $('#proy-nombre').focus();
});
$('#proy-crear').addEventListener('submit', async (e) => {
  e.preventDefault();
  const clave = $('#proy-clave').value;
  if (clave && fuerzaClave(clave) < 2) return toast('Usa una contraseña más segura (12+ caracteres, con números y símbolos).');
  const args = { nombre: $('#proy-nombre').value, descripcion: $('#proy-desc').value };
  const r = E.proyEdit
    ? await sb.rpc('elio_editar_proyecto', { p: E.proyEdit, ...args, clave: $('#proy-quitar').checked ? '' : (clave || null) })
    : await sb.rpc('elio_crear_proyecto', { ...args, clave });
  if (r.error) return toast(r.error.message);
  toast(E.proyEdit ? 'Proyecto actualizado ✔' : 'Proyecto creado ✔');
  const id = E.proyEdit || r.data; await cargarProyectos(); verProyecto(id);
});
$('#proy-lista').addEventListener('click', (e) => { const b = e.target.closest('[data-proy]'); if (b) verProyecto(b.dataset.proy); });
async function verProyecto(id) {
  const p = (E.proyectos || []).find((x) => x.id === id); if (!p) return abrirProyectos();
  E.proyVista = id;
  if (!p.abierto) {
    $('#proy-abrir').reset(); $('#proy-abrir-nombre').textContent = p.nombre;
    $('#proy-abrir-msg').textContent = p.bloqueado_hasta ? `Demasiados intentos. Vuelve a intentarlo a las ${horaPE(p.bloqueado_hasta)} o cambia la contraseña con un código a tu correo.` : 'Escribe la contraseña de este proyecto.';
    verVistaProy('proy-abrir'); $('#proy-abrir-clave').focus(); return;
  }
  const { data, error } = await sb.rpc('elio_chats_proyecto', { p: id });
  if (error) { await cargarProyectos(); return verProyecto(id); }
  verVistaProy('proy-vista');
  $('#proy-vista-nombre').textContent = p.nombre; $('#proy-vista-desc').textContent = p.descripcion || '';
  $('#proy-cerrar-llave').hidden = !p.con_clave;
  const n = (data || []).length;
  $('#proy-tope').hidden = n < 8; $('#proy-tope').textContent = n >= 10 ? 'Este proyecto llegó a 10 chats, el máximo. Borra o saca alguno para agregar otro.' : `Te quedan ${10 - n} chat${10 - n === 1 ? '' : 's'} en este proyecto (máximo 10).`;
  $('#proy-chat-nuevo').disabled = n >= 10 || E.cred?.plan !== 'ultra';
  E.proyChats = data || [];
  $('#proy-chats').innerHTML = (data || []).map((c) => `<div class="chat-item proy-chat" data-id="${c.id}"><button class="abrir" type="button">${c.fijado ? '📌' : c.rama_de ? '🌿' : '💬'} <span>${esc(c.titulo)}</span></button><button class="icono borrar" type="button" aria-label="Opciones del chat"><svg><use href="#i-puntos"/></svg></button></div>`).join('') || '<p class="nota">Este proyecto no tiene chats. Empieza uno nuevo.</p>';
}
$('#proy-chats').addEventListener('click', (e) => {
  const it = e.target.closest('.chat-item'); if (!it) return;
  const c = E.proyChats.find((x) => x.id === it.dataset.id);
  if (e.target.closest('.borrar')) return abrirMenuChat(it.dataset.id, e.target.closest('.borrar'), E.proyVista);
  $('#proyectos').classList.add('oculto'); abrirChat(it.dataset.id, { ...c, proyecto: E.proyVista });
});
$('#proy-chat-nuevo').addEventListener('click', () => { $('#proyectos').classList.add('oculto'); nuevoChat(E.proyVista); $('#texto').focus(); });
$('#proy-abrir').addEventListener('submit', async (e) => {
  e.preventDefault();
  const { data, error } = await sb.rpc('elio_abrir_proyecto', { p: E.proyVista, clave: $('#proy-abrir-clave').value });
  if (error) return toast(error.message);
  if (!data.ok) {
    $('#proy-abrir-clave').value = '';
    $('#proy-abrir-msg').textContent = data.motivo === 'bloqueado' ? `Demasiados intentos. Vuelve a intentarlo a las ${horaPE(data.hasta)} o cambia la contraseña con un código a tu correo.` : `Contraseña incorrecta. Te quedan ${data.quedan} intento${data.quedan === 1 ? '' : 's'}.`;
    return;
  }
  toast('Proyecto abierto por 30 minutos 🔓'); await cargarProyectos(); verProyecto(E.proyVista);
});
$('#proy-olvide').addEventListener('click', async () => {
  if (!confirm('¿Enviar un código a tu correo para cambiar la contraseña de este proyecto?')) return;
  const { error } = await sb.rpc('elio_proyecto_olvide', { p: E.proyVista });
  if (error) return toast(error.message);
  $('#proy-recuperar').reset(); verVistaProy('proy-recuperar'); toast('Código enviado a tu correo ✔');
});
$('#proy-recuperar').addEventListener('submit', async (e) => {
  e.preventDefault();
  const nueva = $('#proy-nueva').value;
  if (fuerzaClave(nueva) < 2) return toast('Usa una contraseña más segura (12+ caracteres, con números y símbolos).');
  const { error } = await sb.rpc('elio_proyecto_recuperar', { p: E.proyVista, codigo: $('#proy-codigo').value, clave: nueva });
  if (error) return toast(error.message);
  toast('Contraseña cambiada. Proyecto abierto 🔓'); await cargarProyectos(); verProyecto(E.proyVista);
});
$('#proy-cerrar-llave').addEventListener('click', async () => {
  await sb.rpc('elio_cerrar_proyecto', { p: E.proyVista });
  if (E.proyecto === E.proyVista) nuevoChat();
  toast('Proyecto cerrado 🔒'); abrirProyectos();
});
$('#proy-editar').addEventListener('click', () => {
  const p = E.proyectos.find((x) => x.id === E.proyVista); E.proyEdit = p.id;
  $('#proy-crear').reset(); $('#proy-crear-t').textContent = 'Editar proyecto';
  $('#proy-nombre').value = p.nombre; $('#proy-desc').value = p.descripcion || '';
  $('#proy-quitar-fila').hidden = !p.con_clave;
  $('#proy-clave-nota').textContent = p.con_clave ? 'Deja la contraseña vacía para no cambiarla.' : 'Contraseña del proyecto (opcional, mínimo 8 caracteres). Es distinta a la de tu cuenta.';
  verVistaProy('proy-crear');
});
$('#proy-borrar').addEventListener('click', async () => {
  if (!confirm('¿Borrar este proyecto?')) return;
  const borrarChats = confirm('¿Borrar también sus chats?\n\nAceptar = se borran los chats (no se puede deshacer).\nCancelar = los chats pasan a tu lista general.');
  const { error } = await sb.rpc('elio_borrar_proyecto', { p: E.proyVista, borrar_chats: borrarChats });
  if (error) return toast(error.message);
  if (E.proyecto === E.proyVista) nuevoChat();
  toast('Proyecto borrado ✔'); cargarChats(); abrirProyectos();
});
async function crearRama(mid) {
  if (!confirm('¿Crear una rama? Se copia este chat hasta esta respuesta para que pruebes otro camino. Máximo 5 ramas por chat.')) return;
  const { data, error } = await sb.rpc('elio_ramificar', { c: E.conv, hasta: mid });
  if (error) return toast(error.message);
  toast('Rama creada 🌿'); const proy = E.proyecto;
  await cargarChats(); abrirChat(data, { titulo: 'Rama', proyecto: proy });
}
// Menú de opciones de un chat
function abrirMenuChat(id, boton, proyecto) {
  const m = $('#menu-chat'); E.menuChat = { id, proyecto };
  const c = proyecto ? E.proyChats.find((x) => x.id === id) : E.chats.find((x) => x.id === id);
  m.querySelector('[data-op=fijar]').textContent = c?.fijado ? '📌 Quitar de arriba' : '📌 Fijar arriba';
  m.querySelector('[data-op=fijar]').hidden = !!proyecto;
  m.querySelector('[data-op=mover]').hidden = E.cred?.plan !== 'ultra' || !!proyecto;
  m.querySelector('[data-op=sacar]').hidden = !proyecto;
  m.querySelector('[data-op=nocompartir]').hidden = true; m.querySelector('[data-op=compartir]').textContent = '🔗 Compartir enlace';
  if (sb && !DEMO) sb.from('chats_compartidos').select('id').eq('conversacion', id).maybeSingle().then(({ data }) => {
    m.querySelector('[data-op=nocompartir]').hidden = !data;
    if (data) m.querySelector('[data-op=compartir]').textContent = '🔗 Copiar enlace (actualizado)';
  });
  const r = boton.getBoundingClientRect();
  m.style.top = Math.min(r.bottom + 4, innerHeight - 220) + 'px'; m.style.left = Math.max(8, Math.min(r.left - 160, innerWidth - 220)) + 'px';
  m.classList.remove('oculto');
}
document.addEventListener('click', (e) => { if (!e.target.closest('#menu-chat') && !e.target.closest('.borrar')) $('#menu-chat').classList.add('oculto'); });
$('#menu-chat').addEventListener('click', async (e) => {
  const op = e.target.closest('[data-op]')?.dataset.op; if (!op) return;
  const { id, proyecto } = E.menuChat; $('#menu-chat').classList.add('oculto');
  const c = proyecto ? E.proyChats.find((x) => x.id === id) : E.chats.find((x) => x.id === id);
  if (op === 'fijar') {
    const { error } = await sb.rpc('elio_fijar_chat', { c: id, fijar: !c?.fijado });
    if (error) return toast(error.message);
    return cargarChats();
  }
  if (op === 'compartir') {
    if (!confirm('Se creará un enlace de solo lectura con una copia de este chat tal como está ahora. Cualquiera que tenga el enlace podrá verlo. Revisa que no tenga datos privados. ¿Continuar?')) return;
    const { data: enlace, error } = await sb.rpc('elio_compartir_chat', { c: id });
    if (error) return toast(error.message);
    const url = new URL('c.html?id=' + enlace, location.href).href;
    try {
      if (navigator.share && esTactil()) await navigator.share({ title: c?.titulo || 'Chat de Elio', url });
      else { await navigator.clipboard.writeText(url); toast('Enlace copiado ✔ Pégalo donde quieras compartirlo.'); }
    } catch { prompt('Copia este enlace:', url); }
    return;
  }
  if (op === 'nocompartir') {
    const { error } = await sb.rpc('elio_dejar_de_compartir', { c: id });
    return toast(error ? 'No se pudo quitar el enlace.' : 'Listo ✔ El enlace ya no funciona.');
  }
  if (op === 'mover') {
    const lista = (await cargarProyectos()).filter((p) => p.abierto);
    if (!lista.length) return toast('Crea un proyecto (o ábrelo con su contraseña) para mover chats a él.');
    const n = prompt('¿A qué proyecto lo mueves? Escribe su número:\n' + lista.map((p, i) => `${i + 1}. ${p.nombre} (${p.chats}/10)`).join('\n'));
    const p = lista[Number(n) - 1]; if (!p) return;
    const { error } = await sb.rpc('elio_mover_chat', { c: id, p: p.id });
    if (error) return toast(error.message);
    toast(`Movido a «${p.nombre}» ✔`); if (E.conv === id) nuevoChat(); return cargarChats();
  }
  if (op === 'sacar') {
    const { error } = await sb.rpc('elio_mover_chat', { c: id, p: null });
    if (error) return toast(error.message);
    toast('El chat volvió a tu lista ✔'); await cargarChats(); return verProyecto(proyecto);
  }
  if (op === 'descargar') {
    const { data, error } = DEMO ? { data: [{ rol: 'user', contenido: 'Hola' }, { rol: 'assistant', contenido: '¡Hola! **Demo** de Elio.\n\n- Punto uno\n- Punto dos\n\n| Plan | Precio |\n|---|---|\n| ' + NOMBRE_PLAN.impulso + ' | S/ 56.99 |' }] }
      : await sb.from('mensajes').select('rol,contenido,creado').eq('conversacion', id).order('id').limit(500);
    if (error || !data?.length) return toast('No se pudo descargar este chat.');
    return abrirDescargar({ titulo: c?.titulo || 'Chat de Elio', mensajes: data.map((m) => ({ rol: m.rol, texto: m.contenido })), que: `el chat completo (${data.length} mensajes)` });
  }
  if (op === 'borrar') {
    if (!confirm('¿Borrar este chat? No se puede deshacer.')) return;
    const { error } = await sb.from('conversaciones').delete().eq('id', id);
    if (error) return toast('No se pudo borrar.');
    if (E.conv === id) nuevoChat();
    if (proyecto) { await cargarProyectos(); verProyecto(proyecto); } else { E.chats = E.chats.filter((x) => x.id !== id); pintarChats(); }
  }
});

// ---------- Descargar en PDF, Word o texto (todo en el equipo de la persona) ----------
let porDescargar = null;
function abrirDescargar(datos) {
  porDescargar = datos;
  $('#descargar-que').textContent = `Vas a descargar ${datos.que}.`;
  $('#descargar').classList.remove('oculto');
}
$('#descargar').addEventListener('click', async (e) => {
  const b = e.target.closest('[data-formato]'); if (!b || !porDescargar) return;
  const { titulo, mensajes } = porDescargar, formato = b.dataset.formato;
  $$('#descargar [data-formato]').forEach((x) => { x.disabled = true; });
  try {
    const X = await import('./exportar.js?v=1');
    if (formato === 'md') {
      const txt = `# ${titulo}\n\n` + mensajes.map((m) => mensajes.length > 1 ? `**${m.rol === 'user' ? 'Tú' : 'Elio'}**\n\n${m.texto}` : m.texto).join('\n\n---\n\n');
      const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([txt], { type: 'text/markdown;charset=utf-8' }));
      a.download = X.nombreArchivo(titulo) + '.md'; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 2000);
    } else if (formato === 'pdf') {
      X.exportarPDF({ titulo, escapar: esc, mensajes: mensajes.map((m) => ({ rol: m.rol, html: m.rol === 'user' ? `<p>${esc(m.texto).replace(/\n/g, '<br>')}</p>` : md(m.texto) })) });
    } else {
      toast('Armando tu documento de Word…');
      await X.exportarWord({ titulo, mensajes, lexer: (t) => marked.lexer(t) });
      toast('Listo ✔ Revisa tus descargas.');
    }
    $('#descargar').classList.add('oculto');
  } catch (err) {
    console.warn('descargar', err); toast('No se pudo descargar. Revisa tu conexión e inténtalo de nuevo.');
  } finally { $$('#descargar [data-formato]').forEach((x) => { x.disabled = false; }); }
});

// ---------- Aviso de cookies (solo almacenamiento necesario; se muestra una vez) ----------
(() => {
  let visto = null; try { visto = localStorage.getItem('flexgo-aviso-cookies'); } catch (e) {}
  if (visto === 'v1') return;
  $('#aviso-cookies').hidden = false;
  $('#cookies-ok').addEventListener('click', () => { try { localStorage.setItem('flexgo-aviso-cookies', 'v1'); } catch (e) {} $('#aviso-cookies').hidden = true; });
})();

// ---------- ¿Por qué Elio? Comparativa y reseñas reales ----------
const estrellasTxt = (n) => '★'.repeat(Math.round(n)) + '☆'.repeat(5 - Math.round(n));
async function leerResenas() {
  if (!sb) return null;
  const { data, error } = await sb.rpc('elio_resenas_publicas');
  return error ? null : data;
}
async function cargarResumenPorque() {
  const d = await leerResenas();
  $('#porque-resumen').textContent = d?.total ? `${Number(d.promedio).toFixed(1)} de 5 · ${d.total} reseña${d.total === 1 ? '' : 's'} real${d.total === 1 ? '' : 'es'}` : 'Reseñas reales';
  return d;
}
$('#abrir-porque').addEventListener('click', async () => {
  $('#porque').classList.remove('oculto');
  $('#porque-resenas').innerHTML = '<p class="nota">Cargando…</p>';
  const d = await cargarResumenPorque();
  $('#porque-prom').textContent = d?.total ? `${estrellasTxt(d.promedio)} ${Number(d.promedio).toFixed(1)} de 5 (${d.total})` : '';
  $('#porque-resenas').innerHTML = d?.total
    ? d.resenas.map((r) => `<div class="b-doc"><div class="b-doc-cab"><b>${esc(r.nombre)} · <span class="estrellas-ver">${estrellasTxt(r.estrellas)}</span></b><small>${NOMBRE_PLAN[r.plan] || ''} · ${esc(r.fecha || '')}</small></div><p>${esc(r.texto)}</p></div>`).join('')
    : '<p class="nota">Todavía no hay reseñas publicadas. Elio es nuevo: sé de los primeros en opinar.</p>';
});
async function abrirResena() {
  $('#menu-usuario').classList.add('oculto'); $('#porque').classList.add('oculto');
  if (!E.sesion) {   // sin sesión: entra o crea su cuenta con su correo y vuelve directo al formulario
    try { localStorage.setItem('elio-despues', 'resena'); } catch {}
    return pedirCuenta('Crea tu cuenta gratis con tu correo o inicia sesión, y te llevamos directo a dejar tu reseña.');
  }
  $('#resena').classList.remove('oculto');
  const { data } = await sb.from('resenas').select('estrellas,texto,estado').maybeSingle();
  const est = { pendiente: 'Tu reseña está en revisión. Si la cambias, vuelve a revisión.', aprobada: 'Tu reseña está publicada. ¡Gracias! Si la cambias, vuelve a revisión.', rechazada: 'Tu reseña no se publicó (por ejemplo, por datos personales o insultos). Puedes escribirla de nuevo.' };
  $('#resena-estado').textContent = data ? est[data.estado] : 'Cuéntanos con sinceridad cómo te va con Elio. Revisamos cada reseña antes de mostrarla.';
  $('#resena-borrar').hidden = !data;
  if (data) { $('#resena-texto').value = data.texto; const r = $(`#resena-form input[value="${data.estrellas}"]`); if (r) r.checked = true; }
}
$('#ver-resena').addEventListener('click', abrirResena);
$('#pie-resena').addEventListener('click', (e) => { e.preventDefault(); abrirResena(); });
// ?resena (botón «Dejar mi reseña» de flexgogroup.com u otros sitios): abre el formulario, o pide ingresar y vuelve
try { if (new URLSearchParams(location.search).has('resena')) { localStorage.setItem('elio-despues', 'resena'); history.replaceState(null, '', location.pathname); } } catch {}
function seguirDespues() {
  let d = null; try { d = localStorage.getItem('elio-despues'); localStorage.removeItem('elio-despues'); } catch {}
  if (d === 'resena') abrirResena();
  if (d === 'pagar') revisarPago(true);
}
$('#porque-opinar').addEventListener('click', abrirResena);
$('#resena-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  const est = Number($('#resena-form input[name=estrellas]:checked')?.value || 0);
  const { error } = await sb.rpc('elio_guardar_resena', { estrellas: est, texto: $('#resena-texto').value, publicar: $('#resena-publicar').checked });
  if (error) return toast(error.message);
  $('#resena').classList.add('oculto'); toast('¡Gracias! Revisaremos tu reseña y la publicaremos pronto ✔');
});
$('#resena-borrar').addEventListener('click', async () => {
  if (!confirm('¿Borrar tu reseña?')) return;
  const { error } = await sb.rpc('elio_borrar_resena');
  if (error) return toast('No se pudo borrar.');
  $('#resena').classList.add('oculto'); $('#resena-form').reset(); toast('Reseña borrada ✔'); cargarResumenPorque();
});
cargarResumenPorque();

// ---------- Dispositivos (Libre 2 · Impulso 3 · Ultra 2 por persona) ----------
function nombreDispositivo() {
  const ua = navigator.userAgent;
  const tipo = /iPhone|Android.+Mobile/i.test(ua) ? 'Celular' : /iPad|Tablet|Android/i.test(ua) ? 'Tablet' : 'Computadora';
  const so = /Android/i.test(ua) ? 'Android' : /iPhone|iPad|Mac OS/i.test(ua) ? (/(iPhone|iPad)/i.test(ua) ? 'iOS' : 'Mac') : /Windows/i.test(ua) ? 'Windows' : /Linux/i.test(ua) ? 'Linux' : '';
  const nav = /Edg\//.test(ua) ? 'Edge' : /OPR\//.test(ua) ? 'Opera' : /Chrome\//.test(ua) ? 'Chrome' : /Firefox\//.test(ua) ? 'Firefox' : /Safari\//.test(ua) ? 'Safari' : 'Navegador';
  return `${tipo}${so ? ' ' + so : ''} · ${nav}`;
}
async function registrarDispositivo() {
  if (!sb || DEMO || !E.sesion) return true;
  const { data, error } = await sb.rpc('elio_mi_dispositivo', { dispositivo: idDispositivo(), nombre: nombreDispositivo() });
  if (error) { toast(error.message); return false; }
  if (data?.ok) { E.dispositivoId = data.id; return true; }
  if (data?.motivo === 'cerrado') {
    toast('Cerraste la sesión de este dispositivo desde otro. Vuelve a iniciar sesión.');
    try { localStorage.removeItem('elio_dispositivo'); } catch (e) {}
    await sb.auth.signOut(); return false;
  }
  abrirDispositivos(`Llegaste al máximo de ${data?.max ?? ''} dispositivos de tu plan. Cierra la sesión de uno que ya no uses para usar Elio aquí.`, true);
  return false;
}
async function abrirDispositivos(msg, bloqueante = false) {
  $('#dispositivos').classList.remove('oculto');
  $('#disp-cerrar').hidden = bloqueante;
  $('#disp-msg').textContent = msg || 'Estos son los dispositivos con tu sesión abierta.';
  $('#disp-max').textContent = E.cred?.dispositivos_max ?? 2;
  const { data } = await sb.from('dispositivos').select('id,nombre,activo,ultimo,creado').eq('activo', true).order('ultimo', { ascending: false });
  $('#disp-lista').innerHTML = (data || []).map((d) => `<div class="b-doc"><div class="b-doc-cab"><b>${d.id === E.dispositivoId ? '📍 ' : '💻 '}${esc(d.nombre)}</b><small>${d.id === E.dispositivoId ? 'Este dispositivo' : 'Último uso: ' + new Date(d.ultimo).toLocaleString('es-PE', { dateStyle: 'short', timeStyle: 'short' })}</small>${d.id === E.dispositivoId ? '' : `<button class="boton" type="button" data-cerrar-disp="${d.id}">Cerrar sesión ahí</button>`}</div></div>`).join('') || '<p class="nota">No hay dispositivos.</p>';
}
$('#ver-dispositivos').addEventListener('click', () => { $('#menu-usuario').classList.add('oculto'); abrirDispositivos(); });
$('#disp-lista').addEventListener('click', async (e) => {
  const id = e.target.dataset.cerrarDisp; if (!id) return;
  if (!confirm('¿Cerrar la sesión de Elio en ese dispositivo?')) return;
  const { error } = await sb.rpc('elio_cerrar_dispositivo', { d: Number(id) });
  if (error) return toast('No se pudo cerrar.');
  toast('Sesión cerrada en ese dispositivo ✔');
  if (!E.dispositivoId) { if (await registrarDispositivo()) { $('#dispositivos').classList.add('oculto'); cargarEstado(); return; } }
  abrirDispositivos();
});

// ---------- Compartir Ultra (2 personas) ----------
(() => { const c = new URLSearchParams(location.search).get('invitacion'); if (c) { try { sessionStorage.setItem('elio_invitacion', c); } catch (e) {} history.replaceState(null, '', location.pathname); } })();
async function aceptarInvitacionPendiente() {
  let c = null; try { c = sessionStorage.getItem('elio_invitacion'); } catch (e) {}
  if (!c || !sb || !E.sesion) return;
  try { sessionStorage.removeItem('elio_invitacion'); } catch (e) {}
  const { error } = await sb.rpc('elio_aceptar_ultra', { codigo: c });
  toast(error ? error.message : '¡Listo! Ya compartes Elio Ultra 🎉 Tienes tu propia cuenta y tu espacio privado.');
}
async function abrirCompartir() {
  $('#menu-usuario').classList.add('oculto'); $('#compartir').classList.remove('oculto');
  const { data: c } = await sb.rpc('elio_mi_compartido');
  let html;
  if (c && !c.soy_titular) html = `<p>Compartes el plan Ultra de <b>${esc(c.titular_nombre || 'otra persona')}</b>.</p><button class="boton" type="button" id="comp-salir">Dejar de compartir</button>`;
  else if (c && c.estado === 'activa') html = `<p>Compartes tu Ultra con <b>${esc(c.invitado_nombre || c.correo)}</b> (${esc(c.correo)}).</p><button class="boton" type="button" id="comp-salir">Quitar a esta persona</button>`;
  else html = `${c && c.estado === 'pendiente' ? `<p class="nota">Invitación enviada a <b>${esc(c.correo)}</b>. Esperando que la acepte.</p>` : ''}
    <form id="comp-form" class="a-fila"><input id="comp-correo" type="email" required maxlength="200" placeholder="Correo de la otra persona" aria-label="Correo"><button class="boton principal" type="submit">${c ? 'Reenviar o cambiar' : 'Invitar'}</button></form>
    ${c ? '<button class="boton" type="button" id="comp-salir">Cancelar invitación</button>' : ''}`;
  $('#comp-cuerpo').innerHTML = html;
}
$('#ver-compartir').addEventListener('click', abrirCompartir);
$('#comp-cuerpo').addEventListener('submit', async (e) => {
  e.preventDefault();
  const { error } = await sb.rpc('elio_invitar_ultra', { correo: $('#comp-correo').value });
  if (error) return toast(error.message);
  toast('Invitación enviada por correo ✔'); abrirCompartir();
});
$('#comp-cuerpo').addEventListener('click', async (e) => {
  if (e.target.id !== 'comp-salir') return;
  if (!confirm('¿Seguro? La otra persona vuelve a su propio plan.')) return;
  const { error } = await sb.rpc('elio_salir_ultra');
  if (error) return toast('No se pudo completar.');
  toast('Listo ✔'); abrirCompartir(); cargarEstado();
});

// ---------- Créditos: medidor visible ----------
const horaCorta = (t) => t ? new Date(t).toLocaleTimeString('es-PE', { hour: '2-digit', minute: '2-digit' }) : '';
const diaCorto = (t) => t ? new Date(t).toLocaleDateString('es-PE', { weekday: 'long', day: 'numeric', month: 'short' }) : '';
function pintarCreditos() {
  const c = E.cred;
  if (!c || E.invitado) { $('#medidor').textContent = ''; return; }
  const quedanV = Math.max(0, c.ventana_max - c.ventana_usado), quedanS = Math.max(0, c.semana_max - c.semana_usado);
  const quedan = Math.min(quedanV, quedanS);
  const renueva = quedanS < quedanV ? `se renueva el ${diaCorto(c.semana_renueva)}` : (c.ventana_renueva ? `se renueva a las ${horaCorta(c.ventana_renueva)}` : 'ventana de 5 horas');
  $('#medidor').textContent = (c.plan === 'libre' && E.motor === 'orbita')
    ? `🪐 Pro 3.1 · probadita: te quedan ${c.probadita_restante} de 3 esta semana — `
    : `${MOTORES[E.motor][0]} · te quedan ${quedan} créditos · ${renueva} — `;
  $('#medidor').classList.toggle('poco', quedan < MOTORES[E.motor][1] * 3);
  $('#cupos').innerHTML = barrasUso(['v', 's']) + '<button type="button" class="enlace ver-uso-lat">📊 Ver todo mi uso</button>';
  $('#cupos .ver-uso-lat')?.addEventListener('click', abrirUso);
  avisarCupos();
}

// ---------- Mi uso: créditos e imágenes (SQL 42) ----------
const horaLima = (t) => new Date(t).toLocaleTimeString('es-PE', { timeZone: 'America/Lima', hour: '2-digit', minute: '2-digit', hour12: false });
const renuevaLunes = (t) => `Se renueva el ${new Date(t).toLocaleDateString('es-PE', { timeZone: 'America/Lima', weekday: 'long', day: 'numeric' })} a las ${horaLima(t)}`;
function listaCupos() {
  const c = E.cred, im = E.imagenes, l = [];
  if (c) {
    l.push({ id: 'v', nombre: 'Créditos (5 horas)', usado: c.ventana_usado, max: c.ventana_max, renueva: c.ventana_renueva, pie: c.ventana_renueva ? `Se renuevan a las ${horaLima(c.ventana_renueva)}` : 'Ventana libre' });
    l.push({ id: 's', nombre: 'Créditos de esta semana', usado: c.semana_usado, max: c.semana_max, renueva: c.semana_renueva, pie: renuevaLunes(c.semana_renueva) });
  }
  if (im && IMAGENES_ON) {
    l.push({ id: 'id', nombre: 'Imágenes hoy', usado: im.dia.usadas, max: im.dia.tope, renueva: im.dia.renueva, pie: `Se renueva a las ${horaLima(im.dia.renueva)}` });
    l.push({ id: 'is', nombre: 'Imágenes esta semana', usado: im.semana.usadas, max: im.semana.tope, renueva: im.semana.renueva, pie: renuevaLunes(im.semana.renueva) });
    if (im.bolsa?.tope > 0) l.push({ id: 'ib', nombre: 'Diseños Pro del mes (sin créditos)', usado: im.bolsa.usadas, max: im.bolsa.tope, renueva: im.bolsa.renueva, pie: `Se renueva el ${new Date(im.bolsa.renueva).toLocaleDateString('es-PE', { timeZone: 'America/Lima', day: 'numeric', month: 'long' })}` });
    if (im.alta?.tope > 0) l.push({ id: 'ia', nombre: 'Imagen Pro alta', usado: im.alta.usadas, max: im.alta.tope, renueva: im.alta.renueva, pie: renuevaLunes(im.alta.renueva) });
  }
  return l;
}
function barrasUso(solo) {
  return listaCupos().filter((q) => !solo || solo.includes(q.id)).map((q) => `<div class="cupo">${esc(q.nombre)}: te quedan ${Math.max(0, q.max - q.usado)} de ${q.max}<div class="b"><i style="width:${q.max ? Math.min(100, (q.usado / q.max) * 100) : 0}%"></i></div><small>${esc(q.pie)}</small></div>`).join('');
}
// Un aviso al llegar al 80 % y otro al 100 % de cada cupo, una sola vez por ventana (la clave incluye la fecha de renovación)
function avisarCupos() {
  try {
    const pendientes = [];
    for (const q of listaCupos()) {
      if (!q.max) continue;
      const nivel = q.usado >= q.max ? 100 : q.usado / q.max >= 0.8 ? 80 : 0;
      if (!nivel) continue;
      const clave = `elio-aviso-cupo-${q.id}-${nivel}-${q.renueva || 'libre'}`;
      if (!leerLS(clave)) pendientes.push({ clave, nivel, q });
    }
    pendientes.sort((a, b) => b.nivel - a.nivel);
    const p = pendientes[0]; if (!p) return;
    ponerLS(p.clave, '1');
    toast(p.nivel === 100 ? `Llegaste al límite: ${p.q.nombre.toLowerCase()}. ${p.q.pie}.` : `Ya usaste el 80 % de: ${p.q.nombre.toLowerCase()}. Te quedan ${Math.max(0, p.q.max - p.q.usado)}.`);
  } catch (e) { /* los avisos nunca cortan la app */ }
}
async function abrirUso() {
  if (!E.sesion && !DEMO) return pedirCuenta('Crea tu cuenta para ver tu uso.');
  $('#menu-usuario').classList.add('oculto'); cerrarLateral();
  $('#uso').classList.remove('oculto');
  await refrescarUso();
  $('#uso-cuerpo').innerHTML = barrasUso() || '<p class="nota">Todavía no hay datos de uso.</p>';
}
async function refrescarUso() {
  if (!sb || DEMO) return;
  const { data } = await sb.rpc('elio_mi_uso');
  if (data?.creditos) E.cred = data.creditos;
  if (data?.imagenes) guardarImagenes(data.imagenes);
  pintarCreditos();
}
$('#ver-uso').addEventListener('click', abrirUso);

// ---------- Mi código y canjes (R-248 v2): pases de un solo uso para invitar y canje de un código (sin WhatsApp) ----------
const CANJE_RE = /^[A-Z]{4}-[A-Z0-9]{4,10}$/;
const normalizarCanje = (v) => String(v || '').toUpperCase().replace(/\s+/g, '').slice(0, 20);
(() => { const c = normalizarCanje(new URLSearchParams(location.search).get('canje')); if (c) { try { sessionStorage.setItem('elio_canje', c); } catch (e) {} } if (location.search.includes('canje=')) history.replaceState(null, '', location.pathname); })();
const MOTIVOS_CANJE = {
  no_valido: 'Este código no se puede usar.',
  ya_usado: 'Este pase ya se usó o ya tuviste una prueba en este equipo o cuenta.',
  agotado_mes: 'Este mes ya no hay pruebas disponibles.',
  requiere_tarjeta: 'Para empezar tu prueba registra tu tarjeta (muy pronto).',
  pausado: 'Los códigos de canje están en pausa por ahora.',
  intentos: 'Probaste muchas veces. Intenta de nuevo en una hora.',
  otro: 'No se pudo canjear ahora. Intenta más tarde.',
};
const fechaCorta = (iso) => new Date(iso).toLocaleDateString('es-PE', { day: '2-digit', month: '2-digit' });
async function llamarCanje(cuerpo) {
  const { data } = await sb.auth.getSession();
  const r = await fetch(`${CFG.SUPABASE_URL}/functions/v1/elio-canje`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', apikey: CFG.SUPABASE_KEY, 'x-elio-dispositivo': idDispositivo(), Authorization: `Bearer ${data.session?.access_token}` },
    body: JSON.stringify(cuerpo),
  });
  return r.json().catch(() => ({}));
}
const nombrePlanPrueba = (p) => (p?.plan === 'pro' ? 'Pro' : 'Ultra');
function pintarPruebaCanje() {
  const p = E.pruebaCanje;
  if (!p?.hasta || new Date(p.hasta) <= new Date()) return;
  $('#plan-nombre').textContent = nombrePlanPrueba(p) + ' (prueba hasta ' + fechaCorta(p.hasta) + ')';
  $('#plan-vence').textContent = '';
}
function elMc(tag, texto, clase) { const e = document.createElement(tag); if (texto != null) e.textContent = texto; if (clase) e.className = clase; return e; }
// Rasgos estables del equipo (iguales en Chrome y en Opera); el servidor los convierte en una huella cifrada
function rasgosEquipo() {
  const n = navigator, s = screen, r = {};
  try { r.pantalla = [s.width, s.height, s.colorDepth].join('x'); } catch (e) {}
  try { r.zona = Intl.DateTimeFormat().resolvedOptions().timeZone || ''; } catch (e) {}
  r.plataforma = String(n.platform || '').slice(0, 60);
  if (Number.isFinite(n.hardwareConcurrency)) r.nucleos = n.hardwareConcurrency;
  if (Number.isFinite(n.deviceMemory)) r.memoria = n.deviceMemory;
  if (Number.isFinite(n.maxTouchPoints)) r.toques = n.maxTouchPoints;
  r.idiomas = Array.from(n.languages || [n.language || '']).slice(0, 5).map((x) => String(x).slice(0, 20));
  try {
    const gl = document.createElement('canvas').getContext('webgl');
    const ext = gl && gl.getExtension('WEBGL_debug_renderer_info');
    if (ext) r.grafica = String(gl.getParameter(ext.UNMASKED_RENDERER_WEBGL) || '').slice(0, 120);
  } catch (e) {}
  return r;
}
// Id al azar de este navegador, guardado en localStorage
function idNavegador() {
  const RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
  try {
    let v = localStorage.getItem('elio_nav_id');
    if (!RE.test(v || '')) { v = crypto.randomUUID(); localStorage.setItem('elio_nav_id', v); }
    return v;
  } catch (e) { return crypto.randomUUID(); }
}
async function pintarMiCodigo() {
  const cuerpo = $('#mc-cuerpo'); cuerpo.replaceChildren(elMc('p', 'Cargando…', 'nota'));
  const j = await llamarCanje({ accion: 'estado' }).catch(() => ({}));
  if (j.prueba) E.pruebaCanje = j.prueba;
  const nodos = [];
  if (!j || j.error || j.mensaje || typeof j.puede_invitar !== 'boolean') { nodos.push(elMc('p', 'No se pudo cargar ahora. Intenta más tarde.', 'nota')); cuerpo.replaceChildren(...nodos); return; }
  if (j.activo === false) nodos.push(elMc('p', 'Los canjes están en pausa por ahora.', 'nota'));
  if (j.puede_invitar) {
    if (j.aviso) nodos.push(elMc('p', j.aviso, 'nota'));
    for (const p of (Array.isArray(j.pases) ? j.pases : [])) {
      const cod = String(p.codigo || '');
      const fila = elMc('div', null, 'a-fila'); fila.style.cssText = 'align-items:center;gap:8px;margin:6px 0;flex-wrap:wrap';
      const g = elMc('b', cod); g.style.cssText = 'font-size:18px;letter-spacing:1px';
      const est = p.estado === 'libre' ? 'Libre' : p.estado === 'usado' ? 'Usado' : 'Vencido';
      fila.append(g, elMc('span', est, 'nota'));
      if (p.estado === 'libre') {
        const bc = elMc('button', 'Copiar', 'boton'); bc.type = 'button';
        bc.addEventListener('click', async () => { try { await navigator.clipboard.writeText(cod); toast('Código copiado ✔'); } catch (e) { toast('No se pudo copiar.'); } });
        const bw = elMc('a', 'Compartir por WhatsApp', 'boton principal'); bw.target = '_blank'; bw.rel = 'noopener';
        bw.href = 'https://wa.me/?text=' + encodeURIComponent(`Te invito a probar Elio Pro 7 días gratis: https://elio.flexgogroup.com/?canje=${cod}`);
        fila.append(bc, bw);
      }
      nodos.push(fila);
    }
    if (Number.isFinite(j.restantes_mes)) nodos.push(elMc('p', `Te quedan ${j.restantes_mes} este mes` + (j.renueva ? ' · se renuevan el ' + fechaCorta(j.renueva) : ''), 'nota'));
    nodos.push(elMc('p', 'Cada pase se usa una sola vez. Tu amigo prueba Elio Pro 7 días gratis; tú ganas +200 créditos cuando él paga su primer mes (vencen a los 90 días).', 'nota'));
  } else {
    nodos.push(elMc('p', 'Los pases para invitar se activan cuando llevas 30 días con Elio Pro o Ultra pagado.'));
    nodos.push(elMc('p', 'Así funciona: tu amigo prueba Elio Pro 7 días gratis y tú ganas +200 créditos cuando él paga su primer mes.', 'nota'));
  }
  if (j.premios?.saldo > 0) nodos.push(elMc('p', `Tus créditos de premio: ${j.premios.saldo}` + (j.premios.vence ? ' · vencen el ' + fechaCorta(j.premios.vence) : '')));
  if (j.prueba?.hasta && new Date(j.prueba.hasta) > new Date()) nodos.push(elMc('p', 'Tu prueba de Elio ' + nombrePlanPrueba(j.prueba) + ' dura hasta el ' + fechaCorta(j.prueba.hasta) + '.'));
  cuerpo.replaceChildren(...nodos);
  pintarPruebaCanje();
}
async function abrirMiCodigo(precargado) {
  if (!E.sesion && !DEMO) return pedirCuenta('Crea tu cuenta para tener tu código.');
  $('#menu-usuario').classList.add('oculto'); cerrarLateral();
  $('#mi-codigo').classList.remove('oculto');
  $('#mc-msg').textContent = '';
  $('#mc-canje').value = precargado || '';
  if (!sb || DEMO) { $('#mc-cuerpo').replaceChildren(elMc('p', 'No disponible en la demostración.', 'nota')); return; }
  await pintarMiCodigo();
}
function abrirCanjePendiente() {
  let c = null; try { c = sessionStorage.getItem('elio_canje'); } catch (e) {}
  if (!c || !sb || !E.sesion || DEMO) return;
  try { sessionStorage.removeItem('elio_canje'); } catch (e) {}
  abrirMiCodigo(c);
}
$('#ver-codigo').addEventListener('click', () => abrirMiCodigo(''));
$('#mc-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  const msg = $('#mc-msg'); msg.textContent = '';
  const c = normalizarCanje($('#mc-canje').value); $('#mc-canje').value = c;
  if (!CANJE_RE.test(c)) { msg.textContent = 'Este código no se puede usar.'; return; }
  const btn = $('#mc-btn'); btn.disabled = true;
  try {
    const j = await llamarCanje({ accion: 'canjear', codigo: c, equipo: rasgosEquipo(), navegador_id: idNavegador() });
    if (j.ok) {
      const nom = j.plan === 'pro' ? 'Pro' : 'Ultra', ok = '¡Listo! Tienes Elio ' + nom + ' hasta el ' + (j.hasta ? fechaCorta(j.hasta) : '—') + '.';
      msg.textContent = ok;
      if (j.hasta) E.pruebaCanje = { hasta: j.hasta, plan: j.plan === 'pro' ? 'pro' : 'ultra' };
      await cargarEstado(); pintarMiCodigo().then(() => { msg.textContent = ok; });
    } else msg.textContent = MOTIVOS_CANJE[j.motivo] || MOTIVOS_CANJE.otro;
  } catch (err) { msg.textContent = MOTIVOS_CANJE.otro; }
  finally { btn.disabled = false; }
});

// Guarda los cupos de imágenes; «pro_disponible» solo lo informa el servidor al crear o pedir una imagen: si el valor nuevo no lo trae, se conserva el anterior
function guardarImagenes(nuevo) {
  if (!nuevo) return;
  const pd = nuevo.pro_disponible ?? E.imagenes?.pro_disponible;
  E.imagenes = pd === undefined ? nuevo : { ...nuevo, pro_disponible: pd };
}
// Si el nivel guardado ya no lo permite el plan actual, vuelve a «Automático»
function ajustarMotor() {
  if (E.motor === 'auto' || permitidosAhora().includes(E.motor)) return;
  E.motor = 'auto'; try { localStorage.setItem('elio_motor', 'auto'); } catch {}
  pintarMotor();
}
// ---------- Crear imágenes: se crean directo (sin tarjeta de confirmación); cupos y créditos solo en «Mi uso» ----------
const PASOS_IMAGEN = ['Pensando la escena…', 'Pintando los detalles…', 'Últimos retoques…'];
// Ultra usa la calidad básica, salvo que el pedido diga «alta calidad», «pro» o «profesional» (y haya proveedor pro)
function calidadParaPedido(texto) {
  const im = E.imagenes;
  return im?.plan === 'ultra' && im.pro_disponible && /alta calidad|\bpro\b|profesional/i.test(texto || '') ? 'pro' : null;
}
// Crea la imagen de inmediato dentro de un contenedor y lo va llenando: animación, imagen o mensaje amable
function crearImagenDirecto(prompt, d) {
  d = d || document.createElement('div'); d.className = 'tarjeta-img';
  const texto = (prompt || '').trim();
  if (DEMO) { d.innerHTML = '<div class="ti-estado" role="status">Esto es una demostración: crear imágenes funciona con tu cuenta.</div>'; return d; }
  d.innerHTML = '<div class="ti-espera" role="status" aria-live="polite"><div class="ti-cuadro"><span>Creando tu imagen…</span></div><p class="ti-paso nota"></p></div>';
  const paso = d.querySelector('.ti-paso'); let n = 0; paso.textContent = PASOS_IMAGEN[0];
  const reloj = setInterval(() => {
    if (!d.isConnected) return clearInterval(reloj);
    n = Math.min(n + 1, PASOS_IMAGEN.length - 1); paso.textContent = PASOS_IMAGEN[n];
  }, 6000);
  const fallo = (msg, cupo) => {
    clearInterval(reloj);
    d.innerHTML = '<div class="ti-estado" role="status"></div>';
    d.firstChild.textContent = msg || 'No pude crear la imagen. Inténtalo de nuevo en un momento.';
    if (cupo) { const bt = document.createElement('button'); bt.type = 'button'; bt.className = 'boton'; bt.textContent = 'Ver Mi uso'; bt.onclick = abrirUso; d.append(bt); }
    abajo();
  };
  (async () => {
    try {
      const s = (await sb.auth.getSession()).data;
      const cal = calidadParaPedido(texto);
      const res = await fetch(`${CFG.SUPABASE_URL}/functions/v1/elio-agente`, { method: 'POST', headers: { 'Content-Type': 'application/json', apikey: CFG.SUPABASE_KEY, 'x-elio-dispositivo': idDispositivo(), Authorization: `Bearer ${s.session.access_token}` }, body: JSON.stringify({ tarea: 'imagen', prompt: texto, ...(cal ? { calidad: cal } : {}) }) });
      const r = await res.json().catch(() => ({}));
      if (!res.ok) {
        if (res.status === 503 && r.codigo === 'muy_pronto') return fallo('Crear imágenes llega muy pronto.');
        fallo(r.mensaje, r.codigo === 'cupo');
        if (r.mejora) abrirMejora(r.mensaje); if (r.codigo === 'dispositivo') abrirDispositivos(r.mensaje);
        return;
      }
      clearInterval(reloj);
      if (r.estado) E.cred = r.estado;
      if (r.imagenes) guardarImagenes(r.imagenes);
      pintarCreditos();
      const img = document.createElement('img'); img.className = 'ti-img ti-nueva'; img.alt = 'Imagen creada por Elio: ' + texto.slice(0, 120);
      img.onload = () => {
        d.innerHTML = '';
        const acc = document.createElement('div'); acc.className = 'acciones acc-ia';
        const des = btnIco('i-bajar', 'Descargar', () => descargarImagen(r.url, r.id));
        const si = btnIco('i-pulgar-si', 'Me sirvió'), no = btnIco('i-pulgar-no', 'No me sirvió');
        const votar = async (bt, util) => {
          if (acc.dataset.hecho) return;
          const { error } = await sb.rpc('elio_valorar_imagen', { id: r.id, util });
          if (error) return toast('No se pudo guardar. Inténtalo de nuevo.');
          acc.dataset.hecho = '1'; bt.classList.add('activo'); si.disabled = no.disabled = true; toast('¡Gracias! 💙');
        };
        si.onclick = () => votar(si, true); no.onclick = () => votar(no, false);
        acc.append(des, si, no);
        d.append(img, acc); abajo();
      };
      img.onerror = () => fallo('La imagen se creó, pero no pude mostrarla. Revisa «Mi uso» o inténtalo de nuevo.');
      img.src = r.url;
    } catch {
      fallo('Se cortó la conexión. Si no salió la imagen, no se cobró.');
    }
  })();
  return d;
}
async function descargarImagen(url, id) {
  try {
    const blob = await (await fetch(url)).blob();
    const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = `elio-imagen-${id || Date.now()}.png`;
    document.body.append(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 4000);
  } catch { window.open(url, '_blank', 'noopener'); }
}

// ---------- Encuesta (una sola vez, se puede cerrar) ----------
function contarParaEncuesta() {
  if (DEMO || leerLS('elio_encuesta') || E.cred?.encuesta) return;
  const n = Number(leerLS('elio_mensajes_enc') || 0) + 1; ponerLS('elio_mensajes_enc', String(n));
  if (n >= 2) setTimeout(() => $('#encuesta').classList.remove('oculto'), 1500);
}
async function cerrarEncuesta() {
  $('#encuesta').classList.add('oculto'); ponerLS('elio_encuesta', 'cerrada');
  if (sb && E.sesion) sb.rpc('elio_encuesta_cerrar');
}
$('#enc-cerrar').addEventListener('click', cerrarEncuesta);
$('#enc-no').addEventListener('click', cerrarEncuesta);
$$('.enc-op').forEach((g) => g.addEventListener('change', (e) => {
  const max = Number(g.dataset.max); const marcados = g.querySelectorAll('input:checked');
  if (max > 1 && marcados.length > max) { e.target.checked = false; toast(`Puedes marcar hasta ${max}.`); }
}));
$('#enc-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  const val = (gr) => [...$(`[data-grupo=${gr}]`).querySelectorAll('input:checked')].map((i) => i.value);
  const r = { usa: val('usa'), para: val('para'), falta: val('falta'), pagaria: val('pagaria')[0] || null, comentario: $('#enc-comentario').value.trim(), vincular: $('#enc-vincular').checked };
  if (!r.usa.length && !r.para.length && !r.falta.length && !r.pagaria) return toast('Marca al menos una respuesta.');
  if (sb && !DEMO) { const { error } = await sb.rpc('elio_encuesta_responder', r); if (error) return toast(error.message); }
  $('#encuesta').classList.add('oculto'); ponerLS('elio_encuesta', 'hecha'); toast('¡Gracias! Tus respuestas nos ayudan a mejorar Elio ✔');
});
$('#b-modos').addEventListener('click', (e) => { e.stopPropagation(); $('#niveles').classList.toggle('oculto'); });
$('#chip-modo').addEventListener('click', (e) => { e.stopPropagation(); $('#niveles').classList.toggle('oculto'); });
$$('[data-pronto]').forEach((b) => b.addEventListener('click', () => toast(`${b.dataset.pronto}: muy pronto en Elio.`)));
$('#campana').addEventListener('click', () => toast('No tienes notificaciones nuevas.'));
$('#apps').addEventListener('click', (e) => { e.stopPropagation(); $('#menu-apps').classList.toggle('oculto'); });
$('#tarjeta-usuario').addEventListener('click', (e) => { e.stopPropagation(); $('#menu-usuario').classList.toggle('oculto'); });
addEventListener('click', (e) => {
  if (!e.target.closest('#niveles')) $('#niveles').classList.add('oculto');
  if (!e.target.closest('#menu-apps')) $('#menu-apps').classList.add('oculto');
  if (!e.target.closest('#menu-usuario')) $('#menu-usuario').classList.add('oculto');
});
addEventListener('keydown', (e) => { if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') { e.preventDefault(); nuevoChat(); $('#texto').focus(); } });
$('#m-inicio').addEventListener('click', () => { nuevoChat(); });

// Adjuntos
$('#archivo').addEventListener('change', async (e) => {
  const f = e.target.files[0]; e.target.value = ''; if (!f) return;
  if (E.invitado) return pedirCuenta('Crea tu cuenta para subir archivos.');
  if (f.size > 10 * 1024 * 1024) return toast('El archivo pesa más de 10 MB.');
  if (f.type.startsWith('image/')) return adjuntarFoto(f, f.name);
  if ((E.estado?.plan || 'libre') === 'libre') { toast('En el plan Libre puedes subir fotos (3 por semana). PDF, Word y Excel están en ' + NOMBRE_PLAN.impulso + ', Pro y Ultra.'); return abrirPlanes(); }
  // Adjuntos 2: Word, Excel y texto. El servidor revisa el tipo real y lo convierte a texto.
  const ext = (f.name.split('.').pop() || '').toLowerCase();
  const TIPO_EXT = { docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', txt: 'text/plain', csv: 'text/csv', md: 'text/markdown' };
  if (TIPO_EXT[ext]) {
    const esTexto = ['txt', 'csv', 'md'].includes(ext);
    if (f.size > (esTexto ? 1 : 5) * 1024 * 1024) return toast(esTexto ? 'El archivo de texto pesa más de 1 MB.' : 'Word y Excel: máximo 5 MB.');
    const datos = await new Promise((ok, mal) => { const r = new FileReader(); r.onload = () => ok(String(r.result).split(',')[1]); r.onerror = mal; r.readAsDataURL(f); });
    E.adjunto = { tipo: TIPO_EXT[ext], nombre: f.name.slice(0, 100), datos };
    $('#adjunto-nombre').textContent = `📎 ${f.name} · Elio lo leerá como texto (gasta créditos según lo largo)`; $('#adjunto-vista').classList.remove('oculto');
    return;
  }
  if (['doc', 'xls', 'ppt', 'pptx'].includes(ext)) return toast('Guarda el archivo como .docx (Word) o .xlsx (Excel) y súbelo de nuevo.');
  if (f.type === 'application/pdf') {
    // Modo MarkItDown: el PDF se convierte a texto UNA vez y se guarda en tu Biblioteca; en el chat solo viajan los fragmentos que sirven.
    $('#adjunto-nombre').textContent = '📎 Leyendo ' + f.name + '…'; $('#adjunto-vista').classList.remove('oculto');
    try {
      const ruta = `${E.sesion.user.id}/${crypto.randomUUID()}.pdf`;
      const { error } = await sb.storage.from('biblioteca').upload(ruta, f, { contentType: 'application/pdf', upsert: false });
      if (error) throw new Error('No se pudo subir el PDF. Inténtalo de nuevo.');
      const j = await llamarBiblioteca({ accion: 'procesar', ruta, nombre: f.name });
      E.adjunto = { documento: j.documento.id, nombre: j.documento.nombre };
      $('#adjunto-nombre').textContent = `📎 ${f.name} · ${j.documento.paginas} pág. · listo (también queda en tu Biblioteca)`;
    } catch (err) { quitarAdjunto(); toast(err.message); }
    return;
  }
  const datos = await new Promise((ok, mal) => { const r = new FileReader(); r.onload = () => ok(String(r.result).split(',')[1]); r.onerror = mal; r.readAsDataURL(f); });
  E.adjunto = { tipo: f.type, nombre: f.name.slice(0, 100), datos };
  $('#adjunto-nombre').textContent = '📎 ' + f.name; $('#adjunto-vista').classList.remove('oculto');
});
function quitarAdjunto() { E.adjunto = null; $('#adjunto-vista').classList.add('oculto'); }
// Fotos: se achican en el navegador (1600 px, JPG) antes de subir. En Libre: 3 por semana y máximo 2 MB.
async function adjuntarFoto(blob, nombre) {
  if (!blob) return;
  if (E.invitado) return pedirCuenta('Crea tu cuenta gratis para subir fotos.');
  const libre = (E.estado?.plan || 'libre') === 'libre';
  let quedan = null;
  if (libre && sb && !DEMO) {
    const { data } = await sb.rpc('elio_mis_fotos_libre');
    quedan = typeof data === 'number' ? data : null;
    if (quedan === 0) { toast('Ya usaste tus 3 fotos gratis de esta semana. Vuelven el lunes, o pasa a ' + NOMBRE_PLAN.impulso + '.'); return abrirPlanes(); }
  }
  try {
    const gif = blob.type === 'image/gif' && !libre;
    const f = gif ? null : await achicarFoto(blob);
    const datos = gif ? await new Promise((ok, mal) => { const r = new FileReader(); r.onload = () => ok(String(r.result).split(',')[1]); r.onerror = mal; r.readAsDataURL(blob); }) : f.base64;
    if (libre && datos.length > 2_800_000) return toast('La foto es muy pesada para el plan Libre (máximo 2 MB).');
    const nom = String(nombre || 'foto.jpg').replace(/\.[a-z0-9]+$/i, '') + (gif ? '.gif' : '.jpg');
    E.adjunto = { tipo: gif ? 'image/gif' : 'image/jpeg', nombre: nom.slice(0, 100), datos };
    $('#adjunto-nombre').textContent = '📎 ' + nom + (quedan !== null ? ` · fotos gratis esta semana: ${quedan} de 3 (esta usa 1)` : '');
    $('#adjunto-vista').classList.remove('oculto');
  } catch (err) { toast(err.message || 'No se pudo leer la foto.'); }
}
$('#b-camara').addEventListener('click', async () => {
  if (E.invitado) return pedirCuenta('Crea tu cuenta gratis para tomar fotos.');
  adjuntarFoto(await tomarFoto(), 'foto-camara');
});
$('#quitar-adjunto').addEventListener('click', quitarAdjunto);

function guardarRestantes() { try { localStorage.setItem('elio_restantes_' + new Date().toDateString(), String(E.restantes)); } catch (e) {} }

// ---------- Planes y pago ----------
function abrirPlanes() {
  $$('.tarjeta').forEach((t) => t.classList.toggle('actual', t.dataset.plan === (E.estado?.plan || 'libre')));
  $('#planes').classList.remove('oculto');
}
$('#ver-planes').addEventListener('click', abrirPlanes);
let planElegido = null;
$$('[data-comprar]').forEach((b) => b.addEventListener('click', () => {
  if (E.estado?.pago_pendiente) { toast('Ya tienes un pago en revisión. Te avisamos al activarlo.'); return; }
  planElegido = b.dataset.comprar;
  $('#pago-plan').textContent = NOMBRE_PLAN[planElegido]; $('#pago-monto').textContent = PRECIOS[planElegido].toFixed(2);
  $('#pago-aviso').textContent = ''; $('#planes').classList.add('oculto'); $('#pago').classList.remove('oculto');
}));
$('#f-pago').addEventListener('submit', async (e) => {
  e.preventDefault();
  const op = e.target.operacion.value.replace(/\s/g, '');
  if (!/^[0-9A-Za-z-]{4,30}$/.test(op)) { $('#pago-aviso').textContent = 'Revisa el número de operación.'; return; }
  if (sb) {
    const { error } = await sb.from('pagos').insert({ usuario: E.sesion.user.id, plan: planElegido, meses: 1, monto: PRECIOS[planElegido], operacion: op });
    if (error) { $('#pago-aviso').textContent = 'No se pudo enviar. Inténtalo de nuevo.'; return; }
  }
  e.target.reset(); $('#pago').classList.add('oculto');
  toast('¡Gracias! Revisamos tu pago y activamos tu plan muy pronto.'); cargarEstado();
});
$$('[data-cerrar]').forEach((b) => b.addEventListener('click', () => b.closest('.modal').classList.add('oculto')));
$$('.modal').forEach((m) => m.addEventListener('click', (e) => { if (e.target === m && m.id !== 'nueva-clave') m.classList.add('oculto'); }));
addEventListener('keydown', (e) => { if (e.key === 'Escape') $$('.modal').forEach((m) => m.id !== 'nueva-clave' && m.classList.add('oculto')); });

// ---------- Trabajos académicos: referencias reales en APA 7, Vancouver e ISO 690 (sin IA) ----------
const TOPE_REF = { libre: 10, impulso: 300, pro: 300, ultra: 1000 };
const it = (x) => `<i>${esc(x)}</i>`;
function autoresDe(txt) {
  return String(txt || '').split('\n').map((l) => l.trim()).filter(Boolean).map((l) => {
    const [ap, ...rest] = l.split(',');
    const nom = rest.join(',').trim();
    return nom ? { ap: ap.trim(), nom } : { org: ap.trim() };
  });
}
const iniciales = (nom, punto = true) => nom.split(/[\s-]+/).filter(Boolean).map((n) => n[0].toUpperCase() + (punto ? '.' : '')).join(punto ? ' ' : '');
function autoresAPA(l) {
  const f = l.map((a) => a.org ? esc(a.org) : `${esc(a.ap)}, ${iniciales(a.nom)}`);
  if (!f.length) return '';
  if (f.length === 1) return f[0];
  if (f.length <= 20) return f.slice(0, -1).join(', ') + ', &amp; ' + f[f.length - 1];
  return f.slice(0, 19).join(', ') + ', . . . ' + f[f.length - 1];
}
function autoresVan(l) {
  const f = l.map((a) => a.org ? esc(a.org) : `${esc(a.ap)} ${iniciales(a.nom, false)}`);
  return f.length > 6 ? f.slice(0, 6).join(', ') + ', et al' : f.join(', ');
}
function autoresISO(l) {
  return l.map((a) => a.org ? esc(a.org.toUpperCase()) : `${esc(a.ap.toUpperCase())}, ${esc(a.nom)}`).join('; ');
}
const enlace = (u) => { u = String(u || '').trim(); if (!u) return ''; if (/^10\.\d{4,}\//.test(u)) u = 'https://doi.org/' + u; return /^https?:\/\//i.test(u) ? esc(u) : ''; };
const fin = (x) => x && !/[.?!]$/.test(x) ? x + '.' : x;
function formatoRef(tipo, d, estilo) {
  const A = autoresDe(d.autores), anio = esc(d.anio || 's.f.'), T = esc(d.titulo || ''), F = esc(d.fuente || ''), X = esc(d.extra || '');
  const V = esc(d.vol || ''), N = esc(d.num || ''), P = esc(d.pags || ''), U = enlace(d.url);
  if (estilo === 'vancouver') {
    const au = autoresVan(A);
    if (tipo === 'articulo') return `${au ? au + '. ' : ''}${fin(T)} ${F}. ${anio}${V ? ';' + V : ''}${N ? '(' + N + ')' : ''}${P ? ':' + P : ''}.${U ? ' ' + U : ''}`;
    if (tipo === 'capitulo') return `${au ? au + '. ' : ''}${fin(T)} En: ${X}. ${F}; ${anio}.${P ? ' p. ' + P + '.' : ''}${U ? ' ' + U : ''}`;
    if (tipo === 'web') return `${au ? au + '. ' : ''}${T} [Internet]. ${F ? F + '; ' : ''}${anio}. Disponible en: ${U}`;
    if (tipo === 'tesis') return `${au ? au + '. ' : ''}${T} [${X || 'Tesis'}]. ${F}; ${anio}.${U ? ' Disponible en: ' + U : ''}`;
    return `${au ? au + '. ' : ''}${fin(T)} ${F}; ${anio}.${U ? ' ' + U : ''}`;
  }
  if (estilo === 'iso') {
    const au = autoresISO(A);
    if (tipo === 'articulo') return `${au ? au + '. ' : ''}${fin(T)} ${it(d.fuente || '')}. ${anio}${V ? ', vol. ' + V : ''}${N ? ', n.º ' + N : ''}${P ? ', pp. ' + P : ''}.${U ? ' Disponible en: ' + U : ''}`;
    if (tipo === 'capitulo') return `${au ? au + '. ' : ''}${fin(T)} En: ${it(d.extra || '')}. ${F}, ${anio}${P ? ', pp. ' + P : ''}.${U ? ' Disponible en: ' + U : ''}`;
    if (tipo === 'web') return `${au ? au + '. ' : ''}${it(d.titulo || '')} [en línea]. ${F ? F + ', ' : ''}${anio}. Disponible en: ${U}`;
    if (tipo === 'tesis') return `${au ? au + '. ' : ''}${it(d.titulo || '')}. ${X || 'Tesis'}. ${F}, ${anio}.${U ? ' Disponible en: ' + U : ''}`;
    return `${au ? au + '. ' : ''}${it(d.titulo || '')}. ${F}, ${anio}.${U ? ' Disponible en: ' + U : ''}`;
  }
  const au = autoresAPA(A);
  const quien = au ? (/\.$/.test(au) ? au : au + '.') + ' ' : '';
  if (tipo === 'articulo') return `${quien}(${anio}). ${fin(T)} ${it(d.fuente || '')}${V ? ', ' + it(d.vol) : ''}${N ? '(' + N + ')' : ''}${P ? ', ' + P : ''}.${U ? ' ' + U : ''}`;
  if (tipo === 'capitulo') return `${quien}(${anio}). ${fin(T)} En ${it(d.extra || '')}${P ? ' (pp. ' + P + ')' : ''}. ${fin(F)}${U ? ' ' + U : ''}`;
  if (tipo === 'web') return `${quien}(${anio}). ${it(d.titulo || '')}. ${F ? fin(F) + ' ' : ''}${U}`;
  if (tipo === 'tesis') return `${quien}(${anio}). ${it(d.titulo || '')} [${X || 'Tesis'}, ${F}].${U ? ' ' + U : ''}`;
  return `${quien}(${anio}). ${it(d.titulo || '')}. ${fin(F)}${U ? ' ' + U : ''}`;
}
const leerForm = () => ({ autores: $('#r-autores').value, anio: $('#r-anio').value.trim(), titulo: $('#r-titulo').value.trim(), fuente: $('#r-fuente').value.trim(), extra: $('#r-extra').value.trim(), vol: $('#r-vol').value.trim(), num: $('#r-num').value.trim(), pags: $('#r-pags').value.trim(), url: $('#r-url').value.trim() });
const estiloDe = (n) => document.querySelector(`input[name=${n}]:checked`)?.value || 'apa';
function previa() { const d = leerForm(); $('#r-previa').innerHTML = d.titulo ? formatoRef($('#r-tipo').value, d, estiloDe('r-estilo')) : 'Completa los datos para ver la referencia.'; }
['#r-form', '.r-vista'].forEach((sel) => $(sel).addEventListener('input', previa));
$('#r-form').addEventListener('change', previa); $$('input[name=r-estilo]').forEach((r) => r.addEventListener('change', previa));
// ---------- Modo agente (SQL 32): tarea 1, crear presentación. Plan y MÁXIMO de créditos aprobados antes. ----------
const maxCreditosPres = (n) => 8 + n * 2;   // el mismo cálculo que el servidor
let agPublico = 'general', agEsquema = null, agEntrada = null, agTarea = 'presentacion', agLectura = null, agConteo = null;
const MAX_DATOS = 12, INV_MAX = { rapida: 80, completa: 150 }, INV_BUSQ = { rapida: 4, completa: 8 };
$$('[data-tarea]').forEach((b) => b.addEventListener('click', () => {
  agTarea = b.dataset.tarea; $$('[data-tarea]').forEach((x) => x.classList.toggle('on', x === b));
  $('#ag-form').classList.toggle('oculto', agTarea !== 'presentacion'); $('#ag-datos-form').classList.toggle('oculto', agTarea !== 'datos'); $('#ag-inv-form').classList.toggle('oculto', agTarea !== 'investigacion');
  $('#ag-plan').classList.add('oculto'); $('#ag-trabajo').classList.add('oculto'); abrirAgenteCupo();
}));
$$('[data-ag-publico]').forEach((b) => b.addEventListener('click', () => { agPublico = b.dataset.agPublico; $$('[data-ag-publico]').forEach((x) => x.classList.toggle('on', x === b)); }));
async function abrirAgente() {
  if (!E.sesion && !DEMO) return pedirCuenta('Crea tu cuenta para usar el modo agente (parte de ' + NOMBRE_PLAN.impulso + ', Pro y Ultra).');
  cerrarLateral(); $('#agente').classList.remove('oculto');
  if ((E.estado?.plan || 'libre') === 'libre' && !DEMO) $('#ag-cupo').textContent = 'Crear presentaciones es parte de ' + NOMBRE_PLAN.impulso + ' (3 por semana), Pro (6 por semana) y Ultra (10 por semana).';
  else if (!DEMO) { const { data } = await sb.rpc('elio_mi_cupo_agente', { t: 'presentacion' }); if (data) $('#ag-cupo').textContent = `Te quedan ${Math.max(0, data.tope - data.usados)} de ${data.tope} presentaciones esta semana.`; }
  else $('#ag-cupo').textContent = 'Te quedan 3 de 3 presentaciones esta semana.';
  cargarAgente();
}
$('#m-agente').addEventListener('click', abrirAgente);
$('#ag-form').addEventListener('submit', (e) => {
  e.preventDefault();
  const tema = $('#ag-tema').value.trim(); if (tema.length < 4) return toast('Escribe el tema de tu presentación.');
  if ((E.estado?.plan || 'libre') === 'libre' && !DEMO) { toast('El modo agente es parte de ' + NOMBRE_PLAN.impulso + ', Pro y Ultra.'); return abrirPlanes(); }
  const n = Number($('#ag-n').value);
  agEntrada = { tarea: 'presentacion', tema, publico: agPublico, n, base: $('#ag-base').value.trim(), aprobado_max: maxCreditosPres(n) };
  $('#ag-plan-pasos').innerHTML = `<li>Elio arma el esquema: ${n} diapositivas con viñetas y notas para exponer.</li><li>Tú lo revisas y corriges lo que quieras.</li><li>El PowerPoint se arma en tu equipo y lo descargas (abre en PowerPoint, Google Slides o Keynote).</li>`;
  $('#ag-plan-max').textContent = maxCreditosPres(n);
  $$('[data-ag-paso]').forEach((li, i) => { li.textContent = ['Armando el esquema', 'Tu revisión', 'PowerPoint'][i]; });
  $('#ag-plan').classList.remove('oculto'); $('#ag-plan').scrollIntoView({ behavior: 'smooth', block: 'center' });
});
$('#ag-cambiar').addEventListener('click', () => { $('#ag-plan').classList.add('oculto'); $('#ag-tema').focus(); });
function pasoAgente(k) { $$('[data-ag-paso]').forEach((li) => { const n = Number(li.dataset.agPaso); li.classList.toggle('hecho', n < k); li.classList.toggle('activo', n === k); }); }
$('#ag-aprobar').addEventListener('click', async () => {
  if (!agEntrada) return;
  if (agEntrada.tarea === 'investigacion') return correrInvestigacion();
  const btn = $('#ag-aprobar'); btn.disabled = true;
  $('#ag-plan').classList.add('oculto'); $('#ag-trabajo').classList.remove('oculto'); pasoAgente(1);
  $('#ag-esquema').innerHTML = `<p class="nota">${agEntrada.tarea === 'datos' ? 'Elio está escribiendo el informe…' : 'Elio está armando el esquema…'} tarda menos de un minuto.</p>`;
  try {
    let r;
    if (DEMO && agEntrada.tarea === 'datos') { await new Promise((ok) => setTimeout(ok, 700)); r = { resumen: 'Demostración del informe: el archivo está bastante bien, pero hay una fila repetida y la ciudad está escrita de varias formas.', pasos: [{ titulo: 'Quitar filas repetidas', columna: null, por_que: 'Duplican ventas.', como: 'Datos › Quitar duplicados.' }, { titulo: 'Unificar la ciudad', columna: 'Ciudad', por_que: 'Tarapoto aparece de 3 formas.', como: 'Usa =NOMPROPIO(ESPACIOS(B2)).' }], consejo: 'Usa listas desplegables.', creditos: 6 }; }
    else if (DEMO) { await new Promise((ok) => setTimeout(ok, 700)); r = { titulo: agEntrada.tema, subtitulo: 'Presentación de demostración', diapositivas: [{ titulo: 'Introducción', puntos: ['Qué es el tema', 'Por qué importa', 'Qué veremos hoy'], notas: 'Saluda y presenta el tema.' }, { titulo: 'Idea principal', puntos: ['Primer punto clave', 'Segundo punto clave', 'Un ejemplo cercano'], notas: 'Explica con un ejemplo de Tarapoto.' }, { titulo: 'Conclusiones', puntos: ['Lo más importante', 'Una pregunta para el público'], notas: 'Cierra y abre preguntas.' }], creditos: 12 }; }
    else {
      const s = (await sb.auth.getSession()).data;
      const res = await fetch(`${CFG.SUPABASE_URL}/functions/v1/elio-agente`, { method: 'POST', headers: { 'Content-Type': 'application/json', apikey: CFG.SUPABASE_KEY, 'x-elio-dispositivo': idDispositivo(), Authorization: `Bearer ${s.session.access_token}` }, body: JSON.stringify(agEntrada) });
      r = await res.json().catch(() => ({}));
      if (!res.ok) { $('#ag-trabajo').classList.add('oculto'); toast(r.mensaje || 'No se pudo. Inténtalo de nuevo.'); if (r.mejora) abrirMejora(r.mensaje); if (r.codigo === 'dispositivo') abrirDispositivos(r.mensaje); return; }
      if (r.estado) { E.cred = r.estado; pintarCreditos(); }
    }
    toast(`${agEntrada.tarea === 'datos' ? 'Informe listo' : 'Esquema listo'} ✔ Usó ${r.creditos} de ${agEntrada.aprobado_max} créditos como máximo.`);
    if (agEntrada.tarea === 'datos') pintarInforme(r, agConteo); else pintarEsquema(r);
    abrirAgenteCupo(); cargarAgente();
  } catch { $('#ag-esquema').innerHTML = '<p class="error-msg">Se cortó la conexión. Si no salió el esquema, no se cobró.</p>'; }
  finally { btn.disabled = false; }
});
async function abrirAgenteCupo() {
  const nombre = agTarea === 'datos' ? 'revisiones de datos' : agTarea === 'investigacion' ? 'investigaciones' : 'presentaciones';
  if (DEMO) { $('#ag-cupo').textContent = `Te quedan 3 de 3 ${nombre} esta semana.`; return; }
  const { data } = await sb.rpc('elio_mi_cupo_agente', { t: agTarea });
  if (!data) return;
  const txt = data.tope ? `Te quedan ${Math.max(0, data.tope - data.usados)} de ${data.tope} ${nombre} esta semana.` : (agTarea === 'datos' ? 'El informe de datos es parte de Pro (5 por semana) y Ultra (10 por semana). Los conteos y la versión limpia son gratis.' : agTarea === 'investigacion' ? 'Investigar en la web es parte de Pro (5 por semana) y Ultra (10 por semana).' : 'Crear presentaciones es parte de ' + NOMBRE_PLAN.impulso + ' (3 por semana), Pro (6 por semana) y Ultra (10 por semana).');
  $('#ag-cupo').textContent = txt; if (agTarea === 'datos') toast(txt);
}
// ---------- Tarea 3: investigar en la web (Ultra). Avance en vivo; fuentes solo de lo que encontró la búsqueda. ----------
$('#ag-inv-form').addEventListener('submit', (e) => {
  e.preventDefault();
  const pregunta = $('#ag-inv-pregunta').value.trim(); if (pregunta.length < 8) return toast('Escribe tu pregunta con un poco más de detalle.');
  if (!['pro', 'ultra'].includes(E.estado?.plan || 'libre') && !DEMO) { toast('Investigar en la web es parte de Pro y Ultra.'); return abrirPlanes(); }
  const prof = $('#ag-inv-prof').value;
  agEntrada = { tarea: 'investigacion', pregunta, profundidad: prof, aprobado_max: INV_MAX[prof] };
  $('#ag-plan-pasos').innerHTML = `<li>Elio busca en internet (hasta ${INV_BUSQ[prof]} búsquedas) y te muestra qué está buscando.</li><li>Lee lo que encuentra y escribe un informe: resumen, hallazgos, en qué no coinciden las fuentes y qué falta verificar.</li><li>Cada dato lleva el número de su fuente; los enlaces son solo los que encontró de verdad.</li>`;
  $('#ag-plan-max').textContent = INV_MAX[prof];
  $$('[data-ag-paso]').forEach((li, i) => { li.textContent = ['Buscando', 'Escribiendo', 'Informe'][i]; });
  $('#ag-plan').classList.remove('oculto'); $('#ag-plan').scrollIntoView({ behavior: 'smooth', block: 'center' });
});
async function correrInvestigacion() {
  const btn = $('#ag-aprobar'); btn.disabled = true;
  $('#ag-plan').classList.add('oculto'); $('#ag-trabajo').classList.remove('oculto'); pasoAgente(1);
  $('#ag-esquema').innerHTML = '<p class="nota">Elio está investigando… puede tardar uno o dos minutos.</p><ul class="inv-busquedas" id="inv-busquedas"></ul>';
  try {
    if (DEMO) {
      for (const [i, q] of ['turistas San Martín 2025', 'llegadas turistas Tarapoto Mincetur'].entries()) { await new Promise((ok) => setTimeout(ok, 400)); $('#inv-busquedas').insertAdjacentHTML('beforeend', `<li>🔎 Búsqueda ${i + 1}: «${esc(q)}»</li>`); }
      pasoAgente(2); await new Promise((ok) => setTimeout(ok, 400));
      return pintarInvestigacion({ pregunta: agEntrada.pregunta, informe: '## Resumen\nDemostración del informe con una cita [1].\n\n## Hallazgos\n- Un dato de ejemplo [1]\n- Otro dato [2]\n\n## En qué no coinciden las fuentes\nNo se encontraron diferencias.\n\n## Qué falta verificar\nConfirmar las cifras oficiales.', fuentes: [{ n: 1, titulo: 'Fuente de ejemplo 1', url: 'https://www.gob.pe/', citada: true }, { n: 2, titulo: 'Fuente de ejemplo 2', url: 'https://www.inei.gob.pe/', citada: true }], busquedas: 2, creditos: 40 });
    }
    const s = (await sb.auth.getSession()).data;
    const r = await fetch(`${CFG.SUPABASE_URL}/functions/v1/elio-agente`, { method: 'POST', headers: { 'Content-Type': 'application/json', apikey: CFG.SUPABASE_KEY, 'x-elio-dispositivo': idDispositivo(), Authorization: `Bearer ${s.session.access_token}` }, body: JSON.stringify(agEntrada) });
    if (!r.ok || !r.body) { const j = await r.json().catch(() => ({})); $('#ag-trabajo').classList.add('oculto'); toast(j.mensaje || 'No se pudo. Inténtalo de nuevo.'); if (j.mejora) abrirMejora(j.mensaje); if (j.codigo === 'dispositivo') abrirDispositivos(j.mensaje); return; }
    const lector = r.body.getReader(), dec = new TextDecoder(); let buf = '', fallo = null;
    while (true) {
      const { value, done } = await lector.read(); if (done) break;
      buf += dec.decode(value, { stream: true }); let i;
      while ((i = buf.indexOf('\n\n')) >= 0) {
        const linea = buf.slice(0, i).replace(/^data: /, ''); buf = buf.slice(i + 2);
        let ev; try { ev = JSON.parse(linea); } catch { continue; }
        if (ev.tipo === 'busqueda') $('#inv-busquedas')?.insertAdjacentHTML('beforeend', `<li>🔎 Búsqueda ${ev.n} de ${ev.max}${ev.q ? `: «${esc(ev.q)}»` : ''}</li>`);
        if (ev.tipo === 'paso' && ev.paso === 'escribiendo') pasoAgente(2);
        if (ev.tipo === 'listo') { pintarInvestigacion(ev); if (ev.estado) { E.cred = ev.estado; pintarCreditos(); } toast(`Informe listo ✔ Usó ${ev.creditos} de ${ev.maximo} créditos como máximo.`); }
        if (ev.tipo === 'error') fallo = ev.mensaje;
      }
    }
    if (fallo) $('#ag-esquema').innerHTML = `<p class="error-msg">${esc(fallo)}</p>`;
    abrirAgenteCupo(); cargarAgente();
  } catch { $('#ag-esquema').innerHTML = '<p class="error-msg">Se cortó la conexión. Si no salió el informe, no se cobró.</p>'; }
  finally { btn.disabled = false; }
}
function pintarInvestigacion(r) {
  pasoAgente(3); $('#ag-trabajo').classList.remove('oculto');
  const citadas = (r.fuentes || []).filter((f) => f.citada), otras = (r.fuentes || []).filter((f) => !f.citada);
  const item = (f) => `<li value="${Number(f.n)}" class="${f.citada ? '' : 'no-citada'}"><a href="${esc(f.url)}" target="_blank" rel="noopener noreferrer nofollow">${esc(f.titulo)} ↗</a></li>`;
  $('#ag-esquema').innerHTML = `<h3>🔎 ${esc(r.pregunta || '')}</h3><div class="inv-informe">${md(r.informe || '')}</div>
    <h4>Fuentes citadas</h4>${citadas.length ? `<ol class="inv-fuentes">${citadas.map(item).join('')}</ol>` : '<p class="nota">El informe no citó fuentes: tómalo con cuidado.</p>'}
    ${otras.length ? `<details><summary class="nota">Otras páginas revisadas (${otras.length})</summary><ol class="inv-fuentes">${otras.map(item).join('')}</ol></details>` : ''}
    <p class="nota aviso-etico">Elio solo usó lo que encontró en internet y puede equivocarse: abre las fuentes y confirma los datos importantes antes de usarlos.</p>
    <div class="ag-acciones"><button class="boton" type="button" id="inv-dl">⬇️ Descargar en PDF o Word</button></div>`;
  $('#inv-dl').onclick = () => abrirDescargar({ titulo: `Investigación · ${(r.pregunta || '').slice(0, 60)}`, que: 'el informe de la investigación', mensajes: [{ rol: 'assistant', texto: `**Pregunta:** ${r.pregunta}\n\n${r.informe}\n\n## Fuentes\n${(r.fuentes || []).filter((f) => f.citada).map((f) => `${f.n}. [${f.titulo}](${f.url})`).join('\n')}\n\n_Hecho con Elio. Confirma los datos importantes en las fuentes._` }] });
}
// ---------- Tarea 2: revisar datos (se cuenta en el equipo; al servidor solo van los conteos) ----------
const DT_COL = { vacios: 'Vacías', espacios: 'Espacios de más', texto_numero: 'Números como texto', fechas_mixtas: 'Fechas con otro formato', atipicos: 'Fuera de lo normal', variantes: 'Mismo dato escrito distinto' };
function tablaConteo(r) {
  return `<p><span class="dt-puntaje">Calidad: ${r.puntaje}/100</span> · ${r.filas} filas · ${r.columnas.length} columnas · <b>${r.duplicados}</b> filas repetidas${r.recortado ? ' · (solo se revisaron las primeras 50.000 filas)' : ''}</p>
    <div class="dt-envoltura"><table class="dt-tabla"><thead><tr><th>Columna</th><th>Tipo</th>${Object.values(DT_COL).map((t) => `<th>${t}</th>`).join('')}</tr></thead><tbody>
    ${r.columnas.map((c) => `<tr><td>${esc(c.nombre)}</td><td>${({ numero: 'Número', fecha: 'Fecha', texto: 'Texto', mixto: 'Mezclado', vacia: 'Vacía' })[c.tipo]}</td>${Object.keys(DT_COL).map((k) => `<td class="${c[k] ? 'mal' : ''}">${c[k]}</td>`).join('')}</tr>`).join('')}</tbody></table></div>`;
}
$('#ag-datos-archivo').addEventListener('change', async (e) => {
  const f = e.target.files?.[0]; e.target.value = ''; if (!f) return;
  $('#ag-datos-conteo').innerHTML = '<p class="nota">Revisando tu archivo en tu equipo…</p>'; $('#ag-plan').classList.add('oculto'); $('#ag-trabajo').classList.add('oculto');
  try {
    const D = await import('./datos.js?v=1');
    agLectura = await D.leerArchivo(f);
    if (agLectura.filas.length < 2) throw new Error('No encontré datos en ese archivo (necesita una fila de títulos y al menos una fila de datos).');
    agConteo = D.analizar(agLectura); agConteo.puntaje = D.puntaje(agConteo); agConteo.archivo = f.name;
    $('#ag-datos-conteo').innerHTML = `<h3>Lo que encontré (gratis, sin IA)</h3>${tablaConteo(agConteo)}
      <div class="ag-acciones"><button class="boton" type="button" id="ag-limpio">🧹 Descargar versión limpia (sin repetidos ni espacios de más)</button><button class="boton principal" type="button" id="ag-informe">📝 Pedir informe a Elio</button></div>`;
  } catch (err) { $('#ag-datos-conteo').innerHTML = `<p class="error-msg">${esc(err.message === 'grande' ? 'El archivo es demasiado grande por dentro.' : err.message === 'formato' ? 'Ese archivo no es un Excel válido.' : err.message)}</p>`; }
});
$('#ag-datos-conteo').addEventListener('click', async (e) => {
  if (e.target.id === 'ag-limpio' && agLectura) {
    const D = await import('./datos.js?v=1'); const { blob, quitadas } = D.versionLimpia(agLectura);
    const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = (agConteo?.archivo || 'datos').replace(/\.[^.]+$/, '') + ' (limpio).csv'; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 3000);
    toast(`Listo ✔ Quité ${quitadas} fila(s) repetida(s) y los espacios de más. Ábrelo con Excel.`);
  }
  if (e.target.id === 'ag-informe' && agConteo) {
    if (!['pro', 'ultra'].includes(E.estado?.plan || 'libre') && !DEMO) { toast('El informe de datos es parte de Pro y Ultra. Los conteos y la versión limpia son gratis.'); return abrirPlanes(); }
    agEntrada = { tarea: 'datos', archivo: agConteo.archivo, aprobado_max: MAX_DATOS, resumen: { hoja: agConteo.hoja, filas: agConteo.filas, duplicados: agConteo.duplicados, columnas: agConteo.columnas } };
    $('#ag-plan-pasos').innerHTML = '<li>Elio lee SOLO los conteos y los nombres de las columnas (nunca tus datos).</li><li>Escribe un informe con qué corregir primero y cómo hacerlo en Excel o Google Sheets.</li><li>Puedes descargarlo en PDF o Word.</li>';
    $('#ag-plan-max').textContent = MAX_DATOS;
    $$('[data-ag-paso]').forEach((li, i) => { li.textContent = ['Conteos', 'Informe', 'Listo'][i]; });
    $('#ag-plan').classList.remove('oculto'); $('#ag-plan').scrollIntoView({ behavior: 'smooth', block: 'center' });
  }
});
function pintarInforme(r, conteo) {
  pasoAgente(3); $('#ag-trabajo').classList.remove('oculto');
  $('#ag-esquema').innerHTML = `<h3>Informe de tus datos${conteo?.archivo ? ` · ${esc(conteo.archivo)}` : ''}</h3><p>${esc(r.resumen)}</p>
    ${(r.pasos || []).map((p, i) => `<div class="ts-tema"><h4>${i + 1}. ${esc(p.titulo)}${p.columna ? ` <small>(${esc(p.columna)})</small>` : ''}</h4><p><b>Por qué importa:</b> ${esc(p.por_que)}</p><p><b>Cómo corregirlo:</b> ${esc(p.como)}</p></div>`).join('')}
    ${r.consejo ? `<p class="nota">💡 ${esc(r.consejo)}</p>` : ''}
    <div class="ag-acciones"><button class="boton" type="button" id="ag-informe-dl">⬇️ Descargar el informe en PDF o Word</button></div>`;
  $('#ag-informe-dl').onclick = () => abrirDescargar({ titulo: `Informe de datos · ${conteo?.archivo || ''}`.trim(), que: 'el informe de tus datos', mensajes: [{ rol: 'assistant', texto: `${r.resumen}\n\n` + (r.pasos || []).map((p, i) => `## ${i + 1}. ${p.titulo}${p.columna ? ` (${p.columna})` : ''}\n\n**Por qué importa:** ${p.por_que}\n\n**Cómo corregirlo:** ${p.como}`).join('\n\n') + (r.consejo ? `\n\n**Consejo:** ${r.consejo}` : '') }] });
}
function pintarEsquema(r) {
  agEsquema = { titulo: r.titulo, subtitulo: r.subtitulo || '', diapositivas: (r.diapositivas || []).map((d) => ({ titulo: d.titulo, puntos: d.puntos || [], notas: d.notas || '' })) };
  pasoAgente(2); $('#ag-trabajo').classList.remove('oculto');
  $('#ag-esquema').innerHTML = `<div class="ag-diapo"><div class="ag-num"><b>Portada</b></div><input data-ag="titulo" value="${esc(agEsquema.titulo)}" maxlength="140" aria-label="Título"><input data-ag="subtitulo" value="${esc(agEsquema.subtitulo)}" maxlength="200" placeholder="Subtítulo (opcional)" aria-label="Subtítulo"></div>`
    + agEsquema.diapositivas.map((d, i) => `<div class="ag-diapo" data-ag-i="${i}"><div class="ag-num"><b>Diapositiva ${i + 2}</b><button type="button" class="icono" data-ag-quitar="${i}" title="Quitar diapositiva" aria-label="Quitar diapositiva">🗑</button></div>
      <input data-ag-campo="titulo" value="${esc(d.titulo)}" maxlength="120" aria-label="Título de la diapositiva">
      <label>Viñetas (una por línea)</label><textarea data-ag-campo="puntos" rows="${Math.max(3, d.puntos.length)}">${esc(d.puntos.join('\n'))}</textarea>
      <label>Notas para exponer</label><textarea data-ag-campo="notas" rows="2">${esc(d.notas)}</textarea></div>`).join('')
    + `<div class="ag-acciones"><button class="boton principal" type="button" id="ag-pptx">📥 Descargar PowerPoint</button><button class="boton" type="button" id="ag-texto">⬇️ Descargar como PDF o Word</button></div>
    <p class="nota aviso-etico">Revisa el contenido antes de exponer: Elio no inventa cifras, y donde falte un dato verás «[completar con un dato de fuente confiable]».</p>`;
}
function leerEsquema() {
  const e = { titulo: $('#ag-esquema [data-ag=titulo]')?.value.trim() || 'Presentación', subtitulo: $('#ag-esquema [data-ag=subtitulo]')?.value.trim() || '', diapositivas: [] };
  $$('#ag-esquema [data-ag-i]').forEach((d) => e.diapositivas.push({ titulo: d.querySelector('[data-ag-campo=titulo]').value.trim(), puntos: d.querySelector('[data-ag-campo=puntos]').value.split('\n').map((x) => x.trim()).filter(Boolean), notas: d.querySelector('[data-ag-campo=notas]').value.trim() }));
  return e;
}
$('#ag-esquema').addEventListener('click', async (e) => {
  const q = e.target.dataset.agQuitar;
  if (q !== undefined) { const x = leerEsquema(); x.diapositivas.splice(Number(q), 1); return pintarEsquema(x); }
  if (e.target.id === 'ag-pptx') {
    const b = e.target; b.disabled = true; const t = b.textContent; b.textContent = 'Armando el PowerPoint…';
    try { const { crearPptx } = await import('./presentacion.js?v=1'); pasoAgente(3); await crearPptx(leerEsquema(), $('#ag-estilo').value); toast('Listo ✔ Revisa tus descargas.'); }
    catch { toast('No se pudo armar el PowerPoint. Revisa tu conexión e inténtalo de nuevo.'); }
    finally { b.disabled = false; b.textContent = t; }
  }
  if (e.target.id === 'ag-texto') {
    const x = leerEsquema();
    abrirDescargar({ titulo: x.titulo, que: 'el esquema de la presentación', mensajes: [{ rol: 'assistant', texto: (x.subtitulo ? `_${x.subtitulo}_\n\n` : '') + x.diapositivas.map((d, i) => `## ${i + 2}. ${d.titulo}\n\n${d.puntos.map((p) => `- ${p}`).join('\n')}\n\n**Notas para exponer:** ${d.notas}`).join('\n\n') }] });
  }
});
async function cargarAgente() {
  if (DEMO) { $('#ag-lista').innerHTML = '<p class="nota">Aquí verás tus tareas anteriores.</p>'; return; }
  const { data } = await sb.from('tareas_agente').select('id,tipo,titulo,resultado,creado').eq('estado', 'listo').order('creado', { ascending: false }).limit(20);
  const l = data || [];
  $('#ag-lista').innerHTML = l.length ? l.map((t) => `<div class="b-doc"><div class="b-doc-cab"><b>${t.tipo === 'datos' ? '🧹' : t.tipo === 'investigacion' ? '🔎' : '📊'} ${esc(t.titulo)}</b><small>${new Date(t.creado).toLocaleDateString('es-PE', { day: 'numeric', month: 'short' })}</small><button class="boton" type="button" data-ag-ver="${t.id}">Abrir</button><button class="icono b-borrar" data-ag-borrar="${t.id}" title="Borrar" aria-label="Borrar presentación">🗑</button></div></div>`).join('')
    : '<p class="nota">Todavía no tienes tareas del agente.</p>';
  $('#ag-lista').onclick = async (e) => {
    const ver = e.target.dataset.agVer, borrar = e.target.dataset.agBorrar;
    if (borrar) { if (!confirm('¿Borrar esta tarea?')) return; const { error } = await sb.from('tareas_agente').delete().eq('id', Number(borrar)); if (error) return toast('No se pudo borrar.'); return cargarAgente(); }
    const t = l.find((x) => String(x.id) === ver); if (!t?.resultado) return;
    if (t.tipo === 'datos') pintarInforme(t.resultado, { archivo: t.titulo }); else if (t.tipo === 'investigacion') pintarInvestigacion(t.resultado); else pintarEsquema(t.resultado);
    $('#ag-trabajo').scrollIntoView({ behavior: 'smooth', block: 'start' });
  };
}

// ---------- Elegir tema de tesis (SQL 31): Elio propone 3 temas acotados y dice DÓNDE buscar (nunca inventa fuentes) ----------
const FUENTE_TESIS = {
  alicia: ['ALICIA (Concytec)', 'https://alicia.concytec.gob.pe/'], renati: ['RENATI (Sunedu)', 'https://renati.sunedu.gob.pe/'],
  scielo: ['SciELO Perú', 'https://scielo.org.pe/'], redalyc: ['Redalyc', 'https://www.redalyc.org/'], google_academico: ['Google Académico', 'https://scholar.google.com/'],
  inei: ['INEI', 'https://www.inei.gob.pe/'], bcrp: ['BCRP estadísticas', 'https://estadisticas.bcrp.gob.pe/'],
  repositorio: ['Repositorio de tu universidad', ''], campo: ['Trabajo de campo (encuestas, entrevistas)', ''], ministerio: ['Ministerio del tema', ''],
};
let tesisActual = null;
async function abrirTesis() {
  if (DEMO) { $('#ts-cupo').textContent = 'Te quedan 5 de 5 esta semana.'; } else {
    const { data } = await sb.rpc('elio_mi_cupo_tesis');
    if (data) $('#ts-cupo').textContent = `Te quedan ${Math.max(0, data.tope - data.usados)} de ${data.tope} esta semana.`;
  }
  cargarTesis();
}
function pintarTesis(r, entrada) {
  tesisActual = { ...r, entrada };
  const fuentes = (t) => (t.fuentes || []).map((k) => { const [n, u] = FUENTE_TESIS[k] || [k, '']; const nom = k === 'ministerio' && t.ministerio ? t.ministerio : n; return u ? `<a href="${u}" target="_blank" rel="noopener noreferrer">${esc(nom)} ↗</a>` : `<span>${esc(nom)}</span>`; }).join('');
  $('#ts-resultado').innerHTML = (r.temas || []).map((t, i) => `<div class="ts-tema"><h4>${i + 1}. ${esc(t.titulo)}</h4>
      <p><b>Pregunta de investigación:</b> ${esc(t.pregunta)}</p>
      <p><b>Objetivo general:</b> ${esc(t.objetivo_general)}</p>
      ${(t.objetivos_especificos || []).length ? `<p><b>Objetivos específicos:</b></p><ul>${t.objetivos_especificos.map((o) => `<li>${esc(o)}</li>`).join('')}</ul>` : ''}
      <p><b>Tipo de estudio:</b> ${esc(t.tipo_estudio)} · <b>Población:</b> ${esc(t.poblacion)}</p>
      <p><b>Por qué es viable:</b> ${esc(t.por_que_viable)}</p>
      ${t.riesgo ? `<p><b>Ojo:</b> ${esc(t.riesgo)}</p>` : ''}
      <p class="nota">Dónde buscar antecedentes y datos:</p><div class="ts-fuentes">${fuentes(t)}</div>
      <div class="ts-acciones"><button class="boton" type="button" data-ts-usar="${i}">💬 Trabajar este tema con Elio</button></div></div>`).join('')
    + (r.consejo ? `<p class="nota">💡 ${esc(r.consejo)}</p>` : '')
    + `<div class="ts-acciones"><button class="boton" type="button" id="ts-descargar">⬇️ Descargar los 3 temas</button></div>
    <p class="nota aviso-etico">Son propuestas para que elijas y conversen con tu asesor. El trabajo es tuyo: revisa cada dato con fuentes reales y cumple las reglas de tu institución sobre el uso de IA.</p>`;
  $('#ts-descargar').onclick = () => abrirDescargar({ titulo: `Temas de tesis · ${entrada?.carrera || ''}`.trim(), mensajes: [{ rol: 'assistant', texto: textoTesis(tesisActual) }], que: 'las 3 propuestas de tema' });
}
function textoTesis(r) {
  return (r.temas || []).map((t, i) => `## ${i + 1}. ${t.titulo}\n\n**Pregunta de investigación:** ${t.pregunta}\n\n**Objetivo general:** ${t.objetivo_general}\n\n**Objetivos específicos:**\n${(t.objetivos_especificos || []).map((o) => `- ${o}`).join('\n')}\n\n**Tipo de estudio:** ${t.tipo_estudio}\n\n**Población:** ${t.poblacion}\n\n**Por qué es viable:** ${t.por_que_viable}\n\n**Ojo:** ${t.riesgo || ''}\n\n**Dónde buscar:** ${(t.fuentes || []).map((k) => { const [n, u] = FUENTE_TESIS[k] || [k, '']; return (k === 'ministerio' && t.ministerio ? t.ministerio : n) + (u ? ` (${u})` : ''); }).join(' · ')}`).join('\n\n---\n\n')
    + (r.consejo ? `\n\n---\n\n**Consejo:** ${r.consejo}` : '') + '\n\n_Propuestas hechas con Elio para conversar con tu asesor. El trabajo es tuyo: revisa cada dato con fuentes reales._';
}
$('#ts-resultado').addEventListener('click', (e) => {
  const i = e.target.dataset.tsUsar; if (i === undefined || !tesisActual) return;
  const t = tesisActual.temas[Number(i)];
  $('#academico').classList.add('oculto'); nuevoChat();
  enviar(`Elegí este tema de tesis y quiero planificarlo paso a paso (sin que lo escribas por mí):\n\nTítulo: ${t.titulo}\nPregunta: ${t.pregunta}\nObjetivo general: ${t.objetivo_general}\nTipo de estudio: ${t.tipo_estudio}\n\nAyúdame primero a revisar si la pregunta está bien planteada y qué debería buscar en ALICIA, RENATI y el repositorio de mi universidad.`, null);
});
$('#ts-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  const temas = [1, 2, 3].map((n) => ({ tema: $('#ts-tema' + n).value.trim(), interes: $('#ts-int' + n).checked, conoce: $('#ts-con' + n).checked, datos: $('#ts-dat' + n).checked })).filter((t) => t.tema.length >= 3);
  const entrada = { carrera: $('#ts-carrera').value.trim(), universidad: $('#ts-univ').value.trim(), nivel: $('#ts-nivel').value, temas };
  if (entrada.carrera.length < 2) return toast('Escribe tu carrera.');
  if (!temas.length) return toast('Escribe al menos un tema que te guste.');
  const btn = $('#ts-enviar'); btn.disabled = true; const txt = btn.textContent; btn.textContent = 'Elio está pensando…';
  $('#ts-resultado').innerHTML = '<p class="nota">Revisando tus temas con los 3 filtros… tarda unos segundos.</p>';
  try {
    if (DEMO) {
      await new Promise((r) => setTimeout(r, 700));
      return pintarTesis({ temas: [{ titulo: 'Uso de Yape y su relación con las ventas diarias en bodegas del distrito de Tarapoto, 2027', pregunta: '¿Qué relación existe entre el uso de Yape y las ventas diarias de las bodegas de Tarapoto?', objetivo_general: 'Determinar la relación entre el uso de Yape y las ventas diarias en bodegas de Tarapoto.', objetivos_especificos: ['Describir la frecuencia de uso de Yape', 'Medir las ventas diarias promedio', 'Relacionar ambas variables'], tipo_estudio: 'Cuantitativo, descriptivo correlacional', poblacion: 'Bodegas del distrito de Tarapoto', por_que_viable: 'Conoces el rubro y puedes encuestar a bodegueros cercanos.', riesgo: 'Que los dueños no quieran compartir cifras de ventas.', fuentes: ['alicia', 'renati', 'inei', 'campo'], ministerio: null }], consejo: 'Elige el tema donde ya tengas acceso a las personas o datos.' }, entrada);
    }
    const s = (await sb.auth.getSession()).data;
    const r = await fetch(`${CFG.SUPABASE_URL}/functions/v1/elio-tesis`, { method: 'POST', headers: { 'Content-Type': 'application/json', apikey: CFG.SUPABASE_KEY, 'x-elio-dispositivo': idDispositivo(), Authorization: `Bearer ${s.session.access_token}` }, body: JSON.stringify(entrada) });
    const j = await r.json().catch(() => ({}));
    if (!r.ok) { $('#ts-resultado').innerHTML = ''; toast(j.mensaje || 'No se pudo. Inténtalo de nuevo.'); if (j.mejora) abrirMejora(j.mensaje); if (j.codigo === 'dispositivo') abrirDispositivos(j.mensaje); return; }
    pintarTesis(j, entrada);
    if (j.estado) { E.cred = j.estado; pintarCreditos(); }
    toast(`Listo ✔ Usó ${j.creditos} créditos.`); abrirTesis();
  } catch { $('#ts-resultado').innerHTML = '<p class="error-msg">Se cortó la conexión. Si no salieron tus temas, no se cobró.</p>'; }
  finally { btn.disabled = false; btn.textContent = txt; }
});
async function cargarTesis() {
  if (DEMO) { $('#ts-lista').innerHTML = '<p class="nota">Aquí verás tus propuestas anteriores.</p>'; return; }
  const { data } = await sb.from('temas_tesis').select('id,carrera,entrada,resultado,creado').eq('estado', 'listo').order('creado', { ascending: false }).limit(20);
  const l = data || [];
  $('#ts-lista').innerHTML = l.length ? l.map((t) => `<div class="b-doc"><div class="b-doc-cab"><b>🎯 ${esc(t.carrera)}</b><small>${new Date(t.creado).toLocaleDateString('es-PE', { day: 'numeric', month: 'short' })}</small><button class="boton" type="button" data-ts-ver="${t.id}">Ver</button><button class="icono b-borrar" data-ts-borrar="${t.id}" title="Borrar" aria-label="Borrar propuesta">🗑</button></div><p>${esc((t.resultado?.temas || []).map((x) => x.titulo).join(' · ').slice(0, 200))}</p></div>`).join('')
    : '<p class="nota">Todavía no pides propuestas de tema.</p>';
  $('#ts-lista').onclick = async (e) => {
    const ver = e.target.dataset.tsVer, borrar = e.target.dataset.tsBorrar;
    if (borrar) { if (!confirm('¿Borrar estas propuestas?')) return; const { error } = await sb.from('temas_tesis').delete().eq('id', Number(borrar)); if (error) return toast('No se pudo borrar.'); return cargarTesis(); }
    const t = l.find((x) => String(x.id) === ver); if (!t?.resultado) return;
    pintarTesis(t.resultado, t.entrada); $('#ts-resultado').scrollIntoView({ behavior: 'smooth', block: 'start' });
  };
}

// ---------- Lleva tu idea a debate (educativo, SQL 30; el «juicio» legal es de NormaGo) ----------
const VEREDICTO = { va: '✅ Argumento sólido', va_con_cambios: '🟡 Sólido, con mejoras', no_va: '🔁 Necesita más trabajo' };
const VOTO_TXT = { va: 'Me convence', va_con_cambios: 'Me convence a medias', no_va: 'No me convence' };
let nivelDebate = 'general';
$$('[data-nivel]').forEach((b) => b.addEventListener('click', () => { nivelDebate = b.dataset.nivel; $$('[data-nivel]').forEach((x) => x.classList.toggle('on', x === b)); }));
let juicioActual = null;
async function abrirTribunal() {
  if (!E.sesion && !DEMO) return pedirCuenta('Crea tu cuenta para llevar tus ideas a debate (parte de ' + NOMBRE_PLAN.impulso + ', Pro y Ultra).');
  cerrarLateral(); $('#tribunal').classList.remove('oculto');
  if ((E.estado?.plan || 'libre') === 'libre') { $('#tr-cupo').textContent = 'Disponible en ' + NOMBRE_PLAN.impulso + ' (2 debates por semana), Pro (3 por semana) y Ultra (5 por semana).'; }
  else if (!DEMO) {
    const { data } = await sb.rpc('elio_mi_cupo_juicios');
    if (data) $('#tr-cupo').textContent = `Te quedan ${Math.max(0, data.tope - data.usados)} de ${data.tope} debates esta semana.`;
  } else $('#tr-cupo').textContent = 'Te quedan 2 de 2 debates esta semana.';
  cargarJuicios();
}
$('#m-tribunal').addEventListener('click', abrirTribunal);
function pasoTribunal(paso) {
  const orden = ['alegatos', 'jurado', 'juez'], k = orden.indexOf(paso);
  $$('.tr-pasos li').forEach((li, i) => { li.classList.toggle('hecho', i < k || paso === 'listo'); li.classList.toggle('activo', i === k); });
}
function pintarVoto(v) {
  const d = document.createElement('div'); d.className = 'tr-voto ' + v.voto;
  d.innerHTML = `<b>${esc(v.perfil)}</b><span class="tr-v">${VOTO_TXT[v.voto] || ''}</span><p>${esc(v.razon)}</p>${v.cambio ? `<small>Cambio: ${esc(v.cambio)}</small>` : ''}`;
  $('#tr-jurado').append(d);
}
function pintarFallo(f, idea) {
  juicioActual = { ...f, idea };
  $('#tr-fallo').innerHTML = `<div class="tr-fallo"><span class="tr-veredicto ${f.veredicto}">${VEREDICTO[f.veredicto] || ''}</span>
    <p class="tr-cuenta">Evaluadores: ${f.cuenta?.va ?? 0} convencidos · ${f.cuenta?.va_con_cambios ?? 0} a medias · ${f.cuenta?.no_va ?? 0} no convencidos</p>
    <p>${esc(f.resumen)}</p>
    ${(f.cambios || []).length ? `<h4>Las 3 mejoras más pedidas</h4><ol>${f.cambios.map((x) => `<li>${esc(x)}</li>`).join('')}</ol>` : ''}
    ${f.riesgo_mayor ? `<h4>El contraargumento que debes saber responder</h4><p>${esc(f.riesgo_mayor)}</p>` : ''}
    ${f.primer_paso ? `<h4>Para seguir investigando</h4><p>${esc(f.primer_paso)}</p>` : ''}
    <div class="tr-acciones"><button class="boton" type="button" id="tr-descargar">⬇️ Descargar</button><button class="boton" type="button" id="tr-otra">Debatir otra idea</button></div></div>`;
  $('#tr-descargar').onclick = () => abrirDescargar({ titulo: 'Debate de mi idea', mensajes: [{ rol: 'assistant', texto: textoJuicio(juicioActual) }], que: 'el resultado del debate' });
  $('#tr-otra').onclick = () => { $('#tr-juicio').classList.add('oculto'); $('#tr-idea').value = ''; $('#tr-idea').focus(); };
}
function textoJuicio(j) {
  return `## Idea\n\n${j.idea || ''}\n\n## Conclusión: ${(VEREDICTO[j.veredicto] || '').replace(/^\S+\s/, '')}\n\nEvaluadores: ${j.cuenta?.va ?? 0} convencidos · ${j.cuenta?.va_con_cambios ?? 0} a medias · ${j.cuenta?.no_va ?? 0} no convencidos\n\n${j.resumen || ''}\n\n### Las 3 mejoras más pedidas\n\n${(j.cambios || []).map((x, i) => `${i + 1}. ${x}`).join('\n')}\n\n### El contraargumento que debes saber responder\n\n${j.riesgo_mayor || ''}\n\n### Para seguir investigando\n\n${j.primer_paso || ''}\n\n### Equipo a favor\n\n${j.defensa || ''}\n\n### Equipo en contra\n\n${j.fiscalia || ''}\n\n### Opinión de los evaluadores\n\n${(j.votos || []).map((v) => `- **${v.perfil}** (${VOTO_TXT[v.voto]}): ${v.razon}${v.cambio ? ' Cambio: ' + v.cambio : ''}`).join('\n')}\n\n_Ejercicio de debate hecho con Elio. Los evaluadores son perfiles simulados por la IA: revisa los datos con fuentes confiables._`;
}
$('#tr-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  const idea = $('#tr-idea').value.trim();
  if (idea.length < 20) return toast('Cuenta tu idea con un poco más de detalle.');
  if ((E.estado?.plan || 'libre') === 'libre' && !DEMO) { toast('«Lleva tu idea a debate» es parte de ' + NOMBRE_PLAN.impulso + ', Pro y Ultra.'); return abrirPlanes(); }
  const btn = $('#tr-enviar'); btn.disabled = true; btn.textContent = 'Debatiendo…';
  $('#tr-juicio').classList.remove('oculto'); $('#tr-fallo').innerHTML = '<p class="nota">El debate está en marcha. Tarda menos de un minuto.</p>';
  $('#tr-jurado').innerHTML = ''; $('#tr-alegatos').classList.add('oculto'); $('#tr-votos').textContent = '0/12'; pasoTribunal('alegatos');
  const votos = []; let fiscalia = '', defensa = '', n = 0;
  try {
    if (DEMO) {
      await new Promise((r) => setTimeout(r, 600)); fiscalia = '- Puede distraer a los estudiantes.\n- No todos tienen celular.'; defensa = '- Permite buscar información al instante.\n- Prepara para el mundo digital.';
      $('#tr-fiscalia').innerHTML = md(fiscalia); $('#tr-defensa').innerHTML = md(defensa); $('#tr-alegatos').classList.remove('oculto'); pasoTribunal('jurado');
      for (const [i, p] of ['Profesora de secundaria', 'Verificador de datos', 'Estudiante de una zona rural del Perú'].entries()) { await new Promise((r) => setTimeout(r, 300)); const v = { perfil: p, voto: ['va_con_cambios', 'va', 'no_va'][i], razon: 'Opinión de demostración.', cambio: '¿Qué reglas de uso propondrías?' }; votos.push(v); pintarVoto(v); $('#tr-votos').textContent = `${i + 1}/12`; }
      pasoTribunal('listo'); pintarFallo({ veredicto: 'va_con_cambios', resumen: 'Demostración de la conclusión.', cambios: ['Proponer reglas claras de uso', 'Dar un ejemplo de clase real', 'Pensar en quienes no tienen celular'], riesgo_mayor: '¿Cómo evitar que se distraigan?', primer_paso: 'Busca un estudio sobre celulares en el aula en el repositorio de tu universidad o en SciELO.', cuenta: { va: 1, va_con_cambios: 1, no_va: 1 }, fiscalia, defensa, votos }, idea);
      return;
    }
    const s = (await sb.auth.getSession()).data;
    const r = await fetch(`${CFG.SUPABASE_URL}/functions/v1/elio-tribunal`, { method: 'POST', headers: { 'Content-Type': 'application/json', apikey: CFG.SUPABASE_KEY, 'x-elio-dispositivo': idDispositivo(), Authorization: `Bearer ${s.session.access_token}` }, body: JSON.stringify({ idea, nivel: nivelDebate }) });
    if (!r.ok || !r.body) {
      const j = await r.json().catch(() => ({}));
      $('#tr-juicio').classList.add('oculto'); toast(j.mensaje || 'No se pudo empezar el debate.');
      if (j.mejora) abrirMejora(j.mensaje); if (j.codigo === 'dispositivo') abrirDispositivos(j.mensaje);
      return;
    }
    const lector = r.body.getReader(), dec = new TextDecoder(); let buf = '', fallo = null;
    while (true) {
      const { value, done } = await lector.read(); if (done) break;
      buf += dec.decode(value, { stream: true }); let i;
      while ((i = buf.indexOf('\n\n')) >= 0) {
        const linea = buf.slice(0, i).replace(/^data: /, ''); buf = buf.slice(i + 2);
        let ev; try { ev = JSON.parse(linea); } catch { continue; }
        if (ev.tipo === 'aviso') toast(ev.t);
        if (ev.tipo === 'paso') pasoTribunal(ev.paso);
        if (ev.tipo === 'alegatos') { fiscalia = ev.fiscalia; defensa = ev.defensa; $('#tr-fiscalia').innerHTML = md(fiscalia); $('#tr-defensa').innerHTML = md(defensa); $('#tr-alegatos').classList.remove('oculto'); }
        if (ev.tipo === 'voto') { votos.push(ev); pintarVoto(ev); $('#tr-votos').textContent = `${++n}/12`; }
        if (ev.tipo === 'fallo') { pasoTribunal('listo'); pintarFallo({ ...ev, fiscalia, defensa, votos }, idea); if (ev.estado) { E.cred = ev.estado; pintarCreditos(); } toast(`Debate listo ✔ Usó ${ev.creditos} créditos.`); }
        if (ev.tipo === 'error') fallo = ev.mensaje;
      }
    }
    if (fallo) { $('#tr-fallo').innerHTML = `<p class="error-msg">${esc(fallo)}</p>`; }
    abrirTribunalCupo(); cargarJuicios();
  } catch (err) {
    $('#tr-fallo').innerHTML = '<p class="error-msg">Se cortó la conexión. Si el debate no terminó, no se cobró.</p>';
  } finally { btn.disabled = false; btn.textContent = 'Llevar a debate'; }
});
async function abrirTribunalCupo() { if (DEMO) return; const { data } = await sb.rpc('elio_mi_cupo_juicios'); if (data) $('#tr-cupo').textContent = `Te quedan ${Math.max(0, data.tope - data.usados)} de ${data.tope} juicios esta semana.`; }
async function cargarJuicios() {
  if (DEMO) { $('#tr-lista').innerHTML = '<p class="nota">Aquí verás tus debates anteriores.</p>'; return; }
  const { data } = await sb.from('juicios').select('id,idea,veredicto,resultado,creado').eq('estado', 'listo').order('creado', { ascending: false }).limit(20);
  const l = data || [];
  $('#tr-lista').innerHTML = l.length ? l.map((j) => `<div class="b-doc"><div class="b-doc-cab"><b>${VEREDICTO[j.veredicto] || ''}</b><small>${new Date(j.creado).toLocaleDateString('es-PE', { day: 'numeric', month: 'short' })}</small><button class="boton" type="button" data-ver-juicio="${j.id}">Ver</button><button class="icono b-borrar" data-borrar-juicio="${j.id}" title="Borrar" aria-label="Borrar debate">🗑</button></div><p>${esc(j.idea.slice(0, 160))}${j.idea.length > 160 ? '…' : ''}</p></div>`).join('')
    : '<p class="nota">Todavía no llevas ninguna idea a debate.</p>';
  $('#tr-lista').onclick = async (e) => {
    const ver = e.target.dataset.verJuicio, borrar = e.target.dataset.borrarJuicio;
    if (borrar) { if (!confirm('¿Borrar este debate?')) return; const { error } = await sb.from('juicios').delete().eq('id', Number(borrar)); if (error) return toast('No se pudo borrar.'); return cargarJuicios(); }
    if (!ver) return;
    const j = l.find((x) => String(x.id) === ver); if (!j?.resultado) return;
    const R = j.resultado;
    $('#tr-juicio').classList.remove('oculto'); pasoTribunal('listo'); $('#tr-votos').textContent = `${(R.votos || []).length}/12`;
    $('#tr-fiscalia').innerHTML = md(R.fiscalia || ''); $('#tr-defensa').innerHTML = md(R.defensa || ''); $('#tr-alegatos').classList.remove('oculto');
    $('#tr-jurado').innerHTML = ''; (R.votos || []).forEach(pintarVoto);
    pintarFallo({ ...R.fallo, fiscalia: R.fiscalia, defensa: R.defensa, votos: R.votos }, j.idea);
    $('#tr-juicio').scrollIntoView({ behavior: 'smooth', block: 'start' });
  };
}

$('#m-academico').addEventListener('click', () => {
  if (!E.sesion) return pedirCuenta('Crea tu cuenta gratis para guardar tus referencias y usar los formatos.');
  cerrarLateral(); $('#academico').classList.remove('oculto'); contarRefs(); pintarFormatos();
});
$$('[data-apest]').forEach((b) => b.addEventListener('click', () => {
  $$('[data-apest]').forEach((x) => x.classList.toggle('on', x === b));
  ['citar', 'lista', 'formatos', 'tesis'].forEach((k) => $('#ac-' + k).classList.toggle('oculto', b.dataset.apest !== k));
  if (b.dataset.apest === 'tesis') abrirTesis();
  if (b.dataset.apest === 'lista') cargarRefs();
  if (b.dataset.apest === 'formatos') pintarFormatos();
}));
async function contarRefs() { const { count } = await sb.from('referencias').select('id', { count: 'exact', head: true }); $('#r-cupo').textContent = `${count || 0} de ${TOPE_REF[E.estado?.plan] || 20} guardadas`; }
$('#r-buscar').addEventListener('click', async () => {
  const doi = $('#r-doi').value.trim().replace(/^https?:\/\/(dx\.)?doi\.org\//i, '');
  if (!/^10\.\d{4,}\/\S+$/.test(doi)) return toast('Escribe un DOI válido, por ejemplo 10.1016/j.ejor.2020.01.001');
  const btn = $('#r-buscar'); btn.disabled = true; btn.textContent = 'Buscando…';
  try {
    const r = await fetch('https://api.crossref.org/works/' + encodeURIComponent(doi));
    if (!r.ok) throw new Error('No encontramos ese DOI en Crossref. Revisa que esté bien escrito.');
    const m = (await r.json()).message || {};
    const tipo = { 'journal-article': 'articulo', 'book': 'libro', 'monograph': 'libro', 'book-chapter': 'capitulo', 'dissertation': 'tesis' }[m.type] || 'articulo';
    $('#r-tipo').value = tipo;
    $('#r-autores').value = (m.author || []).map((a) => a.family ? `${a.family}, ${a.given || ''}`.trim() : (a.name || '')).filter(Boolean).join('\n');
    $('#r-anio').value = String((m.issued?.['date-parts']?.[0]?.[0]) || (m.published?.['date-parts']?.[0]?.[0]) || '');
    $('#r-titulo').value = (m.title || [''])[0];
    $('#r-fuente').value = tipo === 'articulo' ? (m['container-title'] || [''])[0] : (m.publisher || '');
    $('#r-extra').value = tipo === 'capitulo' ? (m['container-title'] || [''])[0] : '';
    $('#r-vol').value = m.volume || ''; $('#r-num').value = m.issue || ''; $('#r-pags').value = (m.page || '').replace('-', '–');
    $('#r-url').value = 'https://doi.org/' + (m.DOI || doi);
    previa(); toast('Datos encontrados en Crossref ✔ Revísalos antes de guardar.');
  } catch (err) { toast(err.message || 'No se pudo buscar el DOI. Inténtalo de nuevo.'); } finally { btn.disabled = false; btn.textContent = 'Buscar datos'; }
});
$('#r-limpiar').addEventListener('click', () => { $('#r-form').reset(); $('#r-doi').value = ''; previa(); });
$('#r-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  const d = leerForm();
  if (!d.titulo || (!d.autores.trim() && !d.fuente)) return toast('Escribe al menos el título y el autor (o la organización).');
  const { error } = await sb.from('referencias').insert({ tipo: $('#r-tipo').value, datos: d });
  if (error) return toast(/máximo/.test(error.message) ? error.message : 'No se pudo guardar.');
  toast('Referencia guardada ✔'); $('#r-form').reset(); $('#r-doi').value = ''; previa(); contarRefs();
});
let refsCache = [];
async function cargarRefs() {
  $('#l-lista').innerHTML = '<p class="nota">Cargando…</p>';
  const { data } = await sb.from('referencias').select('id,tipo,datos,creado').order('creado');
  refsCache = data || []; pintarRefs();
}
function refsOrdenadas() {
  const estilo = estiloDe('l-estilo');
  const l = refsCache.map((r) => ({ id: r.id, html: formatoRef(r.tipo, r.datos, estilo), orden: (r.datos.autores || r.datos.titulo || '').toLowerCase() }));
  return estilo === 'vancouver' ? l : l.sort((a, b) => a.orden.localeCompare(b.orden, 'es'));
}
function pintarRefs() {
  const estilo = estiloDe('l-estilo'), l = refsOrdenadas();
  $('#l-lista').innerHTML = l.length ? l.map((r, i) => `<div class="b-doc r-item"><div class="b-doc-cab"><span class="r-texto">${estilo === 'vancouver' ? (i + 1) + '. ' : ''}${r.html}</span><button class="icono b-borrar" data-borrar-ref="${r.id}" title="Borrar" aria-label="Borrar referencia">🗑</button></div></div>`).join('')
    : '<p class="nota">Aún no guardas referencias. Agrégalas en «Citar una fuente».</p>';
}
$$('input[name=l-estilo]').forEach((r) => r.addEventListener('change', pintarRefs));
$('#l-lista').addEventListener('click', async (e) => {
  const id = e.target.dataset.borrarRef; if (!id) return;
  if (!confirm('¿Borrar esta referencia?')) return;
  const { error } = await sb.from('referencias').delete().eq('id', Number(id));
  if (error) return toast('No se pudo borrar.');
  cargarRefs(); contarRefs();
});
$('#l-copiar').addEventListener('click', async () => {
  const estilo = estiloDe('l-estilo'), l = refsOrdenadas(); if (!l.length) return toast('No hay referencias para copiar.');
  const html = l.map((r, i) => `<p style="padding-left:1.27cm;text-indent:-1.27cm">${estilo === 'vancouver' ? (i + 1) + '. ' : ''}${r.html}</p>`).join('');
  const tmp = document.createElement('div'); tmp.innerHTML = html; const texto = [...tmp.querySelectorAll('p')].map((p) => p.textContent).join('\n');
  try { await navigator.clipboard.write([new ClipboardItem({ 'text/html': new Blob([html], { type: 'text/html' }), 'text/plain': new Blob([texto], { type: 'text/plain' }) })]); }
  catch (err) { await navigator.clipboard.writeText(texto); }
  toast('Lista copiada ✔ Pégala en Word o Google Docs (conserva las cursivas).');
});
// Formatos verificados en guías oficiales (26-nov-2026). Solo lo que dice cada guía; nada inventado.
const FORMATOS = [
  { u: 'Formato general APA 7 (trabajo de estudiante)', f: 'Guía oficial de APA Style: «Title page setup» y «Paper format»', url: 'https://apastyle.apa.org/style-grammar-guidelines/paper-format/title-page',
    partes: ['Carátula: título, nombre del autor, institución (afiliación), curso, docente y fecha de entrega', 'Cuerpo del trabajo (introducción, desarrollo y conclusiones, según lo que pida tu docente)', 'Referencias (en orden alfabético, con sangría francesa)'] },
  { u: 'USMP · Facultad de Ingeniería y Arquitectura — Informe final de tesis (enfoque cuantitativo)', f: 'Manual para la elaboración de las tesis y los trabajos de investigación (USMP, 2022)', url: 'https://fia.usmp.edu.pe/wp-content/uploads/2026/01/MANUAL-ELABORACION-TESIS.pdf',
    partes: ['Portada', 'Dedicatoria (optativa)', 'Agradecimientos (optativo)', 'Reporte de similitud', 'Declaración de originalidad', 'Índices: de contenido, y de tablas y figuras (optativo)', 'Resumen – Abstract', 'Introducción', 'Capítulo I: Marco teórico', 'Capítulo: Hipótesis y variables (investigaciones cuantitativas)', 'Capítulo: Metodología de la investigación', 'Capítulo: Resultados', 'Capítulo: Discusión', 'Conclusiones', 'Recomendaciones (solo si proceden)', 'Fuentes de información', 'Anexos (si son necesarios)'] },
  { u: 'UPAO · Facultad de Medicina Humana — Informe de tesis', f: 'Normas para la inscripción del proyecto de investigación e informe de tesis (UPAO, 2017). Citas en estilo Vancouver', url: 'https://upao.edu.pe/pdf/NORMAS%20PARA%20LA%20INSCRIPCION%20DEL%20PROYECTO%20DE%20INVESTIGACI%C3%93N%20E%20INFORME%20DE%20TESIS.pdf',
    partes: ['Página del título', 'Resumen', 'Summary o Abstract', 'Introducción', 'Material y métodos', 'Resultados (tablas, gráficos y figuras)', 'Discusión', 'Referencias bibliográficas (Vancouver)', 'Anexos'] },
  { u: 'UCV — Presentación de productos de investigación en APA 7', f: 'Manual de presentación de productos de investigación alineados a normas APA 7ma edición (UCV, 2023)', url: 'https://hdl.handle.net/20.500.12692/144461',
    partes: ['Este manual regula el formato APA 7: disposición general, tablas y figuras, citas y referencias', 'La estructura de capítulos de tu tesis la define la guía de tu escuela: consúltala con tu asesor'] },
  { u: 'UNSM (Tarapoto)', f: 'En verificación: aún no pudimos revisar la guía oficial vigente', url: '', pronto: true, partes: [] },
];
function pintarFormatos() {
  $('#f-lista').innerHTML = FORMATOS.map((f, i) => `<div class="b-doc"><div class="b-doc-cab"><b>🏛️ ${esc(f.u)}</b>${f.pronto ? '<em class="pronto-tag">Muy pronto</em>' : `<button class="boton" type="button" data-copiar-formato="${i}">Copiar esquema</button>`}</div>
    <p class="nota">Fuente: ${f.url ? `<a href="${esc(f.url)}" target="_blank" rel="noopener noreferrer">${esc(f.f)} ↗</a>` : esc(f.f)}</p>
    ${f.partes.length ? `<ol class="f-partes">${f.partes.map((p) => `<li>${esc(p)}</li>`).join('')}</ol>` : ''}</div>`).join('');
}
$('#f-lista').addEventListener('click', (e) => {
  const i = e.target.dataset.copiarFormato; if (i === undefined) return;
  const f = FORMATOS[Number(i)];
  navigator.clipboard.writeText(`${f.u}\nFuente: ${f.f}${f.url ? ' — ' + f.url : ''}\n\n` + f.partes.map((p, n) => `${n + 1}. ${p}`).join('\n')).then(() => toast('Esquema copiado ✔'));
});

// ---------- Mi día ----------
const fechaBonita = (f) => new Date(f + 'T12:00').toLocaleDateString('es-PE', { weekday: 'long', day: 'numeric', month: 'long', ...(f.slice(0, 4) !== String(new Date().getFullYear()) ? { year: 'numeric' } : {}) });
$('#m-herramientas').addEventListener('click', () => {
  if (!E.sesion) return pedirCuenta('Crea tu cuenta gratis para guardar tus tareas y recordatorios en Mi día.');
  cerrarLateral(); abrirMiDia();
});
async function abrirMiDia() {
  $('#midia').classList.remove('oculto');
  $('#md-lista').innerHTML = '<p class="nota">Cargando…</p>';
  const hasta = new Date(Date.now() + 30 * 864e5).toISOString().slice(0, 10);
  const [{ data: est }, { data: tareas }, { data: venc }] = await Promise.all([
    sb.rpc('elio_mi_dia_estado'),
    sb.from('tareas').select('id,texto,fecha,hora,hecha,hecha_en').order('fecha', { ascending: true, nullsFirst: false }).order('hora', { nullsFirst: false }).limit(600),
    sb.from('vencimientos').select('que,fecha').lte('fecha', hasta).order('fecha'),
  ]);
  const hoy = est?.hoy || new Date().toISOString().slice(0, 10);
  const pago = ['impulso', 'pro', 'ultra'].includes(est?.plan);
  $('#md-correo').checked = !!est?.correo; $('#md-correo').disabled = !pago;
  $('#md-correo-nota').textContent = pago ? 'Tus tareas del día y los vencimientos de tu Biblioteca. Solo llega si ese día hay algo.' : 'Disponible en los planes ' + NOMBRE_PLAN.impulso + ', Pro y Ultra.';
  const pend = (tareas || []).filter((t) => !t.hecha);
  const hechasHoy = (tareas || []).filter((t) => t.hecha && (t.hecha_en || '').slice(0, 10) >= hoy);
  $('#md-cupo').textContent = `${pend.length} de ${est?.tope ?? 20} tareas pendientes`;
  const fila = (t) => `<label class="md-tarea ${t.hecha ? 'hecha' : ''}"><input type="checkbox" data-hecha="${t.id}" ${t.hecha ? 'checked' : ''}><span>${esc(t.texto)}${t.hora ? ` <small>${t.hora.slice(0, 5)}</small>` : ''}${t.fecha && t.fecha > hoy ? ` <small>${fechaBonita(t.fecha)}</small>` : ''}</span><button type="button" class="icono" data-quitar="${t.id}" aria-label="Borrar tarea" title="Borrar">✕</button></label>`;
  const grupo = (titulo, l, clase = '') => l.length ? `<h3 class="${clase}">${titulo}</h3>${l.map(fila).join('')}` : '';
  const vs = (venc || []).filter((v) => v.fecha >= hoy);
  $('#md-lista').innerHTML =
    grupo('Atrasadas', pend.filter((t) => t.fecha && t.fecha < hoy), 'atrasada') +
    grupo('Hoy', pend.filter((t) => t.fecha === hoy)) +
    grupo('Próximas', pend.filter((t) => t.fecha && t.fecha > hoy)) +
    grupo('Sin fecha', pend.filter((t) => !t.fecha)) +
    (vs.length ? `<h3>Vencimientos de tu Biblioteca</h3>${vs.map((v) => `<div class="md-venc">📅 ${esc(v.que)} · ${fechaBonita(v.fecha)}</div>`).join('')}` : '') +
    grupo('Hechas hoy', hechasHoy) ||
    '<p class="nota">No tienes tareas. Escribe la primera arriba.</p>';
}
$('#md-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  const texto = $('#md-texto').value.trim(); if (texto.length < 3) return;
  const btn = e.submitter || e.target.querySelector('button[type=submit]'); btn.disabled = true;
  try {
    const j = await llamarBiblioteca({ accion: 'tarea', texto });
    $('#md-texto').value = '';
    toast(`Anotado ✔ ${j.tarea.texto}${j.tarea.fecha ? ' · ' + fechaBonita(j.tarea.fecha) : ''}`);
    abrirMiDia();
  } catch (err) { toast(err.message); } finally { btn.disabled = false; }
});
$('#md-lista').addEventListener('change', async (e) => {
  const id = e.target.dataset.hecha; if (!id) return;
  const { error } = await sb.from('tareas').update({ hecha: e.target.checked }).eq('id', Number(id));
  if (error) { e.target.checked = !e.target.checked; return toast('No se pudo guardar.'); }
  abrirMiDia();
});
$('#md-lista').addEventListener('click', async (e) => {
  const id = e.target.closest('[data-quitar]')?.dataset.quitar; if (!id) return;
  e.preventDefault();
  const { error } = await sb.from('tareas').delete().eq('id', Number(id));
  if (error) return toast('No se pudo borrar.');
  abrirMiDia();
});
$('#md-correo').addEventListener('change', async (e) => {
  const { error } = await sb.rpc('elio_mi_dia_correo', { activar: e.target.checked });
  if (error) { e.target.checked = !e.target.checked; return toast(error.message); }
  toast(e.target.checked ? 'Listo: cada mañana a las 7:00 te llega tu resumen ✔' : 'Resumen de la mañana apagado');
});

// ---------- Biblioteca (segundo cerebro) ----------
const CUPOS_BIB = { libre: { docs: 3, mb: 25, archivo: 5, preguntas: 5 }, impulso: { docs: 100, mb: 500, archivo: 10, preguntas: 40 }, pro: { docs: 200, mb: 1024, archivo: 10, preguntas: 60 }, ultra: { docs: 400, mb: 2048, archivo: 20, preguntas: 100 } };
async function llamarBiblioteca(cuerpo) {
  const { data } = await sb.auth.getSession();
  const r = await fetch(`${CFG.SUPABASE_URL}/functions/v1/elio-biblioteca`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', apikey: CFG.SUPABASE_KEY, 'x-elio-dispositivo': idDispositivo(), Authorization: `Bearer ${data.session?.access_token}` },
    body: JSON.stringify(cuerpo),
  });
  const j = await r.json().catch(() => ({}));
  if (j.codigo === 'dispositivo') abrirDispositivos(j.mensaje);
  if (!r.ok) throw new Error(j.mensaje || 'No se pudo completar. Inténtalo de nuevo.');
  return j;
}
// Mi historial: el mismo panel lateral muestra la lista de chats; la flecha vuelve al menú
$('#m-historial').addEventListener('click', () => {
  $('#lateral').classList.add('modo-historial');
  setTimeout(() => $('#buscar-chats')?.focus({ preventScroll: true }), 50);
});
$('#cerrar-historial').addEventListener('click', () => $('#lateral').classList.remove('modo-historial'));
$('#m-biblioteca').addEventListener('click', () => {
  if (!E.sesion) return pedirCuenta('Crea tu cuenta gratis para guardar tus documentos en tu Biblioteca.');
  cerrarLateral(); abrirBiblioteca();
});
async function abrirBiblioteca() {
  $('#biblioteca').classList.remove('oculto');
  $('#b-estado').textContent = ''; $('#b-lista').innerHTML = '<p class="nota">Cargando…</p>';
  const [{ data: docs }, { data: venc }] = await Promise.all([
    sb.from('documentos').select('id,nombre,paginas,resumen,estado,bytes,creado').order('creado', { ascending: false }),
    sb.from('vencimientos').select('id,documento,que,fecha,avisar,dias_antes').order('fecha'),
  ]);
  const C = CUPOS_BIB[E.estado?.plan] || CUPOS_BIB.libre;
  const mb = (docs || []).reduce((a, d) => a + d.bytes, 0) / 1048576;
  $('#b-cupos').textContent = `${(docs || []).length} de ${C.docs} documentos · ${mb.toFixed(1)} de ${C.mb >= 1024 ? C.mb / 1024 + ' GB' : C.mb + ' MB'} · ${C.preguntas} preguntas al día`;
  const hoy = new Date().toISOString().slice(0, 10);
  $('#b-lista').innerHTML = (docs || []).length ? docs.map((d) => {
    const vs = (venc || []).filter((v) => v.documento === d.id && v.fecha >= hoy);
    return `<div class="b-doc" data-id="${d.id}">
      <div class="b-doc-cab"><b>${d.estado === 'listo' ? '📄' : '⏳'} ${esc(d.nombre)}</b><small>${d.paginas} pág. · ${new Date(d.creado).toLocaleDateString('es-PE', { day: 'numeric', month: 'short' })}</small><button class="icono b-borrar" data-borrar="${d.id}" title="Borrar documento" aria-label="Borrar documento">🗑</button></div>
      ${d.resumen ? `<p>${esc(d.resumen)}</p>` : ''}
      ${vs.map((v) => `<label class="b-venc"><input type="checkbox" data-venc="${v.id}" ${v.avisar ? 'checked' : ''}> <span>📅 <b>${esc(v.que)}</b>: vence el ${new Date(v.fecha + 'T12:00').toLocaleDateString('es-PE', { day: 'numeric', month: 'long', year: 'numeric' })}. Avisarme por correo ${v.dias_antes} días antes</span></label>`).join('')}
    </div>`;
  }).join('') : '<p class="nota">Aún no tienes documentos. Sube el primero con «+ Subir documento».</p>';
}
$('#b-archivo').addEventListener('change', async (e) => {
  const f = e.target.files[0]; e.target.value = ''; if (!f) return;
  const C = CUPOS_BIB[E.estado?.plan] || CUPOS_BIB.libre;
  if (!['application/pdf', 'image/png', 'image/jpeg', 'image/webp'].includes(f.type)) return toast('Solo PDF o imágenes (PNG, JPG, WEBP).');
  if (f.size > C.archivo * 1048576) return toast(`El archivo pesa más de ${C.archivo} MB, el máximo de tu plan.`);
  $('#b-subir-btn').classList.add('ocupado');
  $('#b-estado').textContent = `Subiendo «${f.name}»…`;
  try {
    const ext = { 'application/pdf': 'pdf', 'image/png': 'png', 'image/jpeg': 'jpg', 'image/webp': 'webp' }[f.type];
    const ruta = `${E.sesion.user.id}/${crypto.randomUUID()}.${ext}`;
    const { error } = await sb.storage.from('biblioteca').upload(ruta, f, { contentType: f.type, upsert: false });
    if (error) throw new Error('No se pudo subir el archivo. Inténtalo de nuevo.');
    $('#b-estado').textContent = `Elio está leyendo «${f.name}»… (puede tardar unos segundos)`;
    const j = await llamarBiblioteca({ accion: 'procesar', ruta, nombre: f.name });
    const vs = j.vencimientos || [];
    $('#b-estado').textContent = vs.length
      ? `Listo ✔ Encontré ${vs.length === 1 ? 'una fecha importante' : vs.length + ' fechas importantes'}. Marca «Avisarme» si quieres un correo antes de que venza.`
      : 'Listo ✔ Ya puedes preguntarle a Elio sobre este documento.';
    abrirBiblioteca();
  } catch (err) { $('#b-estado').textContent = ''; toast(err.message); }
  finally { $('#b-subir-btn').classList.remove('ocupado'); }
});
$('#b-lista').addEventListener('click', async (e) => {
  const id = e.target.dataset.borrar; if (!id) return;
  if (!confirm('¿Borrar este documento de tu Biblioteca? Se borra el archivo y todo lo que Elio leyó de él.')) return;
  try { await llamarBiblioteca({ accion: 'borrar', documento: id }); toast('Documento borrado ✔'); abrirBiblioteca(); } catch (err) { toast(err.message); }
});
$('#b-lista').addEventListener('change', async (e) => {
  const v = e.target.dataset.venc; if (!v) return;
  const { error } = await sb.rpc('elio_aviso_vencimiento', { v: Number(v), activar: e.target.checked, dias: 15 });
  if (error) { e.target.checked = !e.target.checked; return toast('No se pudo guardar el aviso.'); }
  toast(e.target.checked ? 'Te avisaremos por correo 15 días antes ✔' : 'Aviso apagado');
});
$('#b-preguntar').addEventListener('submit', async (e) => {
  e.preventDefault();
  const q = $('#b-pregunta').value.trim(); if (q.length < 3) return;
  const caja = $('#b-respuesta'); caja.classList.remove('oculto'); caja.innerHTML = '<p class="nota">Buscando en tus documentos…</p>';
  try {
    const j = await llamarBiblioteca({ accion: 'preguntar', pregunta: q });
    caja.innerHTML = md(j.respuesta) + ((j.fuentes || []).length ? `<p class="b-fuentes">Fuentes: ${j.fuentes.map((f) => f.aprendizaje ? `🧠 «${esc(f.nombre)}»` : `📄 ${esc(f.nombre)}${f.pagina ? ', pág. ' + f.pagina : ''}`).join(' · ')}</p>` : '');
  } catch (err) { caja.innerHTML = `<p class="nota">${esc(err.message)}</p>`; }
});

// ---------- Biblioteca de vida (aprendizajes) ----------
const TOPE_APR = { libre: 20, impulso: 300, pro: 300, ultra: 1000 };
const ICONO_APR = { libro: '📚', articulo: '📰', video: '🎬', curso: '🎓', podcast: '🎧', otro: '✨' };
$$('[data-bpest]').forEach((b) => b.addEventListener('click', () => {
  $$('[data-bpest]').forEach((x) => x.classList.toggle('on', x === b));
  $('#b-docs').classList.toggle('oculto', b.dataset.bpest !== 'docs');
  $('#b-apr').classList.toggle('oculto', b.dataset.bpest !== 'apr');
  $('#b-hist').classList.toggle('oculto', b.dataset.bpest !== 'hist');
  if (b.dataset.bpest === 'apr') cargarAprendizajes();
  if (b.dataset.bpest === 'hist') cargarMemorias();
}));

// ---------- Trae tu historial (fase 1: prompt rápido + memoria aprobada) ----------
const IA = { chatgpt: ['ChatGPT', 'https://chatgpt.com/'], claude: ['Claude', 'https://claude.ai/'], gemini: ['Gemini', 'https://gemini.google.com/'], otro: ['tu otra IA', ''] };
let origenMem = 'chatgpt';
$$('[data-origen]').forEach((b) => b.addEventListener('click', () => {
  origenMem = b.dataset.origen; $$('[data-origen]').forEach((x) => x.classList.toggle('on', x === b));
  const [nombre, url] = IA[origenMem];
  $('#h-abrir').textContent = url ? `Abrir ${nombre} ↗` : '';
  if (url) $('#h-abrir').href = url;
}));
$('#h-copiar').addEventListener('click', () => navigator.clipboard.writeText($('#h-prompt').textContent).then(() => toast('Texto copiado ✔ Pégalo en tu otra IA')));
$('#gancho-historial').addEventListener('click', () => {
  if (!E.sesion) { location.href = 'trae-tu-historial.html'; return; }
  abrirBiblioteca(); $('[data-bpest=hist]').click();
});
async function cargarMemorias() {
  $('#h-lista').innerHTML = '<p class="nota">Cargando…</p>';
  const { data } = await sb.from('memorias').select('id,origen,resumen,estado,ocultos,creado').order('creado', { ascending: false });
  const l = data || [];
  $('#h-lista').innerHTML = l.length ? l.map((m) => `<div class="b-doc" data-mem="${m.id}">
      <div class="b-doc-cab"><b>Desde ${esc(IA[m.origen]?.[0] || 'otra IA')}</b><span class="h-estado ${m.estado}">${m.estado === 'aprobada' ? '✔ Elio la usa' : 'Borrador: revísala'}</span><button class="icono b-borrar" data-borrar-mem="${m.id}" title="Borrar" aria-label="Borrar memoria">🗑</button></div>
      ${m.ocultos ? `<p class="nota">Tapamos ${m.ocultos} dato(s) sensible(s) por tu seguridad.</p>` : ''}
      <textarea rows="6" maxlength="3000">${esc(m.resumen)}</textarea>
      <div class="a-fila fin"><small class="nota">Puedes corregir o quitar lo que quieras.</small><span>${m.estado === 'aprobada' ? '<button class="boton" data-mem-acc="borrador">Dejar de usar</button> <button class="boton principal" data-mem-acc="aprobar">Guardar cambios</button>' : '<button class="boton principal" data-mem-acc="aprobar">Aprobar y usar</button>'}</span></div>
    </div>`).join('') : '<p class="nota">Aún no traes ninguna memoria. Sigue los 3 pasos de arriba.</p>';
}
$('#h-crear').addEventListener('click', async (e) => {
  const texto = $('#h-texto').value.trim(); if (texto.length < 40) return toast('Pega la respuesta completa de tu otra IA.');
  const btn = e.currentTarget; btn.disabled = true; const txt = btn.textContent; btn.textContent = 'Elio está ordenando…';
  try {
    await llamarBiblioteca({ accion: 'memoria', origen: origenMem, texto });
    $('#h-texto').value = ''; toast('Listo ✔ Revisa tu memoria y apruébala para que Elio la use.'); cargarMemorias();
  } catch (err) { toast(err.message); } finally { btn.disabled = false; btn.textContent = txt; }
});
$('#h-lista').addEventListener('click', async (e) => {
  const borrar = e.target.dataset.borrarMem;
  if (borrar) {
    if (!confirm('¿Borrar esta memoria? Elio dejará de usarla.')) return;
    const { error } = await sb.from('memorias').delete().eq('id', Number(borrar));
    if (error) return toast('No se pudo borrar.');
    toast('Memoria borrada ✔'); return cargarMemorias();
  }
  const acc = e.target.dataset.memAcc; if (!acc) return;
  const caja = e.target.closest('[data-mem]');
  const { error } = await sb.rpc('elio_memoria_aprobar', { m: Number(caja.dataset.mem), texto: caja.querySelector('textarea').value, aprobar: acc === 'aprobar' });
  if (error) return toast(error.message);
  toast(acc === 'aprobar' ? 'Aprobada ✔ Elio ya te conoce mejor.' : 'Elio dejó de usar esta memoria.'); cargarMemorias();
});
async function cargarAprendizajes() {
  $('#a-lista').innerHTML = '<p class="nota">Cargando…</p>';
  const { data } = await sb.from('aprendizajes').select('id,tipo,titulo,enlace,resumen,ideas,etiquetas,creado').order('creado', { ascending: false }).limit(300);
  const l = data || [];
  $('#a-cupo').textContent = `${l.length} de ${TOPE_APR[E.estado?.plan] || 20} guardados`;
  $('#a-lista').innerHTML = l.length ? l.map((a) => `<div class="b-doc">
      <div class="b-doc-cab"><b>${ICONO_APR[a.tipo] || '✨'} ${esc(a.titulo)}</b><small>${new Date(a.creado).toLocaleDateString('es-PE', { day: 'numeric', month: 'short' })}</small><button class="icono b-borrar" data-borrar-apr="${a.id}" title="Borrar" aria-label="Borrar aprendizaje">🗑</button></div>
      ${a.resumen ? `<p>${esc(a.resumen)}</p>` : ''}
      ${(a.ideas || []).length ? `<ul class="a-ideas">${a.ideas.map((i) => `<li>${esc(i)}</li>`).join('')}</ul>` : ''}
      <div class="a-pie">${(a.etiquetas || []).map((e) => `<span class="p-serv">#${esc(e)}</span>`).join(' ')}${a.enlace ? ` <a href="${esc(a.enlace)}" target="_blank" rel="noopener nofollow">Abrir enlace ↗</a>` : ''}</div>
    </div>`).join('') : '<p class="nota">Aún no guardas aprendizajes. Anota el primero: un libro, un video o un curso.</p>';
}
$('#a-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  const btn = e.submitter || e.target.querySelector('button[type=submit]'); btn.disabled = true; const txt = btn.textContent; btn.textContent = 'Elio está resumiendo…';
  try {
    await llamarBiblioteca({ accion: 'aprender', tipo: $('#a-tipo').value, titulo: $('#a-titulo').value.trim(), enlace: $('#a-enlace').value.trim(), texto: $('#a-texto').value.trim() });
    $('#a-titulo').value = ''; $('#a-enlace').value = ''; $('#a-texto').value = '';
    toast('Guardado ✔ Ya puedes preguntarle a Elio sobre esto.'); cargarAprendizajes();
  } catch (err) { toast(err.message); } finally { btn.disabled = false; btn.textContent = txt; }
});
$('#a-lista').addEventListener('click', async (e) => {
  const id = e.target.dataset.borrarApr; if (!id) return;
  if (!confirm('¿Borrar este aprendizaje?')) return;
  const { error } = await sb.from('aprendizajes').delete().eq('id', Number(id));
  if (error) return toast('No se pudo borrar.');
  toast('Borrado ✔'); cargarAprendizajes();
});

// ---------- Privacidad y mis datos ----------
const NOMBRE_SERVICIO = { logrin: 'Logrin', creago: 'CreaGo', kivo: 'Kivo', paginas_web: 'Páginas web', eleva: 'Eleva' };
let misDatos = null;
$('#ver-privacidad').addEventListener('click', abrirPrivacidad);
async function abrirPrivacidad() {
  $('#menu-usuario').classList.add('oculto');
  $('#privacidad').classList.remove('oculto');
  if (sb && !DEMO) {   // «Ayúdanos a mejorar»: voluntario en los planes de pago; informativo en Libre
    const { data: m } = await sb.rpc('elio_mi_mejora');
    const libre = (m?.plan || 'libre') === 'libre';
    $('#p-mejora-fila').hidden = libre; $('#p-mejora-libre').hidden = !libre;
    $('#p-mejora').checked = !!m?.voluntaria;
  }
  $('#p-lista').innerHTML = '<p class="nota">Cargando…</p>';
  if (DEMO) misDatos = { aprende: true, acepta_ofertas: false, intereses: [{ fecha: new Date().toISOString(), rubro: 'bodega', tema: 'ventas', necesidad: 'vender más por whatsapp', servicio: 'kivo' }], recomendaciones: [] };
  else { const r = await sb.rpc('elio_mi_privacidad'); if (r.error) { $('#p-lista').innerHTML = '<p class="nota">No se pudo cargar. Inténtalo de nuevo.</p>'; return; } misDatos = r.data; }
  cargarRecuerdos();
  $('#p-aprende').checked = !!misDatos.aprende; $('#p-ofertas').checked = !!misDatos.acepta_ofertas;
  const l = misDatos.intereses || [];
  $('#p-lista').innerHTML = l.length ? l.map((i) => `<div class="p-item"><b>${esc([i.rubro, i.tema].filter(Boolean).join(' · ') || 'Interés')}</b>${i.necesidad ? ` — ${esc(i.necesidad)}` : ''}${i.servicio ? ` <span class="p-serv">${NOMBRE_SERVICIO[i.servicio] || ''}</span>` : ''}<small>${new Date(i.fecha).toLocaleDateString('es-PE', { day: 'numeric', month: 'short', year: 'numeric' })}</small></div>`).join('')
    : `<p class="nota">${misDatos.aprende ? 'Todavía no hay nada aprendido.' : 'El aprendizaje está apagado: Elio no guarda tus intereses.'}</p>`;
}
async function guardarPermisos() {
  const aprender = $('#p-aprende').checked, ofertas = $('#p-ofertas').checked;
  if (!aprender && misDatos?.aprende && (misDatos.intereses || []).length && !confirm('Al apagarlo se borra todo lo que Elio aprendió de ti. ¿Continuar?')) { $('#p-aprende').checked = true; return; }
  if (!DEMO) { const { error } = await sb.rpc('elio_privacidad_ajustar', { aprender, ofertas }); if (error) return toast('No se pudo guardar. Inténtalo de nuevo.'); }
  toast('Preferencias guardadas ✔'); abrirPrivacidad();
}
$('#p-aprende').addEventListener('change', guardarPermisos);
// Memoria automática (SQL 29): ver, corregir, borrar, agregar y prender/apagar
let misRecuerdos = null;
async function cargarRecuerdos() {
  $('#p-recuerdos').innerHTML = '<p class="nota">Cargando…</p>';
  if (DEMO) misRecuerdos = { activa: true, tope: 15, lista: [{ id: 1, texto: 'Tiene una bodega en Tarapoto', origen: 'auto', fecha: new Date().toISOString() }, { id: 2, texto: 'Prefiere respuestas cortas', origen: 'pedido', fecha: new Date().toISOString() }] };
  else { const r = await sb.rpc('elio_mis_recuerdos'); if (r.error) { $('#p-recuerdos').innerHTML = '<p class="nota">No se pudo cargar. Inténtalo de nuevo.</p>'; return; } misRecuerdos = r.data; }
  const m = misRecuerdos, l = m.lista || [];
  $('#p-memoria').checked = !!m.activa;
  $('#p-rec-form').hidden = !m.activa || l.length >= m.tope;
  $('#p-rec-cupo').textContent = m.activa ? `${l.length} de ${m.tope} recuerdos de tu plan.${l.length >= m.tope ? ' Llegaste al máximo: borra alguno para que Elio recuerde cosas nuevas.' : ''}` : '';
  const DE = { auto: 'Elio lo notó', pedido: 'Lo pediste', tu: 'Lo escribiste tú' };
  $('#p-recuerdos').innerHTML = !m.activa ? '<p class="nota">La memoria está apagada: Elio no recuerda nada entre chats.</p>'
    : l.length ? l.map((r) => `<div class="p-item p-rec" data-rec="${Number(r.id)}"><input value="${esc(r.texto)}" maxlength="200" aria-label="Recuerdo"><small>${DE[r.origen] || ''}</small><button type="button" class="icono" data-rec-guardar title="Guardar cambio" aria-label="Guardar cambio">💾</button><button type="button" class="icono" data-rec-borrar title="Olvidar" aria-label="Olvidar este recuerdo">🗑</button></div>`).join('')
    : '<p class="nota">Elio todavía no recuerda nada de ti. Cuéntale a qué te dedicas o dile «recuerda que…».</p>';
}
$('#p-recuerdos').addEventListener('click', async (e) => {
  const fila = e.target.closest('[data-rec]'); if (!fila) return;
  const id = Number(fila.dataset.rec);
  if (e.target.dataset.recBorrar !== undefined) {
    if (!DEMO) { const { error } = await sb.from('recuerdos').delete().eq('id', id); if (error) return toast('No se pudo borrar.'); }
    toast('Listo, Elio lo olvidó ✔'); return cargarRecuerdos();
  }
  if (e.target.dataset.recGuardar !== undefined) {
    if (!DEMO) { const { error } = await sb.rpc('elio_recuerdo_editar', { r: id, texto: fila.querySelector('input').value }); if (error) return toast(error.message); }
    toast('Recuerdo corregido ✔'); cargarRecuerdos();
  }
});
$('#p-rec-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  const texto = $('#p-rec-texto').value.trim(); if (texto.length < 3) return toast('Escribe lo que Elio debe recordar.');
  if (!DEMO) { const { error } = await sb.rpc('elio_recuerdo_agregar', { texto }); if (error) return toast(error.message); }
  $('#p-rec-texto').value = ''; toast('Elio lo recordará ✔'); cargarRecuerdos();
});
$('#p-memoria').addEventListener('change', async () => {
  const activar = $('#p-memoria').checked;
  if (!activar && (misRecuerdos?.lista || []).length && !confirm('Al apagar la memoria, Elio olvida todo lo que recuerda de ti. ¿Continuar?')) { $('#p-memoria').checked = true; return; }
  if (!DEMO) { const { error } = await sb.rpc('elio_memoria_ajustar', { activar }); if (error) { $('#p-memoria').checked = !activar; return toast('No se pudo guardar. Inténtalo de nuevo.'); } }
  toast(activar ? 'Memoria prendida ✔ Elio recordará lo útil y te avisará.' : 'Memoria apagada ✔ Se borró todo lo recordado.'); cargarRecuerdos();
});
$('#p-mejora').addEventListener('change', async () => {
  const activar = $('#p-mejora').checked;
  if (!activar && !confirm('Al apagarlo se borran las conversaciones que compartiste para mejorar Elio. ¿Continuar?')) { $('#p-mejora').checked = true; return; }
  const { error } = await sb.rpc('elio_mejora_voluntaria', { activar });
  if (error) { $('#p-mejora').checked = !activar; return toast('No se pudo guardar. Inténtalo de nuevo.'); }
  toast(activar ? '¡Gracias! Nos ayudas a mejorar Elio ✔' : 'Listo ✔ Ya no se guardan tus conversaciones para mejorar Elio.');
});
$('#p-ofertas').addEventListener('change', guardarPermisos);
$('#p-borrar').addEventListener('click', async () => {
  if (!confirm('¿Borrar todo lo que Elio aprendió de ti? No se puede deshacer.')) return;
  if (!DEMO) { const { error } = await sb.rpc('elio_borrar_mis_intereses'); if (error) return toast('No se pudo borrar. Inténtalo de nuevo.'); }
  toast('Listo: se borró lo aprendido ✔'); abrirPrivacidad();
});
$('#p-voz-olvidar').addEventListener('click', () => {
  const n = Object.keys(vozAprendido()).length;
  if (!n) return toast('Elio todavía no aprendió nada de tu voz en este equipo.');
  if (!confirm(`Elio olvidará ${n} corrección(es) de dictado guardadas en este equipo. ¿Continuar?`)) return;
  try { localStorage.removeItem(VOZ_CLAVE); } catch {}
  toast('Listo ✔ Elio olvidó lo aprendido de tu voz.');
});
$('#p-descargar').addEventListener('click', () => {
  if (!misDatos) return;
  const datos = { exportado: new Date().toISOString(), cuenta: { nombre: E.estado?.nombre || '', correo: E.sesion?.user?.email || '' }, ...misDatos, memoria: misRecuerdos?.lista || [] };
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([JSON.stringify(datos, null, 2)], { type: 'application/json' }));
  a.download = 'mis-datos-elio.json'; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 2000);
});

// Clic en un servicio recomendado (solo se anota si la persona dio permiso; el servidor lo comprueba)
function servicioDeEnlace(u) {
  if (/logrin\.flexgogroup\.com|flexgogroup\.com\/logrin/i.test(u)) return 'logrin';
  const m = u.match(/flexgogroup\.com\/(creago|kivo|paginas-web|eleva)/i);
  return m ? m[1].toLowerCase().replace('-', '_') : null;
}
$('#mensajes').addEventListener('click', (e) => {
  const a = e.target.closest('a[href]'); if (!a) return;
  if (!a.target) { a.target = '_blank'; a.rel = 'noopener noreferrer nofollow'; }
  const serv = servicioDeEnlace(a.href);
  if (serv && sb && E.sesion && !DEMO) sb.rpc('elio_clic_recomendacion', { serv, conv: E.conv || null });
});

// ---------- Administración ----------
$('#ir-admin').addEventListener('click', cargarAdmin);
// El panel exige la verificación en dos pasos (2FA con una app como Google Authenticator).
let factor2fa = null;
async function pedir2fa() {
  const { data: nivel } = await sb.auth.mfa.getAuthenticatorAssuranceLevel();
  if (nivel?.currentLevel === 'aal2') return true;
  const { data: f } = await sb.auth.mfa.listFactors();
  const listo = (f?.totp || []).find((x) => x.status === 'verified');
  $('#admin-2fa').classList.remove('oculto'); $('#admin-resumen').innerHTML = ''; $('#admin-pagos').innerHTML = '';
  $('#admin-2fa-qr').hidden = true; $('#admin-2fa-clave').hidden = true; $('#admin-2fa-codigo').value = '';
  if (listo) {
    factor2fa = listo.id;
    $('#admin-2fa-txt').textContent = 'Por seguridad, escribe el código de 6 números que muestra tu app de verificación (Google Authenticator u otra).';
  } else {
    for (const x of (f?.all || []).filter((x) => x.status !== 'verified')) await sb.auth.mfa.unenroll({ factorId: x.id });
    const { data: nuevo, error } = await sb.auth.mfa.enroll({ factorType: 'totp', friendlyName: 'Elio admin' });
    if (error) { $('#admin-2fa-txt').textContent = 'No se pudo activar la verificación en dos pasos: ' + error.message; return false; }
    factor2fa = nuevo.id;
    $('#admin-2fa-txt').textContent = 'Activa la verificación en dos pasos: abre Google Authenticator (o Microsoft Authenticator) en tu celular, toca «+», escanea este código y escribe los 6 números que aparecen.';
    $('#admin-2fa-qr').src = nuevo.totp.qr_code; $('#admin-2fa-qr').hidden = false;
    $('#admin-2fa-clave').textContent = 'Si no puedes escanear, escribe esta clave en la app: ' + nuevo.totp.secret; $('#admin-2fa-clave').hidden = false;
  }
  $('#admin-2fa-codigo').focus();
  return false;
}
$('#admin-2fa-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  const { error } = await sb.auth.mfa.challengeAndVerify({ factorId: factor2fa, code: $('#admin-2fa-codigo').value.trim() });
  if (error) return toast('Código incorrecto o vencido. Escribe el que aparece ahora en tu app.');
  toast('Verificación correcta ✔'); cargarAdmin();
});

async function cargarAdmin() {
  $('#admin').classList.remove('oculto');
  if (!DEMO && !(await pedir2fa())) return;
  $('#admin-2fa').classList.add('oculto');
  let d = DEMO ? { usuarios: 3, por_plan: { libre: 2, impulso: 1 }, gasto_hoy: { total_usd: 0.12 }, gasto_mes: 1.4, mensajes_hoy: 57, pagos: [{ id: 1, plan: 'impulso', monto: 56.99, operacion: '12345678', estado: 'pendiente', creado: new Date().toISOString(), nombre: 'Ana', email: 'ana@correo.com' }] } : null;
  if (!DEMO) { const r = await sb.rpc('elio_admin_resumen'); if (r.error) { $('#admin-resumen').textContent = 'Sin permiso.'; return; } d = r.data; }
  const pp = d.por_plan || {};
  $('#admin-resumen').innerHTML = [
    ['Usuarios', d.usuarios], ['Libre / ' + NOMBRE_PLAN.impulso + ' / Pro / Ultra', `${pp.libre || 0} / ${pp.impulso || 0} / ${pp.pro || 0} / ${pp.ultra || 0}`],
    ['Mensajes hoy', d.mensajes_hoy], ['Gasto IA hoy', 'US$ ' + Number(d.gasto_hoy?.total_usd || 0).toFixed(3)], ['Gasto IA del mes', 'US$ ' + Number(d.gasto_mes || 0).toFixed(2)],
  ].map(([k, v]) => `<div><b>${esc(v)}</b><small>${k}</small></div>`).join('');
  $('#admin-pagos').innerHTML = (d.pagos || []).length ? d.pagos.map((p) => `<div class="pago-fila"><div><b>${esc(p.nombre || '')}</b> · ${esc(p.email || '')}<br>${NOMBRE_PLAN[p.plan]} · S/ ${Number(p.monto).toFixed(2)} · Operación <b>${esc(p.operacion)}</b> · ${new Date(p.creado).toLocaleString('es-PE', { dateStyle: 'short', timeStyle: 'short' })} <span class="estado ${p.estado}">${p.estado}</span></div>
    <div class="acc">${p.estado === 'pendiente' ? `<button class="boton principal" data-ok="${p.id}">Aprobar</button><button class="boton" data-no="${p.id}">Rechazar</button>` : ''}</div></div>`).join('') : '<p class="nota">Todavía no hay pagos.</p>';
  cargarIntereses(); cargarConsumo(); cargarEncuestaAdmin(); cargarResenasAdmin(); cargarValoracionesAdmin(); cargarSeguridadAdmin(); cargarAprendizajeAdmin(); cargarPorCobrarAdmin();
}
const ESTADO_PAGO = { por_vencer: 'Por vencer', vencido: 'Vencido (en gracia)', pausado: 'Pausado (pasó a Libre)' };
async function cargarPorCobrarAdmin() {
  if (DEMO) return;
  const r = await sb.rpc('elio_admin_por_cobrar'); if (r.error) { $('#admin-por-cobrar').innerHTML = '<p class="nota">No se pudo cargar.</p>'; return; }
  $('#admin-por-cobrar').innerHTML = (r.data || []).filter((x) => ESTADO_PAGO[x.estado]).map((x) => `<div class="pago-fila"><div><b>${esc(x.nombre || '')}</b> · ${esc(x.email || '')}<br>${NOMBRE_PLAN[x.plan] || esc(x.plan)} · S/ ${Number(x.monto).toFixed(2)} · vence ${esc(x.vence)} <span class="estado ${x.estado === 'por_vencer' ? 'pendiente' : 'rechazado'}">${ESTADO_PAGO[x.estado]}</span>${x.pago_pendiente ? ' · <b>pago en revisión</b>' : ''}</div></div>`).join('') || '<p class="nota">Nadie por cobrar.</p>';
}
const NOMBRE_TEMA = { programacion: 'Programación y Excel', negocio: 'Negocio y ventas', estudio: 'Estudios', redaccion: 'Redacción', idiomas: 'Idiomas', salud: 'Salud', legal: 'Legal', finanzas: 'Finanzas', ideas: 'Ideas', otro: 'Otros' };
async function cargarAprendizajeAdmin() {
  if (DEMO) return;
  const r = await sb.rpc('elio_admin_aprendizaje'); if (r.error) { $('#admin-aprendizaje').innerHTML = '<p class="nota">No se pudo cargar.</p>'; return; }
  const d = r.data || {}, e = d.embudo || {}, pct = (a, b) => b ? Math.round(100 * a / b) + ' %' : '—';
  const lista = (xs, fn) => (xs || []).map(fn).join(' · ') || '—';
  $('#admin-aprendizaje').innerHTML = `<p class="nota"><b>Temas más pedidos:</b> ${lista(d.temas, (x) => `${NOMBRE_TEMA[x.clave] || esc(x.clave)} ${x.n}`)}</p>
    <p class="nota"><b>Motores:</b> ${lista(d.por_motor, (x) => `${MOTORES[x.motor]?.[0] || esc(x.motor)} (${NOMBRE_PLAN[x.plan] || esc(x.plan)}) ${x.n}`)}</p>
    <p class="nota"><b>Dónde se frena la gente:</b> ${lista(d.topes, (x) => `${esc(x.clave)} (${NOMBRE_PLAN[x.plan] || esc(x.plan)}) ${x.n}`)}</p>
    <p class="nota"><b>Errores:</b> ${lista(d.errores, (x) => `${esc(x.clave)} ${x.n}`)}</p>
    <p class="nota"><b>Embudo:</b> ${e.registros || 0} registros · ${e.registros_que_chatearon || 0} llegaron a chatear (${pct(e.registros_que_chatearon, e.registros)}) · ${e.chats || 0} chats, ${e.chats_de_un_mensaje || 0} de un solo mensaje (${pct(e.chats_de_un_mensaje, e.chats)}).</p>
    <p class="nota">Solo totales por categoría: nunca el texto ni quién lo escribió.</p>`;
}
const NOMBRE_EVENTO = { SECRET_BLOCK: 'Claves o datos bancarios tapados', PRIVACY_REDACT: 'Documentos tapados', RATE_LIMIT: 'Ráfagas frenadas', BUSY_LIMIT: 'Mensajes simultáneos frenados', OUTPUT_BLOCK: 'Salidas tapadas', CANARY_LEAK: '⚠️ Intento de sacar instrucciones internas', CRISIS_SUPPORT: 'Apoyo en crisis', FILE_REJECT: 'Archivos rechazados', ACCESS_DENIED: 'Accesos denegados', POLICY_UNAVAILABLE: 'Control no disponible' };
async function cargarSeguridadAdmin() {
  if (DEMO) return;
  const r = await sb.rpc('elio_admin_seguridad'); if (r.error) { $('#admin-seguridad').innerHTML = '<p class="nota">No se pudo cargar.</p>'; return; }
  const d = r.data || {};
  $('#admin-seguridad').innerHTML = `<p class="nota">${d.total || 0} eventos${d.canario ? ` · <b>⚠️ ${d.canario} con el dato de control</b>` : ''}. Solo se guarda el tipo, nunca el mensaje.</p>
    <div class="tabla-int"><div class="fila cab"><span>Evento</span><span>Dónde</span><span>Veces</span><span>Personas</span></div>
    ${(d.por_codigo || []).map((x) => `<div class="fila"><span>${NOMBRE_EVENTO[x.codigo] || esc(x.codigo)}</span><span>${esc(x.flujo)}</span><span>${x.n}</span><span>${x.personas}</span></div>`).join('') || '<div class="fila"><span>Sin eventos</span></div>'}</div>`;
}
async function cargarValoracionesAdmin() {
  if (DEMO) return;
  const r = await sb.rpc('elio_admin_valoraciones'); if (r.error) { $('#admin-valoraciones').innerHTML = '<p class="nota">No se pudo cargar.</p>'; return; }
  const d = r.data || {}, pv = d.por_valor || {}, t = d.total || 0, pct = (n) => t ? Math.round(100 * (n || 0) / t) + ' %' : '—';
  $('#admin-valoraciones').innerHTML = `<p class="nota">${t} valoraciones · 👍 ${pv.buena || 0} (${pct(pv.buena)}) · 😐 ${pv.regular || 0} (${pct(pv.regular)}) · 👎 ${pv.mala || 0} (${pct(pv.mala)})</p>
    <div class="tabla-int"><div class="fila cab"><span>Motor</span><span>👍</span><span>😐</span><span>👎</span></div>
    ${(d.por_motor || []).map((x) => `<div class="fila"><span>${MOTORES[x.motor]?.[0] || esc(x.motor || '—')}</span><span>${x.buenas}</span><span>${x.regulares}</span><span>${x.malas}</span></div>`).join('') || '<div class="fila"><span>Sin valoraciones todavía</span></div>'}</div>
    ${(d.motivos || []).length ? '<p class="nota"><b>Motivos recientes (Regular y Mala):</b></p>' + d.motivos.map((x) => `<p class="nota">${x.valor === 'mala' ? '👎' : '😐'} ${MOTORES[x.motor]?.[0] || ''} · ${esc(x.motivo)}</p>`).join('') : ''}`;
}
async function cargarResenasAdmin() {
  if (DEMO) return;
  const r = await sb.rpc('elio_admin_resenas'); if (r.error) { $('#admin-resenas').innerHTML = '<p class="nota">No se pudo cargar.</p>'; return; }
  $('#admin-resenas').innerHTML = (r.data || []).map((x) => `<div class="pago-fila"><div><b>${esc(x.nombre)}</b> · ${'★'.repeat(x.estrellas)}${'☆'.repeat(5 - x.estrellas)} · ${NOMBRE_PLAN[x.plan] || esc(x.plan)} <span class="estado ${x.estado}">${x.estado}</span><br>${esc(x.texto)}</div>
    <div class="acc">${x.estado !== 'aprobada' ? `<button class="boton principal" data-res-ok="${x.id}">Aprobar</button>` : ''}${x.estado !== 'rechazada' ? `<button class="boton" data-res-no="${x.id}">Rechazar</button>` : ''}</div></div>`).join('') || '<p class="nota">Todavía no hay reseñas.</p>';
}
$('#admin-resenas').addEventListener('click', async (e) => {
  const id = e.target.dataset.resOk || e.target.dataset.resNo; if (!id) return;
  const { error } = await sb.rpc('elio_moderar_resena', { id, aprobar: !!e.target.dataset.resOk });
  if (error) return toast(error.message);
  toast('Listo ✔'); cargarResenasAdmin(); cargarResumenPorque();
});
const NOMBRE_FUNCION = { chat: 'Chat', invitado: 'Invitados', biblioteca: 'Biblioteca / Mi día', busqueda: 'Búsqueda', imagen: 'Imágenes' };
async function cargarConsumo() {
  if (DEMO) return;
  const r = await sb.rpc('elio_admin_consumo'); if (r.error) { $('#admin-consumo').innerHTML = '<p class="nota">No se pudo cargar.</p>'; return; }
  const d = r.data || {};
  $('#admin-consumo').innerHTML = `<div class="tabla-int"><div class="fila cab"><span>Función · motor</span><span>Mensajes</span><span>Créditos</span><span>Costo US$</span></div>
    ${(d.por_funcion || []).map((x) => `<div class="fila"><span>${NOMBRE_FUNCION[x.funcion] || esc(x.funcion)} · ${MOTORES[x.motor]?.[0] || esc(x.motor)}</span><span>${x.n}</span><span>${x.creditos}</span><span>${Number(x.costo).toFixed(4)}</span></div>`).join('') || '<div class="fila"><span>Sin consumo todavía</span></div>'}</div>
    <p class="nota">Por plan: ${(d.por_plan || []).map((x) => `${NOMBRE_PLAN[x.plan] || x.plan}: ${x.personas} persona(s), US$ ${Number(x.costo).toFixed(4)}`).join(' · ') || '—'}</p>`;
}
const ETQ_ENC = { chatgpt: 'ChatGPT', gemini: 'Gemini', claude: 'Claude', copilot: 'Copilot', meta: 'Meta AI', ninguna: 'Ninguna', otra: 'Otra', estudiar: 'Estudiar', trabajo: 'Trabajo', redactar: 'Redactar', investigar: 'Investigar', imagenes: 'Imágenes', programar: 'Programar', organizar: 'Organizar mi día', negocio: 'Mi negocio', web: 'Buscar en internet', investigacion: 'Investigación profunda', documentos: 'Leer documentos', recordatorios: 'Recordatorios', voz: 'Voz', video: 'Video', no: 'No pagaría', hasta20: 'Hasta S/ 20', '20a40': 'S/ 20–40', '40a90': 'S/ 40–90', mas90: 'Más de S/ 90' };
async function cargarEncuestaAdmin() {
  if (DEMO) return;
  const r = await sb.rpc('elio_admin_encuesta'); if (r.error) { $('#admin-encuesta').innerHTML = '<p class="nota">No se pudo cargar.</p>'; return; }
  const d = r.data || {}; const lista = (x) => (x || []).map((i) => `${ETQ_ENC[i.nombre] || esc(i.nombre)} <b>${i.n}</b>`).join(' · ') || '—';
  $('#admin-encuesta').innerHTML = `<p class="nota">Respuestas: <b>${d.total || 0}</b> ${d.total ? '<button class="boton" id="enc-csv" type="button">Descargar CSV</button>' : ''}</p>
    <p><b>Qué IA usan:</b> ${lista(d.usa)}</p><p><b>Para qué:</b> ${lista(d.para)}</p><p><b>Qué les falta:</b> ${lista(d.falta)}</p><p><b>¿Pagarían?:</b> ${lista(d.pagaria)}</p>
    ${(d.comentarios || []).length ? `<h4>Comentarios</h4>${d.comentarios.map((c) => `<div class="p-item">${esc(c.comentario)}<small>${new Date(c.creado).toLocaleDateString('es-PE')}</small></div>`).join('')}` : ''}`;
  const b = $('#enc-csv');
  if (b) b.onclick = () => { const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob(['fecha;usa;para;falta;pagaria;comentario\n' + (d.csv || '')], { type: 'text/csv;charset=utf-8' })); a.download = 'encuesta-elio.csv'; a.click(); };
}
async function cargarIntereses() {
  let d = DEMO ? { con_permiso: 1, temas: [{ nombre: 'ventas', n: 3 }], rubros: [{ nombre: 'bodega', n: 2 }], servicios: [{ servicio: 'kivo', interesados: 1, mostradas: 2, clics: 1 }], contactables: [] } : null;
  if (!DEMO) { const r = await sb.rpc('elio_admin_intereses'); if (r.error) { $('#admin-intereses').innerHTML = '<p class="nota">No se pudieron cargar.</p>'; return; } d = r.data; }
  const lista = (x) => (x || []).length ? x.map((t) => `${esc(t.nombre)} <b>${t.n}</b>`).join(' · ') : '—';
  $('#admin-intereses').innerHTML = `<p class="nota">Personas que dieron permiso: <b>${d.con_permiso}</b></p>
    <p><b>Temas más buscados:</b> ${lista(d.temas)}</p><p><b>Rubros:</b> ${lista(d.rubros)}</p>
    <div class="tabla-int"><div class="fila cab"><span>Servicio</span><span>Interesados</span><span>Recomendado</span><span>Clics</span></div>
    ${(d.servicios || []).map((s) => `<div class="fila"><span>${NOMBRE_SERVICIO[s.servicio]}</span><span>${s.interesados}</span><span>${s.mostradas}</span><span>${s.clics}</span></div>`).join('')}</div>
    <h4>Con intención de compra y que aceptaron ofertas</h4>
    ${(d.contactables || []).length ? d.contactables.map((c) => `<div class="pago-fila"><div><b>${esc(c.nombre || '')}</b> · ${esc(c.email)}<br>${esc((c.servicios || '').split(', ').map((x) => NOMBRE_SERVICIO[x] || x).join(', '))}</div></div>`).join('') : '<p class="nota">Todavía nadie.</p>'}`;
}
$('#admin-pagos').addEventListener('click', async (e) => {
  const id = e.target.dataset.ok || e.target.dataset.no; if (!id) return;
  const aprobar = !!e.target.dataset.ok;
  const motivo = aprobar ? null : prompt('Motivo del rechazo (lo verá solo el equipo):', 'No encontramos el pago en Yape');
  if (!aprobar && motivo === null) return;
  if (!aprobar && !confirm('¿Rechazar este pago?')) return;
  if (!DEMO) { const { error } = await sb.rpc('elio_admin_pago', { pago: Number(id), aprobar, motivo }); if (error) return toast(error.message); }
  toast(aprobar ? 'Plan activado por 30 días ✔' : 'Pago rechazado'); cargarAdmin();
});

// ---------- Menú lateral (celular) y salir ----------
const esMovil = () => matchMedia('(max-width:860px)').matches;
function cerrarLateral() { document.body.classList.remove('lat-abierto'); }
$('#abrir-lateral').addEventListener('click', () => { if (esMovil()) document.body.classList.add('lat-abierto'); else document.body.classList.remove('lat-cerrado'); });
$('#cerrar-lateral').addEventListener('click', () => { if (esMovil()) cerrarLateral(); else document.body.classList.add('lat-cerrado'); });
$('#salir').addEventListener('click', async () => { if (sb) await sb.auth.signOut(); else location.reload(); });

iniciar();
