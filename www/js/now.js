// JcMUsiC · Mini reproductor, reproductor a pantalla completa, espectro, letra y cola
import { $, esc, fmt, plural, clamp, settings, saveSettings, emit, on, Native, NATIVE, cssVar, toast, buzz } from './core.js';
import { icon, Slider, openSheet, closeSheet, pushLayer, popLayer, hasLayer, dragToClose, drawSevenSeg } from './ui.js';
import { menu, askText } from './dialogs.js';
import { tracks, info, sub, isFavTrack, toggleFavTrack, createList, isFavStation, toggleStation } from './library.js';
import { cover, hydrate, tintOf, coverUrl } from './art.js';
import { lyricsFor } from './lyrics.js';
import { engine, player, isPlaying, curTime, curDur, seekTo, togglePlay, go, toggleShuffle, cycleRepeat, playAt, removeAt, moveInQueue, clearUpcoming, setSpeed, sleep, setSleep, rawAudio } from './player.js';
import { trackMenu, dragList, dragRow, pickList } from './views.js';

const wide = () => matchMedia('(min-width: 980px)').matches;
export const nowOpen = () => wide() || hasLayer('now');
let seekS, stage = 'cover', locked = false;

/* ================= Color de ambiente y barras del sistema ================= */
const BASE = { dark: '#14161b', light: '#eef0f3', neon: '#030604' };
const hsl = (h, s, l) => { s /= 100; l /= 100; const f = n => { const k = (n + h / 30) % 12, a = s * Math.min(l, 1 - l); return Math.round(255 * (l - a * Math.max(-1, Math.min(k - 3, 9 - k, 1)))).toString(16).padStart(2, '0'); }; return `#${f(0)}${f(8)}${f(4)}`; };
let npColor = BASE.dark;
async function paintTint() {
  const t = player.cur, th = settings.theme;
  let c = BASE[th];
  if (t && th !== 'neon') { const k = await tintOf(t); if (player.cur !== t) return; c = th === 'dark' ? hsl(k.h, k.s * 0.55, 13) : hsl(k.h, k.s * 0.75, 90); }
  npColor = c;
  $('np').style.setProperty('--np', c);
  paintBars();
}
export function paintBars() {
  const c = hasLayer('now') && !wide() ? npColor : BASE[settings.theme];
  document.querySelector('meta[name=theme-color]').setAttribute('content', c);
  if (Native) Native.bars({ color: c, light: settings.theme === 'light' }).catch(() => {});
}

/* ================= Abrir y cerrar ================= */
export function openNow() {
  if (wide() || hasLayer('now') || !player.cur) return;
  const np = $('np');
  np.hidden = false; void np.offsetWidth; np.classList.add('open');
  document.documentElement.classList.add('now-open');
  pushLayer('now', () => {
    np.classList.remove('open'); document.documentElement.classList.remove('now-open');
    setTimeout(() => { if (!np.classList.contains('open') && !wide()) np.hidden = true; }, 300);
    paintBars();
  });
  paintBars(); draw(); startViz();
}
export const closeNow = () => popLayer('now');

/* ================= Pintado ================= */
function marquee(el, txt) {
  if (el.dataset.txt === txt) return;
  el.dataset.txt = txt;
  el.classList.remove('run');
  el.innerHTML = `<span>${esc(txt)}</span>`;
  requestAnimationFrame(() => {
    const s = el.firstChild; if (!s || s.scrollWidth <= el.clientWidth + 2) return;
    el.innerHTML = `<span>${esc(txt)}</span><span aria-hidden="true">${esc(txt)}</span>`;
    el.style.setProperty('--dur', Math.max(8, txt.length * 0.3) + 's');
    el.classList.add('run');
  });
}
let artOf = '';
async function drawStage() {
  const t = player.cur, box = $('npCover');
  if (!t) { box.innerHTML = '<span class="vinyl"><i></i></span>'; artOf = ''; return; }
  if (artOf === t.id) return;
  artOf = t.id;
  const u = await coverUrl(t, true);
  if (artOf !== t.id) return;
  const disc = () => { if (artOf === t.id) { box.innerHTML = `<span class="vinyl">${cover(t)}</span>`; $('mini').dataset.art = ''; } };
  if (!u) { disc(); return; }
  const img = new Image(); img.alt = ''; img.referrerPolicy = 'no-referrer'; img.className = t.kind === 'radio' ? 'logo' : '';
  img.onload = () => { if (artOf === t.id) { box.textContent = ''; box.appendChild(img); } };
  img.onerror = disc;
  if (!box.firstChild) disc();
  img.src = u;
}
export function draw() {
  const t = player.cur, playing = isPlaying(), busy = player.loading || player.buffering, live = t?.kind === 'radio';
  document.documentElement.classList.toggle('has-track', !!t);
  document.documentElement.classList.toggle('playing', playing);
  $('mini').hidden = !t || wide();
  const n = t ? info(t) : { title: 'Elige una canción', artist: '' };
  const line = player.loading && player.status ? player.status : t ? (live ? t.now || 'En vivo' : n.artist || sub(t)) : '';
  marquee($('npTitle'), n.title); $('npArtist').textContent = line;
  $('npCtx').textContent = player.ctx || (live ? 'Radio' : 'Reproduciendo');
  $('miniTitle').textContent = n.title; $('miniArtist').textContent = line;
  if (t && $('miniArt').dataset.id !== t.id) { $('miniArt').dataset.id = t.id; $('miniArt').innerHTML = cover(t); hydrate($('miniArt')); }
  drawStage();
  for (const b of [$('btnPlay'), $('miniPlay')]) { b.innerHTML = busy ? '<span class="spin"></span>' : icon(playing ? 'pause' : 'play'); b.setAttribute('aria-label', playing ? 'Pausar' : 'Reproducir'); }
  const fav = t && (live ? isFavStation(t.uuid) : isFavTrack(t.id));
  $('npFav').innerHTML = icon(live ? (fav ? 'staron' : 'star') : fav ? 'hearton' : 'heart');
  $('npFav').classList.toggle('on', !!fav); $('npFav').disabled = !t;
  $('npFav').setAttribute('aria-label', fav ? 'Quitar de favoritas' : 'Agregar a favoritas');
  $('btnShuffle').setAttribute('aria-pressed', String(player.shuffle));
  $('btnRepeat').setAttribute('aria-pressed', String(player.repeat > 0));
  $('btnRepeat').innerHTML = icon(player.repeat === 2 ? 'repeat1' : 'repeat');
  $('btnRepeat').setAttribute('aria-label', ['Repetir: no', 'Repetir: todo', 'Repetir: esta canción'][player.repeat]);
  $('npSeek').classList.toggle('live', live);
  $('spKbps').textContent = player.kbps ? player.kbps + ' kbps' : live ? 'En vivo' : (t?.ext || '').toUpperCase();
  const khz = t?.sampleRate || engine.sampleRate || 0;
  $('spSrc').textContent = player.raw || player.embed ? 'Sin ecualizador' : !t ? '' : live ? 'Radio' : t.kind === 'yt' ? 'YouTube' : t.ytId ? 'YouTube' : khz ? (khz / 1000).toFixed(khz % 1000 ? 1 : 0) + ' kHz' : 'Teléfono';
  drawTime(true);
}
let lastText = '';
export function drawTime(force = false) {
  const d = curDur(), c = curTime(), t = player.cur, live = t?.kind === 'radio';
  const drag = seekS.el.classList.contains('dragging'), shown = drag && isFinite(d) ? seekS.value / 1000 * d : c;
  if (!live && isFinite(d) && d > 0) $('miniBar').style.transform = `scaleX(${clamp(c / d, 0, 1)})`; else $('miniBar').style.transform = `scaleX(${live ? 1 : 0})`;
  if (!nowOpen() || (document.hidden && !force)) return;
  const remain = settings.remain && isFinite(d) && !live, v = Math.max(0, Math.floor(remain ? d - shown : shown));
  const h = Math.floor(v / 3600), txt = (remain ? '-' : '') + (h ? h + ':' : '') + String(Math.floor(v % 3600 / 60)).padStart(2, '0') + ':' + String(v % 60).padStart(2, '0');
  if (force || txt !== lastText) { lastText = txt; drawSevenSeg($('vfdTime'), txt, { on: cssVar('--vfd'), off: cssVar('--vfd-dim'), glow: cssVar('--vfd-glow'), blur: parseFloat(cssVar('--glow')) || 0 }); }
  $('tCur').textContent = fmt(shown);
  $('tDur').textContent = live ? 'En vivo' : isFinite(d) ? fmt(d) : '0:00';
  if (!drag) seekS.set(!live && isFinite(d) && d > 0 ? c / d * 1000 : 0);
  if (stage === 'lyrics') followLyrics(c);
}

/* ================= Escenario: carátula, espectro o letra ================= */
export function setStage(s) {
  stage = s;
  $('npCover').hidden = s !== 'cover'; $('npViz').hidden = s !== 'viz'; $('npLyrics').hidden = s !== 'lyrics';
  $('btnLyrics').setAttribute('aria-pressed', String(s === 'lyrics'));
  $('btnViz').setAttribute('aria-pressed', String(s === 'viz'));
  if (s === 'lyrics') loadLyrics(); else startViz();
  if (s === 'viz') { colors = null; frame(performance.now(), true); }
}
let lyr = { id: null, lines: [], state: '' }, lyrAt = -2, lyrTouch = 0;
async function loadLyrics() {
  const t = player.cur, box = $('npLyrics');
  if (!t) { box.innerHTML = '<p class="lmsg">Elige una canción para ver su letra.</p>'; return; }
  if (lyr.id === t.id && lyr.state !== 'error') { followLyrics(curTime(), true); return; }
  lyr = { id: t.id, lines: [], state: 'loading' }; lyrAt = -2;
  box.innerHTML = '<p class="lmsg">Buscando la letra…</p>';
  const r = await lyricsFor(t);
  if (player.cur !== t) return;
  lyr = { id: t.id, lines: r.lines || [], state: r.state };
  const msg = { none: 'No hay letra publicada para este tema. Si el título o el artista están mal escritos, corrígelos en el menú de la canción.', instrumental: 'Este tema es instrumental.', off: 'La búsqueda de letras está apagada. Actívala en Ajustes, Música.', error: `No se pudo buscar la letra: ${r.message}.` }[r.state];
  if (msg) { box.innerHTML = `<p class="lmsg">${esc(msg)}</p>${r.state === 'error' ? '<button class="btn" data-lretry>Intentar otra vez</button>' : ''}`; return; }
  box.innerHTML = (r.state === 'plain' ? '<p class="lnote">Letra sin sincronizar</p>' : '') + lyr.lines.map((l, i) => l.text ? `<p class="ln" data-l="${i}">${esc(l.text)}</p>` : '<p class="ln gap" aria-hidden="true"></p>').join('');
  box.scrollTop = 0;
  followLyrics(curTime(), true);
}
function followLyrics(c, force) {
  if (lyr.state !== 'synced') return;
  let i = -1; for (let k = 0; k < lyr.lines.length && lyr.lines[k].t <= c + 0.25; k++) i = k;
  if (i === lyrAt && !force) return;
  lyrAt = i;
  const box = $('npLyrics');
  box.querySelector('.ln.now')?.classList.remove('now');
  const el = box.children[Math.max(0, i)]; if (!el) return;
  if (i >= 0) el.classList.add('now');
  if (Date.now() - lyrTouch > 3500) box.scrollTo({ top: el.offsetTop - box.clientHeight / 2 + el.offsetHeight / 2, behavior: force ? 'auto' : 'smooth' });
}

/* ================= Espectro ================= */
const N = 28;
const levels = new Float32Array(N), peaks = new Float32Array(N);
let colors = null, running = false, lastF = 0, freq = null, wave = null, clipHold = 0, meterT = 0;
export const resetColors = () => { colors = null; lastText = ''; };
export function startViz() { if (!running && nowOpen() && !document.hidden) { running = true; requestAnimationFrame(frame); } }
function frame(ts, once = false) {
  const moving = isPlaying() && !player.raw && !player.embed;
  const again = () => { if (once) return; if (nowOpen() && !document.hidden && (moving || peaks.some(v => v > 0.01))) requestAnimationFrame(frame); else running = false; };
  if (!once && ts - lastF < 32) { again(); return; }
  lastF = ts;
  colors ||= { on: cssVar('--vfd'), hi: cssVar('--viz-hi'), dim: cssVar('--vfd-dim') };
  const a = engine.analyser, scope = settings.vizMode === 1 && a;
  if (scope) {
    wave ||= new Uint8Array(a.fftSize);
    if (moving) a.getByteTimeDomainData(wave); else { wave.fill(128); peaks.fill(0); }
  } else {
    if (a) { freq ||= new Uint8Array(a.frequencyBinCount); if (moving) a.getByteFrequencyData(freq); else freq.fill(0); }
    const hz = a ? engine.sampleRate / a.fftSize : 1;
    for (let i = 0; i < N; i++) {
      let v = 0;
      if (a && moving) {
        const f0 = 40 * Math.pow(400, i / N), f1 = 40 * Math.pow(400, (i + 1) / N), b0 = Math.max(1, Math.floor(f0 / hz)), b1 = Math.max(b0 + 1, Math.ceil(f1 / hz));
        for (let k = b0; k < b1 && k < freq.length; k++) if (freq[k] > v) v = freq[k];
      }
      const tgt = v / 255;
      levels[i] = tgt > levels[i] ? tgt : levels[i] * 0.84;
      peaks[i] = Math.max(peaks[i] - 0.018, levels[i], 0);
    }
  }
  paint($('viz'), 11, scope);
  if (stage === 'viz') paint($('vizBig'), 34, scope);
  if (engine.ready && ts - meterT > 150) {
    meterT = ts;
    const m = engine.meters(); if (m.clip) clipHold = ts + 700;
    $('vfd').classList.toggle('clip', ts < clipHold && moving);
  }
  again();
}

function paint(cv, rowsWanted, scope) {
  const dpr = Math.min(2, devicePixelRatio || 1), W = Math.round(cv.clientWidth * dpr), H = Math.round(cv.clientHeight * dpr);
  if (!W || !H) return;
  if (cv.width !== W || cv.height !== H) { cv.width = W; cv.height = H; }
  const g = cv.getContext('2d');
  g.clearRect(0, 0, W, H);
  if (scope) {
    g.strokeStyle = colors.on; g.lineWidth = 2 * dpr; g.beginPath();
    for (let x = 0; x < W; x += 3) { const y = H / 2 + (wave[Math.floor(x / W * wave.length)] / 255 - .5) * H * 1.5; x ? g.lineTo(x, y) : g.moveTo(x, y); }
    g.stroke();
    return;
  }
  // Segmentos apilados, como el medidor de un equipo de sonido
  const gap = Math.max(2, W / N * 0.26), bw = (W - gap * (N - 1)) / N;
  const seg = Math.max(3 * dpr, Math.round(H / rowsWanted)), sg = Math.max(1, Math.round(seg * 0.3)), rows = Math.floor((H + sg) / seg);
  for (let i = 0; i < N; i++) {
    const x = i * (bw + gap), lit = Math.round(levels[i] * rows), pk = Math.round(peaks[i] * rows);
    g.fillStyle = colors.dim; g.fillRect(x, H - seg + sg, bw, seg - sg);
    for (let r = 0; r < lit; r++) { g.fillStyle = r / rows > 0.72 ? colors.hi : colors.on; g.fillRect(x, H - (r + 1) * seg + sg, bw, seg - sg); }
    if (pk > lit) { g.fillStyle = colors.on; g.fillRect(x, H - pk * seg + sg, bw, seg - sg); }
  }
}

/* ================= Cola ================= */
const SHOWN = 120;
function drawQueue() {
  if (!hasLayer($('sheetQueue'))) return;
  const up = player.queue.slice(player.pos + 1), cur = player.cur;
  $('qNow').innerHTML = cur ? `<div class="mhead">${cover(cur)}<span class="meta"><b>${esc(info(cur).title)}</b><small>${esc(sub(cur))}</small></span></div>` : '';
  $('qRows').innerHTML = up.slice(0, SHOWN).map(id => tracks.get(id)).filter(Boolean).map(t => dragRow(t)).join('');
  $('qInfo').textContent = up.length ? `A continuación: ${plural(up.length, 'canción', 'canciones')}` + (up.length > SHOWN ? `. Se muestran las primeras ${SHOWN}.` : '') : player.repeat === 1 ? 'Al terminar vuelve a empezar la lista.' : 'No hay más canciones en la cola.';
  $('qClearAll').hidden = !up.length;
  hydrate($('sheetQueue'));
}

/* ================= Eventos ================= */
export function setLocked(v) {
  locked = v; $('lockVeil').hidden = !v;
  if (v) pushLayer('lock', () => { if (locked) setTimeout(() => { if (locked) { locked = false; setLocked(true); } }, 0); });
  else popLayer('lock');
}
export const isLocked = () => locked;
const speedName = v => v === 1 ? 'Normal' : String(v).replace('.', ',') + 'x';
const speedSub = v => v === 1 ? '' : speedName(v);
export function drawTools() {
  const m = sleep.at ? Math.max(1, Math.ceil((sleep.at - Date.now()) / 60000)) : 0;
  $('sleepSub').textContent = sleep.end ? 'Al acabar' : m ? m + ' min' : '';
  $('btnTimer').setAttribute('aria-pressed', String(!!(sleep.end || m)));
}
export function initNow() {
  seekS = new Slider($('seek'), {
    mode: 'absolute', min: 0, max: 1000, step: 1, value: 0, def: 0, label: 'Posición', noTap: true,
    format: v => fmt(v / 1000 * (curDur() || 0)), onInput: () => drawTime(), onCommit: v => { const d = curDur(); if (isFinite(d)) seekTo(v / 1000 * d); },
  });
  $('seek').classList.add('seekbar');
  $('btnPlay').onclick = togglePlay; $('miniPlay').onclick = e => { e.stopPropagation(); togglePlay(); };
  $('btnPrev').onclick = () => { engine.init(); go(-1); }; $('btnNext').onclick = () => { engine.init(); go(1); };
  $('miniNext').onclick = e => { e.stopPropagation(); engine.init(); go(1); };
  $('btnShuffle').onclick = () => { toggleShuffle(); toast(player.shuffle ? 'Aleatorio activado' : 'Aleatorio desactivado', 1300); };
  $('btnRepeat').onclick = () => { cycleRepeat(); toast(['Repetir desactivado', 'Repetir toda la cola', 'Repetir esta canción'][player.repeat], 1300); };
  $('npFav').onclick = () => { const t = player.cur; if (!t) return; if (t.kind === 'radio') toggleStation(t.id); else toggleFavTrack(t.id); };
  $('npClose').onclick = closeNow;
  $('npMenu').onclick = () => player.cur && trackMenu(player.cur.id);
  $('npCover').onclick = () => setStage('viz');
  $('npViz').onclick = () => { if (settings.vizMode === 1) { settings.vizMode = 0; setStage('cover'); } else { settings.vizMode = 1; peaks.fill(0); } saveSettings(); startViz(); };
  $('btnViz').onclick = () => setStage(stage === 'viz' ? 'cover' : 'viz');
  $('btnLyrics').onclick = () => setStage(stage === 'lyrics' ? 'cover' : 'lyrics');
  $('npLyrics').addEventListener('click', e => {
    if (e.target.closest('[data-lretry]')) { lyr.state = 'error'; loadLyrics(); return; }
    const p = e.target.closest('[data-l]'); if (p && lyr.state === 'synced') { lyrTouch = 0; seekTo(lyr.lines[+p.dataset.l].t); }
  });
  $('npLyrics').addEventListener('pointermove', () => { lyrTouch = Date.now(); });
  $('vfdTime').onclick = () => { settings.remain = !settings.remain; saveSettings(); drawTime(true); };
  $('viz').onclick = () => { settings.vizMode = settings.vizMode ? 0 : 1; peaks.fill(0); saveSettings(); startViz(); };
  $('btnTimer').onclick = () => menu('Apagar la música', [
    { icon: 'close', label: 'No apagar', sel: !sleep.at && !sleep.end, action: () => setSleep(0) },
    { icon: 'timer', label: 'Al terminar esta canción', sel: sleep.end, action: () => setSleep('end') },
    ...[15, 30, 45, 60, 90].map(m => ({ icon: 'timer', label: `En ${m} minutos`, action: () => setSleep(m) })),
  ]);
  $('btnSpeed').onclick = () => menu('Velocidad', [0.75, 0.9, 1, 1.1, 1.25, 1.5, 2].map(v => ({ icon: 'speed', label: speedName(v), sel: settings.speed === v, action: () => { setSpeed(v); $('speedSub').textContent = speedSub(v); $('btnSpeed').setAttribute('aria-pressed', String(v !== 1)); } })));
  $('speedSub').textContent = speedSub(settings.speed || 1); $('btnSpeed').setAttribute('aria-pressed', String((settings.speed || 1) !== 1));
  $('btnQueue').onclick = () => { openSheet($('sheetQueue')); drawQueue(); };
  dragList($('qRows'), {
    move: (a, b) => { moveInQueue(player.pos + 1 + a, player.pos + 1 + b); },
    remove: i => { const undo = removeAt(player.pos + 1 + i); if (undo) toast('Quitada de la cola', 3500, { label: 'Deshacer', run: undo }); },
  });
  $('qRows').addEventListener('click', e => { if (e.target.closest('button')) return; const li = e.target.closest('li.row'); if (li) playAt(player.pos + 1 + [...$('qRows').children].indexOf(li)); });
  $('qSave').onclick = async () => { const ids = player.queue.filter(id => tracks.get(id)?.kind !== 'radio'); if (!ids.length) return; const n = await askText('Guardar la cola', 'Nombre de la lista', '', 'Crear lista'); if (n) { await createList(n, ids); toast(`Lista "${n}" creada`); } };
  $('qClearAll').onclick = () => { clearUpcoming(); };

  $('mini').onclick = openNow;
  // Mini reproductor: deslizar cambia de canción, hacia arriba abre
  let mx = null, my = 0;
  $('mini').addEventListener('pointerdown', e => { mx = e.clientX; my = e.clientY; });
  $('mini').addEventListener('pointerup', e => {
    if (mx === null) return; const dx = e.clientX - mx, dy = e.clientY - my; mx = null;
    if (Math.abs(dx) > 60 && Math.abs(dx) > Math.abs(dy) * 1.5) { stopClick(); buzz(12); go(dx < 0 ? 1 : -1); } else if (dy < -30) { stopClick(); openNow(); }
  });
  $('mini').addEventListener('pointercancel', () => { mx = null; });
  dragToClose($('npHead'), $('np'), closeNow, 120);
  dragToClose($('npCover'), $('np'), closeNow, 120);

  $('btnLock').onclick = () => { setLocked(true); buzz(15); };
  let hold; const ub = $('btnUnlock');
  ub.addEventListener('pointerdown', e => { ub.setPointerCapture(e.pointerId); ub.classList.add('holding'); hold = setTimeout(() => { buzz(25); setLocked(false); ub.classList.remove('holding'); }, 800); });
  ['pointerup', 'pointercancel'].forEach(ev => ub.addEventListener(ev, () => { clearTimeout(hold); ub.classList.remove('holding'); }));

  on('track', () => { draw(); paintTint(); drawQueue(); if (stage === 'lyrics') loadLyrics(); });
  on('state', () => { draw(); if (isPlaying()) startViz(); });
  on('status', draw); on('favs', draw); on('radios', draw); on('time', () => drawTime());
  on('art', id => { if (player.cur?.id === id) { artOf = ''; $('miniArt').dataset.id = ''; draw(); paintTint(); } });
  on('library', () => { if (player.cur) { artOf = ''; $('miniArt').dataset.id = ''; draw(); } });
  on('queue', drawQueue); on('sleep', drawTools); on('closenow', () => { if (hasLayer($('sheetQueue'))) closeSheet($('sheetQueue')); closeNow(); });
  on('embed', v => { $('ytEmbedWrap').hidden = !v; document.documentElement.classList.toggle('embed-mode', v); if (v) openNow(); });
  setInterval(() => { if (sleep.at) drawTools(); }, 15000);
  document.addEventListener('visibilitychange', () => { if (!document.hidden) { draw(); startViz(); } });
  const mq = matchMedia('(min-width: 980px)');
  const fit = () => { if (mq.matches) { if (hasLayer('now')) closeNow(); $('np').hidden = false; } else if (!hasLayer('now')) $('np').hidden = true; draw(); };
  mq.addEventListener('change', fit); fit();
  new ResizeObserver(() => { drawTime(true); if (!isPlaying()) frame(performance.now(), true); }).observe($('vfd'));
  drawTools(); paintTint();
}
function stopClick() { const k = e => { e.stopPropagation(); e.preventDefault(); }; document.addEventListener('click', k, { capture: true, once: true }); setTimeout(() => document.removeEventListener('click', k, true), 50); }
export { paintTint };
