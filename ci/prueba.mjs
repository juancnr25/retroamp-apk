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
  await ev("__jc.goPage('lib')"); await wait(1500); shot('3-biblioteca');
  t('carátulas del archivo', (await ev("document.querySelectorAll('#songRows .cv.has').length")) >= 1, await ev("document.querySelectorAll('#songRows .cv.has').length"));
  await ev("document.querySelector('.mini-open').click()"); await wait(1800); shot('4-reproductor');
  const ms = sh('adb shell dumpsys media_session'); const i = ms.indexOf('JcMUsiC'); console.log(ms.slice(Math.max(0, i - 200), i + 1400));
  t('sesión multimedia activa', /JcMUsiC/.test(ms) && /active=true/.test(ms) && /state=(PLAYING\()?3?/.test(ms));
  const nt = sh('adb shell dumpsys notification --noredact'); t('notificación con controles', /pkg=com\.jc\.retroamp/.test(nt) && /MediaStyle/.test(nt), (nt.match(/android\.title=[^\n]*/g) || []).slice(0, 4));
  sh('adb shell cmd statusbar expand-notifications'); await wait(2500); shot('5-notificacion'); sh('adb shell cmd statusbar collapse'); await wait(1000);
  const key = async (k, w = 2200) => { sh('adb shell input keyevent ' + k); await wait(w); return ev(S); };
  let p0 = (await ev(S)).pos; s = await key(87); t('botón siguiente', s.pos === p0 + 1 && !s.paused, s);
  s = await key(127); t('botón pausa', s.paused, s); s = await key(126); t('botón reproducir', !s.paused, s);
  s = await key(85); t('botón de audífono (pausa)', s.paused, s); s = await key(85); t('botón de audífono (sigue)', !s.paused, s);
  await ev('__jc.engine.el.currentTime=1'); await wait(400); p0 = (await ev(S)).pos; s = await key(88); t('botón anterior', s.pos === p0 - 1, s);
  if ((await ev(S)).paused) await key(126);
  sh('adb shell am broadcast -a android.media.AUDIO_BECOMING_NOISY'); await wait(1500); s = await ev(S); t('desconectar audífonos pausa', s.paused, s); await key(126);
  // pantalla apagada: sigue sonando y pasa sola a la próxima
  p0 = (await ev(S)).pos; if ((await ev(S)).paused) await key(126);
  sh('adb shell input keyevent 26'); await wait(3000);
  const d = await ev("(()=>{const e=__jc.engine.el;e.currentTime=e.duration-9;return e.duration})()"); await wait(14000);
  s = await ev(S); t('pantalla apagada: pasa a la próxima y sigue', s.pos === p0 + 1 && !s.paused && s.t > 2, { ...s, d });
  s = await key(87, 3500); t('pantalla apagada: botón siguiente', s.pos === p0 + 2 && !s.paused, s);
  shot('6-bloqueo-a'); sh('adb shell input keyevent 224'); await wait(2500); shot('6-bloqueo'); sh('adb shell wm dismiss-keyguard'); await wait(1500);
  // fundido
  await ev('__jc.settings.xfade=4;__jc.engine.el.currentTime=__jc.engine.el.duration-8'); await wait(9500); s = await ev(S); t('fundido entre canciones', !s.paused, s); await ev('__jc.settings.xfade=0');
  // atrás: cierra el reproductor, luego Inicio
  sh('adb shell input keyevent 4'); await wait(1000); t('Atrás cierra el reproductor', await ev("document.getElementById('np').hidden"));
  t('nivelador midiendo', (await ev('__jc.engine.decks[__jc.engine.active].n')) > 3, await ev('__jc.engine.decks.map(d=>[d.n,d.gainDb])'));
  // cerrar y reabrir
  s = await ev(S); await ev('__jc.saveSession()'); await wait(800); sh('adb shell am force-stop com.jc.retroamp'); await wait(1500); sh('adb shell am start -W -n com.jc.retroamp/.MainActivity'); await wait(9000);
  ev = await connect(); await wait(1500); const r = await ev(S); t('al reabrir conserva canción y cola', r.cur === s.cur && r.q === s.q, r); shot('7-reabierta');
  // en línea, con internet real
  for (const name of ['Romántica', 'Moda', 'RPP', 'Oxígeno']) {
    try {
      await ev("__jc.goPage('radio')"); await wait(name === 'Romántica' ? 6000 : 500);
      const got = await ev(`(()=>{const li=[...document.querySelectorAll('#radios li[data-rid]')].find(x=>x.textContent.includes('${name}'));if(!li)return 'no está';li.querySelector('.hit').click();return li.textContent.trim().slice(0,40)})()`);
      let r1; for (let k = 0; k < 14; k++) { await wait(2000); r1 = await ev(`(()=>{const P=__jc.player,e=__jc.engine.el;return {cur:P.cur.title,now:P.cur.now||'',raw:P.raw,loading:P.loading,t:+e.currentTime.toFixed(1),paused:e.paused,status:P.status}})()`); if (r1.t > 2 && !r1.loading) break; }
      console.log('RADIO', name, got, JSON.stringify(r1)); if (name === 'Romántica') shot('8-radio');
    } catch (e) { console.log('RADIO error', name, e.message.slice(0, 200)); }
  }
  try {
    await ev("__jc.goPage('yt')"); await ev("(()=>{document.getElementById('ytQuery').value='cumbia amazonica';document.getElementById('ytForm').requestSubmit()})()"); await wait(9000);
    console.log('YT resultados', await ev("document.querySelectorAll('#ytResults li').length"), await ev("document.getElementById('ytStatus').textContent")); shot('9-youtube');
    await ev("document.querySelector('#ytResults [data-act=play]')?.click()"); let y; for (let k = 0; k < 30; k++) { await wait(2000); y = await ev(S); if (y.t > 1 || /No se pudo/.test(y.status)) break; }
    console.log('YT sonido', JSON.stringify(y), await ev("document.getElementById('ytStatus').textContent")); shot('10-youtube-suena');
  } catch (e) { console.log('YT error', e.message.slice(0, 300)); }
} catch (e) { bad++; console.log('ERROR', e.stack); try { shot('error'); } catch {} }
console.log(ok, 'bien', bad, 'mal');
process.exit(0);
