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
try {
  let ev = await connect();
  console.log('UA', await ev('navigator.userAgent'));
  t('arranca', await ev("document.documentElement.classList.contains('ready')&&!document.querySelector('.crash')"));
  t('medidas', (await ev('document.documentElement.scrollWidth<=innerWidth')), await ev('[innerWidth,innerHeight,devicePixelRatio]'));
  const n = await ev("import('./js/library.js').then(m=>m.scanDevice())"); t('lee la música del teléfono', n >= 5, n);
  await wait(1500); shot('2-inicio-lleno');
  console.log(await ev('JSON.stringify([...__jc.tracks.values()].map(x=>[x.artist,x.title,__jc.info(x).artist,__jc.info(x).title,x.folder,x.track,x.mod]))'));
  await ev("import('./js/player.js').then(m=>{const ids=[...__jc.tracks.keys()].sort();m.playList(ids,0,'Prueba')})"); await wait(4000);
  let s = await ev(S); t('reproduce por el servidor interno', !s.paused && s.t > 1 && s.src.includes('/media?'), s);
  const vis = `(()=>{const h=innerHeight,r=[...document.querySelectorAll('#radios li[data-rid]')].filter(x=>{const b=x.getBoundingClientRect();return b.top>0&&b.bottom<h});return [r.length,r.filter(x=>x.querySelector('.cv.has')).length]})()`;
  await ev("__jc.goPage('radio')"); await wait(12000); let v = await ev(vis); t('logos en la lista de radios', v[1] >= v[0] * 0.5, v); shot('8-radio');
  await ev("window.__li=[...document.querySelectorAll('#radios li[data-rid]')].find(x=>x.textContent.includes('Romántica'));__li.querySelector('.hit').click()"); await wait(9000);
  t('radio suena y la fila se actualiza sin redibujar', await ev("__li.isConnected&&__li.classList.contains('cur')&&__jc.engine.el.currentTime>1"), await ev("[__li.querySelector('.ar').textContent,__jc.engine.el.currentTime]")); shot('8-radio-suena');
  await ev("[...document.querySelectorAll('#radios li[data-rid]')].find(x=>x.textContent.includes('Moda 97')).querySelector('.hit').click()"); await wait(8000);
  t('cambia de radio', await ev("!__li.classList.contains('cur')&&/Moda/.test(__jc.player.cur.title)&&__jc.engine.el.currentTime>1"), await ev("__jc.player.cur.title"));
  await ev("document.getElementById('pgRadio').scrollTop=6000"); await wait(6000); console.log('logos más abajo', JSON.stringify(await ev(vis)));
  await ev("import('./js/player.js').then(m=>m.togglePlay())"); await wait(800); t('radio en pausa', await ev('__jc.engine.el.paused'));
  // letra y carátula con los servicios reales
  await ev("import('./js/library.js').then(async m=>{const x=[...__jc.tracks.values()].find(t=>/Tema 1/.test(t.title));await m.editTrack(x,{title:'Billie Jean',artist:'Michael Jackson',album:''});window.__x=x})");
  console.log('carátula real', await ev("import('./js/art.js').then(m=>m.findArt(__x))"));
  console.log('letra real', await ev("import('./js/lyrics.js').then(async m=>{__x.duration=294;const r=await m.lyricsFor(__x);return [r.state,(r.lines||[]).length,r.message||'']})"));
  await ev("__jc.goPage('lib')"); await wait(2000); shot('3-biblioteca');
  // YouTube: sin yt-dlp (el emulador no ejecuta binarios ARM) debe caer al cliente directo o explicar el error
  await ev("__jc.goPage('yt')"); await ev("(()=>{document.getElementById('ytQuery').value='cumbia amazonica';document.getElementById('ytForm').requestSubmit()})()"); await wait(9000);
  await ev("document.querySelector('#ytResults [data-act=play]')?.click()"); let y; const y0 = Date.now(); for (let k = 0; k < 75; k++) { await wait(2000); y = await ev(S); if (!y.loading) break; }
  console.log('YT', Math.round((Date.now() - y0) / 1000) + ' s', JSON.stringify(y), await ev("document.getElementById('ytStatus').textContent"), '|', await ev("document.getElementById('toast').textContent"));
} catch (e) { bad++; console.log('ERROR', e.stack); try { shot('error'); } catch {} }
console.log(ok, 'bien', bad, 'mal');
process.exit(0);
