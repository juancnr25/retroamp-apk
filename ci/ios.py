# Prueba temporal en el simulador de Apple. No se fusiona.
import base64, json, os, queue, subprocess, sys, threading, time, traceback, urllib.request, mimetypes
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
ROOT = 'www'; MODO = os.environ.get('MODO', 'app'); OUT = 'ci/salida-ios-' + MODO + '-' + os.environ.get('SUF', 'x'); os.makedirs(OUT, exist_ok=True); T0 = time.time()
TL = []; CMD = {0: queue.Queue(), 1: queue.Queue()}; RES = {}; SEEN = {0: 0, 1: 0}; ncmd = [0]
class H(BaseHTTPRequestHandler):
    protocol_version = 'HTTP/1.1'
    def log_message(self, *a): pass
    def send(self, b, ct='application/json', code=200):
        self.send_response(code); self.send_header('Content-Type', ct); self.send_header('Content-Length', str(len(b))); self.send_header('Cache-Control', 'no-store'); self.end_headers(); self.wfile.write(b)
    def do_GET(self):
        p = self.path.split('?')[0]
        if p == '/cmd':
            sa = 1 if 'sa=1' in self.path else 0; SEEN[sa] = time.time()
            try: c = CMD[sa].get(timeout=8)
            except queue.Empty: c = {}
            return self.send(json.dumps(c).encode())
        if p == '/sw.js': return self.send(b'', code=404)
        f = 'ci/agente.js' if p == '/__agente.js' else 'ci/media' + p[2:] if p.startswith('/m/') else ROOT + (p if p != '/' else '/index.html')
        if not os.path.isfile(f): return self.send(b'', code=404)
        b = open(f, 'rb').read()
        if f.endswith('index.html'): b = b.replace(b'</head>', b'<script src="/__agente.js"></script></head>', 1)
        ct = 'text/javascript' if f.endswith('.js') else 'application/manifest+json' if f.endswith('.webmanifest') else mimetypes.guess_type(f)[0] or 'application/octet-stream'
        self.send(b, ct)
    def do_POST(self):
        b = json.loads(self.rfile.read(int(self.headers['Content-Length'])) or b'{}')
        if self.path == '/st': TL.append({'at': round(time.time() - T0, 1), **b})
        else: RES[b['n']] = b['v']
        self.send(b'{}')
srv = ThreadingHTTPServer(('127.0.0.1', 8200), H); srv.daemon_threads = True; threading.Thread(target=srv.serve_forever, daemon=True).start()
def js(code, sa=0, tmo=25):
    ncmd[0] += 1; n = ncmd[0]; CMD[sa].put({'n': n, 'js': code}); t = time.time()
    while n not in RES:
        if time.time() - t > tmo: raise TimeoutError('la página no respondió: ' + code[:80])
        time.sleep(.1)
    v = RES.pop(n)
    if isinstance(v, dict) and 'error' in v: raise RuntimeError(v['error'] + ' en ' + code[:90])
    return v
sh = lambda c, t=300: subprocess.run(c, shell=True, capture_output=True, text=True, timeout=t)
ok = []; bad = []
def t(n, c, x=''): (ok if c else bad).append(n); print('OK   ' if c else 'FALLA', n, x, flush=True)
def wd(m, p, b=None, tmo=900):
    r = urllib.request.Request('http://127.0.0.1:4723' + p, method=m, data=json.dumps(b).encode() if b is not None else None, headers={'Content-Type': 'application/json'})
    try: return json.loads(urllib.request.urlopen(r, timeout=tmo).read())['value']
    except urllib.error.HTTPError as e: raise RuntimeError(e.read().decode()[:600])
class Phone:
    def __init__(s, udid):
        s.udid = udid
        s.sid = wd('POST', '/session', {'capabilities': {'alwaysMatch': {'platformName': 'iOS', 'appium:automationName': 'XCUITest', 'appium:udid': udid, 'appium:noReset': True, 'appium:newCommandTimeout': 900, 'appium:wdaLaunchTimeout': 600000, 'appium:wdaConnectionTimeout': 600000, 'appium:waitForIdleTimeout': 0, 'appium:shouldTerminateApp': False, **({'appium:usePreinstalledWDA': True, 'appium:prebuiltWDAPath': os.environ['WDA']} if os.path.isdir(os.environ.get('WDA', '')) else {})}}})['sessionId']
    def w(s, m, p, b=None): return wd(m, f'/session/{s.sid}{p}', b)
    def ex(s, script, **a): return s.w('POST', '/execute/sync', {'script': script, 'args': [a]})
    def shot(s, n): sh(f'xcrun simctl io {s.udid} screenshot {OUT}/{n}.png')
    def find(s, pred): 
        r = s.w('POST', '/elements', {'using': '-ios predicate string', 'value': pred}); return [list(e.values())[0] for e in r]
    def rect(s, e): return s.w('GET', f'/element/{e}/rect')
    def tapxy(s, x, y): s.ex('mobile: tap', x=x, y=y)
    def tapel(s, pred, n, tmo=12):
        t1 = time.time()
        while time.time() - t1 < tmo:
            e = s.find(pred)
            if e:
                r = s.rect(e[-1]); s.tapxy(r['x'] + r['width'] / 2, r['y'] + r['height'] / 2); return True
            time.sleep(.7)
        open(f'{OUT}/arbol-{n}.xml', 'w').write(s.w('GET', '/source')); s.shot('no-' + n); print('  no encontré', n, flush=True); return False
    off = (0, 0)
    def web(s, sel, sa=0):   # toque real sobre un elemento de la página
        r = js(f"const e=document.querySelector({json.dumps(sel)}); if(!e) return null; e.scrollIntoView({{block:'center'}}); await new Promise(r=>setTimeout(r,250)); const b=e.getBoundingClientRect(); return [b.x+b.width/2,b.y+b.height/2,innerWidth,innerHeight]", sa)
        if not r: raise RuntimeError('no está ' + sel)
        s.tapxy(r[0] + s.off[0], r[1] + s.off[1]); return r
S = 'return __state()'
IMP = "const d=new DataTransfer(); for(const i of [1,2,3,4]){const b=await(await fetch('/m/c'+i+'.mp3')).blob(); d.items.add(new File([b],'c'+i+'.mp3',{type:'audio/mpeg'}))} const f=document.querySelector('#fileInput'); f.files=d.files; f.dispatchEvent(new Event('change',{bubbles:true})); for(let k=0;k<60&&__jc.tracks.size<4;k++) await new Promise(r=>setTimeout(r,250)); return __jc.tracks.size"
def wait_sa(sa, tmo=60):
    t1 = time.time()
    while time.time() - t1 < tmo:
        if time.time() - SEEN[sa] < 9 and SEEN[sa] > t1 - 2:
            try:
                if js(S, sa, 6).get('listo'): return True
            except Exception: pass
        time.sleep(.5)
    return False

CT = "const m=await import('./js/player.js');"
def controles(ph, n):
    ph.shot(n)
    import re
    x = ph.w('GET', '/source'); open(f'{OUT}/arbol-{n}.xml', 'w').write(x); r = []
    for m in re.finditer(r'<(XCUIElementType\w+) ([^>]*)', x):
        a = dict(re.findall(r'(\w+)="([^"]*)"', m[2])); k = (a.get('label') or '') + '|' + (a.get('name') or '')
        if re.search(r'playing|paused|rewind|forward|next|previous|^play|^pause|seconds', k, re.I) and 'Capsule' not in k: r.append(k.split('|')[0])
    return r
W = "const w=ms=>new Promise(r=>setTimeout(r,ms)); const E=__jc.engine, otro=()=>E.els[1-E.active], vacia=e=>{e.removeAttribute('src');e.load()};"
PASA = "const a0=E.active; for(let k=0;k<20&&E.active===a0;k++){ if(k===0) m.seekTo(m.curDur()-1.5); await w(400) } await w(300);"
MEDIA = [
 ('platina A, primera canción', "await w(5000);"),
 ('pasó sola a B (A recién terminada)', PASA),
 ('en B, con A ya cargada con la próxima', PASA + "await w(6000);"),
 ('en B, A vacía', "vacia(otro());"),
 ('A vacía, sin seekto', "vacia(otro()); navigator.mediaSession.setActionHandler('seekto',null);"),
 ('A vacía, manejadores puestos de nuevo', "vacia(otro()); const g=(a,f)=>navigator.mediaSession.setActionHandler(a,f); g('play',()=>m.togglePlay()); g('pause',()=>m.togglePlay()); g('previoustrack',()=>m.go(-1)); g('nexttrack',()=>m.go(1)); g('seekto',d=>m.seekTo(d.seekTime));"),
 ('A vacía, sin stop', "vacia(otro()); navigator.mediaSession.setActionHandler('stop',null);"),
 ('A vacía, seekbackward y seekforward en null', "vacia(otro()); navigator.mediaSession.setActionHandler('seekbackward',null); navigator.mediaSession.setActionHandler('seekforward',null);"),
 ('A vacía, sin setPositionState', "vacia(otro()); navigator.mediaSession.setPositionState();"),
 ('etiqueta simple, motor sin platinas', "const u=E.el.currentSrc; m.rawAudio.src=u; await m.rawAudio.play(); E.el.pause(); E.els.forEach(vacia);"),
 ('etiqueta simple, motor suspendido', "await E.ctx.suspend();"),
 ('etiqueta simple, motor suspendido, sin seekto', "navigator.mediaSession.setActionHandler('seekto',null);"),
]
def media(ph):
    t('importa', js(IMP, 0, 40) == 4); ph.web('[data-nav=lib]'); time.sleep(1); ph.web('#songRows li:nth-child(1) .meta'); time.sleep(3); js('__jc.player.repeat=1')
    for i, (n, c) in enumerate(MEDIA):
        try:
            js("const m=await import('./js/player.js');" + W + " if(!E.el.paused&&E.el.duration-E.el.currentTime<35) m.seekTo(1); " + c, 0, 30); time.sleep(1.5); s = js(S)
            ph.ex('mobile: lock'); time.sleep(2.5); r = controles(ph, f'm{i}'); d = js(S, 0, 10); print(f'## {n}:', r, '| bloqueado', d['els'], d['ctx'], 'pk', d['pk'], flush=True)
            if i in (0, 3, 9): ph.ex('mobile: pressButton', name='home'); time.sleep(2.5); ph.shot(f'm{i}b'); d = js(S, 0, 10); print('     tras encender la pantalla', d['els'], d['ctx'], 'pk', d['pk'], flush=True)
            if d['pk'] < .001: js("const m=await import('./js/player.js'); if(!m.isPlaying()) m.togglePlay()", 0, 10); print('     la reanudé')
        except Exception as e: print(f'## {n}: ERROR', str(e)[:300], flush=True)
        try: ph.ex('mobile: unlock'); time.sleep(1.5)
        except Exception as e: print('unlock', str(e)[:200])
def musica(ph, sa, tag):
    t(tag + ' importa 4 canciones', js(IMP, sa, 40) == 4)
    ph.web('[data-nav=lib]', sa); time.sleep(1); ph.web('#songRows li:nth-child(1) .meta', sa); time.sleep(3)
    s = js(S, sa); t(tag + ' suena con la etapa nueva', s['ctx'] == 'running' and s['mae'] and s['pk'] > .02, s)
    js("__jc.player.repeat=1; document.querySelector('#mini')?.click()", sa); time.sleep(1.2); ph.shot(tag + '-reproductor')
    g = js("const E=__jc.engine,c0=E.ctx.currentTime,t0=performance.now();let z=0,b=new Float32Array(2048);while(performance.now()-t0<8000){await new Promise(r=>setTimeout(r,40));E.analyser.getFloatTimeDomainData(b);let p=0;for(const v of b)p=Math.max(p,Math.abs(v));if(p<1e-4)z++} return [(E.ctx.currentTime-c0)-(performance.now()-t0)/1000,z,E.ctx.sampleRate,E.ctx.baseLatency]", sa); t(tag + ' 8 s sin atraso del motor', abs(g[0]) < .3 and g[1] < 8, g)
    ph.web('#npOut', sa); time.sleep(1); ph.web('[data-out=lg]', sa); time.sleep(.6); ph.shot(tag + '-salida'); js("document.querySelector('#sheetSound [data-close]').click()", sa); time.sleep(.6)
    js(CT + "m.seekTo(m.curDur()-26)", sa); a = js(S, sa); n0 = len(TL); print('   antes de bloquear', a, flush=True)
    ph.ex('mobile: lock'); time.sleep(5); ph.shot(tag + '-bloqueado'); time.sleep(40)
    lat = [x for x in TL[n0:] if x.get('oculto')]
    print('   línea de tiempo bloqueado:'); [print('    ', x['at'], x['ctx'], x['ct'], 'pk', x['pk'], 'pos', x['pos'], x['els'], x['tema']) for x in lat[::max(1, len(lat) // 16)]]
    try: s = js(S, sa, 12)
    except Exception as e: s = {'error': str(e)}
    son = [x for x in lat if x['pk'] > .01 or 's' in x['els'].split(' ')[-1]]
    t(tag + ' bloqueado: la música sigue 45 s', len(lat) > 20 and len(son) > .9 * len(lat) and s.get('pk', 0) > .005, (len(son), len(lat), s))
    t(tag + ' bloqueado: pasa de canción sola', s.get('pos', -1) != a['pos'], (a['pos'], s.get('pos')))
    p0 = s.get('pos'); print('   controles', controles(ph, tag + '-bloqueado-encendido'))
    if ph.tapel("type == 'XCUIElementTypeButton' AND (name CONTAINS[c] 'next' OR label CONTAINS[c] 'next')", tag + '-siguiente', 6):
        time.sleep(3)
        try: s = js(S, sa, 12); t(tag + ' bloqueado: botón siguiente', s['pos'] != p0 and s['pk'] > .005, (p0, s))
        except Exception as e: t(tag + ' bloqueado: botón siguiente', False, e)
    else: t(tag + ' bloqueado: botón siguiente', False, 'no aparece')
    if ph.tapel("type == 'XCUIElementTypeButton' AND (label == 'Pause' OR name CONTAINS[c] 'pause')", tag + '-pausa', 6):
        time.sleep(1.5)
        try: s = js(S, sa, 12); print('   pausa desde el bloqueo', s)
        except Exception as e: print('   pausa', e)
        ph.tapel("type == 'XCUIElementTypeButton' AND (label == 'Play' OR name CONTAINS[c] 'play')", tag + '-play', 6); time.sleep(2.5)
        try: s = js(S, sa, 12); t(tag + ' bloqueado: pausa y sigue', s['pk'] > .005, s)
        except Exception as e: t(tag + ' bloqueado: pausa y sigue', False, e)
    ph.ex('mobile: unlock'); time.sleep(3); s = js(S, sa); t(tag + ' al desbloquear sigue sonando', s['pk'] > .005 and s['ctx'] == 'running', s); ph.shot(tag + '-vuelta')
RD = CT + "return {ruta:m.audioRoute(),t:+m.curTime().toFixed(1),raw:[m.rawAudio.paused,+m.rawAudio.currentTime.toFixed(1),m.rawAudio.readyState,m.rawAudio.error?.code],deck:[__jc.engine.el.paused,+__jc.engine.el.currentTime.toFixed(1),__jc.engine.el.readyState],mudo:__jc.engine.silent(),st:__jc.player.status,carga:__jc.player.loading}"
def radio(ph, sa, tag, names=('Romántica', 'Moda', 'Planeta', 'RPP', 'Exitosa')):
    js("history.back(); await new Promise(r=>setTimeout(r,700)); __jc.goPage('radio')", sa); time.sleep(1); est = "return [document.querySelector('#radioStatus').textContent,document.querySelectorAll('#radios li[data-rid]').length,document.querySelector('#barTitle').textContent]"; print('   lista de radios a 1 s', js(est, sa)); time.sleep(7); print('   a 8 s', js(est, sa)); ph.shot(tag + '-radio')
    for name in names:
        r = js("const li=[...document.querySelectorAll('#radios li[data-rid]')].find(x=>x.textContent.includes(%s)); if(!li) return null; li.scrollIntoView({block:'center'}); await new Promise(r=>setTimeout(r,300)); const b=(li.querySelector('.hit')||li.querySelector('.meta')).getBoundingClientRect(); return [b.x+b.width/2,b.y+b.height/2]" % json.dumps(name), sa)
        if not r: print('  sin', name); continue
        ph.tapxy(r[0] + ph.off[0], r[1] + ph.off[1]); t1 = time.time(); prev = ''; s = {}; first = None
        while time.time() - t1 < 18:
            s = js(RD, sa); k = f"{s['ruta']} {s['mudo']} {s['carga']} {s['st']} {s['t'] > 0}"
            if k != prev: prev = k; print('     ', round(time.time() - t1, 1), s, flush=True)
            if not first and s['t'] > .5 and (s['ruta'] == 'simple' or not s['mudo']): first = round(time.time() - t1, 1)
            time.sleep(.4)
        t(f'{tag} radio {name}', bool(first), f"{first} s, {s['ruta']}")
    print('   fuente usada', js("return Object.values(__jc.settings.radioGood)", sa))
MMS = """const out={mms:typeof ManagedMediaSource,ms:typeof MediaSource,dec:typeof AudioDecoder}; const M=window.ManagedMediaSource||window.MediaSource; if(M) out.tipos=['audio/mpeg','audio/aac','audio/mp4; codecs="mp4a.40.2"','audio/mp4; codecs="mp3"','audio/webm; codecs="opus"'].map(x=>[x,M.isTypeSupported(x)]);
if(window.AudioDecoder) out.cod=await Promise.all(['mp3','mp4a.40.2','mp4a.40.5'].map(async c=>[c,(await AudioDecoder.isConfigSupported({codec:c,sampleRate:44100,numberOfChannels:2}).catch(e=>({supported:String(e)}))).supported]));
for(const u of __URLS){ const o={u}; (out.r||=[]).push(o); try{ const ac=new AbortController(); setTimeout(()=>ac.abort(),9000); const r=await fetch(u,{signal:ac.signal}); o.ct=r.headers.get('content-type'); o.st=r.status; const rd=r.body.getReader(); const a=await rd.read(); o.b=[...a.value.slice(0,4)]; if(M&&M.isTypeSupported(o.ct.split(';')[0].replace('aacp','aac'))){ const E=__jc.engine,i=1-E.active,el=E.els[i],ms=new M(); el.disableRemotePlayback=true; el.src=URL.createObjectURL(ms); await new Promise((ok,no)=>{ms.addEventListener('sourceopen',ok,{once:true});setTimeout(()=>no(new Error('sin sourceopen')),4000);el.load()}); const sb=ms.addSourceBuffer(o.ct.split(';')[0].replace('aacp','aac')); const put=d=>new Promise((ok,no)=>{sb.addEventListener('updateend',ok,{once:true});sb.addEventListener('error',()=>no(new Error('sb')),{once:true});sb.appendBuffer(d)}); await put(a.value); el.play().catch(e=>o.play=String(e)); const t0=performance.now(); let pk=0; const b=new Float32Array(8192); while(performance.now()-t0<6000){const x=await rd.read(); if(x.done)break; await put(x.value); E.decks[i].meter.getFloatTimeDomainData(b); for(const v of b)pk=Math.max(pk,Math.abs(v))} o.t=el.currentTime; o.pk=pk; el.pause(); el.removeAttribute('src'); el.load(); } ac.abort(); }catch(e){o.e=String(e)} } return out"""
def main():
    devs = json.loads(sh('xcrun simctl list devices available -j').stdout)['devices']; print('sistemas', {k.split('.')[-1]: len(v) for k, v in devs.items() if v and 'iOS' in k})
    ios = sorted([k for k in devs if 'SimRuntime.iOS' in k and devs[k]], key=lambda k: [int(x) for x in k.split('iOS-')[1].split('-')])
    want = os.environ.get('RT', ''); rt = next((k for k in ios if want and want in k), ios[-1]); print('uso', rt)
    ph17 = next(d for d in devs[rt] if d['name'].startswith('iPhone'))['udid']
    sh(f'xcrun simctl boot {ph17}'); sh(f'xcrun simctl bootstatus {ph17} -b', 600); sh('open -a Simulator')
    ph = Phone(ph17); print('Appium listo', round(time.time() - T0), 's', flush=True)
    sh(f'xcrun simctl openurl {ph17} http://127.0.0.1:8200/'); t('abre en Safari', wait_sa(0, 90)); time.sleep(2); ph.shot('1-safari-inicio')
    e = ph.find("type == 'XCUIElementTypeWebView'"); r = ph.rect(e[0]) if e else {'x': 0, 'y': 0}; print('página en', r, js('return [innerWidth,innerHeight,document.documentElement.className,navigator.userAgent,!!navigator.audioSession,isSecureContext]'))
    for k in range(4):
        e = ph.find("type == 'XCUIElementTypeButton' AND label IN {'Close','Dismiss','close','Cerrar'}")
        if not e: break
        r2 = ph.rect(e[-1]); print('cierro aviso de Safari', r2); ph.tapxy(r2['x'] + r2['width'] / 2, r2['y'] + r2['height'] / 2); time.sleep(1.2)
    else: ph.tapxy(365, 620)
    open(f'{OUT}/arbol-safari.xml', 'w').write(ph.w('GET', '/source')); ph.shot('1-safari-sin-aviso')
    y = js("return visualViewport.offsetTop"); ph.off = (r['x'], r['y'] if r.get('height', 874) < 700 else 0); 
    # calibra el desfase con un toque
    js("window.__tp=null; addEventListener('pointerdown',e=>{window.__tp=[e.clientX,e.clientY]},{once:true,capture:true})"); ph.tapxy(200, 420); time.sleep(.8); tp = js('return window.__tp'); print('toque 200,420 llega a', tp); 
    if tp: ph.off = (200 - tp[0], 420 - tp[1])
    if MODO == 'media': return media(ph)
    # Instalar en la pantalla de inicio
    try:
        ph.shot('2-antes-instalar')
        if not ph.tapel("name IN {'MoreMenuButton','MoreMenuItem'} OR (type == 'XCUIElementTypeButton' AND label == 'More')", 'menu', 6): ph.tapxy(367, 824)
        time.sleep(1.5); ph.shot('2-menu'); ph.tapxy(215, 541); time.sleep(5); ph.shot('2-compartir'); open(f'{OUT}/arbol-compartir.xml', 'w').write(ph.w('GET', '/source'))
        for k in range(4):
            if ph.find("label == 'Add to Home Screen'"): break
            if ph.find("label == 'View More'"): ph.tapel("label == 'View More'", 'mas')
            else: ph.ex('mobile: dragFromToForDuration', duration=.3, fromX=200, fromY=760, toX=200, toY=420)
            time.sleep(1.2); ph.shot('2-hoja')
        # las coordenadas de la hoja vienen corridas la altura de la barra de estado
        def hoja(pred, n, corr):
            e = ph.find(pred)
            if not e: print('  sin', n); return False
            q = ph.rect(e[0]); print('  ', n, q, 'corrijo', corr); ph.tapxy(q['x'] + q['width'] / 2, q['y'] + q['height'] / 2 + corr); time.sleep(4); ph.shot('2-' + n); return True
        hoja("label == 'Add to Home Screen' AND type == 'XCUIElementTypeCell'", 'agregar', 62)
        open(f'{OUT}/arbol-agregar.xml', 'w').write(ph.w('GET', '/source'))
        for corr in (0, 62, 30):
            if not hoja("label == 'Add' AND type == 'XCUIElementTypeButton'", 'confirmar', corr): break
        ph.shot('2-inicio')
        ico = "type == 'XCUIElementTypeIcon' AND label BEGINSWITH 'JcMUsiC'"
        for k in range(5):
            e = ph.find(ico)
            if e:
                q = ph.rect(e[0]); print('   ícono', q)
                if 0 <= q['x'] < 390: break
            ph.ex('mobile: swipe', direction='left' if not e or q['x'] >= 390 else 'right'); time.sleep(1.5)
        ph.shot('3-icono'); ph.tapel("type == 'XCUIElementTypeIcon' AND label BEGINSWITH 'JcMUsiC'", 'icono'); t('abre como app', wait_sa(1, 40)); time.sleep(2); ph.shot('3-app'); print(js("return [innerWidth,innerHeight,screen.height,document.documentElement.className,getComputedStyle(document.documentElement).getPropertyValue('--st'),__state()]", 1))
        ph.off = (0, 0); js("window.__tp=null; addEventListener('pointerdown',e=>{window.__tp=[e.clientX,e.clientY]},{once:true,capture:true})", 1); ph.tapxy(200, 420); time.sleep(.8); tp = js('return window.__tp', 1); print('toque llega a', tp); 
        if tp: ph.off = (200 - tp[0], 420 - tp[1])
        musica(ph, 1, 'app'); print('errores', js('return __errs.slice(-12)', 1)); radio(ph, 1, 'app')
        # teclado
        js("__jc.goPage('lib')", 1); time.sleep(1); ph.shot('4-biblioteca')
        try: js("__jc.goPage('yt')", 1); time.sleep(1); ph.web('input[type=search], #ytQ, #ytInput', 1); time.sleep(2); ph.shot('4-teclado'); print('teclado', js("return [innerHeight,visualViewport.height,getComputedStyle(document.documentElement).getPropertyValue('--kb')]", 1))
        except Exception: traceback.print_exc()
    except Exception: bad.append('app'); traceback.print_exc(); ph.shot('error-app')
try: main()
except Exception: bad.append('general'); traceback.print_exc()
json.dump(TL, open(OUT + '/linea.json', 'w')); print(len(ok), 'bien', len(bad), 'mal', bad)
