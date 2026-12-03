'use strict';
/* ManoControl PWA: hace en el navegador lo que en el APK hace el servicio nativo.
 * Misma interfaz que el plugin "Mano": la interfaz (app.js) no distingue entre los dos. */

const MP_VER = '1.3.0';
const MP_LOCAL = './mp/';
const MP_CDN = 'https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@' + MP_VER + '/';
const MODELO_LOCAL = './mp/hand_landmarker.task';
const MODELO_WEB = 'https://storage.googleapis.com/mediapipe-models/hand_landmarker/hand_landmarker/float16/1/hand_landmarker.task';

/* Acciones que la PWA sí puede hacer. El resto (atrás, inicio, linterna, abrir apps…) es del APK. */
const ACCIONES_WEB = new Set(['pres_siguiente', 'pres_anterior', 'pres_avanzar', 'pres_zoom', 'pres_fs', 'pres_play',
  'pres_reiniciar', 'pres_escape', 'pres_tema', 'pausar_gestos', 'siguiente_modo']);
const accionWeb = a => ACCIONES_WEB.has(a) || (a || '').startsWith('modo:');

function crearMotorWeb() {
  const LS_CFG = 'manocontrol.cfg', LS_MODO = 'manocontrol.modo';
  const oyentes = {};
  const emitir = (tipo, e) => (oyentes[tipo] || []).forEach(f => { try { f(e); } catch (x) { console.error(x); } });
  const leer = k => { try { return localStorage.getItem(k) || ''; } catch (e) { return ''; } };
  const escribir = (k, v) => { try { localStorage.setItem(k, v); } catch (e) { } };

  const motor = new MotorGestos.Motor();
  let cfg = null, modoActivo = leer(LS_MODO);
  let servicio = false, camara = false, modeloOk = null, gpu = false;
  let vista = {activa: false, captura: false};
  let detector = null, cargando = null, stream = null, video = null, bucle = 0, wake = null;
  let tProc = 0, tMano = 0, tVista = 0, cuadros = 0, tFps = 0, fps = 0;

  /* ------------------------------------------------------------ configuración */
  function recargar() {
    try { cfg = JSON.parse(leer(LS_CFG) || 'null'); } catch (e) { cfg = null; }
    if (!cfg) return;
    motor.setAjustes(cfg.ajustes || {});
    motor.setPoses(cfg.poses || []);
    motor.setPerfil(cfg.perfil || null);
    const r = cfg.remoto || {};
    remoto.configurar(r.ip || '', r.puerto || 8000, r.puertoTls || 8443);
    if (!cfg.modos.some(m => m.id === modoActivo)) modoActivo = cfg.modos[0].id;
  }
  const modo = () => (cfg && cfg.modos.find(m => m.id === modoActivo)) || {id: '', nombre: '', puntero: 'ninguno', mapa: {}};
  const usaPresentacion = m => m.puntero === 'presentacion' || Object.values(m.mapa || {}).some(a => (a || '').startsWith('pres_'));
  const vibrar = p => { if (cfg && cfg.ajustes && cfg.ajustes.vibrar !== false && navigator.vibrate) navigator.vibrate(p); };

  /* ------------------------------------------------------------ Remoto.py */
  const remoto = (() => {
    let ip = '', puerto = 8000, puertoTls = 8443, via = null, cola = Promise.resolve();
    let ptrPend = null, ptrEnCurso = false, es = null, esFallos = 0;
    const est = {conectado: false, pantallas: 0};
    const bases = () => {
      const s = 'https://' + ip + ':' + puertoTls, p = 'http://' + ip + ':' + puerto;
      const orden = location.protocol === 'https:' ? [s, p] : [p, s];
      return via ? [via].concat(orden.filter(b => b !== via)) : orden;
    };
    function pedir(base, ruta, op, ms) {
      const ctl = new AbortController(), tm = setTimeout(() => ctl.abort(), ms || 2500);
      const o = Object.assign({mode: 'no-cors', cache: 'no-store', signal: ctl.signal}, op || {});
      // Chrome (Acceso a la red local) deja ir a http://192.168.x.x desde https si se declara el destino
      if (base.startsWith('http:') && location.protocol === 'https:') o.targetAddressSpace = 'local';
      return fetch(base + ruta, o).finally(() => clearTimeout(tm));
    }
    async function post(msg) {
      for (const b of bases()) {
        try {
          await pedir(b, '/cmd', {method: 'POST', body: JSON.stringify(msg)}, 2000);
          if (via !== b) { via = b; abrirEventos(); }
          marcar(true);
          return true;
        } catch (e) { }
      }
      marcar(false);
      return false;
    }
    function marcar(con, pant, zoom, aviso) {
      const antes = est.conectado;
      est.conectado = con;
      if (pant !== undefined) est.pantallas = pant;
      else if (con && !es) est.pantallas = Math.max(est.pantallas, 1);
      if (!con) est.pantallas = 0;
      if (antes !== con || pant !== undefined || zoom !== undefined || aviso)
        emitir('remoto', {conectado: con, pantallas: est.pantallas, zoom, aviso});
    }
    /* Canal de vuelta (pantalla conectada, zoom abierto). Si Remoto.py no permite el origen, se ignora. */
    function abrirEventos() {
      if (es) { es.close(); es = null; }
      if (!via || esFallos > 2 || typeof EventSource === 'undefined') return;
      try {
        es = new EventSource(via + '/events?r=control');
        es.onmessage = ev => {
          esFallos = 0;
          let m; try { m = JSON.parse(ev.data); } catch (e) { return; }
          if (m.t === 'state') {
            if (typeof m.zoom === 'boolean') { motor.zoom = m.zoom; if (m.zoom) motor.escalaZoom(2); }
            marcar(true, typeof m.pantallas === 'number' ? m.pantallas : undefined, typeof m.zoom === 'boolean' ? m.zoom : undefined);
          } else if (m.t === 'aviso') marcar(true, undefined, undefined, m.txt);
        };
        es.onerror = () => { if (++esFallos > 2 && es) { es.close(); es = null; } };
      } catch (e) { es = null; }
    }
    return {
      est,
      configurar(i, p, pt) {
        const cambio = i !== ip || p !== puerto || pt !== puertoTls;
        ip = (i || '').trim(); puerto = p || 8000; puertoTls = pt || 8443;
        if (cambio) { via = null; esFallos = 0; if (es) { es.close(); es = null; } }
      },
      listo: () => !!ip,
      enviar(msg) {
        if (!ip) return Promise.resolve(false);
        cola = cola.then(() => post(msg));
        return cola;
      },
      puntero(msg) {
        if (!ip) return;
        ptrPend = msg;
        if (ptrEnCurso) return;
        ptrEnCurso = true;
        (async () => {
          let m;
          while ((m = ptrPend)) { ptrPend = null; await post(m); }
          ptrEnCurso = false;
        })();
      },
      async probar(i, p, pt) {
        this.configurar(i, p, pt);
        if (!ip) return {ok: false, mensaje: 'Escribe la IP de la laptop'};
        for (const b of bases()) {
          try { await pedir(b, '/r', {}, 3000); via = b; marcar(true); abrirEventos(); return {ok: true, via: b}; } catch (e) { }
        }
        marcar(false);
        const https = location.protocol === 'https:';
        return {ok: false, mensaje: 'Sin respuesta de ' + ip + '. ' + (https
          ? 'Toca "Aceptar certificado", continúa en el aviso de Chrome y vuelve a probar. Si Chrome pregunta por la red local, permítelo.'
          : 'Revisa que Remoto.py esté abierto y que estén en la misma red.')};
      },
      urlCertificado: () => 'https://' + ip + ':' + puertoTls + '/r'
    };
  })();

  const cmd = (t, extra) => Object.assign({t}, extra || {});
  const xy = (t, x, y) => ({t, x: Math.round(x * 1000) / 1000, y: Math.round(y * 1000) / 1000});

  /* ------------------------------------------------------------ acciones */
  function ejecutar(a) {
    if (!a) return 'Sin acción';
    if (a.startsWith('modo:')) { ponerModo(a.slice(5)); return null; }
    if (a === 'siguiente_modo') {
      const ms = cfg.modos, i = ms.findIndex(m => m.id === modoActivo);
      ponerModo(ms[(i + 1) % ms.length].id);
      return null;
    }
    if (a === 'pausar_gestos') { alternarPausa(); return null; }
    if (a.startsWith('pres_')) {
      if (!remoto.listo()) return 'Escribe la IP de la laptop en Presentar';
      const teclas = {pres_siguiente: 'ArrowRight', pres_anterior: 'ArrowLeft', pres_avanzar: ' ', pres_escape: 'Escape', pres_tema: 't'};
      const otros = {pres_fs: 'fs', pres_play: 'play', pres_reiniciar: 'restart'};
      if (teclas[a]) { remoto.enviar(cmd('key', {k: teclas[a]})); if (a === 'pres_escape') motor.zoom = false; }
      else if (otros[a]) remoto.enviar(cmd(otros[a]));
      else if (a === 'pres_zoom') {
        if (motor.zoom) { remoto.enviar(cmd('zoomclose')); motor.zoom = false; }
        else { remoto.enviar(cmd('zoom')); motor.zoom = true; motor.escalaZoom(2); }
      }
      return null;
    }
    return 'Esta acción es solo del APK Android';
  }
  function alternarPausa() {
    motor.pausa = !motor.pausa;
    vibrar(motor.pausa ? [30, 80, 30] : 60);
    emitir('servicio', {});
  }
  function ponerModo(id) {
    if (!cfg || !cfg.modos.some(m => m.id === id)) return;
    modoActivo = id;
    escribir(LS_MODO, id);
    if (!usaPresentacion(modo())) motor.zoom = false;
    vibrar([25, 60, 25, 60, 25]);
    emitir('aviso', {txt: 'Modo: ' + modo().nombre});
    emitir('servicio', {});
  }
  function accion(gesto, a, suprimir, hacer) {
    const ev = {gesto, accion: a};
    if (suprimir) { ev.prueba = true; emitir('gesto', ev); return; }
    let error = null;
    try { error = hacer(); } catch (e) { error = e.message; }
    if (!error) vibrar(22); else emitir('aviso', {txt: error});
    ev.error = error || '';
    emitir('gesto', ev);
  }

  function despachar(s) {
    const m = modo(), suprimir = vista.activa && vista.captura;
    for (const d of s.disparos) {
      switch (d.id) {
        case 'pausa': case 'reanuda':
          vibrar(d.id === 'pausa' ? [30, 80, 30] : 60);
          if (usaPresentacion(m)) remoto.enviar(cmd('flash', {txt: d.id === 'pausa' ? 'Gestos en pausa' : 'Gestos activos'}));
          emitir('servicio', {});
          break;
        case 'ptr':
          if (!suprimir && m.puntero === 'presentacion') remoto.puntero(xy('ptr', d.x, d.y));
          break;
        case 'ptr_fin':
          if (m.puntero === 'presentacion') remoto.enviar(cmd('ptroff'));
          break;
        case 'zoom_pan':
          if (!suprimir) remoto.puntero(xy('ptr', d.x, d.y));
          break;
        case 'zoom_escala':
          if (!suprimir) remoto.enviar(cmd('zoomset', {s: d.valor}));
          break;
        case 'pellizco':
          if (d.x >= 0 && m.puntero === 'presentacion') {
            accion('pellizco', 'clic_presentacion', suprimir, () => { remoto.enviar(xy('click', d.x, d.y)); return null; });
          } else {
            const a = m.mapa.pellizco;
            if (a) accion('pellizco', a, suprimir, () => ejecutar(a));
            else emitir('gesto', {gesto: 'pellizco', accion: ''});
          }
          break;
        default: {
          const a = m.mapa[d.id];
          if (!a) { emitir('gesto', {gesto: d.id, accion: ''}); break; }
          accion(d.id, a, suprimir, () => ejecutar(a));
        }
      }
    }
  }

  /* ------------------------------------------------------------ detector */
  async function cargarDetector() {
    if (detector) return detector;
    if (cargando) return cargando;
    cargando = (async () => {
      let vision = null, base = '';
      for (const b of [MP_LOCAL, MP_CDN]) {
        try { vision = await import(b + 'vision_bundle.mjs'); base = b; break; } catch (e) { console.warn('bundle', b, e); }
      }
      if (!vision) throw new Error('No pude cargar el detector. Abre la app una vez con internet.');
      const fs = await vision.FilesetResolver.forVisionTasks(base + 'wasm');
      const crear = (modelo, delegado) => vision.HandLandmarker.createFromOptions(fs, {
        baseOptions: {modelAssetPath: modelo, delegate: delegado},
        runningMode: 'VIDEO', numHands: 1,
        minHandDetectionConfidence: 0.6, minHandPresenceConfidence: 0.6, minTrackingConfidence: 0.5
      });
      let ultimo = null;
      for (const modelo of [MODELO_LOCAL, MODELO_WEB]) {
        for (const del of ['GPU', 'CPU']) {
          try { detector = await crear(modelo, del); gpu = del === 'GPU'; modeloOk = true; return detector; } catch (e) { ultimo = e; console.warn('detector', modelo, del, e); }
        }
      }
      modeloOk = false;
      throw new Error('No pude cargar el modelo de la mano: ' + (ultimo && ultimo.message || ''));
    })();
    try { return await cargando; } finally { cargando = null; }
  }

  async function encenderCamara() {
    if (stream) return;
    stream = await navigator.mediaDevices.getUserMedia({audio: false,
      video: {facingMode: 'user', width: {ideal: 640}, height: {ideal: 480}, frameRate: {ideal: 30}}});
    camara = true;
    if (!video) {
      video = document.createElement('video');
      video.muted = true; video.playsInline = true; video.setAttribute('playsinline', '');
      video.style.cssText = 'position:fixed;width:1px;height:1px;opacity:0;pointer-events:none;left:-10px;top:-10px';
      document.body.appendChild(video);
    }
    video.srcObject = stream;
    await video.play();
  }
  function apagarCamara() {
    cancelAnimationFrame(bucle); bucle = 0;
    if (stream) stream.getTracks().forEach(t => t.stop());
    stream = null;
    if (video) video.srcObject = null;
  }
  async function pedirWake() {
    try { if (servicio && 'wakeLock' in navigator && document.visibilityState === 'visible') wake = await navigator.wakeLock.request('screen'); } catch (e) { }
  }

  function cuadro() {
    bucle = requestAnimationFrame(cuadro);
    if (!detector || !video || video.readyState < 2) return;
    const ahora = performance.now();
    const reposo = ahora - tMano > Math.max(3, (cfg && cfg.ajustes && cfg.ajustes.reposoSeg) || 10) * 1000;
    if (ahora - tProc < (reposo ? 250 : 45)) return;
    tProc = ahora;
    let r;
    try { r = detector.detectForVideo(video, ahora); } catch (e) { console.warn(e); return; }
    cuadros++;
    if (ahora - tFps >= 1000) { fps = cuadros * 1000 / (ahora - tFps); cuadros = 0; tFps = ahora; }
    let lm = null, w = null, izquierda = false;
    if (r && r.landmarks && r.landmarks.length) {
      // la cámara frontal llega sin espejo: se refleja x para trabajar como en el APK (vista selfie)
      lm = r.landmarks[0].map(p => [1 - p.x, p.y, p.z]);
      if (r.worldLandmarks && r.worldLandmarks.length) w = r.worldLandmarks[0].map(p => [-p.x, p.y, p.z]);
      const hd = (r.handedness || r.handednesses || [])[0];
      // MediaPipe supone imagen espejo; sin espejo la etiqueta sale invertida
      izquierda = !!(hd && hd[0] && hd[0].categoryName === 'Right');
      tMano = ahora;
    }
    const s = motor.procesar(lm, w, izquierda, ahora);
    despachar(s);
    if (vista.activa && (ahora - tVista >= 66 || s.disparos.length)) {
      tVista = ahora;
      emitir('mano', vistaDe(s, lm));
    }
  }
  function vistaDe(s, lm) {
    const r3 = v => Math.round(v * 1000) / 1000, r4 = v => Math.round(v * 10000) / 10000;
    const o = {hay: s.hayMano, pose: s.pose, hold: s.hold, pinch: s.pinch, pausa: s.pausa, zoom: s.zoom, dueno: s.dueno,
      fps: Math.round(fps), cx: s.cx, cy: s.cy, rp: s.ratioPinch, dp: s.distPose, modo: modoActivo,
      disparos: s.disparos.filter(d => d.id !== 'ptr' && d.id !== 'zoom_pan').map(d => d.id)};
    if (lm) o.lm = lm.flatMap(q => [r3(q[0]), r3(q[1])]);
    if (vista.captura) {
      if (s.rasgos) o.rasgos = s.rasgos.map(r4);
      if (s.huesos) o.huesos = s.huesos.map(r4);
    }
    return o;
  }

  async function iniciar() {
    if (!window.isSecureContext) throw new Error('La cámara necesita https. Abre la app desde su dirección https.');
    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) throw new Error('Este navegador no da acceso a la cámara');
    recargar();
    servicio = true;
    emitir('servicio', {});
    try {
      await Promise.all([cargarDetector(), encenderCamara()]);
    } catch (e) {
      servicio = false; apagarCamara(); emitir('servicio', {});
      throw new Error(e.name === 'NotAllowedError' ? 'Sin permiso de cámara no puedo ver tu mano' : (e.message || String(e)));
    }
    tFps = performance.now(); tMano = tFps;
    if (!bucle) bucle = requestAnimationFrame(cuadro);
    pedirWake();
    emitir('servicio', {});
  }
  function detener() {
    servicio = false;
    apagarCamara();
    if (wake) { wake.release().catch(() => { }); wake = null; }
    emitir('servicio', {});
  }

  document.addEventListener('visibilitychange', async () => {
    if (!servicio) return;
    if (document.visibilityState === 'hidden') { apagarCamara(); return; }
    try { await encenderCamara(); if (!bucle) bucle = requestAnimationFrame(cuadro); pedirWake(); }
    catch (e) { emitir('aviso', {txt: 'No pude volver a abrir la cámara'}); }
  });

  async function permisoCamara() {
    if (camara) return true;
    try { const p = await navigator.permissions.query({name: 'camera'}); camara = p.state === 'granted'; } catch (e) { }
    return camara;
  }

  recargar();

  return {
    web: true,
    addListener: (tipo, f) => { (oyentes[tipo] = oyentes[tipo] || []).push(f); return Promise.resolve(); },
    estado: async () => ({servicio, camara: await permisoCamara(), notif: true, accesibilidad: true, bateria: true, xiaomi: false,
      modelo: modeloOk, pausa: motor.pausa, gpu, web: true, remotoConectado: remoto.est.conectado, pantallas: remoto.est.pantallas,
      cargando: !!cargando}),
    pedirPermisos: async () => {
      try {
        const s = await navigator.mediaDevices.getUserMedia({video: {facingMode: 'user'}});
        if (!stream) s.getTracks().forEach(t => t.stop());
        camara = true;
      } catch (e) { camara = false; }
      return {camara, notif: true};
    },
    abrir: async () => emitir('aviso', {txt: 'Ese ajuste es del APK Android'}),
    iniciar, detener,
    pausa: async () => alternarPausa(),
    leerConfig: async () => ({json: leer(LS_CFG), modoActivo}),
    guardarConfig: async o => { escribir(LS_CFG, o.json); recargar(); },
    ponerModo: async o => { recargar(); modoActivo = o.id; escribir(LS_MODO, o.id); if (!usaPresentacion(modo())) motor.zoom = false; },
    vista: async o => { vista = {activa: !!o.activa, captura: !!o.captura}; },
    probarAccion: async o => ({error: ejecutar(o.accion) || ''}),
    apps: async () => ({apps: []}),
    remoto: async o => {
      if (!remoto.listo()) throw new Error('Escribe la IP de la laptop en Presentar');
      if (o.cmd && o.cmd.t === 'ptr') remoto.puntero(o.cmd); else remoto.enviar(o.cmd);
    },
    probarRemoto: async o => remoto.probar(o.ip, o.puerto, o.puertoTls),
    urlCertificado: () => remoto.urlCertificado()
  };
}
