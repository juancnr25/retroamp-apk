// JcMUsiC · Piezas compartidas: fila de canción, lista larga fluida, menú de canción, selección múltiple y ordenar arrastrando
import { $, esc, fmt, fmtSize, plural, toast, buzz, settings, emit, on } from './core.js';
import { icon, openSheet, closeSheet, pushLayer, popLayer, hasLayer } from './ui.js';
import { menu, askText, askForm, confirmBox, infoBox } from './dialogs.js';
import { tracks, lib, info, sub, primary, isFavTrack, toggleFavTrack, removeTracks, editTrack, createList, addToList, saveList, toggleStation } from './library.js';
import { cover, hydrate, setArt, findArt } from './art.js';
import { player, playNext, enqueue, playList, isPlaying } from './player.js';

/* ================= Fila de canción ================= */
export const ROW_H = 64;
export function rowHtml(t, i, o = {}) {
  const n = info(t), cur = player.cur?.id === t.id, live = t.kind === 'radio';
  const right = live ? '' : t.duration ? fmt(t.duration) : '';
  return `${cover(t)}<span class="meta"><span class="tt">${esc(n.title)}</span><span class="ar">${isFavTrack(t.id) && !o.noFav ? icon('hearton', 'mini-fav') : ''}${esc(o.sub ? o.sub(t) : sub(t))}</span></span>
    <span class="d">${esc(right)}</span><button class="m" data-menu aria-label="Opciones de ${esc(n.title)}">${icon('more')}</button>${cur ? '<span class="eqmini"><i></i><i></i><i></i></span>' : ''}`;
}

/* ================= Lista larga =================
   Solo existen en pantalla las filas visibles: 500 o 5000 canciones se desplazan igual de fluido. */
export class VList {
  constructor(ul, scroller, o) {
    this.ul = ul; this.sc = scroller; this.o = o; this.ids = []; this.live = new Map(); this.sel = null;
    ul.classList.add('vlist');
    this._on = () => this.draw();
    scroller.addEventListener('scroll', this._on, { passive: true });
    this.ro = new ResizeObserver(this._on); this.ro.observe(scroller);
    ul.addEventListener('click', e => this._click(e));
    ul.addEventListener('contextmenu', e => { const li = e.target.closest('li'); if (li) { e.preventDefault(); this._long(+li.dataset.k); } });
    wireLongPress(ul, li => this._long(+li.dataset.k));
  }
  set(ids) {
    this.ids = ids;
    this.ul.style.height = ids.length * ROW_H + 'px';
    for (const li of this.live.values()) li.remove();
    this.live.clear();
    this.draw();
  }
  draw() {
    if (!this.ul.offsetParent) return;
    const top = this.ul.getBoundingClientRect().top - this.sc.getBoundingClientRect().top, h = this.sc.clientHeight;
    const a = Math.max(0, Math.floor(-top / ROW_H) - 4), b = Math.min(this.ids.length, Math.ceil((h - top) / ROW_H) + 4);
    for (const [k, li] of this.live) if (k < a || k >= b) { li.remove(); this.live.delete(k); }
    const frag = document.createDocumentFragment();
    for (let k = a; k < b; k++) if (!this.live.has(k)) { const li = this.make(k); if (li) { this.live.set(k, li); frag.appendChild(li); } }
    if (frag.childNodes.length) { hydrate(frag); this.ul.appendChild(frag); hydrate(this.ul); }
  }
  make(k) {
    const t = tracks.get(this.ids[k]); if (!t) return null;
    const li = document.createElement('li');
    li.className = 'row'; li.dataset.k = k; li.dataset.id = t.id;
    li.style.transform = `translateY(${k * ROW_H}px)`;
    this.paint(li, t, k);
    return li;
  }
  paint(li, t, k) {
    li.classList.toggle('cur', player.cur?.id === t.id);
    li.classList.toggle('sel', !!select.on && select.ids.has(t.id));
    li.innerHTML = rowHtml(t, k, this.o);
  }
  // Vuelve a pintar solo las filas indicadas (cambio de canción, favorita, carátula)
  repaint(ids = null) {
    for (const [k, li] of this.live) { const t = tracks.get(this.ids[k]); if (t && (!ids || ids.has(t.id))) this.paint(li, t, k); }
    hydrate(this.ul);
  }
  _click(e) {
    const li = e.target.closest('li.row'); if (!li) return;
    const k = +li.dataset.k, id = this.ids[k];
    if (select.on) { select.toggle(id); return; }
    if (e.target.closest('[data-menu]')) { trackMenu(id, this.o.context?.()); return; }
    this.o.play(k, this.ids);
  }
  _long(k) { const t = tracks.get(this.ids[k]); if (!t || t.kind === 'radio' || select.on) return; buzz(18); select.start(this, t.id); }
  scrollTo(id) {
    const k = this.ids.indexOf(id); if (k < 0) return false;
    const top = this.ul.getBoundingClientRect().top - this.sc.getBoundingClientRect().top + this.sc.scrollTop;
    this.sc.scrollTo({ top: Math.max(0, top + k * ROW_H - this.sc.clientHeight / 2 + ROW_H), behavior: 'auto' });
    this.draw();
    return true;
  }
}
export function wireLongPress(ul, fn) {
  let t = null, x = 0, y = 0;
  ul.addEventListener('pointerdown', e => {
    const li = e.target.closest('li.row'); if (!li || e.target.closest('button') || e.pointerType === 'mouse') return;
    x = e.clientX; y = e.clientY;
    t = setTimeout(() => { t = null; swallow(); fn(li); }, 480);
  });
  const off = () => { clearTimeout(t); t = null; };
  ul.addEventListener('pointermove', e => { if (t && (Math.abs(e.clientX - x) > 9 || Math.abs(e.clientY - y) > 9)) off(); });
  ul.addEventListener('pointerup', off); ul.addEventListener('pointercancel', off);
}
// El toque que termina una pulsación larga no debe contar como clic
function swallow() {
  const k = e => { e.stopPropagation(); e.preventDefault(); };
  document.addEventListener('click', k, { capture: true, once: true });
  setTimeout(() => document.removeEventListener('click', k, true), 700);
}

/* ================= Selección múltiple ================= */
export const select = {
  on: false, ids: new Set(), list: null,
  start(list, id) { this.on = true; this.list = list; this.ids = new Set([id]); document.documentElement.classList.add('selecting'); pushLayer('select', () => this._end()); this.show(); },
  toggle(id) { this.ids.has(id) ? this.ids.delete(id) : this.ids.add(id); if (!this.ids.size) this.stop(); else this.show(); },
  all() { this.ids = new Set(this.list.ids); this.show(); },
  show() { $('selCount').textContent = plural(this.ids.size, 'canción', 'canciones'); $('selBar').hidden = false; this.list.repaint(); },
  stop() { if (this.on) popLayer('select'); },
  _end() { this.on = false; this.ids.clear(); document.documentElement.classList.remove('selecting'); $('selBar').hidden = true; this.list?.repaint(); },
  picked() { return this.list.ids.filter((id, i, a) => this.ids.has(id) && a.indexOf(id) === i); },
};
export function wireSelection() {
  $('selBar').addEventListener('click', async e => {
    const b = e.target.closest('[data-sel]'); if (!b) return;
    const ids = select.picked(), ctx = select.list.o.context?.();
    const act = b.dataset.sel;
    if (act === 'all') { select.all(); return; }
    if (act === 'close') { select.stop(); return; }
    select.stop();
    setTimeout(async () => {
      if (act === 'play') playList(ids, 0, 'Selección');
      else if (act === 'more') menu(plural(ids.length, 'canción', 'canciones'), [
        { icon: 'playnext', label: 'Reproducir a continuación', action: () => playNext(ids) },
        { icon: 'queue', label: 'Agregar al final de la cola', action: () => enqueue(ids) },
        { icon: 'heart', label: 'Agregar a favoritas', action: async () => { for (const id of ids) await toggleFavTrack(id, true); toast('Agregadas a favoritas', 1600); } },
        ctx?.list ? { icon: 'close', label: 'Quitar de esta lista', action: async () => { const s = new Set(ids); ctx.list.trackIds = ctx.list.trackIds.filter(x => !s.has(x)); await saveList(ctx.list); } } : null,
        { icon: 'trash', label: 'Quitar de la biblioteca', danger: true, action: () => askRemove(ids) },
      ]);
      else if (act === 'list') pickList(ids);
    }, 40);
  });
}

/* ================= Menú de una canción ================= */
export let goArtist = () => {}, goAlbum = () => {}, saveOffline = () => {}, watchVideo = () => {};
export const setNav = o => { ({ goArtist, goAlbum, saveOffline, watchVideo } = o); };

async function askRemove(ids) {
  const phone = ids.every(id => tracks.get(id)?.kind === 'device');
  const ok = await confirmBox(ids.length === 1 ? 'Quitar de la biblioteca' : `Quitar ${ids.length} canciones`, phone
    ? 'JcMUsiC deja de mostrarlas. Los archivos siguen en tu teléfono y puedes recuperarlas en Ajustes.'
    : 'Se borran las copias guardadas en JcMUsiC. Los archivos propios del teléfono no se tocan. No se puede deshacer.', 'Quitar');
  if (ok) { await removeTracks(ids); toast(ids.length === 1 ? 'Canción quitada' : 'Canciones quitadas', 1800); }
}
export function pickList(ids) {
  menu('Agregar a una lista', [
    { icon: 'plus', label: 'Nueva lista', action: async () => {
      const name = await askText('Nueva lista', 'Nombre de la lista', '', 'Crear lista');
      if (name) { await createList(name, ids); toast(`Lista "${name}" creada`); }
    } },
    ...lib.playlists.map(p => ({ icon: 'playlist', label: p.name, hint: plural(p.trackIds.length, 'canción', 'canciones'), action: async () => {
      const fresh = ids.filter(id => !p.trackIds.includes(id));
      if (!fresh.length) { toast(ids.length === 1 ? 'Ya estaba en ' + p.name : 'Todas estaban en ' + p.name); return; }
      await addToList(p, fresh); toast('Agregada a ' + p.name);
    } })),
  ]);
}
export const trackHead = t => `<div class="mhead">${cover(t)}<span class="meta"><b>${esc(info(t).title)}</b><small>${esc(sub(t))}</small></span></div>`;
export function trackMenu(id, ctx = {}) {
  const t = tracks.get(id); if (!t) return;
  if (t.kind === 'radio') {
    hydrate(menu(t.title, [{ icon: 'staron', label: 'Quitar de tus radios', danger: true, action: () => toggleStation(id) }], trackHead(t)));
    return;
  }
  const n = info(t), online = t.kind === 'yt', fav = isFavTrack(id), playing = player.cur?.id === id;
  hydrate(menu(n.title, [
    playing ? null : { icon: 'playnext', label: 'Reproducir a continuación', action: () => playNext([id]) },
    playing ? null : { icon: 'queue', label: 'Agregar al final de la cola', action: () => enqueue([id]) },
    { icon: fav ? 'hearton' : 'heart', label: fav ? 'Quitar de favoritas' : 'Agregar a favoritas', action: () => toggleFavTrack(id) },
    { icon: 'listadd', label: 'Agregar a una lista', action: () => pickList([id]) },
    ctx.list ? { icon: 'close', label: 'Quitar de esta lista', action: async () => {
      const at = ctx.list.trackIds.indexOf(id); if (at < 0) return;
      ctx.list.trackIds.splice(at, 1); await saveList(ctx.list);
      toast('Quitada de ' + ctx.list.name, 4000, { label: 'Deshacer', run: async () => { ctx.list.trackIds.splice(at, 0, id); await saveList(ctx.list); } });
    } } : null,
    n.key ? { icon: 'person', label: 'Ver más de ' + primary(n.artist), action: () => goArtist(n.key) } : null,
    n.album && !online ? { icon: 'disc', label: 'Ver el álbum', hint: n.album, action: () => goAlbum(t) } : null,
    t.ytId ? { icon: 'film', label: 'Ver el video', action: () => watchVideo(t) } : null,
    online ? { icon: 'download', label: 'Guardar para escuchar sin internet', action: () => saveOffline(t) } : null,
    online ? null : { icon: 'edit', label: 'Editar título, artista y carátula', action: () => editSheet(t) },
    { icon: 'info', label: 'Información del archivo', action: () => showInfo(t) },
    online ? null : { icon: 'trash', label: 'Quitar de la biblioteca', danger: true, action: () => askRemove([id]) },
  ], trackHead(t)));
}
function editSheet(t) {
  menu('Editar', [
    { icon: 'edit', label: 'Título, artista y álbum', action: async () => {
      const n = info(t);
      const r = await askForm('Editar datos', [{ key: 'title', label: 'Título', value: n.title }, { key: 'artist', label: 'Artista', value: n.artist }, { key: 'album', label: 'Álbum', value: n.album }]);
      if (r) { await editTrack(t, r); toast('Datos guardados', 1600); }
    } },
    { icon: 'image', label: 'Elegir una imagen', action: () => {
      const f = document.createElement('input'); f.type = 'file'; f.accept = 'image/*';
      f.onchange = async () => { if (!f.files[0]) return; try { await setArt(t, f.files[0]); toast('Carátula guardada', 1600); } catch { toast('No se pudo leer esa imagen'); } };
      f.click();
    } },
    settings.online ? { icon: 'search', label: 'Buscar la carátula en internet', action: async () => {
      toast('Buscando la carátula…', 15000); t.artTried = 0;
      toast(await findArt(t) ? 'Carátula encontrada' : t.hasArt || t.hasCover ? 'La canción ya tiene carátula' : 'No encontré una carátula segura para este tema', 3000);
    } } : null,
    t.uTitle || t.uArtist !== undefined ? { icon: 'refresh', label: 'Volver a los datos del archivo', action: async () => { delete t.uTitle; delete t.uArtist; delete t.uAlbum; await editTrack(t, { artist: undefined, album: undefined }); } } : null,
  ]);
}
function showInfo(t) {
  const n = info(t), s = lib.stats[t.id];
  infoBox('Información', [
    ['Título', n.title], ['Artista', n.artist], ['Álbum', n.album], ['Archivo', t.name], ['Carpeta', t.folder],
    ['Origen', t.kind === 'yt' ? 'YouTube en línea' : t.kind === 'device' ? 'Teléfono' : t.ytId ? 'YouTube guardado' : 'Importado'],
    ['Formato', t.converted ? 'FLAC convertido desde ' + (t.ext || '?').toUpperCase() : (t.ext || t.mime || '').toUpperCase()],
    ['Duración', t.duration ? fmt(t.duration) : ''], ['Tamaño', t.size ? fmtSize(t.size) : ''],
    ['Calidad', t.size && t.duration ? Math.round(t.size * 8 / t.duration / 1000) + ' kbps' : ''],
    ['Sonoridad', Number.isFinite(t.lufs) ? `${t.lufs.toFixed(1)} LUFS aproximados` : ''],
    ['Escuchada', s ? plural(s.n, 'vez', 'veces') : ''],
  ]);
}

/* ================= Hoja con orden arrastrable (cola y listas) ================= */
export function dragList(ul, { move, remove }) {
  let li = null, from = 0, to = 0, y0 = 0, rowH = ROW_H, scT = null;
  const sc = ul.closest('.sheet-body') || ul.parentElement;
  const rows = () => [...ul.querySelectorAll('li.row')];
  let s0 = 0, lastY = 0;
  const place = () => {
    const dy = lastY - y0 + sc.scrollTop - s0, all = rows();
    li.style.transform = `translateY(${dy}px)`;
    to = Math.max(0, Math.min(all.length - 1, from + Math.round(dy / rowH)));
    all.forEach((r, k) => { if (r !== li) r.style.transform = k > from && k <= to ? `translateY(${-rowH}px)` : k < from && k >= to ? `translateY(${rowH}px)` : ''; });
  };
  ul.addEventListener('pointerdown', e => {
    const h = e.target.closest('[data-drag]'); if (!h) return;
    e.preventDefault();
    li = h.closest('li.row'); const all = rows(); from = to = all.indexOf(li); y0 = lastY = e.clientY; s0 = sc.scrollTop; rowH = li.offsetHeight;
    h.setPointerCapture(e.pointerId); li.classList.add('dragging'); ul.classList.add('sorting'); buzz(12);
    scT = setInterval(() => {
      const r = sc.getBoundingClientRect(), edge = 56;
      const v = lastY < r.top + edge ? -9 : lastY > r.bottom - edge ? 9 : 0;
      if (v) { sc.scrollTop += v; place(); }
    }, 16);
  });
  ul.addEventListener('pointermove', e => { if (!li) return; lastY = e.clientY; place(); });
  const end = () => {
    if (!li) return;
    clearInterval(scT); li.classList.remove('dragging'); ul.classList.remove('sorting');
    rows().forEach(r => { r.style.transform = ''; });
    li = null;
    if (from !== to) move(from, to);
  };
  ul.addEventListener('pointerup', end); ul.addEventListener('pointercancel', end);
  ul.addEventListener('click', e => { const b = e.target.closest('[data-rm]'); if (b) remove(rows().indexOf(b.closest('li.row'))); });
}
export function dragRow(t, extra = '') {
  const n = info(t);
  return `<li class="row drag${extra}" data-id="${esc(t.id)}"><button class="m" data-drag aria-label="Arrastrar para ordenar">${icon('drag')}</button>${cover(t)}<span class="meta"><span class="tt">${esc(n.title)}</span><span class="ar">${esc(sub(t))}</span></span><button class="m" data-rm aria-label="Quitar">${icon('close')}</button></li>`;
}
let orderList = null;
export function orderSheet(p) {
  orderList = p;
  $('orderTitle').textContent = p.name;
  const draw = () => { const ul = $('orderRows'); ul.innerHTML = p.trackIds.filter(id => tracks.has(id)).map(id => dragRow(tracks.get(id))).join(''); hydrate(ul); };
  orderDraw = draw; draw();
  openSheet($('sheetOrder'));
}
let orderDraw = () => {};
export function wireOrder() {
  dragList($('orderRows'), {
    move: async (a, b) => { const p = orderList; p.trackIds = p.trackIds.filter(id => tracks.has(id)); const [x] = p.trackIds.splice(a, 1); p.trackIds.splice(b, 0, x); orderDraw(); await saveList(p); },
    remove: async i => { const p = orderList; p.trackIds = p.trackIds.filter(id => tracks.has(id)); p.trackIds.splice(i, 1); orderDraw(); await saveList(p); },
  });
}
export { hasLayer, closeSheet };
