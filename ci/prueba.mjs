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
  for (const name of ['Romántica', 'Moda 97', 'Radiomar', 'Nueva Q', 'Radio Oxígeno', 'Radio Corazón']) {
    await ev(`[...document.querySelectorAll('#radios li[data-rid]')].find(x=>x.textContent.includes('${name}')).querySelector('.hit').click()`);
    const seen = []; for (let k = 0; k < 9; k++) { await wait(3000); const n = await ev("(async()=>{const r=await Capacitor.nativePromise('RetroNative','radioMeta',{});return [r.title,__jc.player.cur.now||'',document.querySelector('#radios li.cur .ar')?.textContent]})()"); const x = JSON.stringify(n); if (seen[seen.length - 1] !== x) seen.push(x); }
    console.log('título', name, seen.join('  >  '));
    if (name === 'Romántica') { const u = await ev("__jc.engine.el.src"); const port = u.match(/:(\d+)\//)[1]; sh(`adb forward tcp:7777 tcp:${port}`); }
  }
  for (const id of ['6839e2376607bdf6b2fcde27', '6839e1c82cc4c480fcd318dd']) {
    const raw = execSync(`curl -sL -m 12 -D - -H 'Icy-MetaData: 1' -A 'Mozilla/5.0' https://mdstrm.com/audio/${id}/icecast.audio | strings -n 6 | grep -aiE "^icy|content-type|StreamTitle" | head -20 || true`, { encoding: 'utf8' }); console.log('señal directa', id, raw);
  }
  shot('8-radio');
} catch (e) { bad++; console.log('ERROR', e.stack); try { shot('error'); } catch {} }
console.log(ok, 'bien', bad, 'mal');
process.exit(0);
