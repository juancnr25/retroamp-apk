// JcMUsiC · Video de YouTube sin anuncios, subtítulos, doblaje en español latino y videos descargados.
// El video y el audio llegan por separado (así YouTube entrega 720p y 1080p) y se reproducen sincronizados.
import { proxied, fetchCaptions, fetchDataUrl, YTDLP_CLIENTS } from './ytnative.js';

const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const LANGS = {
  en: 'inglés', es: 'español', pt: 'portugués', fr: 'francés', de: 'alemán', it: 'italiano', ja: 'japonés', ko: 'coreano',
  zh: 'chino', ru: 'ruso', ar: 'árabe', hi: 'hindi', tr: 'turco', nl: 'neerlandés', pl: 'polaco', id: 'indonesio',
  uk: 'ucraniano', sv: 'sueco', vi: 'vietnamita', th: 'tailandés', he: 'hebreo', fil: 'filipino', el: 'griego',
};
export const langName = code => LANGS[(code || '').split(/[-_.]/)[0].toLowerCase()] || code || 'otro idioma';
export const isSpanish = code => /^es([-_.]|$)/i.test(code || '');
const textOf = o => !o ? '' : typeof o === 'string' ? o : o.simpleText || (o.runs || []).map(r => r.text).join('') || '';

/* ================= Formatos ================= */
// Elige las calidades de video (H.264 primero), las pistas de audio (original y doblajes de YouTube)
// y los formatos que sirven para descargar (MP4 H.264 + AAC, que Android une sin recomprimir).
export function pickFormats(data, maxH = 1080) {
  const sd = data.streamingData || {};
  const ad = (sd.adaptiveFormats || []).filter(f => f.url && f.mimeType);
  const probe = document.createElement('video');
  const can = m => { try { return !!probe.canPlayType(m); } catch { return false; } };

  const byH = new Map();
  for (const f of ad) {
    if (!f.mimeType.startsWith('video/') || !f.height) continue;
    if (!can(f.mimeType)) continue;
    const h = Math.min(f.height, f.width || f.height);   // videos verticales: la calidad la marca el lado corto
    const score = (/avc1/.test(f.mimeType) ? 1000 : /vp0?9/.test(f.mimeType) ? 500 : 0) + (f.fps || 30);
    const cur = byH.get(h);
    if (!cur || score > cur.score) byH.set(h, { h, f, score, fps: f.fps || 30 });
  }
  const videos = [...byH.values()].sort((a, b) => b.h - a.h).map(v => ({ ...v, label: v.h + 'p' + (v.fps > 30 ? v.fps : '') }));

  const tracks = new Map();
  for (const f of ad) {
    if (!f.mimeType.startsWith('audio/')) continue;
    const at = f.audioTrack;
    const key = at ? at.id : 'orig';
    const lang = at ? (at.id || '').split('.')[0] : '';
    if (!tracks.has(key)) tracks.set(key, { id: key, lang, name: at ? at.displayName : 'Original', isDefault: !at || at.audioIsDefault !== false, formats: [] });
    tracks.get(key).formats.push(f);
  }
  for (const t of tracks.values()) {
    t.play = t.formats.filter(f => can(f.mimeType)).sort((a, b) => (/opus/.test(b.mimeType) - /opus/.test(a.mimeType)) || ((b.bitrate || 0) - (a.bitrate || 0)))[0] || null;
    t.aac = t.formats.filter(f => /mp4a/.test(f.mimeType)).sort((a, b) => (b.bitrate || 0) - (a.bitrate || 0))[0] || null;
  }
  const audioTracks = [...tracks.values()].filter(t => t.play || t.aac);
  const original = audioTracks.find(t => t.isDefault) || audioTracks[0] || null;
  const spanish = audioTracks.find(t => !t.isDefault && isSpanish(t.lang)) || null;

  const dlVideo = ad.filter(f => f.mimeType.startsWith('video/mp4') && /avc1/.test(f.mimeType) && f.height && Math.min(f.height, f.width || f.height) <= maxH)
    .sort((a, b) => (Math.min(b.height, b.width || b.height) - Math.min(a.height, a.width || a.height)) || ((b.fps || 30) - (a.fps || 30)) || ((b.bitrate || 0) - (a.bitrate || 0)))[0] || null;
  const muxed = (sd.formats || []).filter(f => f.url && f.mimeType && can(f.mimeType)).sort((a, b) => (b.height || 0) - (a.height || 0))[0] || null;
  return { videos, audioTracks, original, spanish, dlVideo, dlAudio: original?.aac || null, muxed };
}

/* ================= Subtítulos ================= */
export function captionInfo(data) {
  const r = data.captions?.playerCaptionsTracklistRenderer || {};
  const tracks = (r.captionTracks || []).map(t => ({
    base: t.baseUrl, lang: t.languageCode || '', name: textOf(t.name) || langName(t.languageCode),
    asr: t.kind === 'asr', translatable: t.isTranslatable !== false,
  })).filter(t => t.base);
  const tl = (r.translationLanguages || []).map(x => x.languageCode);
  const esCode = tl.includes('es-419') ? 'es-419' : 'es';
  const asr = tracks.find(t => t.asr);
  return { tracks, esCode, spoken: asr ? asr.lang : (tracks.length === 1 ? tracks[0].lang : '') };
}

// Carga los subtítulos en el idioma original y en español (traducción de YouTube si hace falta)
export async function loadSubs(data, ua, spokenHint = '') {
  const info = captionInfo(data);
  const spoken = info.spoken || spokenHint || '';
  const out = { spoken, orig: null, origLang: '', es: null, esSource: '' };
  if (!info.tracks.length) return out;
  const manual = info.tracks.filter(t => !t.asr);
  const origTrack = manual.find(t => spoken && t.lang.split('-')[0] === spoken.split('-')[0]) || info.tracks.find(t => t.asr) || manual[0];
  const esManual = manual.find(t => isSpanish(t.lang));
  const jobs = [];
  if (origTrack) jobs.push(fetchCaptions(origTrack.base, ua).then(c => { out.orig = c; out.origLang = origTrack.lang; }).catch(e => { out.origError = e.message; }));
  if (esManual) {
    jobs.push(fetchCaptions(esManual.base, ua).then(c => { out.es = c; out.esSource = 'manual'; }).catch(e => { out.esError = e.message; }));
  } else if (origTrack && isSpanish(origTrack.lang)) {
    out.esSource = 'orig';
  } else {
    const src = origTrack && origTrack.translatable ? origTrack : info.tracks.find(t => t.translatable);
    if (src) jobs.push(fetchCaptions(src.base, ua, info.esCode).then(c => { out.es = c; out.esSource = 'traducido'; }).catch(e => { out.esError = e.message; }));
  }
  await Promise.all(jobs);
  if (out.esSource === 'orig') out.es = out.orig;
  return out;
}

/* ================= Doblaje con la voz del teléfono ================= */
const CPS = 14.5;   // caracteres por segundo de la voz de Google en español a velocidad 1
function cleanForVoice(t) {
  return t.replace(/\[[^\]]*\]|\([^)]*(música|music|aplausos|applause|risas|laughter)[^)]*\)/gi, ' ').replace(/[♪♫#*_]+|>>|-{2,}/g, ' ').replace(/\s+/g, ' ').trim();
}
// Une los fragmentos de subtítulos en frases completas para que la voz suene natural
export function toSentences(cues) {
  const out = [];
  let cur = null;
  for (const c of cues) {
    const text = cleanForVoice(c.text);
    if (!text) continue;
    if (cur && (c.s - cur.e > 1.2 || cur.e - cur.s > 7 || /[.?!…]["»”]?$/.test(cur.text) || cur.text.length > 180)) { out.push(cur); cur = null; }
    if (!cur) cur = { s: c.s, e: c.e, text };
    else {
      if (!cur.text.endsWith(text)) cur.text += ' ' + text;
      cur.e = Math.max(cur.e, c.e);
    }
  }
  if (cur) out.push(cur);
  return out;
}

class Dubber {
  constructor(native) {
    this.n = native;
    this.sent = [];
    this.idx = 0;
    this.speakEnd = 0;
    this.seq = 0;
    this.pending = 0;
    this.onSpeaking = () => {};
  }
  setCues(cues) { this.sent = toSentences(cues || []); this.idx = 0; this.speakEnd = 0; }
  reset(t) {
    this.stop();
    this.idx = 0;
    while (this.idx < this.sent.length && this.sent[this.idx].e < t - 0.3) this.idx++;
    this.speakEnd = 0;
  }
  stop() { this.pending = 0; this.onSpeaking(false); try { this.n.ttsStop(); } catch {} }
  ttsEvent(ev) {
    if (!String(ev.id || '').startsWith('dub')) return;
    if (ev.ev === 'start') this.onSpeaking(true);
    else { this.pending = Math.max(0, this.pending - 1); if (!this.pending) this.onSpeaking(false); }
  }
  tick(t, opts) {
    const n = this.sent.length;
    while (this.idx < n && this.sent[this.idx].e < t - 0.4) this.idx++;
    const s = this.sent[this.idx];
    if (!s || s.s > t + 0.15) return;
    const next = this.sent[this.idx + 1];
    const room = Math.max(0.8, (next ? Math.min(next.s, s.e + 1.5) : s.e + 1.5) - Math.max(t, s.s));
    const need = s.text.length / CPS;
    const rate = clamp(need / room, 1, 1.75) * (opts.rate || 1);
    const behind = this.speakEnd - t;
    const flush = behind > 0.9;
    const id = 'dub' + (++this.seq);
    if (flush) this.pending = 0;
    this.pending++;
    this.n.ttsSpeak({ text: s.text, rate, pitch: opts.pitch || 1, flush, id }).catch(() => { this.pending = Math.max(0, this.pending - 1); });
    this.speakEnd = (flush ? t : Math.max(t, this.speakEnd)) + need / rate;
    this.idx++;
  }
}

/* ================= Reproductor ================= */
const PLAYER_HTML = `
<div class="vp" id="vp" hidden>
  <div class="vp-bar"><button id="vpBack" type="button"><i data-icon="back"></i>Volver</button></div>
  <div class="vp-stage" id="vpStage">
    <video id="vpVideo" playsinline preload="auto" disablepictureinpicture></video>
    <audio id="vpAudio" preload="auto"></audio>
    <img class="vp-poster" id="vpPoster" alt="" referrerpolicy="no-referrer">
    <div class="vp-embed" id="vpEmbed" hidden></div>
    <div class="vp-subs" id="vpSubs" aria-live="off"></div>
    <div class="vp-spin" id="vpSpin" hidden></div>
    <div class="vp-flash" id="vpFlash"></div>
    <div class="vp-ui" id="vpUi">
      <div class="vp-top">
        <button class="vp-ib" id="vpClose" data-icon="back" aria-label="Cerrar video"></button>
        <div class="vp-ttl" id="vpTtl"></div>
        <button class="vp-ib" id="vpCcTop" data-icon="cc" aria-label="Subtítulos"></button>
      </div>
      <div class="vp-mid">
        <button class="vp-ib big2" id="vpRew" data-icon="rew10" aria-label="Atrasar 10 segundos"></button>
        <button class="vp-ib big" id="vpPlay" data-icon="play" aria-label="Reproducir"></button>
        <button class="vp-ib big2" id="vpFwd" data-icon="fwd10" aria-label="Adelantar 10 segundos"></button>
      </div>
      <div class="vp-bot">
        <span class="vp-t" id="vpCur">0:00</span>
        <input type="range" class="vp-seek" id="vpSeek" min="0" max="1000" value="0" step="1" aria-label="Posición">
        <span class="vp-t" id="vpDur">0:00</span>
        <button class="vp-ib" id="vpFs" data-icon="fullscreen" aria-label="Pantalla completa"></button>
      </div>
    </div>
  </div>
  <div class="vp-info" id="vpInfo">
    <h3 id="vpTitle"></h3>
    <p class="vp-meta" id="vpMeta"></p>
    <div class="vp-chips">
      <button class="chip" id="vpQ"><span class="ic" data-icon="hd"></span><span class="chip-txt"><b>Calidad</b><small id="vpQv">…</small></span></button>
      <button class="chip" id="vpCc"><span class="ic" data-icon="cc"></span><span class="chip-txt"><b>Subtítulos</b><small id="vpCcv">…</small></span></button>
      <button class="chip" id="vpDub"><span class="ic" data-icon="voice"></span><span class="chip-txt"><b>Doblaje</b><small id="vpDubv">…</small></span></button>
      <button class="chip" id="vpOrig"><span class="ic" data-icon="volume"></span><span class="chip-txt"><b>Voz original</b><small id="vpOrigv">…</small></span></button>
      <a class="chip" id="vpYtb" target="_blank" rel="noopener" hidden><span class="ic" data-icon="play"></span><span class="chip-txt"><b>Abrir en YouTube</b><small>En su app o su página</small></span></a>
      <button class="chip" id="vpDl"><span class="ic" data-icon="download"></span><span class="chip-txt"><b>Descargar</b><small id="vpDlv">MP4</small></span></button>
    </div>
    <p class="hint" id="vpNote"></p>
  </div>
</div>`;

export class VideoPlayer {
  constructor(deps) {
    this.d = deps;   // { native, ytn, settings(), save(), toast, menu, fmt, esc, icon, hydrate, pauseMusic, lib }
    document.body.insertAdjacentHTML('beforeend', PLAYER_HTML);
    const $ = id => document.getElementById(id);
    this.el = { root: $('vp'), stage: $('vpStage'), v: $('vpVideo'), a: $('vpAudio'), poster: $('vpPoster'), embed: $('vpEmbed'), subs: $('vpSubs'),
      spin: $('vpSpin'), flash: $('vpFlash'), ui: $('vpUi'), ttl: $('vpTtl'), play: $('vpPlay'), seek: $('vpSeek'), cur: $('vpCur'), dur: $('vpDur'),
      title: $('vpTitle'), meta: $('vpMeta'), q: $('vpQv'), cc: $('vpCcv'), dub: $('vpDubv'), orig: $('vpOrigv'), dl: $('vpDlv'), note: $('vpNote'),
      fs: $('vpFs'), info: $('vpInfo') };
    deps.hydrate(this.el.root);
    this.dubber = deps.native ? new Dubber(deps.native) : null;
    if (this.dubber) this.dubber.onSpeaking = on => { this.speaking = on; this.applyVolume(); };
    this.open = false;
    this.want = false;
    this.speaking = false;
    this.wire();
  }

  get s() { return this.d.settings(); }

  /* ---------- Servidor interno (127.0.0.1) y respaldo por intercepción ---------- */
  async srv() {
    if (this._srv) return this._srv;
    if (!this.d.native?.serverInfo) return null;
    try {
      const r = await this.d.native.serverInfo();
      if (r && r.port) this._srv = { base: `http://127.0.0.1:${r.port}`, k: r.key };
    } catch (e) { this.srvError = e.message || String(e); }
    return this._srv || null;
  }
  ytUrl(f, ua, srv) {
    if (!srv) return proxied(f, ua);
    const enc = encodeURIComponent, mime = (f.mimeType || '').split(';')[0];
    return `${srv.base}/yt?k=${srv.k}&u=${enc(f.url)}&ua=${enc(f._ua || ua)}&mime=${enc(mime)}&clen=${f.contentLength || 0}`;
  }
  mediaUrl(uri, srv) {
    return srv ? `${srv.base}/media?k=${srv.k}&uri=${encodeURIComponent(uri)}` : '/_media?uri=' + encodeURIComponent(uri);
  }
  mediaError(m) {
    const codes = { 1: 'cancelado', 2: 'error de red', 3: 'no se pudo decodificar', 4: 'formato no soportado o archivo inaccesible' };
    return m?.error ? (codes[m.error.code] || 'código ' + m.error.code) + (m.error.message ? ' (' + m.error.message + ')' : '') : 'sin respuesta';
  }

  /* ---------- Apertura ---------- */
  reset(item) {
    const e = this.el;
    this.stopTimers();
    this.dubber?.stop();
    e.spin.hidden = true;
    e.v.pause(); e.a.pause();
    e.v.removeAttribute('src'); e.a.removeAttribute('src'); e.v.load(); e.a.load();
    e.embed.hidden = true; this.embTk = (this.embTk || 0) + 1; clearTimeout(this.tipT);
    if (this.yt) { try { this.yt.stopVideo(); } catch {} } else e.embed.innerHTML = '';
    e.root.classList.remove('is-embed');
    e.v.hidden = false;
    this.item = item;
    this.mode = null; this.fmts = null; this.client = null; this.data = null; this.ytAttempt = 0;
    this.subs = { orig: null, es: null, spoken: '', origLang: '' };
    this.subMode = 'off'; this.dubOn = false; this.audioId = null; this.curV = null; this.dual = false;
    this.want = false; this.speaking = false; this.loading = false; this.selfV = false; this.aWaiting = false; this.needDubReset = true;
    clearTimeout(this.aStallT);
    e.title.textContent = item.title || 'Video';
    e.ttl.textContent = item.title || '';
    e.meta.textContent = [item.author, item.duration ? this.d.fmt(item.duration) : ''].filter(Boolean).join(' · ');
    e.poster.src = item.thumb || (item.id ? `https://i.ytimg.com/vi/${item.id}/hqdefault.jpg` : '');
    e.poster.hidden = false;
    e.subs.textContent = '';
    e.seek.value = 0; e.cur.textContent = '0:00'; e.dur.textContent = item.duration ? this.d.fmt(item.duration) : '0:00';
    e.note.textContent = '';
    this.setPlayIcon(false);
    this.renderChips();
  }

  show() {
    if (!this.open) {
      this.open = true;
      this.el.root.hidden = false;
      document.documentElement.classList.add('vp-open');
      this.d.pauseMusic();
      this.d.native?.keepAwake({ on: true }).catch(() => {});
    }
    this.showUi(true);
    this.syncT = setInterval(() => this.sync(), 200);
  }

  async openYouTube(x) {
    this.reset({ id: x.id, title: x.title, author: x.author, duration: x.duration, thumb: x.thumb });
    this.show();
    if (!this.d.ytn) return this.openEmbed(x);
    this.busy(true, 'Buscando el video…');
    let pr;
    try { pr = await this.d.ytn.playerResponse(x.id, { needVideo: true }); }
    catch (e) {
      this.busy(false);
      this.el.note.textContent = 'YouTube no entregó el video. ' + (e.tried || []).join(' · ');
      this.d.toast('No se pudo abrir el video. Prueba otra vez o revisa Ajustes, Probar YouTube directo.', 5000);
      return;
    }
    if (!this.open || this.item.id !== x.id) return;
    this.mode = 'yt';
    this.client = pr.client; this.data = pr.data;
    const vd = pr.data.videoDetails || {};
    if (vd.title && (!x.title || x.title.startsWith('Video '))) { this.item.title = vd.title; this.el.title.textContent = vd.title; this.el.ttl.textContent = vd.title; }
    if (vd.author && (!x.author || x.author === 'Enlace pegado')) this.item.author = vd.author;
    this.item.duration = +vd.lengthSeconds || this.item.duration;
    this.el.meta.textContent = [this.item.author, this.item.duration ? this.d.fmt(this.item.duration) : ''].filter(Boolean).join(' · ');
    this.fmts = pickFormats(pr.data, 1080);
    const max = +this.s.vQuality || 1080;
    this.curV = this.fmts.videos.find(v => v.h <= max) || this.fmts.videos[this.fmts.videos.length - 1] || null;
    // Audio: doblaje oficial de YouTube en español si existe y el doblaje está activado
    this.subs.spoken = captionInfo(pr.data).spoken || this.fmts.original?.lang || '';
    const foreign = this.subs.spoken && !isSpanish(this.subs.spoken);
    const ytEs = this.fmts.spanish && this.s.dubYtTrack !== false;
    this.audioId = (foreign && ytEs && this.s.dubAuto !== false) ? this.fmts.spanish.id : this.fmts.original?.id;
    await this.loadStreams(0, true);
    this.loadSubtitles(foreign);
  }

  async loadStreams(at, autoplay) {
    const e = this.el, f = this.fmts, ua = this.client.ua;
    const track = f.audioTracks.find(t => t.id === this.audioId) || f.original;
    this.busy(true, 'Cargando video…');
    this.loading = true;
    clearTimeout(this.aStallT); this.aWaiting = false;
    const useDual = !!(this.curV && track?.play);
    if (!useDual && !f.muxed) {
      this.loading = false;
      this.busy(false);
      e.note.textContent = 'Este video no tiene una versión que se pueda reproducir aquí.';
      return;
    }
    const srv = await this.srv();
    const routes = srv ? [srv, null] : [null];
    const errors = [];
    let ok = false;
    for (const r of routes) {
      if (useDual) {
        this.dual = true;
        e.v.muted = true;
        e.v.src = this.ytUrl(this.curV.f, ua, r);
        e.a.src = this.ytUrl(track.play, ua, r);
      } else {
        this.dual = false;
        e.v.muted = false;
        e.v.src = this.ytUrl(f.muxed, ua, r);
        e.a.removeAttribute('src');
        e.note.textContent = 'YouTube solo entregó la versión de ' + (f.muxed.qualityLabel || '360p') + ' para este video.';
      }
      this.applyVolume();
      try {
        await Promise.all([this.waitMeta(e.v, 15000), useDual ? this.waitMeta(e.a, 15000) : null]);
        ok = true;
        this.route = r ? 'servidor interno' : 'proxy del WebView';
        break;
      } catch (err) {
        errors.push((r ? 'servidor' : 'proxy') + ': ' + (err.message || err));
      }
    }
    if (ok) {
      try {
        if (at > 0) { e.v.currentTime = at; if (this.dual) e.a.currentTime = at; }
        e.poster.hidden = true;
        if (autoplay) await this.play();
      } catch (err) { errors.push('reproducir: ' + (err.message || err)); }
    }
    if (!ok) {
      const why = await this.whyFailed(useDual ? this.curV.f : f.muxed, ua);
      if (why) errors.push(why);
      // Otro juego de clientes de YouTube con yt-dlp antes de rendirse
      if (await this.retryYtdlp(at, autoplay, errors)) return;
      e.v.removeAttribute('src'); e.a.removeAttribute('src');
      e.note.textContent = 'No se pudo cargar el video. ' + errors.join(' · ');
    }
    this.loading = false;
    this.busy(false);
    this.needDubReset = true;
    if (this.dubOn) this.dubber?.reset(e.v.currentTime);
    this.renderChips();
  }

  // Pide 2 bytes al proxy para leer el motivo real del fallo (p. ej. HTTP 403 de YouTube)
  async whyFailed(fm, ua) {
    if (!fm) return '';
    try {
      const r = await fetch(this.ytUrl(fm, ua, null), { headers: { Range: 'bytes=0-1' } });
      if (r.ok) return '';
      return 'detalle: ' + (await r.text()).slice(0, 180);
    } catch { return ''; }
  }

  async retryYtdlp(at, autoplay, errors) {
    const ytn = this.d.ytn;
    if (this.mode !== 'yt' || !ytn?.ytdlp || !String(this.client?.id || '').startsWith('yt-dlp')) return false;
    while (this.ytAttempt < YTDLP_CLIENTS.length - 1) {
      this.ytAttempt++;
      if (!this.open) return true;
      this.busy(true, 'Probando otro cliente de YouTube…');
      let pr;
      try { pr = await ytn.playerResponse(this.item.id, { needVideo: true, attempt: this.ytAttempt }); }
      catch (err) { errors.push('reintento ' + this.ytAttempt + ': ' + (err.message || err)); continue; }
      if (!String(pr.client.id).startsWith('yt-dlp')) continue;
      const h = this.curV?.h, aid = this.audioId;
      this.client = pr.client; this.data = pr.data;
      this.fmts = pickFormats(pr.data, 1080);
      this.curV = this.fmts.videos.find(v => v.h === h) || this.fmts.videos.find(v => v.h <= (h || 1080)) || this.fmts.videos[this.fmts.videos.length - 1] || null;
      if (!this.fmts.audioTracks.some(t => t.id === aid)) this.audioId = this.fmts.original?.id;
      await this.loadStreams(at, autoplay);
      return true;
    }
    return false;
  }

  waitMeta(media, ms = 25000) {
    return new Promise((res, rej) => {
      if (media.readyState >= 1) return res();
      const done = () => { clearTimeout(to); media.removeEventListener('loadedmetadata', ok); media.removeEventListener('error', bad); };
      const ok = () => { done(); res(); };
      const bad = () => { done(); rej(new Error(this.mediaError(media))); };
      const to = setTimeout(() => { done(); rej(new Error('tardó demasiado')); }, ms);
      media.addEventListener('loadedmetadata', ok); media.addEventListener('error', bad);
    });
  }

  async loadSubtitles(foreign) {
    const pref = this.s.vSubs || 'auto';
    try {
      const subs = await loadSubs(this.data, this.client.ua, this.subs.spoken);
      if (!this.open || this.mode !== 'yt') return;
      this.subs = subs;
    } catch (e) { this.subs.esError = e.message; }
    this.afterSubs(foreign, pref);
  }

  afterSubs(foreign, pref) {
    const s = this.subs;
    if (pref === 'es' && s.es) this.subMode = 'es';
    else if (pref === 'auto' && foreign && s.es) this.subMode = 'es';
    else if (pref === 'orig' && s.orig) this.subMode = 'orig';
    else this.subMode = 'off';
    // Doblaje con voz del teléfono: solo si el video está en otro idioma y no se usa la pista oficial en español
    const usingYtEs = this.fmts?.spanish && this.audioId === this.fmts.spanish.id;
    if (foreign && !usingYtEs && s.es && this.dubber && this.s.dubAuto !== false) this.setDub(true, true);
    if (foreign && !s.es && !usingYtEs) {
      const why = s.esError || s.origError;
      this.el.note.textContent = 'Este video no tiene subtítulos que YouTube pueda traducir, así que no hay doblaje' + (why ? ` (${why}).` : '.');
    }
    this.renderChips();
  }

  async openLocal(item) {
    this.reset(item);
    this.show();
    this.mode = 'local';
    const e = this.el;
    this.dual = false;
    e.v.muted = false;
    e.a.removeAttribute('src');
    this.busy(true, 'Abriendo video…');
    this.loading = true;
    const stored = await this.d.lib.subsFor(item.id);
    if (stored) this.subs = { ...this.subs, ...stored };
    const foreign = this.subs.spoken && !isSpanish(this.subs.spoken);
    const srv = await this.srv();
    const routes = srv ? [srv, null] : [null];
    const errors = [];
    let ok = false;
    for (const r of routes) {
      e.v.src = this.mediaUrl(item.uri, r);
      this.applyVolume();
      try {
        await this.waitMeta(e.v, 12000);
        ok = true;
        this.route = r ? 'servidor interno' : 'proxy del WebView';
        break;
      } catch (err) { errors.push((r ? 'servidor' : 'proxy') + ': ' + (err.message || err)); }
    }
    this.loading = false;
    this.busy(false);
    if (ok) {
      e.poster.hidden = true;
      e.note.textContent = '';
      try { await this.play(); } catch (err) { e.note.textContent = 'Toca reproducir para empezar.'; }
    } else {
      e.v.removeAttribute('src');
      e.note.textContent = 'No se pudo abrir el archivo (' + errors.join(' · ') + '). Si lo borraste de la galería, bórralo también de Videos y descárgalo otra vez.';
    }
    this.afterSubs(foreign, this.s.vSubs || 'auto');
  }

  /* Versión web: reproductor oficial de YouTube.
     iOS solo deja arrancar el sonido con un toque dentro del propio reproductor, así que nada de la app va encima del video.
     El reproductor se conserva entre videos: una vez que lo tocaste, los siguientes pueden empezar solos. */
  async openEmbed(x) {
    const e = this.el, tk = this.embTk;
    this.mode = 'embed'; this.embOn = false;
    e.root.classList.add('is-embed');
    e.v.hidden = true;
    document.getElementById('vpYtb').href = 'https://www.youtube.com/watch?v=' + encodeURIComponent(x.id);
    this.renderChips();
    this.busy(true, 'Cargando YouTube…');
    try {
      let to; await Promise.race([this.d.ytApi(), new Promise((_, no) => { to = setTimeout(() => no(new Error('tardó demasiado')), 8000); })]); clearTimeout(to);
      if (tk !== this.embTk) return;
      e.embed.hidden = false;
      if (this.yt) this.yt.loadVideoById(x.id);
      else await this.makeYt(x.id);
      if (tk !== this.embTk) return;
    } catch (err) {
      if (tk !== this.embTk) return;
      // Sin la librería de YouTube queda el video incrustado simple: se maneja desde sus propios botones
      this.yt = null;
      e.embed.hidden = false;
      e.embed.innerHTML = `<iframe src="https://www.youtube-nocookie.com/embed/${encodeURIComponent(x.id)}?playsinline=1&cc_lang_pref=es&hl=es&rel=0" allow="autoplay; encrypted-media; picture-in-picture; fullscreen" allowfullscreen referrerpolicy="strict-origin-when-cross-origin" title="Video de YouTube"></iframe>`;
    }
    e.poster.hidden = true;
    this.busy(false);
    this.embNote();
    this.tipT = setTimeout(() => { if (tk === this.embTk && !this.embOn) this.embNote('Toca el video para empezar.'); }, 1500);
  }
  embNote(first = '') {
    this.el.note.textContent = (first ? first + ' ' : '') + 'YouTube usa aquí su reproductor oficial y puede mostrar anuncios. La calidad y los subtítulos se cambian en el engranaje del video.';
  }
  makeYt(id) {
    const e = this.el;
    e.embed.innerHTML = '<div></div>';
    return new Promise((res, rej) => {
      const to = setTimeout(() => rej(new Error('YouTube no respondió')), 12000);
      const yt = new window.YT.Player(e.embed.firstElementChild, {
        host: 'https://www.youtube-nocookie.com', width: '100%', height: '100%', videoId: id,
        playerVars: { autoplay: 1, playsinline: 1, cc_load_policy: 1, cc_lang_pref: 'es', hl: 'es', rel: 0, origin: location.origin },
        events: {
          onReady: () => { clearTimeout(to); this.yt = yt; res(); },
          onStateChange: ev => { if (ev.data === 1 && this.mode === 'embed') { this.embOn = true; clearTimeout(this.tipT); this.embNote(); } },
          onError: ev => {
            if (this.mode !== 'embed') return;
            const why = { 2: 'El enlace no es válido', 5: 'Falló el reproductor de YouTube', 100: 'El video ya no existe o es privado', 101: 'YouTube no deja verlo aquí: lo bloqueó el autor o te pide iniciar sesión', 150: 'YouTube no deja verlo aquí: lo bloqueó el autor o te pide iniciar sesión' }[ev.data] || 'YouTube dio el error ' + ev.data;
            clearTimeout(this.tipT); this.embOn = true;
            e.note.textContent = why + '. Toca Abrir en YouTube para verlo allí.';
          },
        },
      });
    });
  }

  close() {
    if (!this.open) return;
    if (this.fsOn) this.setFs(false);
    this.reset({ title: '' });
    this.open = false;
    this.el.root.hidden = true;
    document.documentElement.classList.remove('vp-open');
    this.d.native?.keepAwake({ on: false }).catch(() => {});
  }

  /* ---------- Reproducción sincronizada ---------- */
  async play() {
    if (this.mode === 'embed') { try { this.yt?.playVideo(); } catch {} return; }
    const { v, a } = this.el;
    this.want = true;
    try { await v.play(); } catch (err) { this.want = false; this.setPlayIcon(false); throw err; }
    if (this.dual) { a.currentTime = v.currentTime; a.play().catch(() => {}); }
    this.setPlayIcon(true);
    this.scheduleHide();
  }
  pause() {
    if (this.mode === 'embed') { try { this.yt?.pauseVideo(); } catch {} return; }
    this.want = false;
    clearTimeout(this.aStallT); this.aWaiting = false;
    this.el.v.pause(); this.el.a.pause();
    this.dubber?.stop();
    this.needDubReset = true;
    this.setPlayIcon(false);
    this.showUi(true);
  }
  toggle() { if (this.mode === 'embed') return; if (this.want) this.pause(); else this.play().catch(() => {}); }
  seekTo(t) {
    const { v, a } = this.el;
    if (!isFinite(v.duration)) return;
    t = clamp(t, 0, v.duration - 0.25);
    v.currentTime = t;
    if (this.dual) a.currentTime = t;
    this.dubber?.reset(t);
    this.renderSubs(t);
  }

  sync() {
    const { v, a } = this.el;
    if (!this.open || this.mode === 'embed') return;
    const t = v.currentTime;
    if (!this.dragging && isFinite(v.duration) && v.duration > 0) {
      this.el.seek.value = Math.round(t / v.duration * 1000);
      this.el.cur.textContent = this.d.fmt(t);
      this.el.dur.textContent = this.d.fmt(v.duration);
    }
    this.renderSubs(t);
    const playing = this.want && !v.paused && v.readyState >= 3;
    if (this.dual && this.want && !v.paused) {
      const d = a.currentTime - t;
      if (Math.abs(d) > 0.35) a.currentTime = t;
      else if (Math.abs(d) > 0.05) a.playbackRate = clamp(1 - d * 0.8, 0.92, 1.08);
      else a.playbackRate = 1;
      if (a.paused && !this.aWaiting && v.readyState >= 3) a.play().catch(() => {});
    }
    if (this.dubOn && this.dubber && playing) this.dubber.tick(t, { rate: +this.s.dubRate || 1 });
  }

  applyVolume() {
    const { v, a } = this.el;
    const out = this.dual ? a : v;
    const duck = clamp((+this.s.dubOrig || 15) / 100, 0, 1);
    out.volume = this.dubOn ? (this.speaking ? duck : Math.min(1, duck * 2.5)) : 1;
    if (this.dual) v.muted = true;
  }

  /* ---------- Subtítulos ---------- */
  renderSubs(t) {
    const cues = this.subMode === 'es' ? this.subs.es : this.subMode === 'orig' ? this.subs.orig : null;
    let txt = '';
    if (cues && cues.length) {
      let lo = 0, hi = cues.length - 1, i = -1;
      while (lo <= hi) { const m = (lo + hi) >> 1; if (cues[m].s <= t) { i = m; lo = m + 1; } else hi = m - 1; }
      const act = [];
      for (let k = i; k >= 0 && k > i - 6; k--) if (cues[k].e > t && cues[k].s <= t) act.unshift(cues[k].text);
      txt = act.slice(-2).join('\n');
    }
    if (txt !== this.lastSub) { this.lastSub = txt; this.el.subs.textContent = txt; this.el.subs.classList.toggle('on', !!txt); }
  }

  /* ---------- Doblaje ---------- */
  setDub(on, quiet) {
    if (on && !this.dubber) { this.d.toast('El doblaje funciona en la APK.'); return; }
    if (on && !(this.subs.es && this.subs.es.length)) {
      if (!quiet) this.d.toast('Este video no tiene subtítulos en español para doblar.', 3500);
      return;
    }
    this.dubOn = on;
    if (on) {
      this.d.ensureVoice().then(ok => {
        if (!ok) { this.dubOn = false; this.renderChips(); this.applyVolume(); return; }
        this.dubber.setCues(this.subs.es);
        this.dubber.reset(this.el.v.currentTime);
      });
    } else this.dubber?.stop();
    this.applyVolume();
    this.renderChips();
  }

  /* ---------- Chips y menús ---------- */
  renderChips() {
    const e = this.el, s = this.subs;
    const embed = this.mode === 'embed';
    e.q.textContent = embed ? 'Automática' : this.curV ? this.curV.label : (this.fmts?.muxed ? (this.fmts.muxed.qualityLabel || '360p') : this.mode === 'local' ? (this.item.quality || 'Guardado') : '…');
    const subLbl = { es: 'Español', orig: langName(s.origLang || s.spoken) + ' (original)', off: 'Desactivados' }[this.subMode];
    e.cc.textContent = embed ? 'De YouTube' : subLbl;
    const usingYtEs = this.fmts?.spanish && this.audioId === this.fmts.spanish.id;
    e.dub.textContent = embed ? 'Solo en la APK' : usingYtEs ? 'Oficial de YouTube' : this.dubOn ? 'Voz en español' : (s.spoken && !isSpanish(s.spoken) ? 'Desactivado · ' + langName(s.spoken) : 'Desactivado');
    e.orig.textContent = this.dubOn ? (+this.s.dubOrig || 15) + ' %' : '100 %';
    e.dl.textContent = this.mode === 'local' ? 'Guardado' : this.d.native ? 'MP4 hasta ' + (+this.s.vQuality || 1080) + 'p' : this.d.ashell ? 'Con a-Shell' : 'Solo en la APK';
    // En la web, calidad, subtítulos y doblaje no dependen de la app: se quitan los botones que no hacen nada
    for (const id of ['vpQ', 'vpCc', 'vpDub']) document.getElementById(id).hidden = embed;
    document.getElementById('vpYtb').hidden = !embed;
    document.getElementById('vpOrig').hidden = !this.dubOn;
    document.getElementById('vpCcTop').classList.toggle('on', this.subMode !== 'off');
  }

  qualityMenu() {
    if (this.mode !== 'yt' || !this.fmts?.videos.length) { this.d.toast(this.mode === 'local' ? 'Video guardado en ' + (this.item.quality || 'su calidad original') : 'Sin otras calidades', 2500); return; }
    this.d.menu('Calidad del video', this.fmts.videos.map(v => ({
      icon: 'hd', label: v.label + (/avc1/.test(v.f.mimeType) ? '' : ' · VP9'), sel: v === this.curV,
      action: () => { if (v === this.curV) return; const t = this.el.v.currentTime; const was = this.want; this.curV = v; this.loadStreams(t, was); },
    })));
  }

  ccMenu() {
    if (this.mode === 'embed') return;
    const s = this.subs;
    const items = [];
    if (s.es) items.push({ icon: 'cc', label: 'Español' + (s.esSource === 'traducido' ? ' (traducción de YouTube)' : ''), sel: this.subMode === 'es', action: () => { this.subMode = 'es'; this.renderChips(); } });
    if (s.orig && !(s.esSource === 'orig')) items.push({ icon: 'cc', label: langName(s.origLang) + ' (original)', sel: this.subMode === 'orig', action: () => { this.subMode = 'orig'; this.renderChips(); } });
    items.push({ icon: 'close', label: 'Sin subtítulos', sel: this.subMode === 'off', action: () => { this.subMode = 'off'; this.renderChips(); } });
    if (!s.es && !s.orig) { this.d.toast(this.mode === 'yt' && !this.data ? 'Cargando…' : 'Este video no tiene subtítulos.', 2500); return; }
    this.d.menu('Subtítulos', items);
  }

  dubMenu() {
    if (this.mode === 'embed') { this.d.toast('El doblaje funciona en la APK.'); return; }
    const items = [];
    const f = this.fmts;
    if (f?.spanish) {
      items.push({ icon: 'voice', label: 'Doblaje oficial de YouTube (' + (f.spanish.name || 'Español') + ')', sel: this.audioId === f.spanish.id,
        action: () => { this.setDub(false); this.audioId = f.spanish.id; this.loadStreams(this.el.v.currentTime, this.want); } });
    }
    items.push({ icon: 'voice', label: 'Voz en español del teléfono', sel: this.dubOn,
      action: () => { if (f?.spanish && this.audioId === f.spanish.id) { this.audioId = f.original.id; this.loadStreams(this.el.v.currentTime, this.want); } this.setDub(true); } });
    items.push({ icon: 'close', label: 'Audio original' + (this.subs.spoken ? ' (' + langName(this.subs.spoken) + ')' : ''), sel: !this.dubOn && (!f?.spanish || this.audioId !== f.spanish.id),
      action: () => { this.setDub(false); if (f?.spanish && this.audioId === f.spanish.id) { this.audioId = f.original.id; this.loadStreams(this.el.v.currentTime, this.want); } } });
    this.d.menu('Doblaje al español', items);
  }

  origMenu() {
    this.d.menu('Volumen de la voz original', [0, 10, 15, 25, 40].map(p => ({
      icon: 'volume', label: p ? p + ' %' : 'Silenciada', sel: (+this.s.dubOrig || 15) === p || (p === 0 && +this.s.dubOrig === 0),
      action: () => { this.s.dubOrig = p; this.d.save(); this.applyVolume(); this.renderChips(); },
    })));
  }

  download() {
    if (this.mode === 'local') { this.d.toast('Este video ya está guardado.'); return; }
    if (this.mode !== 'yt' && this.mode !== 'embed') return;
    this.d.lib.download({ id: this.item.id, title: this.item.title, author: this.item.author, duration: this.item.duration, thumb: this.item.thumb },
      this.mode === 'yt' ? { client: this.client, data: this.data, subs: this.subs } : null);
  }

  /* ---------- Pantalla completa ---------- */
  setFs(on) {
    this.fsOn = on;
    this.el.root.classList.toggle('fs', on);
    this.el.fs.innerHTML = this.d.icon(on ? 'exitfs' : 'fullscreen');
    if (this.d.native) this.d.native.fullscreen({ on }).catch(() => {});
    else if (on) this.el.root.requestFullscreen?.().catch(() => {});
    else if (document.fullscreenElement) document.exitFullscreen().catch(() => {});
  }

  /* ---------- Interfaz ---------- */
  setPlayIcon(on) { this.el.play.innerHTML = this.d.icon(on ? 'pause' : 'play'); this.el.play.setAttribute('aria-label', on ? 'Pausar' : 'Reproducir'); }
  busy(on, msg) {
    this.el.spin.hidden = !on;
    if (on && msg) this.el.note.textContent = msg;
    else if (!on && /^(Buscando|Cargando)/.test(this.el.note.textContent)) this.el.note.textContent = '';
  }
  showUi(on) {
    this.el.root.classList.toggle('ui-on', on);
    clearTimeout(this.hideT);
    if (on) this.scheduleHide();
  }
  scheduleHide() {
    clearTimeout(this.hideT);
    this.hideT = setTimeout(() => { if (this.want && !this.dragging) this.el.root.classList.remove('ui-on'); }, 3200);
  }
  flash(txt) {
    const f = this.el.flash;
    f.textContent = txt; f.classList.remove('go'); void f.offsetWidth; f.classList.add('go');
  }
  stopTimers() { clearInterval(this.syncT); clearTimeout(this.hideT); }

  back() {
    if (!this.open) return false;
    if (this.fsOn) { this.setFs(false); return true; }
    this.close();
    return true;
  }

  wire() {
    const e = this.el;
    e.play.onclick = ev => { ev.stopPropagation(); this.toggle(); };
    e.close = document.getElementById('vpClose');
    e.close.onclick = ev => { ev.stopPropagation(); this.close(); };
    document.getElementById('vpBack').onclick = () => this.close();
    document.getElementById('vpYtb').onclick = () => this.pause();
    document.getElementById('vpRew').onclick = ev => { ev.stopPropagation(); this.seekTo(e.v.currentTime - 10); this.flash('−10 s'); this.scheduleHide(); };
    document.getElementById('vpFwd').onclick = ev => { ev.stopPropagation(); this.seekTo(e.v.currentTime + 10); this.flash('+10 s'); this.scheduleHide(); };
    e.fs.onclick = ev => { ev.stopPropagation(); this.setFs(!this.fsOn); };
    document.getElementById('vpCcTop').onclick = ev => { ev.stopPropagation(); this.ccMenu(); };
    document.getElementById('vpQ').onclick = () => this.qualityMenu();
    document.getElementById('vpCc').onclick = () => this.ccMenu();
    document.getElementById('vpDub').onclick = () => this.dubMenu();
    document.getElementById('vpOrig').onclick = () => this.origMenu();
    document.getElementById('vpDl').onclick = () => this.download();

    // Toque: muestra u oculta los controles. Doble toque a los lados: ±10 s
    let lastTap = 0, tapT;
    e.ui.addEventListener('click', ev => {
      if (ev.target.closest('button, input')) return;
      const now = Date.now();
      const r = e.stage.getBoundingClientRect();
      const x = (ev.clientX - r.left) / r.width;
      if (now - lastTap < 300 && (x < 0.35 || x > 0.65)) {
        clearTimeout(tapT);
        const d = x < 0.5 ? -10 : 10;
        this.seekTo(e.v.currentTime + d);
        this.flash(d < 0 ? '−10 s' : '+10 s');
        lastTap = 0;
        return;
      }
      lastTap = now;
      tapT = setTimeout(() => this.showUi(!e.root.classList.contains('ui-on')), 220);
    });

    e.seek.addEventListener('input', () => {
      this.dragging = true;
      if (isFinite(e.v.duration)) e.cur.textContent = this.d.fmt(e.seek.value / 1000 * e.v.duration);
      this.showUi(true);
    });
    e.seek.addEventListener('change', () => {
      this.dragging = false;
      if (isFinite(e.v.duration)) this.seekTo(e.seek.value / 1000 * e.v.duration);
      this.scheduleHide();
    });

    // Sincronía del audio separado. El video manda: el audio lo sigue y solo frena al video
    // si se queda sin datos más de 0,7 s (evita el ciclo pausa/reanuda en cada microcorte).
    e.v.addEventListener('waiting', () => {
      if (this.dual) e.a.pause();
      this.needDubReset = true;
      this.busy(true);
    });
    e.v.addEventListener('playing', () => {
      this.busy(false);
      if (this.dual && this.want) {
        if (Math.abs(e.a.currentTime - e.v.currentTime) > 0.3) e.a.currentTime = e.v.currentTime;
        e.a.play().catch(() => {});
      }
      if (this.dubOn && this.needDubReset) { this.needDubReset = false; this.dubber?.reset(e.v.currentTime); }
    });
    e.v.addEventListener('seeking', () => { if (this.dual && Math.abs(e.a.currentTime - e.v.currentTime) > 0.3) e.a.currentTime = e.v.currentTime; });
    e.a.addEventListener('waiting', () => {
      clearTimeout(this.aStallT);
      this.aStallT = setTimeout(() => {
        if (this.want && this.dual && e.a.readyState < 3) { this.aWaiting = true; this.selfV = true; e.v.pause(); this.busy(true); }
      }, 700);
    });
    e.a.addEventListener('playing', () => {
      clearTimeout(this.aStallT);
      if (this.aWaiting) { this.aWaiting = false; this.busy(false); if (this.want && e.v.paused) e.v.play().catch(() => {}); }
    });
    e.v.addEventListener('pause', () => {
      if (this.selfV) { this.selfV = false; return; }
      if (!this.want || this.loading || e.v.ended) return;
      // Pausa del sistema (llamada, otra app con audio, auriculares desconectados)
      this.want = false; e.a.pause(); this.dubber?.stop(); this.setPlayIcon(false); this.showUi(true);
    });
    e.v.addEventListener('ended', () => { this.want = false; e.a.pause(); this.dubber?.stop(); this.setPlayIcon(false); this.showUi(true); });
    e.v.addEventListener('error', () => {
      if (!this.open || this.loading || !e.v.getAttribute('src')) return;
      this.busy(false);
      e.note.textContent = 'Se cortó la conexión con YouTube. Toca Calidad y elige otra, o vuelve a abrir el video.';
    });
    e.a.addEventListener('error', () => { if (this.open && !this.loading && e.a.getAttribute('src')) e.note.textContent = 'Falló el audio del video: ' + this.mediaError(e.a) + '. Vuelve a abrirlo.'; });
    document.addEventListener('visibilitychange', () => { if (document.hidden && this.open && this.want) this.pause(); });
  }
}

/* ================= Videos descargados ================= */
export class VideoLibrary {
  constructor(deps) {
    this.d = deps;   // { native, ytn, kvGet, kvSet, settings(), toast, confirm, menu, fmt, esc, icon, onChange }
    this.items = [];
    this.jobs = new Map();   // job -> { job, id, title, phase, got, total, pct, meta }
  }

  async load() {
    this.items = (await this.d.kvGet('videos', [])) || [];
    if (this.d.native) {
      this.d.native.on('dl', ev => this.onEvent(ev));
      // Quita de la lista los videos que borraste desde la galería
      for (const it of [...this.items]) {
        try { const r = await this.d.native.mediaExists({ uri: it.uri }); if (r && r.ok === false) it.missing = true; } catch {}
      }
    }
  }

  async subsFor(id) { return this.d.kvGet('vsubs:' + id, null); }
  save() { return this.d.kvSet('videos', this.items); }
  busy(id) { for (const j of this.jobs.values()) if (j.id === id) return j; return null; }

  async download(x, ready) {
    const D = this.d;
    if (!D.native && D.ashell) { D.ashell(x, 'video'); return; }
    if (!D.native) { D.toast('Las descargas de video funcionan en la APK.', 3500); return; }
    if (this.busy(x.id)) { D.toast('Ese video ya se está descargando. Míralo en la pestaña Videos.', 3000); return; }
    if (this.items.some(i => i.id === x.id && !i.missing)) { D.toast('Ese video ya está en la pestaña Videos.', 3000); return; }
    const job = 'j' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
    const j = { job, id: x.id, title: x.title, phase: 'prep', got: 0, total: 0, pct: 0 };
    this.jobs.set(job, j);
    D.onChange();
    D.toast('Preparando la descarga…', 2500);
    try {
      let client, data, subs;
      if (ready && ready.data) ({ client, data, subs } = ready);
      else ({ client, data } = await D.ytn.playerResponse(x.id, { needVideo: true }));
      const max = +D.settings().vQuality || 1080;
      const f = pickFormats(data, max);
      let vf = f.dlVideo, af = f.dlAudio;
      if (!vf || !af) {
        if (!f.muxed || !/mp4/.test(f.muxed.mimeType)) throw new Error('YouTube no entregó un formato MP4 para este video');
        vf = f.muxed; af = null;
      }
      const vd = data.videoDetails || {};
      const title = (x.title && !x.title.startsWith('Video ')) ? x.title : (vd.title || x.title || 'Video');
      j.title = title;
      // Subtítulos y miniatura se guardan ahora: después el video se mira sin internet
      if (!subs || (!subs.es && !subs.orig)) { try { subs = await loadSubs(data, client.ua); } catch { subs = null; } }
      let thumb = null;
      try { thumb = await fetchDataUrl(`https://i.ytimg.com/vi/${x.id}/mqdefault.jpg`); } catch {}
      j.meta = {
        id: x.id, title, author: (x.author && x.author !== 'Enlace pegado') ? x.author : (vd.author || ''),
        duration: +vd.lengthSeconds || x.duration || 0,
        quality: (vf.qualityLabel || (Math.min(vf.height || 0, vf.width || vf.height || 0) + 'p')).replace(/p\d+$/, m => m),
        thumb, spoken: subs?.spoken || '',
      };
      j.subs = subs ? { spoken: subs.spoken || '', orig: subs.orig || null, origLang: subs.origLang || '', es: subs.es || null, esSource: subs.esSource || '' } : null;
      j.phase = 'download';
      D.onChange();
      await D.native.dlStart({
        job, title, ua: vf._ua || client.ua, aUa: af?._ua || '',
        vUrl: vf.url, vLen: String(vf.contentLength || 0),
        aUrl: af ? af.url : '', aLen: String(af?.contentLength || 0),
      });
      D.toast('Descargando ' + j.meta.quality + '. Puedes seguir usando la app.', 3500);
    } catch (e) {
      this.jobs.delete(job);
      D.onChange();
      D.toast('No se pudo descargar: ' + (e.message || e), 5000);
    }
  }

  async onEvent(ev) {
    const D = this.d;
    const j = this.jobs.get(ev.job);
    if (!j) return;
    if (ev.phase === 'download') { j.phase = 'download'; j.got = +ev.got; j.total = +ev.total; j.pct = j.total ? Math.round(j.got / j.total * 100) : 0; }
    else if (ev.phase === 'mux') { j.phase = 'mux'; j.pct = +ev.got; }
    else if (ev.phase === 'save') { j.phase = 'save'; }
    else if (ev.phase === 'done') {
      this.jobs.delete(ev.job);
      const it = { ...j.meta, uri: ev.uri, size: +ev.size || 0, addedAt: Date.now() };
      this.items = this.items.filter(i => i.id !== it.id);
      this.items.unshift(it);
      await this.save();
      if (j.subs) await D.kvSet('vsubs:' + it.id, j.subs);
      D.toast('Video guardado: ' + it.title + '. También está en Películas/JcMUsiC.', 4000);
    } else if (ev.phase === 'error') {
      this.jobs.delete(ev.job);
      if (ev.message !== 'cancelado') D.toast('Falló la descarga de ' + j.title + ': ' + ev.message, 5000);
    }
    D.onChange(ev.phase === 'download' || ev.phase === 'mux');
  }

  cancel(job) { this.d.native?.dlCancel({ job }).catch(() => {}); const j = this.jobs.get(job); if (j && j.phase === 'prep') { this.jobs.delete(job); this.d.onChange(); } }

  async remove(it) {
    const D = this.d;
    if (!(await D.confirm('Borrar video', `Se borra "${it.title}" del teléfono (también de Películas/JcMUsiC). No se puede deshacer.`, 'Borrar'))) return;
    if (it.uri) { try { await D.native?.mediaDelete({ uri: it.uri }); } catch {} }
    this.items = this.items.filter(i => i !== it);
    await this.save();
    await D.kvSet('vsubs:' + it.id, null);
    D.onChange();
    D.toast('Video borrado', 1800);
  }

  // Lista de la pestaña Videos: descargas en curso arriba y luego lo guardado
  render(ul, status) {
    const D = this.d, esc = D.esc;
    const mb = b => b >= 1073741824 ? (b / 1073741824).toFixed(2) + ' GB' : (b / 1048576).toFixed(0) + ' MB';
    const phaseTxt = j => j.phase === 'prep' ? 'Preparando…' : j.phase === 'mux' ? `Uniendo video y audio · ${j.pct} %` : j.phase === 'save' ? 'Guardando en Películas…' : `Descargando · ${j.pct} %` + (j.total ? ` de ${mb(j.total)}` : '');
    const jobs = [...this.jobs.values()].map(j => `
      <li data-job="${esc(j.job)}" class="dl">
        <img src="https://i.ytimg.com/vi/${esc(j.id)}/mqdefault.jpg" alt="" referrerpolicy="no-referrer" onerror="this.style.visibility='hidden'">
        <div>
          <div class="tt">${esc(j.title)}</div>
          <div class="ar">${esc(phaseTxt(j))}</div>
          <div class="bar"><i style="width:${j.phase === 'download' || j.phase === 'mux' ? j.pct : j.phase === 'save' ? 100 : 3}%"></i></div>
          <div class="acts"><button class="btn ghost" data-act="cancel">${D.icon('close')}Cancelar</button></div>
        </div>
      </li>`).join('');
    const items = this.items.map((it, i) => `
      <li data-v="${i}" class="${it.missing ? 'missing' : ''}">
        <div class="thumb">
          <img src="${esc(it.thumb || `https://i.ytimg.com/vi/${it.id}/mqdefault.jpg`)}" alt="" referrerpolicy="no-referrer" onerror="this.style.visibility='hidden'">
          ${it.duration ? `<span class="dur">${D.fmt(it.duration)}</span>` : ''}
        </div>
        <div>
          <div class="tt">${esc(it.title)}</div>
          <div class="ar">${esc([it.author, it.quality, it.size ? mb(it.size) : ''].filter(Boolean).join(' · '))}${it.missing ? ' · <b>borrado de la galería</b>' : ''}</div>
          <div class="acts">
            <button class="btn accent" data-act="watch"${it.missing ? ' disabled' : ''}>${D.icon('play')}Ver</button>
            <button class="btn" data-act="more" aria-label="Opciones">${D.icon('more')}</button>
          </div>
        </div>
      </li>`).join('');
    ul.innerHTML = jobs + items || `<li class="empty"><b>Sin videos guardados</b>En la pestaña YouTube toca Video y luego Descargar, o usa el menú ⋯ de un resultado. Los videos quedan en el teléfono con sus subtítulos y se miran sin internet.</li>`;
    if (status) {
      const total = this.items.reduce((a, b) => a + (b.size || 0), 0);
      status.textContent = this.items.length ? `${this.items.length} video${this.items.length === 1 ? '' : 's'} · ${mb(total)} en Películas/JcMUsiC` : (this.jobs.size ? '' : D.native ? '' : 'Las descargas de video funcionan en la APK.');
    }
  }
}
