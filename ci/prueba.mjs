import { execSync } from 'node:child_process';
import { createRequire } from 'node:module';
import fs from 'node:fs';
const WebSocket = createRequire(import.meta.url)('/tmp/ws/node_modules/ws');
const sh = c => { try { return execSync(c, { encoding: 'utf8', maxBuffer: 1e8 }); } catch (e) { return String(e.stdout || '') + String(e.stderr || ''); } };
const wait = ms => new Promise(r => setTimeout(r, ms));
let ok = 0, bad = 0;
const t = (n, c, x = '') => { c ? ok++ : bad++; console.log(c ? 'OK   ' : 'FALLA', n, x === '' ? '' : JSON.stringify(x)); };
const shot = n => { const b = execSync('adb exec-out screencap -p', { maxBuffer: 1e8 }); fs.writeFileSync('ci/salida/' + n + '.png', b); };
async function connect() {
  const pid = sh('adb shell pidof com.jc.retroamp').trim().split(' ')[0];
  if (!pid) throw new Error('la app no está en marcha');
  sh(`adb forward tcp:9222 localabstract:webview_devtools_remote_${pid}`);
  for (let i = 0; i < 20; i++) { try { const l = await (await fetch('http://127.0.0.1:9222/json')).json(); const pg = l.find(x => x.type === 'page'); if (pg) {
    const ws = new WebSocket(pg.webSocketDebuggerUrl.replace('localhost', '127.0.0.1')); await new Promise((r, j) => { ws.on('open', r); ws.on('error', j); });
    let id = 0; const pend = new Map(); ws.on('message', m => { const d = JSON.parse(m); if (pend.has(d.id)) { pend.get(d.id)(d); pend.delete(d.id); } });
    return async e => { const d = await new Promise(r => { const k = ++id; pend.set(k, r); ws.send(JSON.stringify({ id: k, method: 'Runtime.evaluate', params: { expression: e, awaitPromise: true, returnByValue: true, userGesture: true } })); }); if (d.result?.exceptionDetails) throw new Error(JSON.stringify(d.result.exceptionDetails).slice(0, 400)); return d.result?.result?.value; };
  } } catch (e) { } await wait(1500); }
  throw new Error('sin conexión con el WebView');
}
const S = `(()=>{const P=__jc.player,E=__jc.engine;return {t:+E.el.currentTime.toFixed(2),paused:E.el.paused,pos:P.pos,q:P.queue.length,cur:P.cur&&__jc.info(P.cur).title,ar:P.cur&&__jc.info(P.cur).artist,loading:P.loading,status:P.status,src:E.el.src.slice(0,60),active:E.active}})()`;
const radioTest = async (ev, tag, meta) => {
  for (const [name, id] of [['Romántica', 0], ['Moda 97', 0], ['Radio Oxígeno', 0], ['Radio Planeta', 0]]) {
    await ev(`(()=>{const li=[...document.querySelectorAll('#radios li[data-rid]')].find(x=>x.textContent.includes('${name}'));(li.querySelector('.hit')||li.querySelector('.meta')).click()})()`);
    const t0 = Date.now(), seen = []; let ok1 = 0;
    while (Date.now() - t0 < 40000) { await wait(250); const [m, c] = await ev(meta); const k = (m.match(/\((\d+ de \d+)\)|modo simple/) || [])[0]; if (k && !seen.includes(k)) seen.push(k); if (c > 0.5) { ok1 = 1; break; } }
    console.log(`  radio ${tag} ${name}: ${ok1 ? 'suena' : 'NO SUENA'} en ${((Date.now() - t0) / 1000).toFixed(1)} s, intentos ${seen.join(' ')}`);
    await wait(1500);
  }
};
try {
  let ev = await connect();
  // ---- 2.3.0 instalada y con datos ----
  t('2.3.0 abierta', await ev('!!window.__retroamp'));
  await ev("document.getElementById('btnScan').click()"); await wait(4000);
  await ev("document.querySelector('[data-tab=radio]').click()"); await wait(12000);
  await radioTest(ev, '2.3.0', "[document.getElementById('marquee').textContent, document.getElementById('audio').paused?0:document.getElementById('audio').currentTime]");
  await ev("(()=>{const li=document.querySelectorAll('#radios li[data-rid]')[2];li.querySelector('[data-fav]').click();__retroamp.engine.update({bass:4,volume:.6})})()"); await wait(500);
  await ev("document.querySelector('[data-tab=lib]').click()"); await wait(500); await ev("document.querySelector('#tracks li .meta').click()"); await wait(7000);
  const v0 = await ev("(()=>{const r=__retroamp;return {n:[...r.tracks.values()].filter(x=>x.kind==='device').length,fav:r.settings().radioFavs.map(x=>x.title),bass:r.engine.s.bass,cur:r.player.cur&&r.player.cur.id,t:document.getElementById('audio').currentTime}})()"); console.log('antes', JSON.stringify(v0));
  sh('adb shell input keyevent 3'); await wait(2500);
  // ---- se instala la 3.0 encima ----
  console.log(sh('adb install -r JcMUsiC.apk').trim(), '|', sh('adb shell dumpsys package com.jc.retroamp | grep -E "versionName|versionCode"').trim().replace(/\s+/g, ' '));
  sh('adb shell am start -W -n com.jc.retroamp/.MainActivity'); await wait(12000); ev = await connect(); await wait(1500);
  const v1 = await ev("(()=>({n:[...__jc.tracks.values()].filter(x=>x.kind==='device').length,fav:__jc.settings.radioFavs.map(x=>x.title),bass:__jc.engine.s.bass,cur:__jc.player.cur&&__jc.player.cur.id,t:__jc.player.resumeAt,folder:[...__jc.tracks.values()].filter(x=>x.folder).length}))()"); console.log('después', JSON.stringify(v1));
  t('actualiza encima y conserva canciones, radio favorita, graves y canción', v1.n === v0.n && v1.n === 6 && v1.fav.join() === v0.fav.join() && v1.fav.length === 1 && v1.bass === 4 && v1.cur === v0.cur, v1.t);
  shot('1-actualizada'); await ev("__jc.goPage('radio')"); await wait(5000);
  await radioTest(ev, '3.0', "[__jc.player.status||'', __jc.engine.el.paused?0:__jc.engine.el.currentTime]"); shot('8-radio');
  t('carátula real por redirecciones', (await ev("import('./js/core.js').then(m=>m.getBlob('https://coverartarchive.org/release-group/1b022e01-4da6-387b-8658-8678046e4cef/front-500')).then(b=>b.size).catch(e=>'error '+e.message)")) > 5000, await ev("import('./js/core.js').then(m=>m.getBlob('https://coverartarchive.org/release-group/1b022e01-4da6-387b-8658-8678046e4cef/front-250')).then(b=>b.size).catch(e=>'error '+e.message)"));
  await ev("import('./js/library.js').then(async m=>{const x=[...__jc.tracks.values()].find(t=>/Tema 1/.test(t.title));await m.editTrack(x,{title:'Billie Jean',artist:'Michael Jackson',album:''});window.__x=x})");
  console.log('MusicBrainz completo', await ev("import('./js/art.js').then(m=>m.findArt(__x))"));
} catch (e) { bad++; console.log('ERROR', e.stack); try { shot('error'); } catch {} }
console.log(ok, 'bien', bad, 'mal');
process.exit(0);
