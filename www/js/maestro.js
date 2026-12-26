// JcMUsiC · Etapa de salida (AudioWorklet)
// Orden: corte subsónico → 3 bandas con compresión suave → graves en mono → armónicos de graves → limitador de pico real.
// El limitador mira 2 ms hacia adelante y mide a 4 veces la frecuencia de muestreo (ITU-R BS.1770): el pico entre muestras
// no pasa del techo, y el códec Bluetooth (SBC, AAC, LDAC) recibe una señal que no se recorta al decodificar.

const dB = x => Math.pow(10, x / 20);

class Biquad {
  constructor() { this.set(1, 0, 0, 0, 0); this.reset(); }
  reset() { this.x1 = [0, 0]; this.x2 = [0, 0]; }
  set(b0, b1, b2, a1, a2) { this.b0 = b0; this.b1 = b1; this.b2 = b2; this.a1 = a1; this.a2 = a2; }
  static of(type, f, q, sr) {
    const w = 2 * Math.PI * Math.min(f, sr * 0.45) / sr, c = Math.cos(w), al = Math.sin(w) / (2 * q), a0 = 1 + al, b = new Biquad();
    if (type === 'lp') b.set((1 - c) / 2 / a0, (1 - c) / a0, (1 - c) / 2 / a0, -2 * c / a0, (1 - al) / a0);
    else if (type === 'hp') b.set((1 + c) / 2 / a0, -(1 + c) / a0, (1 + c) / 2 / a0, -2 * c / a0, (1 - al) / a0);
    else b.set((1 - al) / a0, -2 * c / a0, (1 + al) / a0, -2 * c / a0, (1 - al) / a0);   // pasatodo
    return b;
  }
  // Forma directa II transpuesta
  run(x, ch) {
    const y = this.b0 * x + this.x1[ch];
    this.x1[ch] = this.b1 * x - this.a1 * y + this.x2[ch];
    this.x2[ch] = this.b2 * x - this.a2 * y;
    return y;
  }
}

// Interpolador de 4 fases (12 coeficientes por fase) de la norma ITU-R BS.1770, anexo 2
const TP = [
  [0.0017089843750, 0.0109863281250, -0.0196533203125, 0.0332031250000, -0.0594482421875, 0.1373291015625, 0.9721679687500, -0.1022949218750, 0.0476074218750, -0.0266113281250, 0.0148925781250, -0.0083007812500],
  [-0.0291748046875, 0.0292968750000, -0.0517578125000, 0.0891113281250, -0.1665039062500, 0.4650878906250, 0.7797851562500, -0.2003173828125, 0.1015625000000, -0.0582275390625, 0.0330810546875, -0.0189208984375],
  [-0.0189208984375, 0.0330810546875, -0.0582275390625, 0.1015625000000, -0.2003173828125, 0.7797851562500, 0.4650878906250, -0.1665039062500, 0.0891113281250, -0.0517578125000, 0.0292968750000, -0.0291748046875],
  [-0.0083007812500, 0.0148925781250, -0.0266113281250, 0.0476074218750, -0.1022949218750, 0.9721679687500, 0.1373291015625, -0.0594482421875, 0.0332031250000, -0.0196533203125, 0.0109863281250, 0.0017089843750],
].map(a => Float64Array.from(a));

class Maestro extends AudioWorkletProcessor {
  constructor(o) {
    super();
    const sr = this.sr = sampleRate;
    this.L = Math.max(32, Math.round(sr * 0.002));            // anticipación
    this.N = this.L + 6;                                       // más el retardo del interpolador
    this.dl = [new Float64Array(this.N + 1), new Float64Array(this.N + 1)]; this.di = 0;
    this.hist = [new Float64Array(24), new Float64Array(24)]; this.hi = 0;
    this.W = this.L + Math.round(sr * 0.012);                  // sostiene 12 ms: el medio ciclo de un grave de 42 Hz
    this.minQ = new Float64Array(this.W + 4); this.minT = new Float64Array(this.W + 4); this.qh = 0; this.qt = 0; this.n = 0;
    this.box = new Float64Array(this.L).fill(1); this.bi = 0; this.sum = this.L;
    this.fast = 1; this.slow = 1;
    this.kf = 1 - Math.exp(-1 / (sr * 0.09)); this.ks = 1 - Math.exp(-1 / (sr * 0.7)); this.ka = 1 - Math.exp(-1 / (sr * 0.12));
    const env = (a, r) => ({ e: 1e-9, g: 1, t: 1, y: 0, a: 1 - Math.exp(-1 / (sr * a)), r: 1 - Math.exp(-1 / (sr * r)) });
    this.env = [env(0.025, 0.22), env(0.012, 0.16), env(0.004, 0.09)];
    this.thr = [-21, -23, -30]; this.trim = [0, 0, 0];
    this.mk = 1; this.mg = 1; this.kp = 1 - Math.exp(-1 / (sr * 0.05));
    this.gr = 1; this.pk = 0; this.cnt = 0;
    this.setup({ hp: 0, mono: 0, enh: 0, power: 0, ceiling: -1, ...(o.processorOptions || {}) });
    this.fd = 1; this.hold = 0; this.pend = null;
    // Cambiar de equipo cambia los filtros: baja en 10 ms, cambia en silencio y vuelve en 40 ms
    this.port.onmessage = e => { const n = { ...this.p, ...e.data }, p = this.p; if (n.hp !== p.hp || n.mono !== p.mono || n.enh !== p.enh || (n.power > 0) !== (p.power > 0)) this.pend = n; else this.setup(n); };
  }
  setup(p) {
    const sr = this.sr, old = this.p; this.p = { ...this.p, ...p }; p = this.p;
    this.ceil = dB(p.ceiling - 0.2);                              // 0,2 dB de margen del propio medidor
    if (!old || old.hp !== p.hp) {
      this.hp = p.hp > 0 ? [Biquad.of('hp', p.hp, 0.5412, sr), Biquad.of('hp', p.hp, 1.3066, sr)] : null;   // Butterworth de 4.º orden
      const h = Math.max(p.hp, 40);
      this.eh = [Biquad.of('hp', h * 1.25, 0.707, sr), Biquad.of('hp', h * 1.25, 0.707, sr), Biquad.of('lp', h * 5, 0.707, sr)];
    }
    if (!this.x) {
      const f1 = 140, f2 = 2600, q = Math.SQRT1_2, B = t => (f => Biquad.of(t, f, q, sr));
      this.x = { l1: B('lp')(f1), l2: B('lp')(f1), h1: B('hp')(f1), h2: B('hp')(f1), m1: B('lp')(f2), m2: B('lp')(f2), t1: B('hp')(f2), t2: B('hp')(f2), ap: B('ap')(f2) };
    }
    // Potencia: más compresión y más empuje hacia el limitador
    this.slope = 1 - 1 / (1 + p.power * 1.6);
    this.mk = dB(p.power * 9);
    this.bands = p.power > 0 || p.mono > 0 || p.enh > 0;
  }
  process(inputs, outputs) {
    const inp = inputs[0], out = outputs[0]; 
    const oL = out[0], oR = out[1] || out[0], has = inp.length > 0, iL = has ? inp[0] : null, iR = has ? inp[1] || inp[0] : null;
    // En pausa no gasta batería: tras medio segundo de silencio deja de calcular
    let quiet = true;
    if (has) for (let i = 0; i < oL.length; i += 4) if (iL[i] > 1e-7 || iL[i] < -1e-7 || iR[i] > 1e-7 || iR[i] < -1e-7) { quiet = false; break; }
    this.still = quiet ? (this.still || 0) + oL.length : 0;
    if (this.still > this.sr / 2) { if (this.pend) { this.setup(this.pend); this.pend = null; this.fd = 1; } oL.fill(0); if (oR !== oL) oR.fill(0); return true; }
    const { x, env, L, dl, hist } = this, len = oL.length;
    for (let i = 0; i < len; i++) {
      const { hp, eh, p, ceil } = this, half = 0.5 * p.mono;
      let l = has ? iL[i] : 0, r = has ? iR[i] : 0;
      if (l !== l || r !== r) { l = 0; r = 0; }                // una muestra inválida no debe dejar mudo el filtro
      if (hp) { l = hp[1].run(hp[0].run(l, 0), 0); r = hp[1].run(hp[0].run(r, 1), 1); }
      if (this.bands) {
        let bl = x.l2.run(x.l1.run(l, 0), 0), br = x.l2.run(x.l1.run(r, 1), 1);
        const ul = x.h2.run(x.h1.run(l, 0), 0), ur = x.h2.run(x.h1.run(r, 1), 1);
        const ml = x.m2.run(x.m1.run(ul, 0), 0), mr = x.m2.run(x.m1.run(ur, 1), 1), tl = x.t2.run(x.t1.run(ul, 0), 0), tr = x.t2.run(x.t1.run(ur, 1), 1);
        // Graves en mono: la torre mueve sus woofers juntos y no se cancelan
        if (half) { const d = (bl - br) * half; bl -= d; br += d; }
        let el = 0, er = 0;
        if (p.enh > 0) {
          // Armónicos: el oído reconstruye la nota grave que un parlante chico no puede dar
          const s = (bl + br) * 0.5, h = eh[2].run(eh[1].run(eh[0].run(Math.abs(s) * 1.6 + s * Math.abs(s) * 1.2, 0), 0), 0) * p.enh;
          el = er = h;
        }
        bl = x.ap.run(bl, 0); br = x.ap.run(br, 1);
        if (p.power > 0) {
          this.tick = (i & 7) === 0;
          const g0 = this.comp(0, bl, br), g1 = this.comp(1, ml, mr), g2 = this.comp(2, tl, tr);
          l = bl * g0 + ml * g1 + tl * g2 + el; r = br * g0 + mr * g1 + tr * g2 + er;
        } else { l = bl + ml + tl + el; r = br + mr + tr + er; }
      }
      this.mg += (this.mk - this.mg) * this.kp; l *= this.mg; r *= this.mg;

      // Pico real entre muestras
      const w = this.hi; hist[0][w] = hist[0][w + 12] = l; hist[1][w] = hist[1][w + 12] = r;
      const hx = this.hi = (w + 1) % 12;                       // hx: la más antigua; hx+11: la recién llegada
      let pk = Math.max(Math.abs(hist[0][hx + 5]), Math.abs(hist[1][hx + 5]), Math.abs(hist[0][hx + 6]), Math.abs(hist[1][hx + 6]));
      if (pk > ceil * 0.5) for (let c = 0; c < 2; c++) { const h = hist[c]; for (let k = 0; k < 4; k++) { const t = TP[k]; let s = 0; for (let j = 0; j < 12; j++) s += t[j] * h[hx + 11 - j]; if (s < 0) s = -s; if (s > pk) pk = s; } }
      if (pk > this.pk) this.pk = pk;
      const need = pk > ceil ? ceil / pk : 1;
      // Recuperación doble: rápida para golpes sueltos, lenta cuando el exceso es sostenido (evita el bombeo)
      this.fast = need < this.fast ? need : this.fast + (1 - this.fast) * this.kf;
      this.slow += (this.fast < this.slow ? (this.fast - this.slow) * this.ka : (1 - this.slow) * this.ks);
      const want = Math.min(this.fast, 0.35 * this.slow + 0.65 * this.fast);
      // Mínimo de la ventana y promedio: la ganancia baja antes de que llegue el pico, sin escalón
      const Q = this.minQ.length, n = this.n++;
      while (this.qt !== this.qh && this.minQ[(this.qt - 1 + Q) % Q] >= want) this.qt = (this.qt - 1 + Q) % Q;
      this.minQ[this.qt] = want; this.minT[this.qt] = n; this.qt = (this.qt + 1) % Q;
      while (this.minT[this.qh] <= n - this.W) this.qh = (this.qh + 1) % Q;
      const m = this.minQ[this.qh];
      this.sum += m - this.box[this.bi]; this.box[this.bi] = m; this.bi = (this.bi + 1) % L;
      const G = this.sum / L; if (G < this.gr) this.gr = G;
      const di = this.di; dl[0][di] = l; dl[1][di] = r; const ri = (di + 1) % dl[0].length; this.di = ri;
      let a = dl[0][ri] * G, b = dl[1][ri] * G;
      if (a > ceil) a = ceil; else if (a < -ceil) a = -ceil;
      if (b > ceil) b = ceil; else if (b < -ceil) b = -ceil;
      if (this.pend) { if ((this.fd -= 100 / this.sr) <= 0) { this.fd = 0; this.hold = this.sr * 0.012; this.setup(this.pend); this.pend = null; } }
      else if (this.hold > 0) this.hold--; else if (this.fd < 1) this.fd = Math.min(1, this.fd + 25 / this.sr);
      oL[i] = a * this.fd; if (oR !== oL) oR[i] = b * this.fd;
    }
    if ((this.cnt += len) >= this.sr / 12) { this.cnt = 0; this.port.postMessage({ gr: 20 * Math.log10(this.gr), pk: this.pk }); this.gr = 1; this.pk = 0; if (!Number.isFinite(this.sum)) { this.box.fill(1); this.sum = L; } }
    return true;
  }
  comp(k, l, r) {
    const e = this.env[k], v = (l * l + r * r) * 0.5;
    e.e += (v - e.e) * (v > e.e ? e.a : e.r);
    if (this.tick) {                                             // la ganancia se recalcula cada 8 muestras
      const o = 10 * Math.log10(e.e + 1e-12) - this.thr[k];
      e.y = o <= -4 ? 0 : o >= 4 ? o : (o + 4) * (o + 4) / 16;     // rodilla suave de 8 dB
      // Las bandas van ligadas al 40 %: controla los golpes sin cambiarle el tono a la canción
      if (k === 2) { const [a, b, c] = this.env, m = 0.4 * (a.y + b.y + c.y) / 3; for (const x of this.env) x.t = dB(-(x.y * 0.6 + m) * this.slope); }
    }
    e.g += (e.t - e.g) * 0.02;
    return e.g;
  }
}
registerProcessor('jc-maestro', Maestro);
