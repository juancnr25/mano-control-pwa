'use strict';
/* Motor de gestos: traducción fiel de Motor.java para la versión PWA.
 * Entrada por cuadro: 21 puntos [x,y,z] (vista espejo), puntos world en metros y la hora en ms.
 * Salida: pose, estado y disparos del cuadro. */
(function (raiz) {
  const cl = (v, a, b) => v < a ? a : (v > b ? b : v);
  const d = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1]);
  const d3 = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
  const escala = lm => Math.max(1e-6, d(lm[0], lm[9]));

  function ajustesBase() {
    return {umbralBarrido: 0.22, pinchOn: 0.28, pinchOff: 0.45, holdMs: 700, holdPunoMs: 1000, margen: 0.15,
      suavizado: 1.0, sensibilidadPoses: 1.0, soloMiMano: false, tolerancia: 2.5};
  }

  function dedos(lm) {
    const tp = [[8, 6], [12, 10], [16, 14], [20, 18]];
    return tp.map(([a, b]) => d(lm[0], lm[a]) > d(lm[0], lm[b]) * 1.1);
  }
  function pulgarArriba(lm) {
    const s = escala(lm);
    const ext = d(lm[4], lm[9]) > d(lm[3], lm[9]) * 1.15 && d(lm[4], lm[5]) > 0.45 * s;
    return ext && lm[4][1] < lm[5][1] - 0.3 * s;
  }
  function pose(lm) {
    const f = dedos(lm), n = f.filter(Boolean).length;
    if (n === 4) return 'mano';
    if (n === 0) return pulgarArriba(lm) ? 'pulgar' : 'puno';
    if (f[0] && !f[1] && !f[2] && !f[3]) return 'indice';
    if (f[0] && f[1] && !f[2] && !f[3]) return 'v';
    if (f[0] && f[1] && f[2] && !f[3]) return 'tres';
    if (f[0] && !f[1] && !f[2] && f[3]) return 'rock';
    return 'otro';
  }
  function centro(lm) {
    let x = 0, y = 0;
    for (const i of [0, 5, 9, 13, 17]) { x += lm[i][0]; y += lm[i][1]; }
    return [x / 5, y / 5];
  }
  function rasgos(lm, izquierda) {
    const s = escala(lm);
    const vx = lm[9][0] - lm[0][0], vy = lm[9][1] - lm[0][1];
    const ang = Math.atan2(vx, -vy), co = Math.cos(-ang), si = Math.sin(-ang);
    const r = new Array(60);
    let k = 0;
    for (let i = 1; i < 21; i++) {
      const x = (lm[i][0] - lm[0][0]) / s, y = (lm[i][1] - lm[0][1]) / s;
      let rx = x * co - y * si;
      const ry = x * si + y * co;
      if (izquierda) rx = -rx;
      r[k++] = rx; r[k++] = ry;
      r[k++] = 0.5 * (lm[i].length > 2 ? lm[i][2] - lm[0][2] : 0) / s;
    }
    return r;
  }
  function distRasgos(a, b) {
    let t = 0;
    for (let i = 0; i < a.length; i++) { const x = a[i] - b[i]; t += x * x; }
    return Math.sqrt(t / (a.length / 3));
  }
  const HUESOS = [[0, 5], [0, 17], [5, 17], [1, 2], [2, 3], [3, 4], [5, 6], [6, 7], [7, 8],
    [9, 10], [10, 11], [11, 12], [13, 14], [14, 15], [15, 16], [17, 18], [18, 19], [19, 20]];
  function huesos(w) {
    if (!w) return null;
    const palma = Math.max(1e-5, d3(w[0], w[9]));
    const h = HUESOS.map(([a, b]) => d3(w[a], w[b]) / palma);
    h.push(palma * 100);
    return h;
  }
  function puntajeDueno(p, h) {
    if (!p || !p.media || !h || h.length !== p.media.length) return 0;
    let t = 0;
    for (let i = 0; i < h.length; i++) {
      const sd = Math.max(p.desv[i], 0.04 * Math.abs(p.media[i]) + 1e-4);
      const z = (h[i] - p.media[i]) / sd; t += z * z;
    }
    return Math.sqrt(t / h.length);
  }

  class Euro {
    constructor(minC, beta) { this.minC = minC; this.beta = beta; this.ini = false; }
    a(c, dt) { const tau = 1 / (2 * Math.PI * c); return 1 / (1 + tau / dt); }
    f(x, t) {
      if (!this.ini) { this.ini = true; this.xp = x; this.tp = t; this.dxp = 0; return x; }
      const dt = Math.max(0.001, (t - this.tp) / 1000);
      this.tp = t;
      const dx = (x - this.xp) / dt;
      this.dxp += this.a(1, dt) * (dx - this.dxp);
      this.xp += this.a(this.minC + this.beta * Math.abs(this.dxp), dt) * (x - this.xp);
      return this.xp;
    }
    reset() { this.ini = false; }
  }

  const opuesto = x => x === 1 ? 2 : x === 2 ? 1 : x === 3 ? 4 : x === 4 ? 3 : 0;
  class Barrido {
    constructor() { this.h = []; this.tUlt = -100000; this.dUlt = 0; }
    reset() { this.h = []; }
    push(t, x, y, umbral, vertical) {
      const h = this.h;
      h.push([t, x, y]);
      while (h.length && t - h[0][0] > 400) h.shift();
      if (h.length < 3) return 0;
      const a = h[0], b = h[h.length - 1], dx = b[1] - a[1], dy = b[2] - a[2];
      let dir = 0;
      if (Math.abs(dx) >= umbral && Math.abs(dx) > 1.8 * Math.abs(dy)) dir = dx < 0 ? 1 : 2;
      else if (vertical && Math.abs(dy) >= umbral * 1.1 && Math.abs(dy) > 1.8 * Math.abs(dx)) dir = dy < 0 ? 3 : 4;
      if (dir === 0) return 0;
      this.h = [];
      if (t - this.tUlt < 700) return 0;
      if (dir === opuesto(this.dUlt) && t - this.tUlt < 1300) return 0;
      this.tUlt = t; this.dUlt = dir;
      return dir;
    }
  }
  const NOMBRE_BARRIDO = ['', 'barrido_izq', 'barrido_der', 'barrido_arriba', 'barrido_abajo'];

  class Motor {
    constructor() {
      this.aj = ajustesBase(); this.poses = []; this.perfil = null;
      this.pausa = false; this.zoom = false; this.pinch = false; this.hecho = false; this.ptrOn = false;
      this.est = null; this.cand = null; this.n = 0;
      this.desde = 0; this.visto = -100000; this.aparece = 0; this.tIndice = -100000;
      this.verif = 0; this.nVerif = 0; this.sumaHuesos = null;
      this.zBase = 2; this.zY0 = 0; this.zEsc = 2;
      this.bar = new Barrido(); this.fx = new Euro(1, 1.5); this.fy = new Euro(1, 1.5); this.hist = [];
    }
    setAjustes(a) { this.aj = Object.assign(ajustesBase(), a); this.fx.minC = this.aj.suavizado; this.fy.minC = this.aj.suavizado; }
    setPoses(p) { this.poses = p || []; }
    setPerfil(p) { this.perfil = p || null; this.verif = 0; }
    escalaZoom(z) { this.zEsc = z; }

    ptr(s, px, py, t) {
      const x = this.fx.f(px, t), y = this.fy.f(py, t);
      this.hist.push([t, x, y]);
      if (this.hist.length > 20) this.hist.shift();
      s.ptrX = x; s.ptrY = y;
      s.disparos.push({id: 'ptr', x, y, valor: 0});
      this.ptrOn = true;
    }
    ptrAntes(t, ms) {
      for (let i = this.hist.length - 1; i >= 0; i--) if (t - this.hist[i][0] >= ms) return this.hist[i];
      return this.hist.length ? this.hist[0] : null;
    }
    region(x, y) {
      const m = this.aj.margen;
      return [cl((x - m) / (1 - 2 * m), 0, 1), cl((y - m * 0.8) / (1 - 2 * m - 0.1), 0, 1)];
    }

    procesar(lm, world, izquierda, t) {
      const aj = this.aj;
      const s = {hayMano: false, pose: '', hold: 0, pinch: false, pausa: this.pausa, zoom: this.zoom, dueno: 1,
        ptrX: -1, ptrY: -1, cx: 0, cy: 0, ratioPinch: 0, rasgos: null, huesos: null, distPose: -1, disparos: []};
      if (!lm) {
        if (this.ptrOn && t - this.visto > 600) { s.disparos.push({id: 'ptr_fin', x: 0, y: 0, valor: 0}); this.ptrOn = false; }
        if (t - this.visto > 250) { this.bar.reset(); this.cand = null; this.n = 0; this.est = null; this.pinch = false; this.fx.reset(); this.fy.reset(); }
        s.dueno = this.verif;
        return s;
      }
      s.hayMano = true;
      if (t - this.visto > 250) this.aparece = t;
      if (t - this.visto > 1500) { this.verif = 0; this.nVerif = 0; this.sumaHuesos = null; }
      this.visto = t;

      let p = pose(lm);
      s.rasgos = rasgos(lm, izquierda);
      if (this.poses.length) {
        let mejor = Infinity, segunda = Infinity, pm = null;
        for (const g of this.poses) {
          let dd = Infinity;
          for (const m of g.muestras) dd = Math.min(dd, distRasgos(s.rasgos, m));
          const rel = dd / (g.umbral * aj.sensibilidadPoses);
          if (rel < mejor) { segunda = mejor; mejor = rel; pm = g; } else if (rel < segunda) segunda = rel;
        }
        s.distPose = mejor;
        if (pm && mejor < 1 && mejor < 0.8 * segunda) p = 'c:' + pm.id;
      }
      if (p === this.cand) this.n++; else { this.cand = p; this.n = 1; }
      if (this.n >= 3 && p !== this.est) { this.est = p; this.desde = t; this.hecho = false; }
      const est = this.est;
      s.pose = est !== null ? est : p;

      const sc = escala(lm), c = centro(lm);
      s.cx = c[0]; s.cy = c[1];
      s.ratioPinch = d(lm[4], lm[8]) / sc;
      s.huesos = huesos(world);

      if (aj.soloMiMano && this.perfil) {
        if (this.verif === 0 && p === 'mano' && s.huesos) {
          if (!this.sumaHuesos) this.sumaHuesos = new Array(s.huesos.length).fill(0);
          for (let i = 0; i < this.sumaHuesos.length; i++) this.sumaHuesos[i] += s.huesos[i];
          if (++this.nVerif >= 5) {
            const prom = this.sumaHuesos.map(v => v / this.nVerif);
            this.verif = puntajeDueno(this.perfil, prom) <= aj.tolerancia ? 1 : -1;
          }
        }
        s.dueno = this.verif;
        if (this.verif !== 1) { this.bar.reset(); return s; }
      } else s.dueno = 1;

      const sostenible = est !== null && est !== 'mano' && est !== 'indice' && est !== 'otro';
      if (sostenible && !this.hecho) {
        const need = est === 'puno' ? aj.holdPunoMs : aj.holdMs;
        const prog = (t - this.desde) / need;
        s.hold = cl(prog, 0, 1);
        if (prog >= 1) {
          this.hecho = true; s.hold = 0;
          if (est === 'puno') {
            this.pausa = !this.pausa;
            s.disparos.push({id: this.pausa ? 'pausa' : 'reanuda', x: 0, y: 0, valor: 0});
          } else if (!this.pausa) s.disparos.push({id: est, x: 0, y: 0, valor: 0});
        }
      }
      s.pausa = this.pausa; s.zoom = this.zoom;
      if (this.pausa) { this.bar.reset(); this.pinch = false; return s; }

      const propia = p.startsWith('c:') || (est !== null && est.startsWith('c:'));
      const pin = !propia && (this.pinch ? s.ratioPinch < aj.pinchOff : s.ratioPinch < aj.pinchOn);
      s.pinch = pin;

      if (this.zoom) {
        if (pin) {
          if (!this.pinch) { this.zY0 = c[1]; this.zBase = this.zEsc; }
          const z = cl(this.zBase * Math.pow(2, (this.zY0 - c[1]) / 0.25), 1, 5);
          if (Math.abs(z - this.zEsc) > 0.04) { this.zEsc = z; s.disparos.push({id: 'zoom_escala', x: 0, y: 0, valor: Math.round(z * 100) / 100}); }
        } else if (est !== 'v' && est !== 'puno') {
          const r = this.region(c[0], c[1]);
          s.disparos.push({id: 'zoom_pan', x: r[0], y: r[1], valor: 0});
        }
        this.pinch = pin;
        this.bar.reset();
        return s;
      }

      if (p === 'indice' && !pin) {
        const r = this.region(lm[8][0], lm[8][1]);
        this.ptr(s, r[0], r[1], t);
        this.tIndice = t;
      } else if (this.ptrOn && t - this.tIndice > 600) {
        s.disparos.push({id: 'ptr_fin', x: 0, y: 0, valor: 0});
        this.ptrOn = false;
      }
      if (pin && !this.pinch && d(lm[0], lm[8]) / sc > 1.15) {
        const q = t - this.tIndice < 600 ? this.ptrAntes(t, 120) : null;
        s.disparos.push(q ? {id: 'pellizco', x: q[1], y: q[2], valor: 0} : {id: 'pellizco', x: -1, y: -1, valor: 0});
      }
      this.pinch = pin;

      const abierta = p === 'mano';
      if ((abierta || p === 'otro') && !pin && t - this.aparece >= 150) {
        const vertical = abierta && lm[0][1] > lm[9][1];
        const dir = this.bar.push(t, c[0], c[1], aj.umbralBarrido, vertical);
        if (dir) s.disparos.push({id: NOMBRE_BARRIDO[dir], x: 0, y: 0, valor: 0});
      } else this.bar.reset();
      return s;
    }
  }

  const api = {Motor, pose, rasgos, distRasgos, huesos, puntajeDueno, ajustesBase};
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else raiz.MotorGestos = api;
})(typeof self !== 'undefined' ? self : this);
