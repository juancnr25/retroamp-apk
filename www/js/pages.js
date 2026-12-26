// JcMUsiC · Páginas: Inicio, Biblioteca, detalle (lista, artista, álbum, carpeta) y búsqueda
import { $, esc, fmtLong, plural, toast, buzz, settings, saveSettings, emit, on, NATIVE, IOS_WEB, STANDALONE, norm, fmt } from './core.js';
import { icon, pushLayer, popLayer, hasLayer } from './ui.js';
import { menu, askText, confirmBox } from './dialogs.js';
import { tracks, lib, info, songIds, sortIds, artists, albums, folders, recentIds, topIds, favIds, favStations, playlist, search, scanDevice, addFiles, createList, saveList, deleteList, primary } from './library.js';
import { cover, coverFor, hydrate } from './art.js';
import { VList, setNav, orderSheet, select, pickList, ROW_H } from './views.js';
import { player, playList, shuffleList, enqueue, playNext, isPlaying } from './player.js';

/* ================= Navegación ================= */
const PAGES = ['home', 'lib', 'radio', 'yt'];
const TITLES = { home: 'JcMUsiC', lib: 'Biblioteca', radio: 'Radio', yt: 'YouTube' };
export const nav = { page: 'home', detail: null };
const pageEl = p => $('pg' + p[0].toUpperCase() + p.slice(1));
export function goPage(p) {
  if (!PAGES.includes(p)) p = 'home';
  while (hasLayer('search') || hasLayer('detail') || hasLayer('select')) { for (const l of ['select', 'detail', 'search']) if (hasLayer(l)) popLayer(l); }
  const again = nav.page === p;
  nav.page = p; settings.page = p; saveSettings();
  for (const x of PAGES) { const el = pageEl(x); el.hidden = x !== p; }
  document.querySelectorAll('[data-nav]').forEach(b => b.setAttribute('aria-current', b.dataset.nav === p ? 'page' : 'false'));
  $('barTitle').innerHTML = p === 'home' ? 'Jc<b>MUsiC</b>' : esc(TITLES[p]);
  $('barMark').toggleAttribute('hidden', p !== 'home');
  if (again) pageEl(p).scrollTo({ top: 0, behavior: 'smooth' });
  if (p === 'home') renderHome();
  if (p === 'lib') renderLib();
  emit('page', p);
}

/* ================= Inicio ================= */
const COLLECTIONS = {
  fav: { name: 'Favoritas', icon: 'hearton', ids: favIds, empty: 'Toca el corazón de una canción para tenerla aquí.' },
  top: { name: 'Más escuchadas', icon: 'flame', ids: () => topIds(50), empty: 'Escucha tus canciones un par de veces y aquí verás las que más repites.' },
  recent: { name: 'Escuchado hace poco', icon: 'clock', ids: () => recentIds(100), empty: 'Lo que escuches quedará aquí.' },
  added: { name: 'Recién agregadas', icon: 'plus', ids: () => songIds('songs', 'added').slice(0, 100), empty: 'Tu música nueva aparecerá aquí.' },
};
const shelf = (title, act, body) => `<section class="shelf"><h2>${act ? `<button data-open="${act}">${esc(title)}${icon('back', 'fw')}</button>` : esc(title)}</h2>${body}</section>`;
const cardOf = (id, src) => { const t = tracks.get(id), n = info(t); return `<button class="card" data-play="${esc(id)}" data-src="${src}">${cover(t, false)}<b>${esc(n.title)}</b><small>${esc(n.artist)}</small></button>`; };
// iPhone: instalada en la pantalla de inicio conserva la música y ocupa toda la pantalla
const installCard = () => IOS_WEB && !STANDALONE && !settings.installSeen ? `<div class="install">${icon('download')}<p><b>Instala JcMUsiC en tu ${/iPhone|iPod/.test(navigator.userAgent) ? 'iPhone' : 'iPad'}</b>En Safari toca Compartir y elige "Agregar a inicio". Importa tu música después, desde el ícono: Safari guarda aparte lo que agregues aquí.</p><button class="ibtn" data-do="noinstall" aria-label="Ocultar este aviso">${icon('close')}</button></div>` : '';
const IOS_FILES = 'Elige canciones desde Archivos, iCloud Drive o una memoria USB. JcMUsiC guarda una copia y suena sin internet. iOS no deja abrir los temas de Apple Music.';
export function renderHome() {
  if (nav.page !== 'home') return;
  const pg = $('pgHome'), all = songIds('songs');
  if (!all.length && !favStations().length && !songIds('yt').length) {
    pg.innerHTML = `${installCard()}<div class="welcome"><span class="vinyl small"><i></i></span><h2>Tu música, aquí</h2><p>${NATIVE ? 'JcMUsiC lee las canciones que ya tienes en el teléfono. No las mueve ni las copia.' : IOS_WEB ? IOS_FILES : 'Elige los audios de este equipo. Se guardan en el navegador y suenan sin internet.'}</p>
      ${NATIVE ? `<button class="btn accent wide" data-do="scan">${icon('scan')}Buscar música en el teléfono</button>` : ''}<button class="btn wide${NATIVE ? '' : ' accent'}" data-do="add">${icon('plus')}Elegir archivos</button>
      <div class="pair"><button class="btn" data-go="radio">${icon('radio')}Radios del Perú</button><button class="btn" data-go="yt">${icon('yt')}YouTube</button></div></div>`;
    return;
  }
  const recent = recentIds(14), top = topIds(14), favs = favIds(), who = [...artists()].filter(a => a.ids.length > 1).sort((a, b) => b.ids.length - a.ids.length).slice(0, 14), st = favStations();
  const key = (id, ic, name, hint) => `<button class="key" data-open="${id}">${icon(ic)}<span><b>${name}</b><small>${esc(hint)}</small></span></button>`;
  let h = `${installCard()}<div class="keys">
    <button class="key hot" data-do="shuffle">${icon('shuffle')}<span><b>Aleatorio</b><small>${plural(all.length, 'canción', 'canciones')}</small></span></button>
    ${key('fav', 'hearton', 'Favoritas', favs.length ? plural(favs.length, 'canción', 'canciones') : 'Toca un corazón')}
    ${key('top', 'flame', 'Más escuchadas', topIds(50).length ? 'Lo que más repites' : 'Aún sin datos')}
    ${key('added', 'plus', 'Recién agregadas', 'Lo último en llegar')}
  </div>`;
  if (recent.length) h += shelf('Escuchado hace poco', 'recent', `<div class="reel">${recent.map(id => cardOf(id, 'recent')).join('')}</div>`);
  if (st.length) h += shelf('Tus radios', '', `<div class="reel stations">${st.map(s => `<button class="station" data-station="${esc(s.id)}">${cover(s)}<b>${esc(s.title)}</b></button>`).join('')}</div>`);
  if (top.length > 3) h += shelf('Más escuchadas', 'top', `<div class="reel">${top.map(id => cardOf(id, 'top')).join('')}</div>`);
  if (who.length > 2) h += shelf('Tus artistas', 'artists', `<div class="reel people">${who.map(a => `<button class="face" data-artist="${esc(a.key)}">${coverFor(a.name, a.ids.find(id => tracks.get(id).hasArt || tracks.get(id).kind === 'device') || a.ids[0], 'round')}<b>${esc(a.name)}</b></button>`).join('')}</div>`);
  const fresh = songIds('songs', 'added').slice(0, 14);
  if (fresh.length) h += shelf('Recién agregadas', 'added', `<div class="reel">${fresh.map(id => cardOf(id, 'added')).join('')}</div>`);
  if (NATIVE && !all.length) h += `<button class="btn accent wide" data-do="scan">${icon('scan')}Buscar música en el teléfono</button>`;
  pg.innerHTML = h;
  hydrate(pg);
}

/* ================= Biblioteca ================= */
const VIEWS = [['songs', 'Canciones'], ['artists', 'Artistas'], ['albums', 'Álbumes'], ['lists', 'Listas'], ['folders', 'Carpetas'], ['yt', 'YouTube'], ['videos', 'Videos'], ['radios', 'Radios']];
let songList, detailList, searchList;
const SORTS = [['added', 'Recientes'], ['title', 'Título'], ['artist', 'Artista'], ['duration', 'Duración'], ['plays', 'Más escuchadas']];
export function setLibView(v) { settings.libView = v; saveSettings(); $('pgLib').scrollTop = 0; renderLib(); }
export function renderLib() {
  if (nav.page !== 'lib') return;
  let v = settings.libView; if (!VIEWS.some(x => x[0] === v)) v = settings.libView = 'songs';
  $('libChips').innerHTML = VIEWS.filter(x => x[0] !== 'folders' || folders().length > 1).map(([k, n]) => `<button role="tab" class="chip-t" data-view="${k}" aria-selected="${k === v}">${n}</button>`).join('');
  $('libChips').querySelector('[aria-selected=true]')?.scrollIntoView({ inline: 'center', block: 'nearest' });
  const songs = v === 'songs' || v === 'yt' || v === 'radios';
  $('libSongs').hidden = !songs; $('libGrid').hidden = songs || v === 'videos'; $('libVideos').hidden = v !== 'videos';
  $('libTools').hidden = !(v === 'songs' || v === 'yt');
  if (songs) {
    const ids = v === 'radios' ? favStations().map(s => s.id) : songIds(v);
    songList.set(ids);
    const total = v === 'radios' ? 0 : ids.reduce((a, id) => a + (tracks.get(id).duration || 0), 0);
    $('libCount').textContent = !ids.length ? '' : v === 'radios' ? plural(ids.length, 'radio', 'radios') : `${plural(ids.length, 'canción', 'canciones')}, ${fmtLong(total)}`;
    $('sortName').textContent = SORTS.find(s => s[0] === settings.libSort)?.[1] || SORTS[0][1];
    $('libTools').hidden ||= !ids.length && v === 'yt';
    $('libEmpty').innerHTML = ids.length ? '' : v === 'yt' ? empty('Sin canciones de YouTube', 'En YouTube abre el menú de un resultado y elige "Guardar solo el audio". Suena sin internet y con ecualizador.', `<button class="btn" data-go="yt">${icon('yt')}Ir a YouTube</button>`)
      : v === 'radios' ? empty('Sin radios guardadas', 'Toca la estrella de una emisora para tenerla aquí y en Inicio.', `<button class="btn" data-go="radio">${icon('radio')}Ver radios del Perú</button>`)
        : empty('Aún no hay canciones', NATIVE ? 'Lee la música del teléfono o elige archivos sueltos.' : IOS_WEB ? IOS_FILES : 'Elige los audios de este equipo.', `${NATIVE ? `<button class="btn accent" data-do="scan">${icon('scan')}Buscar en el teléfono</button>` : ''}<button class="btn" data-do="add">${icon('plus')}Elegir archivos</button>`);
    rail();
  } else if (v !== 'videos') renderGrid(v);
  emit('libview', v);
}
export const empty = (t, p, btns = '') => `<div class="empty"><b>${t}</b><p>${p}</p>${btns ? `<div class="row-actions">${btns}</div>` : ''}</div>`;
const mosaic = ids => { const pick = []; const seen = new Set(); for (const id of ids) { const t = tracks.get(id); if (!t) continue; const k = info(t).key || id; if (seen.has(k)) continue; seen.add(k); pick.push(t); if (pick.length === 4) break; } return pick.length >= 4 ? `<span class="mosaic">${pick.map(t => cover(t)).join('')}</span>` : pick.length ? cover(pick[0]) : `<span class="cv blank">${icon('playlist')}</span>`; };
const item = (open, art, name, hint, more = '') => `<li class="row g"><button class="hit" data-open="${esc(open)}">${art}<span class="meta"><span class="tt">${esc(name)}</span><span class="ar">${esc(hint)}</span></span></button>${more}</li>`;
function renderGrid(v) {
  const box = $('libGrid');
  const n = g => plural(g.ids.length, 'canción', 'canciones');
  if (v === 'lists') {
    box.innerHTML = `<button class="btn wide" data-do="newlist">${icon('plus')}Nueva lista</button><ul class="rows">` +
      ['fav', 'top', 'recent'].map(k => { const c = COLLECTIONS[k], ids = c.ids(); return item(k, `<span class="cv blank">${icon(c.icon)}</span>`, c.name, plural(ids.length, 'canción', 'canciones')); }).join('') +
      lib.playlists.map(p => { const ids = p.trackIds.filter(id => tracks.has(id)); return item('pl:' + p.id, mosaic(ids), p.name, ids.length ? `${plural(ids.length, 'canción', 'canciones')}, ${fmtLong(ids.reduce((a, id) => a + (tracks.get(id).duration || 0), 0))}` : 'Vacía', `<button class="m" data-plmenu="${esc(p.id)}" aria-label="Opciones de ${esc(p.name)}">${icon('more')}</button>`); }).join('') + '</ul>';
  } else if (v === 'artists') {
    const l = artists();
    box.innerHTML = l.length ? `<p class="count">${plural(l.length, 'artista', 'artistas')}</p><ul class="rows">` + l.map(a => item('artist:' + a.key, coverFor(a.name, a.ids[0], 'round'), a.name, n(a))).join('') + '</ul>' : empty('Sin artistas', 'Agrega canciones y aquí se agrupan por artista.');
  } else if (v === 'albums') {
    const l = albums();
    box.innerHTML = l.length ? `<p class="count">${plural(l.length, 'álbum', 'álbumes')}</p><div class="grid">` + l.map(a => `<button class="card" data-open="album:${esc(a.key)}">${cover(tracks.get(a.ids[0]))}<b>${esc(a.name)}</b><small>${esc(a.artist || n(a))}</small></button>`).join('') + '</div>' : empty('Sin álbumes', 'Tus archivos no traen el nombre del álbum. Puedes escribirlo en el menú de cada canción, en Editar.');
  } else {
    const l = folders();
    box.innerHTML = '<ul class="rows">' + l.map(a => item('folder:' + a.key, `<span class="cv blank">${icon('folder')}</span>`, a.name, `${n(a)} en ${a.key}`)).join('') + '</ul>';
  }
  hydrateSoon(box);
}
// Carátulas de listas cortas: se piden al acercarse a la pantalla
const io = new IntersectionObserver(es => { for (const e of es) if (e.isIntersecting) { io.unobserve(e.target); hydrate(e.target); } }, { rootMargin: '300px' });
export function hydrateSoon(root) { root.querySelectorAll('li, .card').forEach(x => io.observe(x)); }

// Riel de letras para listas largas ordenadas por nombre
function rail() {
  const r = $('libRail'), ids = songList.ids, k = settings.libSort;
  const on = settings.libView === 'songs' && (k === 'title' || k === 'artist') && ids.length > 60;
  r.hidden = !on;
}
function wireRail() {
  const r = $('libRail'), b = $('railBubble'), sc = $('pgLib');
  const go = e => {
    const box = r.getBoundingClientRect(), f = Math.max(0, Math.min(1, (e.clientY - box.top) / box.height));
    const ids = songList.ids, i = Math.min(ids.length - 1, Math.floor(f * ids.length)), n = info(tracks.get(ids[i]));
    const ch = norm((settings.libSort === 'artist' ? n.artist : n.title) || '#')[0] || '#';
    b.textContent = /[a-zñ]/.test(ch) ? ch.toUpperCase() : '#'; b.hidden = false;
    b.style.top = Math.max(0, Math.min(box.height - 56, e.clientY - box.top - 28)) + 'px';
    const top = $('songRows').offsetTop; sc.scrollTop = top + i * ROW_H - 90;
  };
  r.addEventListener('pointerdown', e => { e.preventDefault(); r.setPointerCapture(e.pointerId); r.classList.add('on'); go(e); });
  r.addEventListener('pointermove', e => { if (r.classList.contains('on')) go(e); });
  const end = () => { r.classList.remove('on'); b.hidden = true; };
  r.addEventListener('pointerup', end); r.addEventListener('pointercancel', end);
}

/* ================= Detalle ================= */
function resolve(key) {
  if (COLLECTIONS[key]) { const c = COLLECTIONS[key]; return { key, name: c.name, ids: c.ids(), kind: 'smart', icon: c.icon, empty: c.empty }; }
  const [k, ...r] = key.split(':'), v = r.join(':');
  if (k === 'pl') { const p = playlist(v); return p && { key, name: p.name, ids: p.trackIds.filter(id => tracks.has(id)), kind: 'list', list: p, empty: 'Agrega canciones con el menú de cada una, o mantén presionada una canción para elegir varias.' }; }
  if (k === 'artist') { const g = artists().find(x => x.key === v); return g && { key, name: g.name, ids: g.ids, kind: 'artist', albums: albums().filter(a => a.key.endsWith('|' + v)) }; }
  if (k === 'album') { const g = albums().find(x => x.key === v); return g && { key, name: g.name, ids: g.ids, kind: 'album', artist: g.artist }; }
  if (k === 'folder') { const g = folders().find(x => x.key === v); return g && { key, name: g.name, ids: sortIds(g.ids, 'title'), kind: 'folder' }; }
  return null;
}
const inner = () => document.documentElement.classList.toggle('inner', hasLayer('detail') || hasLayer('search'));
export function openDetail(key) {
  if (key === 'artists') { goPage('lib'); setLibView('artists'); return; }
  const d = resolve(key); if (!d) return;
  nav.detail = key;
  $('pgDetail').hidden = false;
  if (!hasLayer('detail')) pushLayer('detail', () => { nav.detail = null; $('pgDetail').hidden = true; inner(); });
  inner();
  $('pgDetail').scrollTop = 0;
  renderDetail();
}
export function renderDetail() {
  if (!nav.detail) return;
  const d = resolve(nav.detail);
  if (!d) { popLayer('detail'); return; }
  const dur = d.ids.reduce((a, id) => a + (tracks.get(id).duration || 0), 0);
  const art = d.kind === 'smart' ? `<span class="cv blank">${icon(d.icon)}</span>` : d.kind === 'folder' ? `<span class="cv blank">${icon('folder')}</span>` : d.kind === 'artist' ? coverFor(d.name, d.ids[0], 'round') : d.kind === 'album' ? cover(tracks.get(d.ids[0]), true) : mosaic(d.ids);
  $('detHead').innerHTML = `<div class="dhead"><div class="dart">${art}</div><div class="dtxt"><h2>${esc(d.name)}</h2><p>${esc([d.artist, plural(d.ids.length, 'canción', 'canciones') + (dur ? ', ' + fmtLong(dur) : '')].filter(Boolean).join('. '))}</p></div></div>
    ${d.ids.length ? `<div class="pair"><button class="btn accent" data-det="play">${icon('play')}Reproducir</button><button class="btn" data-det="shuffle">${icon('shuffle')}Aleatorio</button></div>` : ''}
    ${d.albums?.length ? `<div class="reel">${d.albums.map(a => `<button class="card" data-open="album:${esc(a.key)}">${cover(tracks.get(a.ids[0]))}<b>${esc(a.name)}</b></button>`).join('')}</div>` : ''}`;
  $('detMenu').hidden = !d.ids.length && d.kind !== 'list';
  $('detName').textContent = d.name;
  $('detEmpty').innerHTML = d.ids.length ? '' : empty('Nada por aquí todavía', d.empty || '');
  detailList.o.context = () => ({ list: d.list });
  detailList.set(d.ids);
  hydrate($('detHead'));
}
function detailMenu() {
  const d = resolve(nav.detail); if (!d) return;
  if (d.kind === 'list') { listMenu(d.list); return; }
  menu(d.name, [
    { icon: 'playnext', label: 'Reproducir a continuación', action: () => playNext(d.ids) },
    { icon: 'queue', label: 'Agregar al final de la cola', action: () => enqueue(d.ids) },
    { icon: 'listadd', label: 'Agregar todo a una lista', action: () => pickList(d.ids) },
  ]);
}
export function listMenu(p) {
  const ids = p.trackIds.filter(id => tracks.has(id));
  menu(p.name, [
    ids.length ? { icon: 'playnext', label: 'Reproducir a continuación', action: () => playNext(ids) } : null,
    ids.length ? { icon: 'queue', label: 'Agregar al final de la cola', action: () => enqueue(ids) } : null,
    ids.length > 1 ? { icon: 'drag', label: 'Cambiar el orden', action: () => orderSheet(p) } : null,
    ids.length > 1 ? { icon: 'sort', label: 'Ordenar por…', action: () => menu('Ordenar la lista por', SORTS.map(([k, l]) => ({ icon: 'sort', label: l, action: async () => { p.trackIds = sortIds(p.trackIds.filter(id => tracks.has(id)), k); await saveList(p); } }))) } : null,
    { icon: 'edit', label: 'Cambiar el nombre', action: async () => { const n = await askText('Cambiar el nombre', 'Nombre', p.name); if (n) { p.name = n; await saveList(p); } } },
    { icon: 'trash', label: 'Eliminar la lista', danger: true, action: async () => {
      if (!(await confirmBox('Eliminar lista', `Se elimina "${p.name}". Las canciones siguen en tu biblioteca.`, 'Eliminar'))) return;
      await deleteList(p); toast('Lista eliminada', 1600);
    } },
  ]);
}

/* ================= Búsqueda en todo ================= */
export function openSearch() {
  if (hasLayer('search')) return;
  if (hasLayer('detail')) popLayer('detail');
  $('pgSearch').hidden = false;
  pushLayer('search', () => { $('pgSearch').hidden = true; $('q').value = ''; $('q').blur(); inner(); });
  inner();
  runSearch();
  $('q').focus();
}
let qT;
function runSearch() {
  const q = $('q').value.trim(), box = $('foundTop');
  $('qClear').hidden = !q;
  if (!q) { box.innerHTML = empty('Busca en toda la app', 'Canciones, artistas, álbumes, listas, radios y YouTube.'); searchList.set([]); $('foundTitle').hidden = true; return; }
  const r = search(q), st = favStations().filter(s => norm(s.title).includes(norm(q)));
  box.innerHTML = '<ul class="rows">' +
    r.artists.slice(0, 4).map(a => item('artist:' + a.key, coverFor(a.name, a.ids[0], 'round'), a.name, 'Artista, ' + plural(a.ids.length, 'canción', 'canciones'))).join('') +
    r.albums.slice(0, 3).map(a => item('album:' + a.key, cover(tracks.get(a.ids[0])), a.name, 'Álbum' + (a.artist ? ' de ' + a.artist : ''))).join('') +
    r.lists.slice(0, 3).map(p => item('pl:' + p.id, mosaic(p.trackIds.filter(id => tracks.has(id))), p.name, 'Lista')).join('') +
    st.slice(0, 3).map(s => `<li class="row g"><button class="hit" data-station="${esc(s.id)}">${cover(s)}<span class="meta"><span class="tt">${esc(s.title)}</span><span class="ar">Radio</span></span></button></li>`).join('') +
    `<li class="row g"><button class="hit" data-ytq><span class="cv blank">${icon('yt')}</span><span class="meta"><span class="tt">Buscar en YouTube</span><span class="ar">${esc(q)}</span></span></button></li>` +
    `<li class="row g"><button class="hit" data-radioq><span class="cv blank">${icon('radio')}</span><span class="meta"><span class="tt">Buscar en radios</span><span class="ar">${esc(q)}</span></span></button></li></ul>`;
  hydrate(box);
  $('foundTitle').hidden = false;
  $('foundTitle').textContent = r.songs.length ? plural(r.songs.length, 'canción', 'canciones') : 'Ninguna canción tuya coincide';
  searchList.set(r.songs);
}

/* ================= Eventos ================= */
export function initPages() {
  const play = name => (k, ids) => playList(ids, k, typeof name === 'function' ? name() : name);
  songList = new VList($('songRows'), $('pgLib'), { play: (k, ids) => { const v = settings.libView; playList(ids, k, v === 'radios' ? 'Tus radios' : v === 'yt' ? 'YouTube guardado' : 'Canciones'); } });
  detailList = new VList($('detRows'), $('pgDetail'), { play: play(() => resolve(nav.detail)?.name || '') });
  searchList = new VList($('foundRows'), $('pgSearch'), { play: play('Búsqueda') });
  setNav({
    goArtist: k => { emit('closenow'); openDetail('artist:' + k); },
    goAlbum: t => { const a = albums().find(x => x.ids.includes(t.id)); if (a) { emit('closenow'); openDetail('album:' + a.key); } else toast('Solo tienes esta canción de ese álbum'); },
    saveOffline: t => emit('offline', t), watchVideo: t => emit('watch', t),
  });
  $('nav').addEventListener('click', e => { const b = e.target.closest('[data-nav]'); if (b) goPage(b.dataset.nav); });
  $('btnSearch').onclick = openSearch;
  $('detBack').onclick = () => popLayer('detail');
  $('detMenu').onclick = detailMenu;
  $('qBack').onclick = () => popLayer('search');
  $('qClear').onclick = () => { $('q').value = ''; runSearch(); $('q').focus(); };
  $('q').addEventListener('input', () => { clearTimeout(qT); qT = setTimeout(runSearch, 90); });
  $('q').addEventListener('keydown', e => { if (e.key === 'Enter') $('q').blur(); });
  $('libChips').addEventListener('click', e => { const b = e.target.closest('[data-view]'); if (b) setLibView(b.dataset.view); });
  $('btnSort').onclick = () => menu('Ordenar canciones por', SORTS.map(([k, l]) => ({ icon: 'sort', label: l, sel: settings.libSort === k, action: () => { settings.libSort = k; saveSettings(); $('pgLib').scrollTop = 0; renderLib(); } })));
  $('libPlay').onclick = () => playList(songList.ids, 0, 'Canciones');
  $('libShuffle').onclick = () => shuffleList(songList.ids, 'Canciones');
  $('libAdd').onclick = () => menu('Agregar música', [
    NATIVE ? { icon: 'scan', label: 'Volver a leer el teléfono', hint: 'Busca canciones nuevas o borradas', action: () => scanDevice() } : null,
    { icon: 'folder', label: 'Elegir archivos', hint: IOS_WEB ? 'Desde Archivos, iCloud Drive o USB' : 'Se guarda una copia dentro de la app', action: () => $('fileInput').click() },
  ]);
  $('fileInput').onchange = async e => { const f = [...e.target.files]; e.target.value = ''; await addFiles(f, nav.detail?.startsWith('pl:') ? playlist(nav.detail.slice(3)) : null); emit('imported'); };
  wireRail();

  document.addEventListener('click', async e => {
    const b = e.target.closest('[data-open],[data-do],[data-go],[data-play],[data-artist],[data-station],[data-det],[data-plmenu],[data-ytq],[data-radioq]'); if (!b) return;
    const d = b.dataset;
    if (d.open) openDetail(d.open);
    else if (d.artist) openDetail('artist:' + d.artist);
    else if (d.go) goPage(d.go);
    else if (d.play) { const c = COLLECTIONS[d.src], ids = c.ids(); playList(ids, Math.max(0, ids.indexOf(d.play)), c.name); }
    else if (d.station) { const ids = favStations().map(s => s.id); playList(ids, ids.indexOf(d.station), 'Tus radios'); }
    else if (d.plmenu) listMenu(playlist(d.plmenu));
    else if (d.det) { const r = resolve(nav.detail); if (r) d.det === 'play' ? playList(r.ids, 0, r.name) : shuffleList(r.ids, r.name); }
    else if ('ytq' in d) { const q = $('q').value.trim(); goPage('yt'); emit('ytsearch', q); }
    else if ('radioq' in d) { const q = $('q').value.trim(); goPage('radio'); emit('radiosearch', q); }
    else if (d.do === 'scan') { if (await scanDevice()) renderHome(); }
    else if (d.do === 'noinstall') { settings.installSeen = true; saveSettings(); renderHome(); }
    else if (d.do === 'add') $('fileInput').click();
    else if (d.do === 'shuffle') { const ids = songIds('songs'); ids.length ? shuffleList(ids, 'Canciones') : toast('Aún no hay canciones'); }
    else if (d.do === 'newlist') { const n = await askText('Nueva lista', 'Nombre de la lista', '', 'Crear lista'); if (n) { const p = await createList(n); openDetail('pl:' + p.id); } }
  });

  const lists = () => [songList, detailList, searchList];
  let last = null;
  on('track', () => { const ids = new Set([last, player.cur?.id]); last = player.cur?.id; lists().forEach(l => l.repaint(ids)); });
  on('favs', id => { lists().forEach(l => l.repaint(new Set([id]))); if (nav.detail === 'fav') renderDetail(); renderHome(); if (nav.page === 'lib' && settings.libView === 'lists') renderLib(); });
  on('art', id => { lists().forEach(l => l.repaint(new Set([id]))); renderHome(); });
  on('library', () => { renderHome(); renderLib(); renderDetail(); if (hasLayer('search')) runSearch(); });
  on('radios', () => { renderHome(); if (settings.libView === 'radios') renderLib(); });
  on('stats', () => { if (nav.page === 'home' && !document.hidden) renderHome(); });
  on('needmusic', () => { const ids = songIds('songs'); if (ids.length) shuffleList(ids, 'Canciones'); else { goPage('home'); toast('Agrega música o elige una radio'); } });
}
export const locateCurrent = () => { if (nav.page === 'lib' && settings.libView === 'songs' && player.cur) songList.scrollTo(player.cur.id); };
