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
  const disp = async (k, w = 3000) => { const t0 = Date.now(); const o = sh('adb shell cmd media_session dispatch ' + k); const ms = Date.now() - t0; await wait(w); return { ...(await ev(S)), ms, o: o.trim().slice(0, 80) }; };
  sh('adb shell input keyevent 26'); await wait(4000);
  console.log('pantalla', sh('adb shell dumpsys power | grep mWakefulness=').trim());
  let p0 = (await ev(S)).pos;
  s = await disp('next'); t('pantalla apagada: siguiente', s.pos === p0 + 1 && !s.paused, s);
  s = await disp('pause'); t('pantalla apagada: pausa', s.paused, s);
  await wait(12000); s = await disp('play'); t('pantalla apagada: reproducir tras 12 s en pausa', !s.paused, s);
  s = await disp('play-pause'); t('pantalla apagada: botón de audífono pausa', s.paused, s); s = await disp('play-pause'); t('pantalla apagada: botón de audífono sigue', !s.paused, s);
  await ev('__jc.engine.el.currentTime=1'); await wait(300); s = await disp('previous'); t('pantalla apagada: anterior', s.pos === p0, s);
  console.log('reposo profundo', sh('adb shell dumpsys battery unplug; adb shell dumpsys deviceidle force-idle').trim()); await wait(20000);
  s = await ev(S); t('reposo profundo: sigue sonando', !s.paused && s.t > 18, s);
  await ev("(()=>{const e=__jc.engine.el;e.currentTime=e.duration-6})()"); await wait(11000); s = await ev(S); t('reposo profundo: pasa a la próxima', s.pos === p0 + 1 && !s.paused && s.t > 2, s);
  s = await disp('next'); t('reposo profundo: siguiente', s.pos === p0 + 2, s);
  const c0 = Date.now(); console.log('tecla inyectada con pantalla apagada:', JSON.stringify(sh('adb shell input keyevent 87').trim().slice(0, 200)), Date.now() - c0, 'ms');
  console.log(sh('adb logcat -d').split('\n').filter(l => /event media|dropped|Dropping|no focused window/i.test(l)).slice(-12).join('\n'));
} catch (e) { bad++; console.log('ERROR', e.stack); try { shot('error'); } catch {} }
console.log(ok, 'bien', bad, 'mal');
process.exit(0);
