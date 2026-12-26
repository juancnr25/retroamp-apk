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
  t('arranca', await ev("document.documentElement.classList.contains('ready')&&!document.querySelector('.crash')"));
  t('lee la música', (await ev("import('./js/library.js').then(m=>m.scanDevice())")) === 6);
  await ev("__jc.goPage('radio')"); await wait(9000);
  const M = "[__jc.player.status||'', __jc.engine.el.paused?0:__jc.engine.el.currentTime]";
  await radioTest(ev, '3.0', M);
  await ev("[...document.querySelectorAll('#radios li[data-rid]')].find(x=>x.textContent.includes('Romántica')).querySelector('.hit').click()"); await wait(16000);
  let r = await ev("(()=>{const P=__jc.player,e=__jc.engine.el;return {src:e.src.slice(0,40),t:e.currentTime,now:P.cur.now,raw:P.raw,fila:document.querySelector('#radios li.cur .ar')?.textContent,n:__jc.engine.decks[__jc.engine.active].n}})()");
  t('radio por el servidor interno, con sonido medido', /127\.0\.0\.1/.test(r.src) && r.t > 5 && r.n > 3, r); shot('8-radio');
  const c = sh('adb shell cmd media_session dispatch pause'); await wait(1500); t('pausa de radio desde el sistema', await ev('__jc.engine.el.paused')); sh('adb shell cmd media_session dispatch play'); await wait(7000); t('retoma la radio en vivo', await ev('!__jc.engine.el.paused&&__jc.engine.el.currentTime>0.5'));
  sh('adb shell input keyevent 26'); await wait(25000); const a1 = await ev('__jc.engine.el.currentTime'); await wait(5000); const a2 = await ev('__jc.engine.el.currentTime'); t('radio sigue con la pantalla apagada', a2 - a1 > 4, [a1, a2]);
  sh('adb shell input keyevent 224; adb shell wm dismiss-keyguard'); await wait(1500);
  await ev("__jc.goPage('lib')"); await wait(800); await ev("document.querySelector('#songRows li .meta').click()"); await wait(4000); s0: { const s = await ev(S); t('de radio a canción', !s.paused && s.t > 1 && /media\?/.test(s.src), s); }
  sh('adb shell cmd media_session dispatch next'); await wait(3000); { const s = await ev(S); t('siguiente', s.pos === 1 && !s.paused, s); }
  await ev("document.querySelector('.mini-open').click()"); await wait(1500); shot('4-reproductor');
} catch (e) { bad++; console.log('ERROR', e.stack); try { shot('error'); } catch {} }
console.log(ok, 'bien', bad, 'mal');
process.exit(0);
