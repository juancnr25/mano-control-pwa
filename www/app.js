'use strict';
/* ManoControl: interfaz. La detección y las acciones corren en el servicio nativo. */

const esNativo = !!(window.Capacitor && Capacitor.isNativePlatform && Capacitor.isNativePlatform());
const esWeb = !esNativo && !/[?&]sim\b/.test(location.search);
const Mano = esNativo ? Capacitor.registerPlugin('Mano') : esWeb ? crearMotorWeb() : crearSimulador();
document.body.classList.toggle('web', !esNativo);
const $ = s => document.querySelector(s);
const $$ = s => Array.from(document.querySelectorAll(s));

/* ---------------------------------------------------------------- catálogos */
const GESTOS = [
  ['barrido_izq', '✋ Barrido ←'], ['barrido_der', '✋ Barrido →'],
  ['barrido_arriba', '✋ Barrido ↑'], ['barrido_abajo', '✋ Barrido ↓'],
  ['v', '✌ V sostenida'], ['pulgar', '👍 Pulgar arriba'], ['tres', '🤟 Tres dedos'],
  ['rock', '🤘 Cuernos'], ['pellizco', '🤏 Pellizco']
];
const TODAS_ACCIONES = [
  ['Sistema', [['atras', 'Atrás'], ['inicio', 'Inicio'], ['recientes', 'Apps recientes'], ['notificaciones', 'Notificaciones'],
    ['ajustes_rapidos', 'Ajustes rápidos'], ['bloquear', 'Bloquear pantalla'], ['captura', 'Captura de pantalla'], ['pantalla_dividida', 'Pantalla dividida']]],
  ['Deslizar y tocar', [['siguiente_contenido', 'Siguiente (deslizar ↑)'], ['contenido_anterior', 'Anterior (deslizar ↓)'],
    ['deslizar_izq', 'Deslizar ←'], ['deslizar_der', 'Deslizar →'], ['tocar_centro', 'Tocar el centro'], ['doble_toque', 'Doble toque (me gusta)']]],
  ['Multimedia', [['play_pausa', 'Play / pausa'], ['pista_sig', 'Pista siguiente'], ['pista_ant', 'Pista anterior'],
    ['vol_subir', 'Subir volumen'], ['vol_bajar', 'Bajar volumen'], ['silenciar', 'Silenciar']]],
  ['Utilidades', [['linterna', 'Linterna'], ['pausar_gestos', 'Pausar gestos'], ['siguiente_modo', 'Siguiente modo'], ['abrir_app:?', 'Abrir una app…']]],
  ['Presentación (Remoto.py)', [['pres_siguiente', 'Slide siguiente'], ['pres_anterior', 'Slide anterior'], ['pres_avanzar', 'Avanzar etapa'],
    ['pres_zoom', 'Zoom a la imagen'], ['pres_fs', 'Pantalla completa'], ['pres_play', 'Reproducir'], ['pres_reiniciar', 'Reiniciar'],
    ['pres_escape', 'Salir / Escape'], ['pres_tema', 'Tema claro/oscuro']]]
];
const ACCIONES = TODAS_ACCIONES.map(g => [g[0], g[1].slice()]);
if (!esNativo) ACCIONES.forEach(g => g[1] = g[1].filter(a => accionWeb(a[0])));
for (let i = ACCIONES.length - 1; i >= 0; i--) if (!ACCIONES[i][1].length) ACCIONES.splice(i, 1);
const NOMBRE_ACCION = {tocar_puntero: 'Tocar en el cursor', clic_presentacion: 'Clic en la presentación'};
TODAS_ACCIONES.forEach(g => g[1].forEach(a => NOMBRE_ACCION[a[0]] = a[1]));
const NOMBRE_GESTO = Object.fromEntries(GESTOS);
const NOMBRE_POSE = {mano: '✋ Palma abierta', indice: '☝ Índice', v: '✌ V', puno: '✊ Puño', pulgar: '👍 Pulgar',
  tres: '🤟 Tres dedos', rock: '🤘 Cuernos', otro: '· Mano'};

function configBase() {
  return {
    version: 1,
    ajustes: {umbralBarrido: 0.22, pinchOn: 0.28, pinchOff: 0.45, holdMs: 700, holdPunoMs: 1000, margen: 0.15,
      suavizado: 1.0, sensibilidadPoses: 1.0, soloMiMano: false, tolerancia: 2.5, vibrar: true, reposoSeg: 10},
    modos: [
      {id: 'celular', nombre: 'Celular', puntero: 'pantalla', mapa: {barrido_arriba: 'siguiente_contenido', barrido_abajo: 'contenido_anterior',
        barrido_izq: 'deslizar_izq', barrido_der: 'deslizar_der', v: 'atras', pulgar: 'inicio', tres: 'notificaciones', rock: 'recientes'}},
      {id: 'multimedia', nombre: 'Multimedia', puntero: 'ninguno', mapa: {barrido_izq: 'pista_sig', barrido_der: 'pista_ant',
        barrido_arriba: 'vol_subir', barrido_abajo: 'vol_bajar', pulgar: 'play_pausa', pellizco: 'play_pausa', v: 'silenciar', tres: 'linterna'}},
      {id: 'presentacion', nombre: 'Presentación', puntero: 'presentacion', mapa: {barrido_izq: 'pres_siguiente', barrido_der: 'pres_anterior',
        v: 'pres_zoom', pulgar: 'pres_avanzar', tres: 'pres_fs', rock: 'pres_escape'}}
    ],
    poses: [], perfil: null, remoto: {ip: '', puerto: 8000, puertoTls: 8443}, apps: {}
  };
}
function configBaseWeb() {
  const c = configBase();
  c.modos = [c.modos[2],
    {id: 'diapos', nombre: 'Solo diapositivas', puntero: 'ninguno', mapa: {barrido_izq: 'pres_siguiente', barrido_der: 'pres_anterior',
      pulgar: 'pres_avanzar', tres: 'pres_fs', rock: 'pres_escape'}}];
  return c;
}
const configInicial = () => esNativo ? configBase() : configBaseWeb();

/* ---------------------------------------------------------------- estado */
let cfg = configInicial(), modoActivo = cfg.modos[0].id, est = {}, tab = 'inicio', vivo = null, captura = null, editando = null;

function vib(ms) { if (cfg.ajustes.vibrar && navigator.vibrate) navigator.vibrate(ms); }
let toastT;
function toast(txt, ms) {
  const t = $('#toast'); t.textContent = txt; t.classList.add('on');
  clearTimeout(toastT); toastT = setTimeout(() => t.classList.remove('on'), ms || 2600);
}
let guardarT;
function guardar() {
  clearTimeout(guardarT);
  guardarT = setTimeout(() => Mano.guardarConfig({json: JSON.stringify(cfg)}).catch(e => toast('No se guardó: ' + e.message)), 300);
}
const sleep = ms => new Promise(r => setTimeout(r, ms));
const esc = s => String(s).replace(/[&<>"]/g, c => ({'&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;'}[c]));
const nombreGesto = g => g.startsWith('c:') ? '⭐ ' + ((cfg.poses.find(p => 'c:' + p.id === g) || {}).nombre || 'gesto borrado') : (NOMBRE_GESTO[g] || g);
function nombreAccion(a) {
  if (!a) return '';
  if (a.startsWith('abrir_app:')) return 'Abrir ' + (cfg.apps[a.slice(10)] || a.slice(10));
  if (a.startsWith('modo:')) return 'Modo ' + ((cfg.modos.find(m => m.id === a.slice(5)) || {}).nombre || '');
  return NOMBRE_ACCION[a] || a;
}

/* ---------------------------------------------------------------- arranque */
async function iniciarApp() {
  try {
    const r = await Mano.leerConfig();
    if (r.json) {
      const c = JSON.parse(r.json), base = configInicial();
      cfg = Object.assign(base, c);
      cfg.ajustes = Object.assign(base.ajustes, c.ajustes || {});
      cfg.remoto = Object.assign({ip: '', puerto: 8000, puertoTls: 8443}, c.remoto || {});
      cfg.apps = c.apps || {};
    } else {
      guardar();
    }
    modoActivo = r.modoActivo || cfg.modos[0].id;
  } catch (e) { toast('Error al leer la configuración'); }
  Mano.addListener('mano', alVerMano);
  Mano.addListener('gesto', alGesto);
  Mano.addListener('servicio', () => refrescar());
  Mano.addListener('remoto', e => { $('#ledLaptop').classList.toggle('on', !!e.conectado && e.pantallas > 0); if (e.aviso) toast('Laptop: ' + e.aviso); });
  Mano.addListener('aviso', e => toast(e.txt, 4000));
  enlazarAjustes();
  pintarTodo();
  await refrescar();
  setInterval(() => { if (document.visibilityState === 'visible' && tab === 'inicio') refrescar(); }, 3000);
}
document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') refrescar(); actualizarVista(); });

async function refrescar() {
  try { est = await Mano.estado(); } catch (e) { return; }
  document.body.classList.toggle('esXiaomi', !!est.xiaomi);
  document.body.classList.toggle('sinAcc', !est.accesibilidad);
  const req = est.web ? {camara: est.camara} : {camara: est.camara && est.notif, accesibilidad: est.accesibilidad, bateria: est.bateria};
  let listos = 0, total = 0;
  $$('#cardPrep .fila[data-req]').forEach(f => {
    const k = f.dataset.req;
    if (!(k in req)) return;
    total++; if (req[k]) listos++;
    f.classList.toggle('listo', !!req[k]);
  });
  $('#prepCuenta').textContent = listos + '/' + total;
  const b = $('#bActivar');
  b.classList.toggle('on', !!est.servicio);
  $('#bActivarTxt').textContent = est.servicio ? 'Gestos activos' : 'Activar gestos';
  $('#bActivarSub').textContent = est.servicio ? 'toca para detener · ' + (est.gpu ? 'GPU' : 'CPU') : (est.cargando ? 'cargando el detector…' : est.modelo === false ? (esNativo ? 'falta el modelo del detector' : 'no cargó el detector: revisa internet') : 'usa la cámara frontal');
  const chip = $('#chipEstado');
  const modo = cfg.modos.find(m => m.id === modoActivo);
  chip.className = 'chip' + (est.servicio ? (est.pausa ? ' pausa' : ' on') : '');
  chip.textContent = est.servicio ? (est.pausa ? 'en pausa' : (modo ? modo.nombre : 'activo')) : 'apagado';
  if (est.remotoConectado !== undefined) $('#ledLaptop').classList.toggle('on', est.remotoConectado && est.pantallas > 0);
  actualizarVista();
}

async function asegurarServicio() {
  if (est.servicio) return true;
  if (!est.camara) {
    const p = await Mano.pedirPermisos();
    if (!p.camara) { toast('Sin permiso de cámara no puedo ver tu mano'); return false; }
  }
  try { await Mano.iniciar(); } catch (e) { toast(e.message || 'No pude iniciar'); return false; }
  await sleep(600);
  await refrescar();
  return true;
}

$('#bActivar').onclick = async () => {
  vib(15);
  if (est.servicio) { await Mano.detener(); await sleep(300); refrescar(); return; }
  if (!esNativo) toast('Cargando cámara y detector…', 2000);
  if (await asegurarServicio() && !est.accesibilidad) toast('Activa también Accesibilidad para controlar otras apps', 3500);
};

$$('[data-hacer]').forEach(b => b.onclick = async () => {
  vib(12);
  const q = b.dataset.hacer;
  if (q === 'permisos') { await Mano.pedirPermisos(); refrescar(); }
  else Mano.abrir({que: q});
});

/* ---------------------------------------------------------------- pestañas */
$$('.tabs button').forEach(b => b.onclick = () => {
  vib(10);
  tab = b.dataset.tab;
  $$('.tabs button').forEach(x => x.classList.toggle('on', x === b));
  $$('.tab').forEach(s => s.classList.toggle('on', s.id === 't-' + tab));
  if (tab === 'modos') pintarModos();
  if (tab === 'gestos') pintarPoses();
  actualizarVista();
});

function actualizarVista() {
  const activa = document.visibilityState === 'visible' && ['inicio', 'gestos', 'mano'].includes(tab) && !!est.servicio;
  Mano.vista({activa, captura: activa && tab !== 'inicio', ejecutar: !esNativo || (tab === 'inicio' && $('#swEjecutar').checked)}).catch(() => {});
}
$('#swEjecutar').onchange = () => { vib(10); actualizarVista(); };

/* ---------------------------------------------------------------- vista en vivo */
const LADOS = [[0,1],[1,2],[2,3],[3,4],[0,5],[5,6],[6,7],[7,8],[5,9],[9,10],[10,11],[11,12],[9,13],[13,14],[14,15],[15,16],[13,17],[17,18],[18,19],[19,20],[0,17]];
function dibujar(cv, e) {
  const g = cv.getContext('2d'), w = cv.width, h = cv.height;
  g.fillStyle = '#070C17'; g.fillRect(0, 0, w, h);
  g.strokeStyle = '#132038'; g.lineWidth = 1;
  for (let x = 0; x < w; x += 40) { g.beginPath(); g.moveTo(x, 0); g.lineTo(x, h); g.stroke(); }
  for (let y = 0; y < h; y += 40) { g.beginPath(); g.moveTo(0, y); g.lineTo(w, y); g.stroke(); }
  if (!e || !e.lm) {
    g.fillStyle = '#5B6B88'; g.font = '600 16px system-ui'; g.textAlign = 'center';
    g.fillText(est.servicio ? 'Muestra la mano a la cámara frontal' : 'Activa los gestos en Inicio', w / 2, h / 2);
    return;
  }
  const p = i => [e.lm[i * 2] * w, e.lm[i * 2 + 1] * h];
  const color = e.pausa ? '#F59E0B' : e.dueno === -1 ? '#E0304C' : e.pinch ? '#F59E0B' : '#06B6D4';
  g.strokeStyle = color; g.lineWidth = 4; g.lineCap = 'round';
  g.beginPath();
  LADOS.forEach(([a, b]) => { const A = p(a), B = p(b); g.moveTo(A[0], A[1]); g.lineTo(B[0], B[1]); });
  g.stroke();
  for (let i = 0; i < 21; i++) {
    const [x, y] = p(i);
    g.fillStyle = i === 8 ? '#F59E0B' : '#F2F5FA';
    g.beginPath(); g.arc(x, y, i === 8 ? 7 : 4, 0, 7); g.fill();
  }
}
function nombrePose(p) {
  if (!p) return 'sin mano';
  if (p.startsWith('c:')) return '⭐ ' + ((cfg.poses.find(x => 'c:' + x.id === p) || {}).nombre || 'gesto');
  return NOMBRE_POSE[p] || p;
}
function alVerMano(e) {
  vivo = e;
  const cv = tab === 'gestos' ? $('#cvGestos') : tab === 'mano' ? $('#cvMano') : $('#cvInicio');
  dibujar(cv, e);
  if (tab === 'inicio') {
    $('#fps').textContent = e.fps ? e.fps + ' fps' : '';
    $('#poseTxt').textContent = e.pausa ? '⏸ En pausa' : (e.hay ? nombrePose(e.pose) : 'sin mano');
    let sub = e.pausa ? 'puño 1 s para reanudar' : '';
    if (!e.pausa && e.hay) {
      if (e.dueno === 0) sub = 'muestra la palma para verificar que es tu mano';
      else if (e.dueno === -1) sub = 'esta mano no es la tuya: la ignoro';
      else if (e.zoom) sub = 'zoom: mueve la mano · pellizca y sube/baja';
      else if (e.hold > 0) sub = 'sostén…';
      else if (e.pinch) sub = '🤏 pellizco';
    }
    $('#poseSub').textContent = sub;
    $('#holdBar').style.width = Math.round((e.hold || 0) * 100) + '%';
  }
  if (tab === 'gestos') pintarPoseViva(e);
  if (tab === 'mano') pintarDueno(e);
  if (captura) captura.alCuadro(e);
}
function alGesto(e) {
  const li = document.createElement('li');
  const accion = e.accion ? nombreAccion(e.accion) : 'sin acción en este modo';
  if (e.prueba) li.className = 'prueba';
  if (e.error) li.className = 'error';
  li.innerHTML = '<span>' + esc(nombreGesto(e.gesto)) + '</span><span>' + esc(e.error || accion + (e.prueba ? ' (solo vista)' : '')) + '</span>';
  const log = $('#log');
  log.prepend(li);
  while (log.children.length > 6) log.lastChild.remove();
}

/* ---------------------------------------------------------------- modos */
function pintarChipsModos() {
  const c = $('#chipsModos');
  c.innerHTML = '';
  cfg.modos.forEach(m => {
    const b = document.createElement('button');
    b.textContent = m.nombre;
    b.classList.toggle('on', m.id === modoActivo);
    b.onclick = () => { vib(12); ponerModo(m.id); };
    c.appendChild(b);
  });
}
async function ponerModo(id) {
  modoActivo = id;
  await Mano.ponerModo({id});
  pintarChipsModos();
  if (tab === 'modos') pintarModos();
  refrescar();
}
function resumenModo(m) {
  const n = Object.values(m.mapa).filter(Boolean).length;
  const p = {ninguno: '', pantalla: ' · cursor', presentacion: ' · puntero en laptop'}[m.puntero] || '';
  return n + ' gestos asignados' + p;
}
function pintarModos() {
  const l = $('#listaModos');
  l.innerHTML = '';
  cfg.modos.forEach(m => {
    const d = document.createElement('div');
    d.className = 'modo';
    d.innerHTML = '<div><b>' + esc(m.nombre) + (m.id === modoActivo ? ' <span class="chip on">activo</span>' : '') + '</b><small>' +
      esc(resumenModo(m)) + '</small></div>';
    const usar = document.createElement('button'); usar.textContent = 'Usar';
    usar.onclick = () => { vib(12); ponerModo(m.id); };
    const ed = document.createElement('button'); ed.textContent = 'Editar';
    ed.onclick = () => { vib(12); editarModo(m.id); };
    d.append(usar, ed);
    l.appendChild(d);
  });
  if (editando) editarModo(editando, true);
}
function opcionesAccion(sel, actual, modoId) {
  sel.innerHTML = '<option value="">Ninguna</option>';
  ACCIONES.forEach(([grupo, lista]) => {
    const og = document.createElement('optgroup'); og.label = grupo;
    lista.forEach(([id, txt]) => {
      if (id === 'abrir_app:?' && actual && actual.startsWith('abrir_app:')) {
        og.appendChild(new Option(nombreAccion(actual), actual));
      }
      og.appendChild(new Option(txt, id));
    });
    sel.appendChild(og);
  });
  const og = document.createElement('optgroup'); og.label = 'Cambiar de modo';
  cfg.modos.filter(m => m.id !== modoId).forEach(m => og.appendChild(new Option('Modo ' + m.nombre, 'modo:' + m.id)));
  sel.appendChild(og);
  sel.value = actual || '';
}
function editarModo(id, sinScroll) {
  const m = cfg.modos.find(x => x.id === id);
  if (!m) { $('#editorModo').hidden = true; editando = null; return; }
  editando = id;
  $('#editorModo').hidden = false;
  $('#mNombre').value = m.nombre;
  $('#mNombre').oninput = () => { m.nombre = $('#mNombre').value.trim() || 'Modo'; guardar(); pintarChipsModos(); };
  $('#mNombre').onchange = () => pintarModos();
  $('#mPuntero').value = !esNativo && m.puntero === 'pantalla' ? 'ninguno' : m.puntero;
  $('#mPuntero').onchange = () => { m.puntero = $('#mPuntero').value; guardar(); pintarModos(); };
  const cont = $('#mMapa');
  cont.innerHTML = '';
  const grid = document.createElement('div'); grid.className = 'mapa';
  const filas = GESTOS.concat(cfg.poses.map(p => ['c:' + p.id, '⭐ ' + p.nombre]));
  filas.forEach(([g, txt]) => {
    const et = document.createElement('div'); et.className = 'g'; et.textContent = txt;
    if (g === 'pellizco' && m.puntero !== 'ninguno') et.textContent += ' (sin apuntar)';
    const sel = document.createElement('select');
    opcionesAccion(sel, m.mapa[g], m.id);
    sel.onchange = async () => {
      let v = sel.value;
      if (v === 'abrir_app:?') {
        const app = await elegirApp();
        if (!app) { sel.value = m.mapa[g] || ''; return; }
        cfg.apps[app.paquete] = app.nombre;
        v = 'abrir_app:' + app.paquete;
        opcionesAccion(sel, v, m.id);
      }
      if (v) m.mapa[g] = v; else delete m.mapa[g];
      guardar();
      pintarModosLista();
    };
    const pr = document.createElement('button'); pr.textContent = '▶';
    pr.onclick = async () => {
      vib(12);
      const a = m.mapa[g];
      if (!a) return toast('Este gesto no tiene acción');
      toast('Probando: ' + nombreAccion(a) + ' en 2 s');
      await sleep(2000);
      const r = await Mano.probarAccion({accion: a});
      if (r.error) toast(r.error, 4000);
    };
    grid.append(et, sel, pr);
  });
  cont.appendChild(grid);
  $('#bDuplicar').onclick = () => {
    vib(12);
    const n = JSON.parse(JSON.stringify(m));
    n.id = 'm' + Date.now().toString(36); n.nombre = (m.nombre + ' 2').slice(0, 24);
    cfg.modos.push(n); guardar(); pintarModos(); pintarChipsModos(); editarModo(n.id);
  };
  $('#bBorrarModo').onclick = () => {
    vib(12);
    if (cfg.modos.length < 2) return toast('Debe quedar al menos un modo');
    if (!confirm('¿Borrar el modo ' + m.nombre + '?')) return;
    cfg.modos = cfg.modos.filter(x => x.id !== m.id);
    cfg.modos.forEach(x => Object.keys(x.mapa).forEach(k => { if (x.mapa[k] === 'modo:' + m.id) delete x.mapa[k]; }));
    if (modoActivo === m.id) ponerModo(cfg.modos[0].id);
    editando = null; $('#editorModo').hidden = true;
    guardar(); pintarModos(); pintarChipsModos();
  };
  if (!sinScroll) $('#editorModo').scrollIntoView({behavior: 'smooth'});
}
function pintarModosLista() {
  $$('#listaModos .modo small').forEach((s, i) => { if (cfg.modos[i]) s.textContent = resumenModo(cfg.modos[i]); });
}
$('#bNuevoModo').onclick = () => {
  vib(12);
  const m = {id: 'm' + Date.now().toString(36), nombre: 'Modo ' + (cfg.modos.length + 1), puntero: 'ninguno', mapa: {}};
  cfg.modos.push(m); guardar(); pintarModos(); pintarChipsModos(); editarModo(m.id);
};

async function elegirApp() {
  let lista = [];
  try { lista = (await Mano.apps()).apps; } catch (e) { toast('No pude listar las apps'); return null; }
  return new Promise(res => {
    const hoja = document.createElement('div');
    hoja.style.cssText = 'position:fixed;inset:0;z-index:20;background:rgba(5,9,18,.97);display:flex;flex-direction:column;padding:calc(var(--st) + 14px) 14px calc(var(--sb) + 14px)';
    hoja.innerHTML = '<h2>Elige la app</h2><input placeholder="Buscar…" style="background:#0B1325;color:#F2F5FA;border:1px solid #22314F;border-radius:10px;padding:11px;font-size:15px;margin-bottom:8px">' +
      '<div style="flex:1;overflow:auto"></div><button class="ancho">Cancelar</button>';
    const inp = hoja.querySelector('input'), cont = hoja.querySelector('div');
    const pintar = () => {
      const q = inp.value.toLowerCase();
      cont.innerHTML = '';
      lista.filter(a => a.nombre.toLowerCase().includes(q)).slice(0, 150).forEach(a => {
        const b = document.createElement('button');
        b.style.cssText = 'display:block;width:100%;text-align:left;margin-bottom:6px';
        b.innerHTML = esc(a.nombre) + '<br><small style="color:#93A3BF;font-weight:500">' + esc(a.paquete) + '</small>';
        b.onclick = () => { hoja.remove(); res(a); };
        cont.appendChild(b);
      });
    };
    inp.oninput = pintar;
    hoja.querySelector('button.ancho').onclick = () => { hoja.remove(); res(null); };
    document.body.appendChild(hoja);
    pintar();
  });
}

/* ---------------------------------------------------------------- gestos grabados */
function distRasgos(a, b) {
  let t = 0;
  for (let i = 0; i < a.length; i++) { const x = a[i] - b[i]; t += x * x; }
  return Math.sqrt(t / (a.length / 3));
}
function umbralDesde(m) {   // igual que Motor.umbralDesdeMuestras
  if (m.length < 2) return 0.2;
  const nn = m.map((a, i) => Math.min(...m.map((b, j) => i === j ? Infinity : distRasgos(a, b)))).sort((x, y) => x - y);
  const p90 = nn[Math.min(nn.length - 1, Math.floor(nn.length * 0.9))];
  return Math.min(0.35, Math.max(0.10, p90 * 2.5 + 0.06));
}
async function cuentaAtras(el, n) {
  for (let i = n; i > 0; i--) { el.textContent = i; vib(20); await sleep(1000); }
  el.textContent = '';
}
function capturar(ms, filtro) {
  return new Promise(res => {
    const datos = [], fin = Date.now() + ms;
    captura = {alCuadro: e => { if (Date.now() <= fin && e.hay && (!filtro || filtro(e))) datos.push(e); }};
    setTimeout(() => { captura = null; res(datos); }, ms);
  });
}
$('#bGrabar').onclick = async () => {
  vib(15);
  if (!await asegurarServicio()) return;
  const nombre = $('#gNombre').value.trim() || 'Gesto ' + (cfg.poses.length + 1);
  const b = $('#bGrabar'); b.disabled = true;
  $('#gResultado').textContent = 'Prepara la pose…';
  await cuentaAtras($('#gCuenta'), 3);
  $('#gCuenta').textContent = '●';
  $('#gResultado').textContent = 'Grabando: mueve un poco la mano';
  const cuadros = await capturar(3000, e => e.rasgos);
  $('#gCuenta').textContent = '';
  b.disabled = false;
  if (cuadros.length < 12) { $('#gResultado').textContent = 'Solo vi tu mano en ' + cuadros.length + ' cuadros. Acércate o mejora la luz y repite.'; return; }
  let muestras = cuadros.map(e => e.rasgos);
  if (muestras.length > 40) muestras = Array.from({length: 40}, (_, i) => muestras[Math.floor(i * muestras.length / 40)]);
  muestras = muestras.map(v => v.map(x => Math.round(x * 1000) / 1000));
  // avisos de conflicto
  const conteo = {};
  cuadros.forEach(e => { const p = e.pose || ''; conteo[p] = (conteo[p] || 0) + 1; });
  const base = Object.keys(conteo).sort((a, b) => conteo[b] - conteo[a])[0];
  let aviso = '';
  if (base === 'mano') aviso = 'Ojo: se parece a la palma abierta que usas para los barridos. Los barridos fallarán mientras exista este gesto.';
  else if (base === 'indice') aviso = 'Ojo: se parece al índice del puntero.';
  else if (base === 'puno') aviso = 'Ojo: se parece al puño de pausa.';
  cfg.poses.forEach(p => {
    const cerca = muestras.filter(m => Math.min(...p.muestras.map(q => distRasgos(m, q))) < p.umbral).length;
    if (cerca > muestras.length / 2) aviso = 'Ojo: se parece mucho a «' + p.nombre + '». Se pueden confundir.';
  });
  const pose = {id: 'p' + Date.now().toString(36), nombre, umbral: Math.round(umbralDesde(muestras) * 1000) / 1000, muestras};
  cfg.poses.push(pose);
  guardar();
  $('#gNombre').value = '';
  $('#gResultado').textContent = '✓ «' + nombre + '» guardado con ' + muestras.length + ' muestras. ' + (aviso || 'Asígnale una acción en Modos.');
  vib([30, 60, 30]);
  pintarPoses();
};
function pintarPoses() {
  const l = $('#listaPoses');
  if (!cfg.poses.length) { l.innerHTML = '<p class="nota">Todavía no grabaste gestos.</p>'; return; }
  l.innerHTML = '';
  cfg.poses.forEach(p => {
    const usos = cfg.modos.filter(m => m.mapa['c:' + p.id]).map(m => m.nombre + ': ' + nombreAccion(m.mapa['c:' + p.id]));
    const d = document.createElement('div');
    d.className = 'pose'; d.dataset.id = p.id;
    d.innerHTML = '<div><b>⭐ ' + esc(p.nombre) + '</b><small>' + p.muestras.length + ' muestras · umbral ' + p.umbral.toFixed(2) + '</small><small>' +
      esc(usos.length ? usos.join(' · ') : 'sin acción asignada') + '</small></div>';
    const bo = document.createElement('button'); bo.className = 'peligro'; bo.textContent = 'Borrar';
    bo.onclick = () => {
      vib(12);
      if (!confirm('¿Borrar el gesto ' + p.nombre + '?')) return;
      cfg.poses = cfg.poses.filter(x => x.id !== p.id);
      cfg.modos.forEach(m => delete m.mapa['c:' + p.id]);
      guardar(); pintarPoses();
    };
    d.appendChild(bo);
    l.appendChild(d);
  });
}
function pintarPoseViva(e) {
  $$('#listaPoses .pose').forEach(d => d.classList.toggle('vivo', e.pose === 'c:' + d.dataset.id));
}

/* ---------------------------------------------------------------- mi mano */
function puntaje(perfil, h) {
  if (!perfil || !h || h.length !== perfil.media.length) return null;
  let t = 0;
  for (let i = 0; i < h.length; i++) {
    const sd = Math.max(perfil.desv[i], 0.04 * Math.abs(perfil.media[i]) + 1e-4);
    const z = (h[i] - perfil.media[i]) / sd; t += z * z;
  }
  return Math.sqrt(t / h.length);
}
function pintarDueno(e) {
  const el = $('#duenoVivo');
  if (!cfg.perfil) { el.textContent = 'Escanea tu mano para activar el filtro.'; return; }
  if (!e.hay) { el.textContent = 'Sin mano a la vista'; return; }
  const s = e.pose === 'mano' ? puntaje(cfg.perfil, e.huesos) : null;
  el.textContent = s === null ? 'Abre la palma para medir el parecido' :
    'Parecido con tu mano: ' + s.toFixed(2) + (s <= cfg.ajustes.tolerancia ? '  ✓ la reconozco' : '  ✕ no coincide') + '  (tolerancia ' + cfg.ajustes.tolerancia.toFixed(1) + ')';
}
$('#bEscanear').onclick = async () => {
  vib(15);
  if (!await asegurarServicio()) return;
  const b = $('#bEscanear'); b.disabled = true;
  $('#mResultado').textContent = 'Abre la palma frente a la cámara…';
  await cuentaAtras($('#mCuenta'), 3);
  $('#mCuenta').textContent = '✋';
  $('#mResultado').textContent = 'Escaneando: gira un poco la mano, acércala y aléjala';
  const cuadros = await capturar(5000, e => e.huesos && e.pose === 'mano');
  $('#mCuenta').textContent = '';
  b.disabled = false;
  if (cuadros.length < 25) { $('#mResultado').textContent = 'Solo pude medir ' + cuadros.length + ' cuadros con la palma abierta. Repite con más luz.'; return; }
  const m = cuadros.map(e => e.huesos), k = m[0].length;
  const media = Array(k).fill(0), desv = Array(k).fill(0);
  m.forEach(v => v.forEach((x, i) => media[i] += x / m.length));
  m.forEach(v => v.forEach((x, i) => desv[i] += (x - media[i]) ** 2 / m.length));
  cfg.perfil = {media: media.map(x => +x.toFixed(4)), desv: desv.map(x => +Math.sqrt(x).toFixed(4))};
  guardar();
  $('#swSolo').disabled = false;
  $('#mResultado').textContent = '✓ Mano escaneada (' + m.length + ' medidas). Largo de palma estimado: ' + media[k - 1].toFixed(1) + ' cm. Activa "Responder solo a mi mano".';
  vib([30, 60, 30]);
};

$('#bCalibrar').onclick = async () => {
  vib(15);
  if (!await asegurarServicio()) return;
  const b = $('#bCalibrar'), pasos = $$('#pasosCal li'), out = $('#calResultado');
  b.disabled = true;
  const paso = i => pasos.forEach((li, j) => { li.classList.toggle('activo', j === i); li.classList.toggle('hecho', j < i); });
  const med = a => { const s = a.slice().sort((x, y) => x - y); return s[Math.floor(s.length / 2)]; };
  try {
    paso(0); out.textContent = 'Paso 1: palma abierta'; await sleep(1500);
    const abiertos = (await capturar(3000, e => e.pose === 'mano')).map(e => e.rp);
    paso(1); out.textContent = 'Paso 2: junta pulgar e índice y mantén'; vib(40); await sleep(1500);
    const pellizcos = (await capturar(3000)).map(e => e.rp).sort((x, y) => x - y);
    if (abiertos.length < 10 || pellizcos.length < 10) throw new Error('No vi bien tu mano. Repite con más luz.');
    const rA = med(abiertos), rP = med(pellizcos.slice(0, Math.ceil(pellizcos.length / 2)));
    if (rA - rP < 0.2) throw new Error('No noté diferencia entre palma y pellizco. Junta bien las yemas.');
    paso(2); out.textContent = 'Paso 3: 3 barridos a la izquierda'; vib(40); await sleep(1200);
    const mov = (await capturar(6000)).map(e => [performance.now(), e.cx]);
    // amplitud de cada barrido: mayor desplazamiento dentro de 400 ms
    const amp = [];
    const pts = mov.map((p, i) => [i * 66, p[1]]);
    for (let i = 0; i < pts.length; i++) {
      let mx = 0, j = i;
      while (j < pts.length && pts[j][0] - pts[i][0] <= 400) { mx = Math.max(mx, Math.abs(pts[j][1] - pts[i][1])); j++; }
      amp.push([pts[i][0], mx]);
    }
    const picos = [];
    amp.slice().sort((a, b) => b[1] - a[1]).forEach(a => { if (a[1] > 0.08 && picos.every(p => Math.abs(p[0] - a[0]) > 600)) picos.push(a); });
    const aj = cfg.ajustes;
    aj.pinchOn = +Math.min(0.45, Math.max(0.15, rP + 0.35 * (rA - rP))).toFixed(3);
    aj.pinchOff = +Math.min(0.7, Math.max(aj.pinchOn + 0.08, rP + 0.6 * (rA - rP))).toFixed(3);
    let txtB = 'barrido sin cambios';
    if (picos.length >= 2) {
      const top = picos.slice(0, 3).map(p => p[1]);
      aj.umbralBarrido = +Math.min(0.35, Math.max(0.12, 0.6 * med(top))).toFixed(2);
      txtB = 'barrido ' + aj.umbralBarrido;
    }
    guardar(); pintarAjustes(); paso(3);
    out.textContent = '✓ Listo: pellizco ' + aj.pinchOn + ' / ' + aj.pinchOff + ' · ' + txtB;
    vib([30, 60, 30]);
  } catch (e) {
    out.textContent = e.message; paso(-1);
  }
  b.disabled = false;
};

/* ---------------------------------------------------------------- ajustes finos */
const RANGOS = [
  ['#rBarr', '#vBarr', 'umbralBarrido', v => Math.round(v * 100) + '%'],
  ['#rHold', '#vHold', 'holdMs', v => (v / 1000).toFixed(2) + ' s'],
  ['#rPuno', '#vPuno', 'holdPunoMs', v => (v / 1000).toFixed(1) + ' s'],
  ['#rSuav', '#vSuav', 'suavizado', v => v < 0.8 ? 'muy suave' : v < 1.6 ? 'normal' : 'rápido'],
  ['#rMarg', '#vMarg', 'margen', v => v < 0.1 ? 'mano amplia' : v < 0.2 ? 'normal' : 'movimiento corto'],
  ['#rRepo', '#vRepo', 'reposoSeg', v => v + ' s'],
  ['#rSens', '#vSens', 'sensibilidadPoses', v => v.toFixed(2)],
  ['#rTol', '#vTol', 'tolerancia', v => v.toFixed(1)]
];
function enlazarAjustes() {
  RANGOS.forEach(([r, v, k, f]) => {
    $(r).oninput = () => { cfg.ajustes[k] = parseFloat($(r).value); $(v).textContent = f(cfg.ajustes[k]); guardar(); };
  });
  $('#swVibrar').onchange = () => { cfg.ajustes.vibrar = $('#swVibrar').checked; guardar(); };
  $('#swSolo').onchange = () => { cfg.ajustes.soloMiMano = $('#swSolo').checked; guardar(); vib(12); };
  $('#bRestablecer').onclick = () => {
    if (!confirm('¿Volver a los ajustes de fábrica? Tus modos, gestos y escaneo se mantienen.')) return;
    const b = configBase().ajustes;
    b.soloMiMano = cfg.ajustes.soloMiMano;
    cfg.ajustes = b; guardar(); pintarAjustes(); toast('Ajustes restablecidos');
  };
  $('#pIp').onchange = () => { cfg.remoto.ip = $('#pIp').value.trim(); guardar(); };
  $('#pPuerto').onchange = () => { cfg.remoto.puerto = parseInt($('#pPuerto').value, 10) || 8000; guardar(); };
  $('#pPuertoTls').onchange = () => { cfg.remoto.puertoTls = parseInt($('#pPuertoTls').value, 10) || 8443; guardar(); };
  $('#bCert').onclick = () => {
    vib(12);
    cfg.remoto.ip = $('#pIp').value.trim();
    cfg.remoto.puertoTls = parseInt($('#pPuertoTls').value, 10) || 8443;
    if (!cfg.remoto.ip) return toast('Escribe primero la IP de la laptop');
    guardar();
    window.open('https://' + cfg.remoto.ip + ':' + cfg.remoto.puertoTls + '/r', '_blank');
  };
  // vibración corta al escribir
  $$('input[type=text],input:not([type]),input[inputmode]').forEach(i => i.addEventListener('input', () => vib(6)));
}
function pintarAjustes() {
  RANGOS.forEach(([r, v, k, f]) => { $(r).value = cfg.ajustes[k]; $(v).textContent = f(cfg.ajustes[k]); });
  $('#swVibrar').checked = cfg.ajustes.vibrar;
  $('#swSolo').checked = cfg.ajustes.soloMiMano;
  $('#swSolo').disabled = !cfg.perfil;
}

/* ---------------------------------------------------------------- presentación */
function remoto(cmd) { return Mano.remoto({cmd}).catch(e => toast(e.message || 'Sin conexión con la laptop')); }
$('#bProbar').onclick = async () => {
  vib(12);
  cfg.remoto.ip = $('#pIp').value.trim();
  cfg.remoto.puerto = parseInt($('#pPuerto').value, 10) || 8000;
  cfg.remoto.puertoTls = parseInt($('#pPuertoTls').value, 10) || 8443;
  guardar();
  $('#pResultado').textContent = 'Probando…';
  const r = await Mano.probarRemoto({ip: cfg.remoto.ip, puerto: cfg.remoto.puerto, puertoTls: cfg.remoto.puertoTls});
  $('#pResultado').textContent = r.ok ? '✓ La laptop responde' : r.mensaje;
  $('#ledLaptop').classList.toggle('on', r.ok);
};
$('#bModoPres').onclick = () => {
  vib(12);
  const m = cfg.modos.find(x => x.puntero === 'presentacion') || cfg.modos.find(x => x.id === 'presentacion');
  if (!m) return toast('No hay un modo con puntero de presentación');
  ponerModo(m.id);
  toast('Modo ' + m.nombre + ' activo');
};
$$('[data-pk]').forEach(b => b.onclick = () => { vib(12); remoto({t: 'key', k: b.dataset.pk}); });
$$('[data-pc]').forEach(b => b.onclick = () => { vib(12); remoto({t: b.dataset.pc}); });
(() => {
  const pad = $('#pad'), dot = $('#padDot');
  let sx = 0, sy = 0, ult = 0;
  const norm = t => {
    const r = pad.getBoundingClientRect();
    const x = Math.min(1, Math.max(0, (t.clientX - r.left) / r.width)), y = Math.min(1, Math.max(0, (t.clientY - r.top) / r.height));
    dot.style.display = 'block'; dot.style.left = x * r.width + 'px'; dot.style.top = y * r.height + 'px';
    return {x, y};
  };
  pad.addEventListener('touchstart', e => { e.preventDefault(); const t = e.touches[0]; sx = t.clientX; sy = t.clientY; const p = norm(t); remoto({t: 'ptr', x: p.x, y: p.y}); }, {passive: false});
  pad.addEventListener('touchmove', e => { e.preventDefault(); const n = Date.now(); if (n - ult < 40) return; ult = n; const p = norm(e.touches[0]); remoto({t: 'ptr', x: p.x, y: p.y}); }, {passive: false});
  pad.addEventListener('touchend', e => {
    e.preventDefault();
    const t = e.changedTouches[0];
    if (Math.hypot(t.clientX - sx, t.clientY - sy) < 12) { const p = norm(t); remoto({t: 'click', x: p.x, y: p.y}); vib(20); }
    setTimeout(() => dot.style.display = 'none', 1200);
  }, {passive: false});
})();

/* ---------------------------------------------------------------- pintar */
function pintarTodo() {
  pintarChipsModos();
  pintarAjustes();
  pintarPoses();
  $('#pIp').value = cfg.remoto.ip || '';
  $('#pPuerto').value = cfg.remoto.puerto || 8000;
  $('#pPuertoTls').value = cfg.remoto.puertoTls || 8443;
  dibujar($('#cvInicio'), null);
  dibujar($('#cvGestos'), null);
  dibujar($('#cvMano'), null);
}

/* ---------------------------------------------------------------- simulador (solo navegador) */
function crearSimulador() {
  const oyentes = {};
  let datos = {json: '', modoActivo: ''}, servicio = false, vista = false, captura = false, t0 = Date.now();
  const emitir = (tipo, e) => (oyentes[tipo] || []).forEach(f => f(e));
  setInterval(() => {
    if (!servicio || !vista) return;
    const t = (Date.now() - t0) / 1000, cx = 0.5 + 0.25 * Math.sin(t), cy = 0.55, s = 0.28;
    const lm = [];
    const P = [[0, .5], [-.25, .35], [-.4, .15], [-.5, 0], [-.55, -.15]];
    [-.22, -.07, .08, .23].forEach(bx => { [[-.1], [-.35], [-.5], [-.6]].forEach(([y]) => P.push([bx, y])); });
    P.forEach(([x, y]) => lm.push(+(cx + x * s).toFixed(3), +(cy + y * s).toFixed(3)));
    const e = {hay: true, pose: 'mano', hold: 0, pinch: false, pausa: false, zoom: false, dueno: 1, fps: 15, cx, cy, rp: 0.9 + 0.02 * Math.sin(t * 3), dp: -1, lm, disparos: []};
    if (captura) { e.rasgos = Array.from({length: 60}, (_, i) => Math.sin(i + t * 0.1) * 0.5); e.huesos = Array.from({length: 19}, (_, i) => i === 18 ? 9 + 0.1 * Math.sin(t) : 0.5 + 0.01 * Math.sin(t + i)); }
    emitir('mano', e);
  }, 66);
  return {
    addListener: (tipo, f) => { (oyentes[tipo] = oyentes[tipo] || []).push(f); return Promise.resolve(); },
    estado: async () => ({servicio, camara: true, notif: true, accesibilidad: false, bateria: false, xiaomi: true, modelo: true, pausa: false, gpu: true}),
    pedirPermisos: async () => ({camara: true, notif: true}),
    abrir: async () => toast('(simulador) abriría ajustes'),
    iniciar: async () => { servicio = true; },
    detener: async () => { servicio = false; },
    pausa: async () => {},
    leerConfig: async () => datos,
    guardarConfig: async o => { datos.json = o.json; },
    ponerModo: async o => { datos.modoActivo = o.id; },
    vista: async o => { vista = o.activa; captura = o.captura; },
    probarAccion: async () => ({error: '(simulador) sin acciones reales'}),
    apps: async () => ({apps: [{nombre: 'WhatsApp', paquete: 'com.whatsapp'}, {nombre: 'YouTube', paquete: 'com.google.android.youtube'}]}),
    remoto: async () => {},
    probarRemoto: async () => ({ok: false, mensaje: '(simulador) sin laptop'})
  };
}

iniciarApp();
if (!esNativo && 'serviceWorker' in navigator && location.protocol !== 'file:') {
  window.addEventListener('load', () => navigator.serviceWorker.register('sw.js').catch(() => {}));
}
