// JcMUsiC · Sonido: ecualizador, ajustes guardados y efectos
import { kvSet } from './db.js';
import { $, esc, settings, saveSettings, clamp, cssVar, toast, buzz } from './core.js';
import { EQ_FREQS, EQ_LABELS, PRESETS, DEFAULT_DSP } from './engine.js';
import { Slider, openSheet } from './ui.js';
import { askText, confirmBox } from './dialogs.js';
import { engine, player, rawAudio, ytp } from './player.js';
import { initOutput, paint as paintOut } from './output.js';

let dspSaveT;
const saveDsp = () => { clearTimeout(dspSaveT); dspSaveT = setTimeout(() => kvSet('dsp', engine.s), 300); };

const eqSliders = [];
let preampSlider;
function buildEq() {
  const box = $('eqSliders');
  box.innerHTML = '';
  const col = (label, get, set) => {
    const c = document.createElement('div'); c.className = 'eq-col';
    const v = document.createElement('div'); v.className = 'eq-val';
    const s = document.createElement('div');
    const l = document.createElement('div'); l.className = 'eq-lbl'; l.textContent = label;
    c.append(v, s, l); box.appendChild(c);
    const showV = x => { v.textContent = (x > 0 ? '+' : '') + (Math.round(x * 2) / 2); };
    const sl = new Slider(s, {
      orientation: 'v', min: -12, max: 12, step: 0.5, value: get(), def: 0, zero: 0, label: label + ' dB',
      format: x => (x > 0 ? '+' : '') + x + ' dB',
      onInput: x => { set(x); showV(x); afterDsp(false); }, onCommit: () => afterDsp(true),
    });
    sl.showV = showV; showV(get());
    return sl;
  };
  preampSlider = col('Pre', () => engine.s.preamp, x => engine.update({ preamp: x }));
  const sep = document.createElement('div'); sep.className = 'eq-sep'; box.appendChild(sep);
  EQ_FREQS.forEach((f, i) => eqSliders.push(col(EQ_LABELS[i].replace('K', 'k'), () => engine.s.eq[i], x => engine.setBand(i, x))));
}

const fx = {};
function buildFx() {
  const box = $('fxSliders');
  const row = (key, label, o) => {
    const r = document.createElement('div'); r.className = 'fx-row';
    const sp = document.createElement('span'); sp.textContent = label;
    const s = document.createElement('div');
    const out = document.createElement('output');
    r.append(sp, s, out); box.appendChild(r);
    fx[key] = new Slider(s, { ...o, label, onInput: v => { o.apply(v); out.textContent = o.format(v); afterDsp(false); }, onCommit: () => afterDsp(true) });
    fx[key].out = out; out.textContent = o.format(o.value);
  };
  const s = engine.s;
  const db = v => (v > 0 ? '+' : '') + v + ' dB';
  row('bass', 'Graves', { min: -12, max: 12, step: 0.5, value: s.bass, def: 0, zero: 0, format: db, apply: v => engine.update({ bass: v }) });
  row('treble', 'Agudos', { min: -12, max: 12, step: 0.5, value: s.treble, def: 0, zero: 0, format: db, apply: v => engine.update({ treble: v }) });
  row('width', 'Estéreo', { min: 0, max: 200, step: 5, value: Math.round(s.width * 100), def: 100, zero: 100, format: v => v + ' %', apply: v => engine.update({ width: v / 100 }) });
  row('revMix', 'Reverb', { min: 0, max: 100, step: 1, value: Math.round(s.reverbMix * 100), def: 0, format: v => v + ' %', apply: v => engine.update({ reverbMix: v / 100 }) });
  row('revSize', 'Sala', { min: 0.5, max: 6, step: 0.1, value: s.reverbSize, def: 2.2, format: v => (+v).toFixed(1) + ' s', apply: v => engine.update({ reverbSize: v }) });

  const vb = $('volSliders');
  const vrow = (key, label, o) => {
    const r = document.createElement('div'); r.className = 'fx-row';
    const sp = document.createElement('span'); sp.textContent = label;
    const sd = document.createElement('div'); const out = document.createElement('output');
    r.append(sp, sd, out); vb.appendChild(r);
    fx[key] = new Slider(sd, { ...o, label, onInput: v => { o.apply(v); out.textContent = o.format(v); afterDsp(false); }, onCommit: () => afterDsp(true) });
    fx[key].out = out; out.textContent = o.format(o.value);
  };
  vrow('volume', 'Volumen', { min: 0, max: 100, step: 1, value: Math.round(s.volume * 100), def: 80, format: v => v + ' %', apply: v => { engine.update({ volume: v / 100 }); rawAudio.volume = Math.pow(v / 100, 2); if (player.embed) { try { ytp.setVolume(v); } catch {} } } });
  vrow('balance', 'Balance', { min: -100, max: 100, step: 1, value: Math.round(s.balance * 100), def: 0, zero: 0, format: v => v === 0 ? 'Centro' : (v < 0 ? 'I ' + -v : 'D ' + v), apply: v => engine.update({ balance: v / 100 }) });
}

function renderPresets() {
  const box = $('presets');
  const all = { ...PRESETS, ...settings.customPresets };
  box.innerHTML = Object.keys(all).map(n => `<button class="pchip${engine.s.preset === n ? ' on' : ''}" data-preset="${esc(n)}">${esc(n)}</button>`).join('') +
    '<button class="pchip add" data-preset-add>Guardar actual</button>';
}

export function syncDspUI() {
  const s = engine.s;
  $('eqOn').checked = s.eqOn; $('eqAuto').checked = s.autoHeadroom;
  $('fxLoud').checked = s.loudness; $('fxPure').checked = s.pure;
  eqSliders.forEach((sl, i) => { sl.set(s.eq[i]); sl.showV(s.eq[i]); });
  if (preampSlider) { preampSlider.set(s.preamp); preampSlider.showV(s.preamp); }
  const setFx = (k, v) => { if (fx[k]) { fx[k].set(v); fx[k].out.textContent = fx[k].o.format(fx[k].value); } };
  setFx('bass', s.bass); setFx('treble', s.treble); setFx('width', Math.round(s.width * 100));
  setFx('revMix', Math.round(s.reverbMix * 100)); setFx('revSize', s.reverbSize);
  setFx('volume', Math.round(s.volume * 100)); setFx('balance', Math.round(s.balance * 100));
  const active = !s.pure && ((s.eqOn && s.eq.some(v => v)) || s.bass || s.treble || s.loudness || s.width !== 1 || s.reverbMix > 0 || s.preamp);
  $('btnSound').setAttribute('aria-pressed', String(!!active));
  $('fxLevel').checked = s.level;
  syncChipsOnly();
  drawCurve();
}
export function afterDsp(commit) {
  syncChipsOnly();
  drawCurve();
  if (commit) { syncDspUI(); renderPresets(); saveDsp(); paintOut(); }
}
function syncChipsOnly() {
  const s = engine.s;
  $('soundSub').textContent = s.pure ? 'Puro' : !s.eqOn ? 'Sin EQ' : (s.preset || 'Propio');
}

// Curva calculada con filtros espejo (no requiere tocar el audio real)
let mirror = null;
const curveFreqs = new Float32Array(200).map((_, i) => 20 * Math.pow(1000, i / 199));
function getMirror() {
  if (mirror) return mirror;
  const OAC = window.OfflineAudioContext || window.webkitOfflineAudioContext;
  if (!OAC) return null;
  const c = new OAC(1, 128, 48000);
  const mk = (type, f) => { const b = c.createBiquadFilter(); b.type = type; b.frequency.value = f; return b; };
  mirror = {
    eq: EQ_FREQS.map((f, i) => { const b = mk(i === 0 ? 'lowshelf' : i === 9 ? 'highshelf' : 'peaking', f); b.Q.value = 1.05; return b; }),
    bass: mk('lowshelf', 110), treble: mk('highshelf', 7500),
  };
  return mirror;
}
export function drawCurve() {
  const cv = $('eqCurve');
  if (!cv.clientWidth) return;
  const dpr = devicePixelRatio || 1;
  const w = cv.width = Math.round(cv.clientWidth * dpr), h = cv.height = Math.round(cv.clientHeight * dpr);
  const g = cv.getContext('2d');
  g.clearRect(0, 0, w, h);
  const vfd = cssVar('--vfd');
  g.strokeStyle = cssVar('--vfd-dim'); g.lineWidth = 1 * dpr;
  for (const db of [-12, -6, 0, 6, 12]) { const y = h / 2 - db / 15 * (h / 2 - 6 * dpr); g.beginPath(); g.moveTo(0, y); g.lineTo(w, y); g.stroke(); }
  const m = getMirror(); if (!m) return;
  const s = engine.s;
  m.eq.forEach((b, i) => { b.gain.value = s.eqOn && !s.pure ? s.eq[i] : 0; });
  m.bass.gain.value = s.pure ? 0 : s.bass; m.treble.gain.value = s.pure ? 0 : s.treble;
  const n = curveFreqs.length, mag = new Float32Array(n), ph = new Float32Array(n), tot = new Float32Array(n).fill(1);
  for (const f of [...m.eq, m.bass, m.treble]) { f.getFrequencyResponse(curveFreqs, mag, ph); for (let i = 0; i < n; i++) tot[i] *= mag[i]; }
  const pre = s.pure ? 0 : s.preamp + engine.headroomDb();
  const pts = [];
  for (let i = 0; i < n; i++) {
    const db = 20 * Math.log10(tot[i]) + pre;
    pts.push([i / (n - 1) * w, h / 2 - clamp(db / 15, -1, 1) * (h / 2 - 6 * dpr)]);
  }
  const grad = g.createLinearGradient(0, 0, 0, h);
  grad.addColorStop(0, cssVar('--vfd-mid')); grad.addColorStop(1, 'transparent');
  g.beginPath(); g.moveTo(0, h / 2); pts.forEach(([x, y]) => g.lineTo(x, y)); g.lineTo(w, h / 2); g.closePath();
  g.globalAlpha = .35; g.fillStyle = grad; g.fill(); g.globalAlpha = 1;
  g.beginPath(); pts.forEach(([x, y], i) => i ? g.lineTo(x, y) : g.moveTo(x, y));
  g.strokeStyle = vfd; g.lineWidth = 2 * dpr; g.shadowColor = cssVar('--vfd-glow'); g.shadowBlur = 6 * dpr; g.stroke(); g.shadowBlur = 0;
}

function wireSound() {
  const tab = k => {
    document.querySelectorAll('[data-sound]').forEach(x => x.setAttribute('aria-selected', String(x.dataset.sound === k)));
    $('soundEq').hidden = k !== 'eq'; $('soundFx').hidden = k !== 'fx'; $('soundOut').hidden = k !== 'out';
    if (k === 'eq') drawCurve(); if (k === 'out') paintOut();
  };
  $('btnSound').onclick = () => { openSheet($('sheetSound')); tab('eq'); requestAnimationFrame(drawCurve); };
  $('npOut').onclick = e => { e.stopPropagation(); openSheet($('sheetSound')); tab('out'); };
  document.querySelectorAll('[data-sound]').forEach(b => b.onclick = () => tab(b.dataset.sound));
  $('eqOn').onchange = e => { engine.update({ eqOn: e.target.checked }); afterDsp(true); };
  $('eqAuto').onchange = e => { engine.update({ autoHeadroom: e.target.checked }); afterDsp(true); };
  $('fxLoud').onchange = e => { engine.update({ loudness: e.target.checked }); afterDsp(true); };
  $('fxLevel').onchange = e => { engine.update({ level: e.target.checked }); afterDsp(true); };
  $('fxPure').onchange = e => { engine.update({ pure: e.target.checked }); afterDsp(true); };
  $('fxReset').onclick = () => {
    const keep = { volume: engine.s.volume, eq: engine.s.eq, preamp: engine.s.preamp, eqOn: engine.s.eqOn, preset: engine.s.preset, autoHeadroom: engine.s.autoHeadroom, level: engine.s.level };
    engine.update({ ...structuredClone(DEFAULT_DSP), ...keep }); afterDsp(true); toast('Efectos restablecidos');
  };
  $('presets').addEventListener('click', async e => {
    const b = e.target.closest('button'); if (!b) return;
    if (b.hasAttribute('data-preset-add')) {
      const name = await askText('Guardar ajuste del ecualizador', 'Nombre, por ejemplo Auto');
      if (!name) return;
      settings.customPresets[name] = [...engine.s.eq, engine.s.preamp];
      engine.s.preset = name; saveSettings(); afterDsp(true); toast('Ajuste guardado: ' + name);
      return;
    }
    const name = b.dataset.preset;
    const vals = PRESETS[name] || settings.customPresets[name];
    if (!vals) return;
    engine.update({ eq: [...vals.slice(0, 10)], preamp: vals[10] ?? 0, preset: name, eqOn: true });
    afterDsp(true);
  });
  // Mantener presionado un ajuste propio lo borra
  let lp;
  $('presets').addEventListener('pointerdown', e => {
    const b = e.target.closest('[data-preset]'); if (!b || !(b.dataset.preset in settings.customPresets)) return;
    lp = setTimeout(async () => {
      buzz(20);
      if (await confirmBox('Borrar ajuste', `Se borrará el ajuste "${b.dataset.preset}".`, 'Borrar')) { delete settings.customPresets[b.dataset.preset]; saveSettings(); renderPresets(); }
    }, 650);
  });
  ['pointerup', 'pointercancel', 'pointerleave'].forEach(ev => $('presets').addEventListener(ev, () => clearTimeout(lp)));
}

export function initSound() { buildEq(); buildFx(); renderPresets(); wireSound(); syncDspUI(); initOutput({ afterDsp }); }
