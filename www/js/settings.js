// JcMUsiC · Ajustes y diagnóstico
import { storageInfo, requestPersist } from './db.js';
import { loadFFmpeg, isCached, isLoaded } from './decoder.js';
import { NativeYouTube, proxied } from './ytnative.js';
import { pickFormats, captionInfo, loadSubs } from './video.js';
import { $, host, toast, settings, saveSettings, Native, NATIVE, IS_IOS, VERSION, emit } from './core.js';
import { openSheet, closeSheet } from './ui.js';
import { confirmBox } from './dialogs.js';
import { scanDevice, wipeLibrary } from './library.js';
import { yt, ytn } from './player.js';
import { ensureVoice, fillVoices } from './online.js';
import { drawCurve } from './sound.js';
import { resetColors, paintTint, draw } from './now.js';

export function applyTheme() {
  document.documentElement.dataset.theme = settings.theme;
  document.querySelectorAll('[data-theme-set]').forEach(b => b.setAttribute('aria-pressed', String(b.dataset.themeSet === settings.theme)));
  resetColors(); paintTint(); draw(); drawCurve();
}

export async function openSettings() {
  $('sXfade').value = String(settings.xfade || 0); $('sOnline').checked = settings.online;
  $('sHidden').hidden = !settings.hiddenDev.length; $('sHidden').textContent = `Recuperar ${settings.hiddenDev.length} canciones ocultas`;
  fillVoices();
  $('sHaptics').checked = settings.haptics; $('sResume').checked = settings.resume;
  $('sQuality').value = String(settings.vQuality); $('sSubs').value = settings.vSubs; $('sDubAuto').checked = settings.dubAuto;
  $('sDubYt').checked = settings.dubYtTrack; $('sDubRate').value = String(settings.dubRate); $('sDubOrig').value = String(settings.dubOrig);
  $('sServer').value = settings.ytServer; $('sFormat').value = settings.ytFormat;
  $('sPiped').value = settings.pipedList.join('\n'); $('sInv').value = settings.invList.join('\n');
  $('sUsePublic').checked = settings.usePublic; $('sClientsUrl').value = settings.clientsUrl; $('sYtPreload').checked = settings.ytPreload;
  $('ytModeHint').textContent = NATIVE
    ? 'La app pide el audio directo a YouTube desde tu teléfono. Si YouTube cambia algo, toca Actualizar clientes o usa tu servidor yt-dlp como respaldo.'
    : 'En la versión web el navegador no puede hablar directo con YouTube. Usa tu servidor yt-dlp en Termux (http://127.0.0.1:8765) o instala la APK.';
  $('sDecoderState').textContent = isLoaded() ? 'Listo' : (await isCached()) ? 'Descargado' : '';
  const st = await storageInfo();
  $('sStorage').textContent = `Usas ${(st.usage / 1048576).toFixed(1)} MB de ${(st.quota / 1073741824).toFixed(1)} GB disponibles. ${st.persisted ? 'Protegida: el sistema no la borrará para liberar espacio.' : 'Sin protección: el sistema podría borrarla si se queda sin espacio.'}`;
  $('verLbl').textContent = 'v' + VERSION + (NATIVE ? ' (APK)' : '');
  openSheet($('sheetSettings'));
}
function log(msg, reset = false) { const l = $('sLog'); l.hidden = false; if (reset) l.textContent = ''; l.textContent += msg + '\n'; l.scrollTop = l.scrollHeight; }

export function wireSettings() {
  $('btnSettings').onclick = openSettings;
  $('sXfade').onchange = e => { settings.xfade = +e.target.value; saveSettings(); };
  $('sOnline').onchange = e => { settings.online = e.target.checked; saveSettings(); };
  $('sRescan').onclick = () => scanDevice();
  $('sHidden').onclick = async () => { settings.hiddenDev = []; saveSettings(); $('sHidden').hidden = true; await scanDevice(); };
  document.querySelectorAll('[data-theme-set]').forEach(b => b.onclick = () => { settings.theme = b.dataset.themeSet; applyTheme(); saveSettings(); });
  $('sHaptics').onchange = e => { settings.haptics = e.target.checked; saveSettings(); };
  $('sResume').onchange = e => { settings.resume = e.target.checked; saveSettings(); };
  $('sServer').onchange = e => { settings.ytServer = e.target.value.trim().replace(/\/+$/, ''); saveSettings(); };
  $('sFormat').onchange = e => { settings.ytFormat = e.target.value; saveSettings(); };
  $('sUsePublic').onchange = e => { settings.usePublic = e.target.checked; saveSettings(); };
  $('sYtPreload').onchange = e => { settings.ytPreload = e.target.checked; saveSettings(); };
  $('sClientsUrl').onchange = e => { settings.clientsUrl = e.target.value.trim(); saveSettings(); };
  const lines = v => v.split(/\s+/).map(s => s.trim().replace(/\/+$/, '')).filter(s => /^https?:\/\//.test(s));
  $('sPiped').onchange = e => { settings.pipedList = lines(e.target.value); saveSettings(); };
  $('sInv').onchange = e => { settings.invList = lines(e.target.value); saveSettings(); };

  $('sServerTest').onclick = async () => {
    settings.ytServer = $('sServer').value.trim().replace(/\/+$/, ''); saveSettings();
    if (!settings.ytServer) { $('sServerState').textContent = 'Escribe la dirección primero'; return; }
    $('sServerState').textContent = 'Probando…';
    try { const j = await yt.pingServer(settings.ytServer); $('sServerState').textContent = `Conectado. yt-dlp ${j.yt_dlp || '?'}, motor JS ${j.js_runtime || 'ninguno'}`; }
    catch (e) { $('sServerState').textContent = 'Sin respuesta: ' + (e.message || e); }
  };

  $('sTestNative').onclick = async () => {
    if (!ytn) return;
    log('Probando YouTube directo…', true);
    try {
      const st = await Native.ytdlpStatus();
      log(`Motor yt-dlp ${st.version || '(preparando…)'} · QuickJS ${st.quickjs ? 'sí' : 'NO'}${st.error ? ' · error: ' + st.error : ''}${st.lastUpdate ? ' · actualización: ' + st.lastUpdate : ''}`);
    } catch (e) { log('Motor yt-dlp: ' + (e.message || e)); }
    try {
      const t0 = performance.now();
      const items = await ytn.search('lofi');
      log(`Búsqueda: ${items.length} resultados en ${Math.round(performance.now() - t0)} ms`);
      if (!items.length) { log('YouTube no devolvió resultados.'); return; }
      const vid = items[0].id;
      log(`Probando audio de: ${items[0].title}`);
      let ok = false;
      for await (const c of ytn.candidates(vid, settings.ytFormat !== 'm4a')) {
        log(`Cliente ${c.client}: URL obtenida (${c.kbps} kbps). Probando descarga…`);
        try {
          const r = await fetch(c.url, { headers: { Range: 'bytes=0-65535' } });
          const n = (await r.arrayBuffer()).byteLength;
          log(`  HTTP ${r.status}, ${n} bytes recibidos`);
          if (r.ok && n > 1000) { ok = true; ytn.markGood(c); break; }
        } catch (e) { log('  Error: ' + (e.message || e)); }
      }
      ytn.lastErrors.forEach(e => log('  ' + e));
      log(ok ? 'Resultado: YouTube directo funciona.' : 'Resultado: ningún cliente entregó audio. Toca Actualizar clientes o configura tu servidor yt-dlp.');
      log('Probando video y subtítulos…');
      try {
        const t1 = performance.now();
        const { client, data } = await ytn.playerResponse(vid, { needVideo: true });
        log(`Extracción con ${client.id} en ${((performance.now() - t1) / 1000).toFixed(1)} s`);
        (ytn.lastWarnings || []).forEach(w => log('  aviso: ' + w));
        const f = pickFormats(data, 1080);
        if (f.videos[0]) {
          try {
            const r = await fetch(proxied(f.videos[f.videos.length > 1 ? 1 : 0].f, client.ua), { headers: { Range: 'bytes=0-65535' } });
            const n = (await r.arrayBuffer()).byteLength;
            log(`Video ${f.videos[f.videos.length > 1 ? 1 : 0].label}: HTTP ${r.status}, ${n} bytes`);
          } catch (e) { log('Video: ' + (e.message || e)); }
        }
        log(`Cliente ${client.id}: video ${f.videos.map(v => v.label).join(', ') || 'ninguno'}${f.muxed ? ' · combinado ' + (f.muxed.qualityLabel || '') : ''}`);
        log(`Audio: ${f.audioTracks.map(t => t.name + (t.isDefault ? ' (original)' : '')).join(', ')} · descarga MP4 ${f.dlVideo ? 'sí, ' + (f.dlVideo.qualityLabel || '') : 'no'}`);
        const info = captionInfo(data);
        log(`Subtítulos: ${info.tracks.length} pistas (${info.tracks.map(t => t.lang + (t.asr ? ' auto' : '')).join(', ') || 'ninguna'})`);
        if (info.tracks.length) {
          const subs = await loadSubs(data, client.ua);
          log(`  Original: ${subs.orig ? subs.orig.length + ' líneas' : 'falló ' + (subs.origError || '')} · Español: ${subs.es ? subs.es.length + ' líneas (' + subs.esSource + ')' : 'falló ' + (subs.esError || '')}`);
        }
      } catch (e) { log('Video: ' + (e.message || e) + ' ' + (e.tried || []).join(' · ')); }
    } catch (e) { log('Error: ' + (e.message || e)); }
  };
  $('sQuality').onchange = e => { settings.vQuality = +e.target.value; saveSettings(); };
  $('sSubs').onchange = e => { settings.vSubs = e.target.value; saveSettings(); };
  $('sDubAuto').onchange = e => { settings.dubAuto = e.target.checked; saveSettings(); };
  $('sDubYt').onchange = e => { settings.dubYtTrack = e.target.checked; saveSettings(); };
  $('sDubRate').onchange = e => { settings.dubRate = +e.target.value; saveSettings(); };
  $('sDubOrig').onchange = e => { settings.dubOrig = +e.target.value; saveSettings(); };
  $('sDubVoice').onchange = async e => { settings.dubVoice = e.target.value; saveSettings(); if (Native) { try { await Native.ttsSetVoice({ name: settings.dubVoice }); } catch {} } };
  $('sDubTest').onclick = async () => {
    if (!(await ensureVoice())) return;
    Native.ttsSpeak({ text: 'Hola JC, así suena el doblaje en español latino de tus videos.', rate: settings.dubRate || 1, flush: true, id: 'test' }).catch(e => toast(e.message || 'Error de voz'));
  };
  if (!NATIVE && IS_IOS && $('sAshellBox')) {
    $('sAshellBox').classList.remove('hidden');
    $('sAshellName').value = settings.ashellShortcut || 'YT_DOWNLOADER';
    $('sAshellName').onchange = () => { settings.ashellShortcut = $('sAshellName').value.trim() || 'YT_DOWNLOADER'; saveSettings(); };
  }
  const ytdlpRefresh = async () => {
    if (!Native || !$('sYtdlpState')) return;
    try {
      const st = await Native.ytdlpStatus();
      $('sYtdlpState').textContent = st.error ? 'Error: ' + st.error
        : st.version ? `yt-dlp ${st.version} · QuickJS ${st.quickjs ? 'listo' : 'falta'}`
        : 'Preparando el motor (la primera vez tarda unos segundos)…';
    } catch (e) { $('sYtdlpState').textContent = 'Motor no disponible: ' + (e.message || e); }
  };
  ytdlpRefresh();
  setTimeout(ytdlpRefresh, 8000);
  if ($('sYtdlpUpdate')) $('sYtdlpUpdate').onclick = async () => {
    const nightly = $('sYtdlpNightly').checked;
    $('sYtdlpState').textContent = 'Actualizando yt-dlp' + (nightly ? ' (nightly)' : '') + '…';
    try {
      const r = await Native.ytdlpUpdate({ nightly });
      ytn?.cache.clear();
      $('sYtdlpState').textContent = (r.status === 'ALREADY_UP_TO_DATE' ? 'Ya estaba al día: ' : 'Actualizado: ') + 'yt-dlp ' + (r.version || '?');
    } catch (e) { $('sYtdlpState').textContent = 'No se pudo actualizar: ' + (e.message || e); }
  };

  $('sUpdateClients').onclick = async () => {
    log('Descargando configuración de clientes…', true);
    try {
      const cfg = await NativeYouTube.fetchRemoteConfig(settings.clientsUrl);
      settings.ytClients = cfg; settings.ytClientsAt = Date.now(); saveSettings();
      log(`Listo: versión ${cfg.version || '?'} con ${cfg.clients.length} clientes (${cfg.clients.map(c => c.id).join(', ')}).`);
    } catch (e) { log('No se pudo actualizar: ' + (e.message || e) + '. Revisa que el repositorio sea público y la dirección.'); }
  };
  $('sDiscover').onclick = async () => {
    log('Consultando listas oficiales de instancias…', true);
    const r = await yt.discover();
    if (r.piped.length) settings.pipedList = r.piped.slice(0, 12);
    if (r.inv.length) settings.invList = r.inv.slice(0, 12);
    saveSettings();
    $('sPiped').value = settings.pipedList.join('\n'); $('sInv').value = settings.invList.join('\n');
    log(`Piped: ${r.piped.length} · Invidious con API: ${r.inv.length}`);
  };
  $('sTestAll').onclick = async () => {
    log('Probando fuentes con la búsqueda "test"…', true);
    if (ytn) { try { const t0 = performance.now(); const it = await ytn.search('test'); log(`✓ YouTube directo  ${Math.round(performance.now() - t0)} ms, ${it.length} resultados`); } catch (e) { log('✗ YouTube directo  ' + (e.message || e)); } }
    await Promise.all(yt.sources().map(async s => {
      const t0 = performance.now();
      try { const items = await yt['_search_' + s.type](s.base, 'test'); log(`✓ ${host(s.base)}  ${Math.round(performance.now() - t0)} ms, ${items.length} resultados`); }
      catch (e) { log(`✗ ${host(s.base)}  ${e.message || e}`); }
    }));
    log('Las fuentes que fallan se saltan solas.');
  };
  $('sDecoder').onclick = async () => {
    try { await loadFFmpeg(m => { $('sDecoderState').textContent = m; }); $('sDecoderState').textContent = 'Listo, disponible sin conexión'; }
    catch (e) { $('sDecoderState').textContent = 'Error: ' + (e.message || e); }
  };
  $('sPersist').onclick = async () => { const ok = await requestPersist(); toast(ok ? 'Biblioteca protegida' : 'El sistema no concedió la protección. Instalar la app ayuda.'); closeSheet($('sheetSettings')); };
  $('sWipe').onclick = async () => {
    closeSheet($('sheetSettings'));
    if (!(await confirmBox('Borrar biblioteca', 'Se borran las canciones importadas, las listas, las favoritas y las canciones guardadas de YouTube. Los archivos de tu teléfono no se tocan. No se puede deshacer.', 'Borrar todo'))) return;
    await wipeLibrary(); toast('Biblioteca borrada');
  };
}

// Actualiza la configuración de clientes de YouTube en segundo plano una vez al día
export async function autoUpdateClients() {
  if (!ytn || !settings.clientsUrl || Date.now() - (settings.ytClientsAt || 0) < 24 * 3600e3) return;
  try { const cfg = await NativeYouTube.fetchRemoteConfig(settings.clientsUrl); settings.ytClients = cfg; settings.ytClientsAt = Date.now(); saveSettings(); }
  catch { settings.ytClientsAt = Date.now() - 20 * 3600e3; }
}

