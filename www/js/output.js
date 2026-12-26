// JcMUsiC · Salida: ajusta el sonido al equipo donde suena (torres LG XBOOM, Sony y JBL, portátiles, audífonos)
// En Android el nombre del equipo Bluetooth llega solo y cada equipo recuerda su ajuste.
// En iPhone el sistema no dice qué hay conectado: se elige una vez y queda guardado.
import { $, esc, settings, saveSettings, emit, Native, IOS_WEB, IS_IOS } from './core.js';
import { icon } from './ui.js';
import { engine } from './player.js';

export const OUTPUTS = {
  lg: { name: 'Torre LG XBOOM', ico: 'tower', hp: 35, mono: 1, pow: 1, boost: 'Sound Boost' },
  sony: { name: 'Torre Sony', ico: 'tower', hp: 32, mono: 1, pow: 1, boost: 'ULT o MEGA BASS' },
  jbl: { name: 'JBL PartyBox', ico: 'tower', hp: 38, mono: 1, pow: 1, boost: 'Bass Boost' },
  audifonos: { name: 'Audífonos', ico: 'phones', hp: 18, pow: 0 },
  portatil: { name: 'Parlante portátil', small: 'JBL Flip y Charge, Sony XB, LG XBOOM Go', ico: 'portable', hp: 55, mono: 1, enh: 0.32, pow: 1 },
  celular: { name: 'Parlante del celular', ico: 'phone', hp: 90, enh: 0.25, pow: 1 },
  neutro: { name: 'Sin perfil', ico: 'speaker', pow: 0 },
};
const POWER = [0, 0.55, 1];
const POWER_HINT = [
  'Respeta la diferencia entre lo suave y lo fuerte de cada canción.',
  'Sube lo suave y controla los golpes: llena mejor un patio o una sala con gente.',
  'La más fuerte. Aplana la música, úsala con mucho ruido alrededor.',
];

// Tipos de salida de Android (AudioDeviceInfo)
const BT = [7, 8, 26, 27, 30], WIRED = [3, 4, 22, 11, 12];
const isBt = d => !!d && BT.includes(d.type);

// Reconoce el equipo por su nombre Bluetooth. Devuelve '' si no lo conoce.
export function classify(name = '', type = 0) {
  if (type === 2) return 'celular';
  if (WIRED.includes(type)) return 'audifonos';
  const n = name.toUpperCase();
  if (/BUDS|AIRPODS|PODS\b|HEADPHONE|EARPHONE|HEADSET|AUD[IÍ]FONO|\bW[HFI]-[A-Z0-9]|LINKBUDS|ULT WEAR|TONE FREE|JBL.*(TUNE|LIVE|WAVE|VIBE|ENDURANCE|QUANTUM|REFLECT|TOUR|CLUB|BEAM|FLEX)/.test(n)) return 'audifonos';
  if (/WEBOS|\bTV\b|BRAVIA|SOUND ?BAR|HT-[A-Z]|JBL (BAR|CINEMA)/.test(n)) return 'neutro';
  if (/PARTYBOX|PARTY BOX/.test(n)) return 'jbl';
  if (/JBL|\b(FLIP|CHARGE|XTREME|BOOMBOX|CLIP|PULSE) ?\d/.test(n)) return 'portatil';
  if (/ULT TOWER|ULT ?(900|1000|700)|SRS-X[VP]\d|\bX[VP]\d{3}\b|MHC-|GTK-|SHAKE-/.test(n)) return 'sony';
  if (/SRS-|ULT FIELD|\bX[BEG]\d{2,3}\b/.test(n)) return 'portatil';
  if (/XBOOM ?GO|\bLG[- ]?(PL|PK|PN|PM|PH|XG)\d|\bXG\d|\bP[LKN]\d\b|XBOOM ?(GRAB|BOUNCE|360|RP4)/.test(n)) return 'portatil';
  if (/XBOOM|X-BOOM|\b(XL|RN|RNC|RL|OK|OL|ON|CL|CJ|CK|CM|FH|FJ|LK)\d{1,3}/.test(n)) return 'lg';
  return '';
}

export const out = { dev: null, id: 'neutro', pow: 0, guess: false };

function apply(save) {
  const p = OUTPUTS[out.id];
  engine.setOutput({ hp: p.hp || 0, mono: p.mono || 0, enh: p.enh || 0, power: POWER[out.pow] });
  if (save) {
    const v = { p: out.id, w: out.pow };
    if (out.dev) settings.outs[out.dev.name || 'equipo'] = v;
    else { settings.outManual = out.id; settings.outs['#' + out.id] = v; }
    saveSettings();
  }
  paint(); emit('output');
}
function pick(id, save = true) {
  out.id = id; out.guess = false;
  out.pow = out.dev ? OUTPUTS[id].pow : settings.outs['#' + id]?.w ?? OUTPUTS[id].pow;
  apply(save);
}

// Cambió el equipo por donde sale el sonido (Android)
function route(d) {
  if (!d || !d.type) return;
  if (out.dev && out.dev.name === d.name && out.dev.type === d.type) return;
  out.dev = { name: d.type === 2 ? 'Parlante del celular' : d.name || 'Equipo conectado', type: d.type };
  const saved = settings.outs[out.dev.name], auto = classify(d.name, d.type);
  out.id = saved && OUTPUTS[saved.p] ? saved.p : auto || 'neutro';
  out.pow = saved ? saved.w : OUTPUTS[out.id].pow;
  out.guess = !saved && !auto;
  apply(false);
}

export const outName = () => out.dev ? out.dev.name : out.id !== 'neutro' ? OUTPUTS[out.id].name : '';

function tips() {
  const p = OUTPUTS[out.id], s = engine.s, r = [];
  const low = Math.max(0, s.bass) + (s.eqOn ? Math.max(0, s.eq[0], s.eq[1]) : 0);
  if (p.boost) {
    if (low >= 4 && !s.pure) r.push(`<p class="warn">Tienes los graves de la app en +${low} dB. Si también enciendes ${p.boost} en el equipo, el bajo se satura. Usa uno solo.<button class="btn sm" data-out-do="flat">Graves de la app en 0</button></p>`);
    else r.push(`<p>Para más bajo usa ${p.boost} del equipo y deja los graves de la app en 0. Los dos juntos saturan.</p>`);
  }
  if (out.id === 'portatil') r.push('<p>Un parlante chico no llega a las notas más graves. La app le agrega armónicos para que el bajo se perciba sin forzarlo.</p>');
  if (!IS_IOS && (isBt(out.dev) || ['lg', 'sony', 'jbl', 'portatil'].includes(out.id)) && s.volume < 0.97) r.push(`<p>El volumen de la app está en ${Math.round(s.volume * 100)} %. Déjalo en 100 % y regula con los botones del celular o del equipo: el Bluetooth recibe la señal completa.<button class="btn sm" data-out-do="vol">Subir la app a 100 %</button></p>`);
  if (Native && isBt(out.dev)) r.push(`<p>${out.id === 'sony' ? 'Las torres Sony grandes aceptan LDAC, el códec de más calidad. ' : out.id === 'lg' ? 'Las torres XBOOM aceptan AAC, mejor que SBC. ' : ''}El códec se elige en el detalle del equipo, en los ajustes de Bluetooth.<button class="btn sm" data-out-do="bt">Abrir Bluetooth</button></p>`);
  if (s.pure) r.unshift('<p class="warn">El modo puro está encendido: la música sale directa y este perfil no actúa.<button class="btn sm" data-out-do="nopure">Apagar modo puro</button></p>');
  return r.join('');
}

export function paint() {
  const name = outName(), b = $('npOut');
  b.lastElementChild.textContent = name || 'Elegir parlante';
  b.firstElementChild.innerHTML = icon(OUTPUTS[out.id].ico);
  const p = OUTPUTS[out.id];
  $('outDev').innerHTML = out.dev
    ? `<span class="od-ic">${icon(p.ico)}</span><span class="meta"><b>${esc(out.dev.name)}</b><small>${out.guess ? 'No reconozco este equipo. Elige cuál se le parece y lo recordaré.' : isBt(out.dev) ? 'Conectado por Bluetooth' : 'Suena aquí ahora'}</small></span>`
    : `<span class="meta"><b>¿Dónde vas a escuchar?</b><small>${IOS_WEB ? 'El iPhone no le dice a la app qué equipo está conectado. Elígelo y queda guardado.' : 'Elígelo y queda guardado.'}</small></span>`;
  $('outGrid').innerHTML = Object.entries(OUTPUTS).map(([id, o]) => `<button class="out-opt" data-out="${id}" aria-pressed="${id === out.id}">${icon(o.ico)}<span>${esc(o.name)}${o.small ? `<small>${esc(o.small)}</small>` : ''}</span></button>`).join('');
  document.querySelectorAll('[data-pow]').forEach(x => x.setAttribute('aria-selected', String(+x.dataset.pow === out.pow)));
  $('outPowHint').textContent = POWER_HINT[out.pow];
  $('outTips').innerHTML = tips();
}

// Sube el volumen de la app poco a poco: nadie quiere un salto en una torre de 1000 W
function rampVolume(done) {
  const from = engine.s.volume, t0 = performance.now();
  const step = () => {
    const k = Math.min(1, (performance.now() - t0) / 2500);
    engine.update({ volume: from + (1 - from) * k });
    if (k < 1) setTimeout(step, 60); else done();
  };
  step();
}

export function initOutput({ afterDsp }) {
  $('outGrid').addEventListener('click', e => { const b = e.target.closest('[data-out]'); if (b) pick(b.dataset.out); });
  $('outPow').addEventListener('click', e => { const b = e.target.closest('[data-pow]'); if (b) { out.pow = +b.dataset.pow; apply(true); } });
  $('outTips').addEventListener('click', e => {
    const a = e.target.closest('[data-out-do]')?.dataset.outDo;
    if (a === 'flat') { const eq = [...engine.s.eq]; eq[0] = Math.min(0, eq[0]); eq[1] = Math.min(0, eq[1]); engine.update({ bass: Math.min(0, engine.s.bass), eq, preset: '' }); afterDsp(true); paint(); }
    if (a === 'vol') rampVolume(() => { afterDsp(true); paint(); });
    if (a === 'nopure') { engine.update({ pure: false }); afterDsp(true); paint(); }
    if (a === 'bt') Native.openBluetooth().catch(() => {});
  });
  if (settings.outManual && OUTPUTS[settings.outManual]) { out.id = settings.outManual; out.pow = settings.outs['#' + out.id]?.w ?? OUTPUTS[out.id].pow; }
  if (Native) {
    Native.on('output', route);
    Native.output().then(route).catch(() => {});
  }
  apply(false);
}
