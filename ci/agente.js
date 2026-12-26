(() => {
  const id = Math.random().toString(36).slice(2, 7), errs = []; window.__errs = errs;
  addEventListener('error', e => errs.push(String(e.message))); addEventListener('unhandledrejection', e => errs.push('promesa ' + String(e.reason)));
  for (const k of ['warn', 'error']) { const o = console[k]; console[k] = (...a) => { errs.push(k + ' ' + a.map(String).join(' ').slice(0, 200)); o.apply(console, a); }; }
  const post = (p, o) => fetch(p, { method: 'POST', body: JSON.stringify(o) }).catch(() => {});
  const buf = new Float32Array(2048);
  window.__state = () => { const j = window.__jc; if (!j) return { listo: 0 }; const E = j.engine, P = j.player; let pk = 0; if (E.ctx) { E.analyser.getFloatTimeDomainData(buf); for (const v of buf) pk = Math.max(pk, Math.abs(v)); }
    const els = E.els || []; return { listo: document.documentElement.classList.contains('ready') ? 1 : 0, sa: !!navigator.standalone, oculto: document.hidden, ctx: E.ctx?.state, ct: E.ctx ? +E.ctx.currentTime.toFixed(1) : 0, mae: !!E.maestro, pk: +pk.toFixed(3), pos: P.pos, act: E.active, els: els.map(e => (e.paused ? 'p' : 's') + e.currentTime.toFixed(1)).join(' '), tema: P.cur ? j.info(P.cur).title : '' }; };
  let last = ''; setInterval(() => { const s = window.__state(); const k = JSON.stringify(s); if (k !== last) { last = k; post('/st', { id, ...s }); } }, 500);
  (async () => { for (;;) { try { const c = await (await fetch('/cmd?id=' + id + '&sa=' + (navigator.standalone ? 1 : 0))).json(); if (c.js) { let v; try { v = await (0, eval)('(async()=>{' + c.js + '})()'); } catch (e) { v = { error: String(e) }; } await post('/res', { n: c.n, v: v === undefined ? null : v }); } } catch { await new Promise(r => setTimeout(r, 400)); } } })();
})();
