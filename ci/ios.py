# Prueba temporal en el simulador de Apple. No se fusiona.
import base64, json, os, queue, subprocess, sys, threading, time, traceback, urllib.request, mimetypes
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
ROOT = 'www'; OUT = 'ci/salida-ios'; os.makedirs(OUT, exist_ok=True); T0 = time.time()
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
        s.sid = wd('POST', '/session', {'capabilities': {'alwaysMatch': {'platformName': 'iOS', 'appium:automationName': 'XCUITest', 'appium:udid': udid, 'appium:noReset': True, 'appium:newCommandTimeout': 900, 'appium:wdaLaunchTimeout': 600000, 'appium:wdaConnectionTimeout': 600000, 'appium:waitForIdleTimeout': 0, 'appium:shouldTerminateApp': False}}})['sessionId']
    def w(s, m, p, b=None): return wd(m, f'/session/{s.sid}{p}', b)
    def ex(s, script, **a): return s.w('POST', '/execute/sync', {'script': script, 'args': [a]})
    def shot(s, n): sh(f'xcrun simctl io {s.udid} screenshot {OUT}/{n}.png')
    def find(s, pred): 
        r = s.w('POST', '/elements', {'using': '-ios predicate string', 'value': pred}); return [list(e.values())[0] for e in r]
    def rect(s, e): return s.w('GET', f'/element/{e}/rect')
    def tapxy(s, x, y): s.ex('mobile: tap', x=x, y=y)
    def tapel(s, pred, n, tmo=15):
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
def musica(ph, sa, tag):
    t(tag + ' importa 4 canciones', js(IMP, sa, 40) == 4)
    ph.web('[data-nav=lib]', sa); time.sleep(1); ph.web('#songRows li:nth-child(1) .meta', sa); time.sleep(3)
    s = js(S, sa); t(tag + ' suena con la etapa nueva', s['ctx'] == 'running' and s['mae'] and s['pk'] > .02, s)
    if s['ctx'] != 'running': ph.web('#btnPlay, #miniPlay', sa); time.sleep(2); print('   segundo intento', js(S, sa))
    js("document.querySelector('#mini')?.click()", sa); time.sleep(1.5); ph.shot(tag + '-reproductor')
    ph.web('#npOut', sa); time.sleep(1); ph.web('[data-out=lg]', sa); time.sleep(.6); ph.shot(tag + '-salida'); print('   salida', js("const m=await import('./js/output.js');return [m.out.id,m.out.pow,__jc.engine.out]", sa)); js("document.querySelector('#sheetSound [data-close]').click()", sa); time.sleep(1)
    a = js(S, sa); n0 = len(TL); print('   antes de bloquear', a, flush=True)
    ph.ex('mobile: lock'); time.sleep(6); ph.shot(tag + '-bloqueado'); 
    try: open(f'{OUT}/arbol-{tag}-bloqueo.xml', 'w').write(ph.w('GET', '/source'))
    except Exception as e: print('  sin árbol', e)
    time.sleep(40)
    tl = TL[n0:]; lat = [x for x in tl if x.get('oculto')]
    print('   línea de tiempo bloqueado:'); [print('    ', x['at'], x['ctx'], x['ct'], 'pk', x['pk'], 'pos', x['pos'], x['els'], x['tema']) for x in lat[::max(1, len(lat) // 24)]]
    try: s = js(S, sa, 12)
    except Exception as e: s = {'error': str(e)}
    t(tag + ' bloqueado: la música sigue 45 s', bool(lat) and s.get('pk', 0) > .01 and max(x['at'] for x in lat) - min(x['at'] for x in lat) > 30, s)
    t(tag + ' bloqueado: pasa de canción sola', s.get('pos', -1) != a['pos'], (a['pos'], s.get('pos')))
    # botones de la pantalla bloqueada
    p0 = s.get('pos')
    if ph.tapel("name CONTAINS[c] 'next' OR label CONTAINS[c] 'next track' OR name CONTAINS[c] 'forward'", tag + '-siguiente', 6):
        time.sleep(3)
        try: s = js(S, sa, 12); t(tag + ' bloqueado: botón siguiente', s['pos'] != p0 and s['pk'] > .01, (p0, s))
        except Exception as e: t(tag + ' bloqueado: botón siguiente', False, e)
        ph.shot(tag + '-bloqueado-siguiente')
    ph.ex('mobile: unlock'); time.sleep(4); s = js(S, sa); t(tag + ' al desbloquear sigue sonando', s['pk'] > .01 and s['ctx'] == 'running', s); ph.shot(tag + '-vuelta')
def radio(ph, sa, tag):
    js("history.back(); await new Promise(r=>setTimeout(r,700)); __jc.goPage('radio')", sa); time.sleep(8); ph.shot(tag + '-radio')
    for name in ('Romántica', 'Moda', 'Oxígeno', 'Planeta', 'Nueva Q'):
        r = js("const li=[...document.querySelectorAll('#radios li[data-rid]')].find(x=>x.textContent.includes(%s)); if(!li) return null; li.scrollIntoView({block:'center'}); await new Promise(r=>setTimeout(r,300)); const b=(li.querySelector('.hit')||li.querySelector('.meta')).getBoundingClientRect(); return [b.x+b.width/2,b.y+b.height/2]" % json.dumps(name), sa)
        if not r: print('  sin', name); continue
        ph.tapxy(r[0] + ph.off[0], r[1] + ph.off[1]); t1 = time.time(); s = {}
        while time.time() - t1 < 25:
            s = js("const m=await import('./js/player.js'); return {...__state(),ruta:m.audioRoute(),t:m.curTime(),st:__jc.player.status,suena:m.isPlaying()}", sa)
            if s['suena'] and s['t'] > .8 and (s['pk'] > .005 or s['ruta'] != 'ecualizador'): break
            time.sleep(.5)
        print('   radio', tag, name, round(time.time() - t1, 1), 's', s, flush=True); time.sleep(1)
def main():
    devs = json.loads(sh('xcrun simctl list devices available -j').stdout)['devices']; print('sistemas', {k.split('.')[-1]: len(v) for k, v in devs.items() if v and 'iOS' in k})
    ios = sorted([k for k in devs if 'SimRuntime.iOS' in k and devs[k]], key=lambda k: [int(x) for x in k.split('iOS-')[1].split('-')])
    want = os.environ.get('RT', ''); rt = next((k for k in ios if want and want in k), ios[-1]); print('uso', rt)
    ph17 = next(d for d in devs[rt] if d['name'].startswith('iPhone'))['udid']
    sh(f'xcrun simctl boot {ph17}'); sh(f'xcrun simctl bootstatus {ph17} -b', 600); sh('open -a Simulator')
    ph = Phone(ph17); print('Appium listo', round(time.time() - T0), 's', flush=True)
    sh(f'xcrun simctl openurl {ph17} http://127.0.0.1:8200/'); t('abre en Safari', wait_sa(0, 90)); time.sleep(2); ph.shot('1-safari-inicio')
    e = ph.find("type == 'XCUIElementTypeWebView'"); r = ph.rect(e[0]) if e else {'x': 0, 'y': 0}; print('página en', r, js('return [innerWidth,innerHeight,document.documentElement.className,navigator.userAgent,!!navigator.audioSession,isSecureContext]'))
    y = js("return visualViewport.offsetTop"); ph.off = (r['x'], r['y'] if r['height'] < 700 else 0); 
    # calibra el desfase con un toque
    js("window.__tp=null; addEventListener('pointerdown',e=>{window.__tp=[e.clientX,e.clientY]},{once:true,capture:true})"); ph.tapxy(200, 420); time.sleep(.8); tp = js('return window.__tp'); print('toque 200,420 llega a', tp); 
    if tp: ph.off = (200 - tp[0], 420 - tp[1])
    try: musica(ph, 0, 'safari')
    except Exception: bad.append('safari'); traceback.print_exc(); ph.shot('error-safari')
    print('errores', js('return __errs.slice(-12)'))
    try: radio(ph, 0, 'safari')
    except Exception: traceback.print_exc()
    # Instalar en la pantalla de inicio
    try:
        js('const m=await import("./js/player.js"); if(m.isPlaying()) m.togglePlay()'); ph.shot('2-antes-instalar')
        a = ph.find("label == 'Share' OR name == 'ShareButton'")
        if not a: ph.tapel("label IN {'More','Page Menu','MoreMenuButton'} OR name IN {'MoreMenuButton','PageFormatMenuButton'}", 'menu'); time.sleep(1.5); ph.shot('2-menu')
        ph.tapel("label == 'Share' OR name == 'ShareButton'", 'compartir'); time.sleep(2.5); ph.shot('2-compartir')
        for k in range(4):
            if ph.find("label == 'Add to Home Screen'"): break
            if ph.find("label == 'View More'"): ph.tapel("label == 'View More'", 'mas')
            else: ph.ex('mobile: dragFromToForDuration', duration=.3, fromX=200, fromY=700, toX=200, toY=350)
            time.sleep(1.2)
        ph.tapel("label == 'Add to Home Screen'", 'agregar'); time.sleep(2.5); ph.shot('2-agregar'); ph.tapel("label == 'Add' AND type == 'XCUIElementTypeButton'", 'confirmar'); time.sleep(4); ph.shot('2-inicio')
        ph.ex('mobile: pressButton', name='home'); time.sleep(2)
        for k in range(4):
            if ph.find("type == 'XCUIElementTypeIcon' AND label BEGINSWITH 'JcMUsiC'"): break
            ph.ex('mobile: swipe', direction='left'); time.sleep(1.2)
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
