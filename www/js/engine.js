// JcMUsiC · Motor de audio (Web Audio API, procesamiento en coma flotante de 32 bits)
// Dos platinas (A y B) entran a la misma cadena: permiten pasar de una canción a otra sin silencio o con fundido.
//   platina → medidor de sonoridad → nivelador → fundido → [preamp → ecualizador → efectos → salida (maestro.js)] → volumen
export const EQ_FREQS = [60, 170, 310, 600, 1000, 3000, 6000, 12000, 14000, 16000];
export const EQ_LABELS = ['60', '170', '310', '600', '1K', '3K', '6K', '12K', '14K', '16K'];

export const PRESETS = {
  'Normal':            [0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
  'Clásica':           [0, 0, 0, 0, 0, 0, -4, -4, -4, -6],
  'Club':              [0, 0, 4, 3, 3, 3, 2, 0, 0, 0],
  'Dance':             [6, 4, 1, 0, 0, -3, -4, -4, 0, 0],
  'Full Bass':         [7, 7, 5, 2, 0, -2, -4, -5, -6, -6],
  'Bass y Treble':     [5, 4, 0, -3, -2, 1, 5, 7, 7, 7],
  'Full Treble':       [-6, -6, -6, -2, 1, 6, 9, 9, 9, 10],
  'Audífonos':         [3, 6, 3, -2, -1, 1, 3, 6, 7, 8],
  'Sala grande':       [6, 6, 3, 3, 0, -2, -2, -2, 0, 0],
  'En vivo':           [-3, 0, 2, 3, 3, 3, 2, 1, 1, 1],
  'Fiesta':            [4, 4, 0, 0, 0, 0, 0, 0, 4, 4],
  'Pop':               [-1, 3, 4, 5, 3, 0, -1, -1, -1, -1],
  'Reggae':            [0, 0, 0, -4, 0, 4, 4, 0, 0, 0],
  'Rock':              [5, 3, -3, -5, -2, 2, 5, 7, 7, 7],
  'Cumbia / Salsa':    [3, 4, 2, 0, 1, 3, 4, 3, 2, 2],
  'Suave':             [3, 1, 0, -1, 0, 2, 5, 6, 7, 8],
  'Techno':            [5, 4, 0, -4, -3, 0, 5, 6, 6, 5],
  'Voz / Podcast':     [-3, -2, 0, 3, 5, 5, 3, 1, 0, -2],
};

export const DEFAULT_DSP = {
  eqOn: true, autoHeadroom: true, preamp: 0, eq: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0], preset: 'Normal',
  bass: 0, treble: 0, loudness: false, width: 1, reverbMix: 0, reverbSize: 2.2,
  balance: 0, volume: 0.8, pure: false, level: true,
};

// Qué necesita cada equipo. hp: corte de lo que el parlante no reproduce (Hz) · mono: graves en mono ·
// enh: armónicos de graves · power: compresión por bandas y empuje (0 a 1)
export const OUT_FLAT = { hp: 0, mono: 0, enh: 0, power: 0, ceiling: -1 };

const LEVEL_TARGET = -13;   // sonoridad objetivo aproximada (LUFS)

const dbToGain = db => Math.pow(10, db / 20);

export class AudioEngine {
  constructor(els) {
    this.els = els;
    this.active = 0;      // platina que suena
    this.ctx = null;
    this.s = structuredClone(DEFAULT_DSP);
    this._irSize = null;
    this.out = { ...OUT_FLAT };
    this.maestro = null;  // etapa de salida; mientras carga (o si el navegador no la admite) trabaja el limitador simple
    this.mGr = 0;
  }

  get ready() { return !!this.ctx; }
  get el() { return this.els[this.active]; }

  init() {
    if (this.ctx) return this.ctx;
    const AC = window.AudioContext || window.webkitAudioContext;
    try { if (navigator.audioSession) navigator.audioSession.type = 'playback'; } catch {}
    const c = this.ctx = new AC({ latencyHint: 'playback' });

    // Platinas: cada una con su medidor, su nivelador y su fundido
    this.bus = c.createGain();
    this.decks = this.els.map((el, i) => {
      const src = c.createMediaElementSource(el);
      const shelf = c.createBiquadFilter(); shelf.type = 'highshelf'; shelf.frequency.value = 1500; shelf.gain.value = 4;
      const hp = c.createBiquadFilter(); hp.type = 'highpass'; hp.frequency.value = 60;
      const meter = c.createAnalyser(); meter.fftSize = 8192; meter.smoothingTimeConstant = 0;
      const level = c.createGain(), fade = c.createGain();
      fade.gain.value = i === this.active ? 1 : 0;
      src.connect(shelf); shelf.connect(hp); hp.connect(meter);
      src.connect(level); level.connect(fade); fade.connect(this.bus);
      return { src, meter, level, fade, sum: 0, n: 0, gainDb: 0 };
    });
    this._lvBuf = new Float32Array(8192);

    // Pre-amplificador: fuerza 2 canales (mono -> estéreo) para que el procesado M/S sea correcto
    this.preamp = c.createGain();
    this.preamp.channelCount = 2;
    this.preamp.channelCountMode = 'explicit';
    this.preamp.channelInterpretation = 'speakers';

    this.eq = EQ_FREQS.map((f, i) => {
      const b = c.createBiquadFilter();
      b.type = i === 0 ? 'lowshelf' : i === EQ_FREQS.length - 1 ? 'highshelf' : 'peaking';
      b.frequency.value = f;
      b.Q.value = 1.05;
      b.gain.value = 0;
      return b;
    });
    for (let i = 0; i < this.eq.length - 1; i++) this.eq[i].connect(this.eq[i + 1]);

    this.bassF = c.createBiquadFilter(); this.bassF.type = 'lowshelf'; this.bassF.frequency.value = 110;
    this.trebF = c.createBiquadFilter(); this.trebF.type = 'highshelf'; this.trebF.frequency.value = 7500;
    this.loudLo = c.createBiquadFilter(); this.loudLo.type = 'lowshelf'; this.loudLo.frequency.value = 80;
    this.loudHi = c.createBiquadFilter(); this.loudHi.type = 'highshelf'; this.loudHi.frequency.value = 11000;
    this.bassF.connect(this.trebF); this.trebF.connect(this.loudLo); this.loudLo.connect(this.loudHi);

    // Matriz estéreo (ancho): L' = aL + bR ; R' = bL + aR
    this.split = c.createChannelSplitter(2);
    this.merge = c.createChannelMerger(2);
    this.gLL = c.createGain(); this.gRL = c.createGain(); this.gLR = c.createGain(); this.gRR = c.createGain();
    this.split.connect(this.gLL, 0); this.split.connect(this.gLR, 0);
    this.split.connect(this.gRL, 1); this.split.connect(this.gRR, 1);
    this.gLL.connect(this.merge, 0, 0); this.gRL.connect(this.merge, 0, 0);
    this.gLR.connect(this.merge, 0, 1); this.gRR.connect(this.merge, 0, 1);

    // Reverb (convolución con respuesta generada)
    this.revIn = c.createGain();
    this.dry = c.createGain();
    this.wet = c.createGain();
    this.conv = c.createConvolver();
    this.revOut = c.createGain();
    this.revIn.connect(this.dry); this.revIn.connect(this.conv); this.conv.connect(this.wet);
    this.dry.connect(this.revOut); this.wet.connect(this.revOut);

    this.pan = c.createStereoPanner ? c.createStereoPanner() : c.createGain();

    // Medidor de saturación previo al limitador
    this.clipMeter = c.createAnalyser(); this.clipMeter.fftSize = 1024;

    this.limiter = c.createDynamicsCompressor();
    this.limiter.threshold.value = -1.2;
    this.limiter.knee.value = 0;
    this.limiter.ratio.value = 20;
    this.limiter.attack.value = 0.002;
    this.limiter.release.value = 0.12;
    // El compresor del navegador suma ganancia por su cuenta: se resta para que los picos no pasen de 0 dB
    this.limOut = c.createGain(); this.limOut.gain.value = dbToGain(-1.1);
    this._loadMaestro();

    this.analyser = c.createAnalyser();
    this.analyser.fftSize = 2048;
    this.analyser.smoothingTimeConstant = 0.72;

    this.master = c.createGain();
    // Fader de transiciones: fundidos cortos al pausar, reanudar y cambiar la cadena (evita clics)
    this.fader = c.createGain();
    this.master.connect(this.fader);
    this.fader.connect(c.destination);
    // Si el sistema suspende el audio (llamada, notificación, ahorro de energía) se reanuda solo
    c.onstatechange = () => { this.onstate?.(c.state); if (c.state !== 'running' && c.state !== 'closed' && !this.el.paused) c.resume().catch(() => {}); };
    this._routeKey = '';

    this._clipBuf = new Float32Array(this.clipMeter.fftSize);
    this.route();
    this.applyAll();
    return c;
  }

  async _loadMaestro() {
    const c = this.ctx;
    if (!c.audioWorklet || typeof AudioWorkletNode === 'undefined') return;
    try {
      await c.audioWorklet.addModule(new URL('./maestro.js', import.meta.url).href);
      const n = new AudioWorkletNode(c, 'jc-maestro', { numberOfInputs: 1, numberOfOutputs: 1, outputChannelCount: [2], channelCount: 2, channelCountMode: 'explicit', processorOptions: this.out });
      n.port.onmessage = e => { this.mGr = e.data.gr; };
      n.onprocessorerror = () => { console.warn('salida: vuelve al limitador simple'); this.maestro = null; this.route(); };
      this.maestro = n;
      if (c.currentTime < 0.25) this.route(); else { this._routeKey = ''; this.reroute(); }
    } catch (e) { console.warn('salida', e); }
  }
  // Ajusta la salida al equipo conectado
  setOutput(o) {
    this.out = { ...OUT_FLAT, ...o };
    this.maestro?.port.postMessage(this.out);
  }

  // La platina activa entrega solo silencio (pasa en iPhone con algunas emisoras)
  silent() {
    if (!this.ctx) return false;
    const b = this._lvBuf; this.decks[this.active].meter.getFloatTimeDomainData(b);
    for (let i = 0; i < b.length; i += 3) if (Math.abs(b[i]) > 1e-5) return false;
    return true;
  }
  async resume() { if (this.ctx && this.ctx.state !== 'running') { try { await this.ctx.resume(); } catch {} } }

  _disconnectAll() {
    const nodes = [this.bus, this.preamp, this.eq[this.eq.length - 1], this.loudHi, this.merge, this.revOut, this.pan, this.limiter, this.limOut, this.maestro, this.analyser, this.clipMeter].filter(Boolean);
    nodes.forEach(n => { try { n.disconnect(); } catch {} });
  }

  /* ---------- Platinas ---------- */
  // Cambia de platina al instante (sin pausa entre canciones)
  switchDeck(i) {
    if (this.ctx) {
      const t = this.ctx.currentTime;
      this.decks.forEach((d, k) => { d.fade.gain.cancelScheduledValues(t); d.fade.gain.setValueAtTime(k === i ? 1 : 0, t); });
    }
    this.active = i;
  }
  // Fundido cruzado de igual potencia entre la platina actual y la otra
  crossfade(to, sec) {
    if (!this.ctx) { this.active = to; return; }
    const t = this.ctx.currentTime + 0.02, n = 33;
    const up = new Float32Array(n), down = new Float32Array(n);
    for (let i = 0; i < n; i++) { const x = i / (n - 1) * Math.PI / 2; up[i] = Math.sin(x); down[i] = Math.cos(x); }
    const a = this.decks[this.active].fade.gain, b = this.decks[to].fade.gain;
    a.cancelScheduledValues(0); b.cancelScheduledValues(0);
    a.setValueCurveAtTime(down, t, sec); b.setValueCurveAtTime(up, t, sec);
    this.active = to;
  }

  /* ---------- Volumen parejo ----------
     Mide la sonoridad mientras suena y ajusta despacio la ganancia. Lo medido se guarda por canción:
     la próxima vez arranca con el nivel correcto desde el primer segundo. */
  setLevel(i, lufs) {
    const d = this.decks && this.decks[i]; if (!d) return;
    d.sum = 0; d.n = 0; d.known = Number.isFinite(lufs) ? lufs : null;
    d.gainDb = this.s.level && !this.s.pure && d.known !== null ? this._levelGain(d.known) : 0;
    const t = this.ctx.currentTime;
    d.level.gain.cancelScheduledValues(t); d.level.gain.setValueAtTime(dbToGain(d.gainDb), t);
  }
  _levelGain(lufs) { return Math.max(-9, Math.min(6, LEVEL_TARGET - lufs)); }
  // Se llama unas 3 veces por segundo mientras hay música. Devuelve la sonoridad medida si ya es confiable.
  measure() {
    if (!this.ctx) return null;
    const d = this.decks[this.active];
    if (!this.s.level || this.s.pure) { if (d.gainDb) { d.gainDb = 0; this._set(d.level.gain, 1, 0.4); } return null; }
    const buf = this._lvBuf;
    d.meter.getFloatTimeDomainData(buf);
    let sq = 0;
    for (let i = 0; i < buf.length; i++) sq += buf[i] * buf[i];
    const ms = sq / buf.length;
    if (ms > 1e-6) { d.sum += ms; d.n++; }          // ignora silencios
    if (d.n < 6) return null;
    const lufs = 2.3 + 10 * Math.log10(d.sum / d.n);
    if (d.known === null || d.known === undefined) {
      const g = this._levelGain(lufs);
      if (Math.abs(g - d.gainDb) > 0.3) { d.gainDb = g; this._set(d.level.gain, dbToGain(g), d.n < 14 ? 0.8 : 2.5); }
    }
    return d.n > 90 ? Math.round(lufs * 10) / 10 : null;
  }

  key() {
    const s = this.s;
    return [s.pure, s.eqOn, !!this.maestro, s.width !== 1, s.reverbMix > 0].join(',');
  }

  fadeTo(target, ms) {
    if (!this.ctx) return;
    const g = this.fader.gain, t = this.ctx.currentTime;
    g.cancelScheduledValues(t);
    g.setValueAtTime(g.value, t);
    g.linearRampToValueAtTime(target, t + ms / 1000);
  }

  // Reconstruye la cadena con un fundido corto si hay música sonando (sin clics). Espera 60 ms porque el teléfono
  // procesa el sonido por bloques y el fundido puede empezar tarde
  reroute() {
    if (!this.ctx) return;
    const k = this.key();
    if (k === this._routeKey) return;
    if (this.el.paused) { this.route(); return; }
    this.fadeTo(0, 15);
    clearTimeout(this._rt);
    this._rt = setTimeout(() => { this.route(); this._rt = setTimeout(() => this.fadeTo(1, 30), 25); }, 60);
  }

  // Reconstruye la cadena según los interruptores
  route() {
    if (!this.ctx) return;
    this._disconnectAll();
    const s = this.s;
    this._routeKey = this.key();
    if (s.pure) {
      // Modo puro: sin procesamiento salvo volumen y balance
      this.bus.connect(this.pan);
      this.pan.connect(this.analyser);
      this.analyser.connect(this.master);
      return;
    }
    this.bus.connect(this.preamp);
    if (s.eqOn) { this.preamp.connect(this.eq[0]); this.eq[this.eq.length - 1].connect(this.bassF); }
    else this.preamp.connect(this.bassF);
    // Solo se conectan las etapas en uso: la reverb apagada no consume CPU
    let node = this.loudHi;
    if (s.width !== 1) { node.connect(this.split); node = this.merge; }
    if (s.reverbMix > 0) { this._ensureIR(); node.connect(this.revIn); node = this.revOut; }
    node.connect(this.pan);
    this.pan.connect(this.clipMeter);
    if (this.maestro) { this.pan.connect(this.maestro); this.maestro.connect(this.analyser); }
    else { this.pan.connect(this.limiter); this.limiter.connect(this.limOut); this.limOut.connect(this.analyser); }
    this.analyser.connect(this.master);
  }

  _set(param, v, t = 0.03) {
    if (!this.ctx) return;
    param.setTargetAtTime(v, this.ctx.currentTime, t);
  }

  headroomDb() {
    const s = this.s;
    if (!s.autoHeadroom || s.pure) return 0;
    const eqMax = s.eqOn ? Math.max(0, ...s.eq) : 0;
    const boost = Math.max(eqMax, 0) + Math.max(0, s.bass) * 0.8 + Math.max(0, s.treble) * 0.5 + (s.loudness ? 3 : 0);
    return -Math.min(12, boost * 0.6);
  }

  applyAll() {
    if (!this.ctx) return;
    const s = this.s;
    this.eq.forEach((b, i) => this._set(b.gain, s.eq[i]));
    this.applyGains();
    this.applyWidth();
    this.applyReverb();
    this.applyBalance();
    this.route();
  }

  _ensureIR() {
    const size = Math.min(4, this.s.reverbSize);
    if (this._irSize !== size) { this.conv.buffer = this._makeIR(size); this._irSize = size; }
  }

  applyGains() {
    if (!this.ctx) return;
    const s = this.s;
    this._set(this.preamp.gain, dbToGain(s.preamp + this.headroomDb()));
    this._set(this.bassF.gain, s.bass);
    this._set(this.trebF.gain, s.treble);
    // Loudness: compensa la curva de Fletcher-Munson, más intenso a volumen bajo
    const k = s.loudness ? Math.max(0.25, 1 - s.volume * 0.75) : 0;
    this._set(this.loudLo.gain, 9 * k);
    this._set(this.loudHi.gain, 4 * k);
    // Volumen con curva perceptual
    this._set(this.master.gain, Math.pow(s.volume, 2));
  }

  applyWidth() {
    if (!this.ctx) return;
    const w = this.s.width;
    const a = (1 + w) / 2, b = (1 - w) / 2;
    const norm = 1 / Math.max(1, Math.abs(a) + Math.abs(b));
    this._set(this.gLL.gain, a * norm); this._set(this.gRR.gain, a * norm);
    this._set(this.gRL.gain, b * norm); this._set(this.gLR.gain, b * norm);
  }

  applyReverb() {
    if (!this.ctx) return;
    const s = this.s;
    if (s.reverbMix > 0) this._ensureIR();
    const m = s.reverbMix;
    this._set(this.dry.gain, 1 - m * 0.4);
    this._set(this.wet.gain, m * 0.85);
  }

  applyBalance() {
    if (!this.ctx || !this.pan.pan) return;
    this._set(this.pan.pan, this.s.balance);
  }

  _makeIR(seconds) {
    const c = this.ctx;
    const rate = c.sampleRate;
    const len = Math.max(1, Math.floor(rate * seconds));
    const buf = c.createBuffer(2, len, rate);
    const pre = Math.floor(rate * 0.012);
    for (let ch = 0; ch < 2; ch++) {
      const d = buf.getChannelData(ch);
      for (let i = pre; i < len; i++) {
        const t = (i - pre) / (len - pre);
        d[i] = (Math.random() * 2 - 1) * Math.pow(1 - t, 3.2) * (ch ? 0.97 : 1);
      }
    }
    return buf;
  }

  update(patch) {
    Object.assign(this.s, patch);
    if (!this.ctx) return;
    const keys = Object.keys(patch);
    if (keys.some(k => k === 'eq')) this.eq.forEach((b, i) => this._set(b.gain, this.s.eq[i]));
    if (keys.some(k => ['eq', 'preamp', 'bass', 'treble', 'loudness', 'volume', 'autoHeadroom', 'eqOn', 'pure'].includes(k))) this.applyGains();
    if (keys.includes('width')) this.applyWidth();
    if (keys.includes('reverbMix') || keys.includes('reverbSize')) this.applyReverb();
    if (keys.includes('balance')) this.applyBalance();
    if (keys.some(k => ['eqOn', 'pure', 'width', 'reverbMix'].includes(k))) this.reroute();
    if (keys.includes('level') || keys.includes('pure')) {
      const d = this.decks[this.active];
      const g = this.s.level && !this.s.pure && Number.isFinite(d.known) ? this._levelGain(d.known) : 0;
      d.gainDb = g; this._set(d.level.gain, dbToGain(g), 0.3);
    }
  }

  setBand(i, db) { this.s.eq[i] = db; this.s.preset = ''; if (this.ctx) { this._set(this.eq[i].gain, db); this.applyGains(); } }

  // Indicadores: saturación antes del limitador y reducción de ganancia
  meters() {
    if (!this.ctx) return { clip: false, gr: 0 };
    this.clipMeter.getFloatTimeDomainData(this._clipBuf);
    let peak = 0;
    for (let i = 0; i < this._clipBuf.length; i++) { const v = Math.abs(this._clipBuf[i]); if (v > peak) peak = v; }
    if (this.s.pure) return { clip: peak >= 0.999, peak, gr: 0 };
    // Con la salida nueva los picos no se recortan: el aviso queda para cuando el limitador trabaja demasiado
    if (this.maestro) return { clip: this.mGr < -8, peak, gr: this.mGr };
    const gr = this.limiter.reduction;
    return { clip: peak >= 0.995, peak, gr: typeof gr === 'number' ? gr : 0 };
  }

  get sampleRate() { return this.ctx ? this.ctx.sampleRate : 0; }
}
