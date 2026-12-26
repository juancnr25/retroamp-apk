import { execSync } from 'node:child_process';
import { createRequire } from 'node:module';
import fs from 'node:fs';
const WebSocket = createRequire(import.meta.url)('/tmp/ws/node_modules/ws');
const sh = c => { try { return execSync(c, { encoding: 'utf8', maxBuffer: 1e8 }); } catch (e) { return String(e.stdout || '') + String(e.stderr || ''); } };
const wait = ms => new Promise(r => setTimeout(r, ms));
let ok = 0, bad = 0;
const t = (n, c, x = '') => { c ? ok++ : bad++; console.log(c ? 'OK   ' : 'FALLA', n, x === '' ? '' : JSON.stringify(x)); };
const shot = n => { const b = execSync('adb exec-out screencap -p', { maxBuffer: 1e8 }); fs.writeFileSync('ci/salida-android/' + n + '.png', b); };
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

const P = `(()=>{const E=__jc.engine,b=new Float32Array(2048);let p=0;if(E.ctx){E.analyser.getFloatTimeDomainData(b);for(const v of b)p=Math.max(p,Math.abs(v))}return {ctx:E.ctx?.state,mae:!!E.maestro,pk:+p.toFixed(3),pos:__jc.player.pos,t:+E.el.currentTime.toFixed(1),paused:E.el.paused,sr:E.ctx?.sampleRate,lat:+(E.ctx?.outputLatency||0).toFixed(3)}})()`;
try {
  const ev = await connect();
  if (process.env.FASE === '1') {
    t('3.0.0 lista', await ev("window.JC_VERSION"), await ev("window.JC_VERSION"));
    t('3.0.0 lee la música', (await ev("import('./js/library.js').then(m=>m.scanDevice())")) === 4);
    await ev("(async()=>{const m=await import('./js/sound.js');__jc.engine.update({bass:4,volume:.7,limiter:false});m.afterDsp(true);const l=await import('./js/library.js');l.toggleFavTrack([...l.tracks.keys()][0]);})()");
    await ev("__jc.goPage('lib')"); await wait(1000); await ev("document.querySelector('#songRows li .meta').click()"); await wait(4000); console.log('  3.0.0', JSON.stringify(await ev(S))); await ev("__jc.saveSession&&__jc.saveSession()"); await wait(1500);
  } else {
    t('3.1.0 instalada encima', (await ev("window.JC_VERSION")) === '3.1.0', await ev("window.JC_VERSION"));
    t('arranca', await ev("document.documentElement.classList.contains('ready')&&!document.querySelector('.crash')"));
    t('conserva canciones y ajustes', JSON.stringify(await ev("(()=>[__jc.tracks.size,__jc.engine.s.bass,__jc.engine.s.volume,!!__jc.player.cur])()")) === '[4,4,0.7,true]', await ev("(async()=>{const l=await import('./js/library.js');return [__jc.tracks.size,__jc.engine.s.bass,__jc.engine.s.volume,!!__jc.player.cur,[...l.tracks.keys()].filter(l.isFavTrack).length]})()"));
    const o = await ev("(async()=>{const m=await import('./js/output.js');return [m.out.dev,m.out.id,m.out.pow]})()"); t('detecta el parlante del celular', o[1] === 'celular' && o[0]?.type === 2, o);
    console.log('  nativo', JSON.stringify(await ev("Capacitor.nativePromise('RetroNative','output',{})")));
    await ev("__jc.goPage('lib')"); await wait(1000); await ev("document.querySelector('#songRows li .meta').click()"); await ev("__jc.player.repeat=1"); await wait(3500);
    let a = await ev(P); t('suena con la etapa nueva', a.mae && a.pk > .02 && a.ctx === 'running', a);
    shot('1-biblioteca'); await ev("document.querySelector('#mini')?.click()"); await wait(1500); shot('2-reproductor'); await ev("document.querySelector('#npOut').click()"); await wait(1200); shot('3-salida');
    await ev("document.querySelector('[data-out=lg]').click()"); await wait(600); shot('4-torre'); console.log('  perfil', JSON.stringify(await ev("[__jc.engine.out,__jc.settings.outs]")));
    await ev("document.querySelector('#sheetSound [data-close]').click()"); await wait(700);
    // cortes: el reloj del audio contra el reloj real mientras la app trabaja
    const g = await ev("(async()=>{const E=__jc.engine,c0=E.ctx.currentTime,t0=performance.now();let z=0,b=new Float32Array(2048);while(performance.now()-t0<12000){await new Promise(r=>setTimeout(r,40));E.analyser.getFloatTimeDomainData(b);let p=0;for(const v of b)p=Math.max(p,Math.abs(v));if(p<1e-4)z++}return {reloj:+((E.ctx.currentTime-c0)-(performance.now()-t0)/1000).toFixed(3),silencios:z}})()"); t('12 s sin atraso del motor', Math.abs(g.reloj) < .25 && g.silencios < 8, g);
    sh('adb shell input keyevent 26'); await wait(4000); console.log('  pantalla', sh('adb shell dumpsys power | grep -m1 mWakefulness=').trim()); a = await ev(P); await ev("import('./js/player.js').then(m=>m.seekTo(m.curDur()-20))"); await wait(45000); let b = await ev(P); t('pantalla apagada: sigue y pasa de canción', b.pk > .005 && !b.paused && b.pos !== a.pos, [a, b]);
    sh('adb shell cmd media_session dispatch next'); await wait(2500); let c = await ev(P); t('botón siguiente con pantalla apagada', c.pos !== b.pos && !c.paused, c);
    sh('adb shell cmd media_session dispatch pause'); await wait(1500); c = await ev(P); t('botón pausa', c.paused, c); sh('adb shell cmd media_session dispatch play'); await wait(1500); c = await ev(P); t('botón reproducir', !c.paused && c.pk > .005, c);
    const n = sh('adb shell dumpsys notification --noredact | grep -A60 com.jc.retroamp | grep -iE "android.title=|android.text=" | head -3'); t('notificación', /Tema/.test(n), n.trim());
    sh('adb shell input keyevent 224'); sh('adb shell wm dismiss-keyguard'); await wait(2500);
    await ev("__jc.goPage('radio')"); await wait(1000); const est = "[document.querySelector('#radioStatus').textContent,document.querySelectorAll('#radios li[data-rid]').length]"; const r1 = await ev(est); await wait(7000); t('radios principales al instante', r1[1] >= 13, [r1, await ev(est)]);
    for (const name of ['Romántica', 'Moda 97', 'Radio Oxígeno', 'Radio Planeta']) {
      await ev(`(()=>{const li=[...document.querySelectorAll('#radios li[data-rid]')].find(x=>x.textContent.includes('${name}'));(li.querySelector('.hit')||li.querySelector('.meta')).click()})()`);
      const t0 = Date.now(); let r = {}; while (Date.now() - t0 < 25000) { await wait(300); r = await ev(P); if (r.t > .5 && r.pk > .002) break; } t('radio ' + name, r.pk > .002, [((Date.now() - t0) / 1000).toFixed(1) + ' s', r]); await wait(1200);
    }
    await ev("Capacitor.nativePromise('RetroNative','openBluetooth',{})").catch(e => console.log('  bluetooth', e.message)); await wait(2500); shot('5-bluetooth'); t('abre los ajustes de Bluetooth', /settings/i.test(sh('adb shell dumpsys activity activities | grep -m1 -i topResumedActivity')), sh('adb shell dumpsys activity activities | grep -m1 -i topResumedActivity').trim());
  }
} catch (e) { bad++; console.log('ERROR', e.stack); try { shot('error'); } catch {} }
console.log(ok, 'bien', bad, 'mal');
process.exit(0);
