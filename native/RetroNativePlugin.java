package com.jc.retroamp;

import android.Manifest;
import android.app.Activity;
import android.content.pm.ActivityInfo;
import android.os.Bundle;
import android.speech.tts.TextToSpeech;
import android.speech.tts.UtteranceProgressListener;
import android.speech.tts.Voice;
import android.view.Window;
import android.view.WindowManager;
import androidx.core.view.WindowCompat;
import androidx.core.view.WindowInsetsCompat;
import androidx.core.view.WindowInsetsControllerCompat;
import java.util.ArrayList;
import java.util.List;
import java.util.Locale;
import android.content.ContentUris;
import android.content.Context;
import android.content.Intent;
import android.database.Cursor;
import android.net.Uri;
import android.os.Build;
import android.provider.MediaStore;
import androidx.core.content.ContextCompat;
import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.PermissionState;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import com.getcapacitor.annotation.Permission;
import com.getcapacitor.annotation.PermissionCallback;

/**
 * JcMUsiC: lectura de la biblioteca de música del teléfono (MediaStore),
 * servicio en primer plano para que el audio siga sonando con la pantalla apagada,
 * voz de doblaje (TextToSpeech), descargas de video y pantalla completa.
 */
@CapacitorPlugin(
    name = "RetroNative",
    permissions = {
        @Permission(strings = { Manifest.permission.READ_MEDIA_AUDIO }, alias = "audio33"),
        @Permission(strings = { Manifest.permission.READ_EXTERNAL_STORAGE }, alias = "audioLegacy"),
        @Permission(strings = { Manifest.permission.POST_NOTIFICATIONS }, alias = "notifications")
    }
)
public class RetroNativePlugin extends Plugin {

    private boolean askedNotifications = false;

    @Override
    public void load() {
        super.load();
        // Servidor interno del reproductor de video (127.0.0.1 con clave aleatoria)
        try { LocalServer.start(getContext()); } catch (Exception ignored) {}
        // Motor yt-dlp + QuickJS: se prepara en segundo plano al abrir la app
        try { YtDlp.start(getContext()); } catch (Throwable ignored) {}
    }

    /* ================= Motor yt-dlp ================= */

    @PluginMethod
    public void ytdlpInfo(final PluginCall call) {
        final String id = call.getString("id", "");
        if (id == null || !id.matches("[A-Za-z0-9_-]{6,20}")) { call.reject("id de video inválido"); return; }
        final String clients = call.getString("clients", "");
        new Thread(() -> {
            try {
                JSObject o = new JSObject();
                o.put("json", YtDlp.info(getContext(), id, clients));
                call.resolve(o);
            } catch (Exception e) {
                call.reject(e.getMessage() == null ? "yt-dlp falló" : e.getMessage());
            }
        }, "ytdlp-info").start();
    }

    @PluginMethod
    public void ytdlpStatus(PluginCall call) {
        try {
            call.resolve(new JSObject(YtDlp.status(getContext()).toString()));
        } catch (Exception e) {
            call.reject(e.getMessage());
        }
    }

    @PluginMethod
    public void ytdlpUpdate(final PluginCall call) {
        final boolean nightly = Boolean.TRUE.equals(call.getBoolean("nightly", false));
        new Thread(() -> {
            try {
                call.resolve(new JSObject(YtDlp.update(getContext(), nightly).toString()));
            } catch (Exception e) {
                call.reject(YtDlp.cleanError(e.getMessage()));
            }
        }, "ytdlp-update").start();
    }

    @PluginMethod
    public void serverInfo(PluginCall call) {
        try { LocalServer.start(getContext()); } catch (Exception e) { call.reject("servidor interno: " + e.getMessage()); return; }
        JSObject ret = new JSObject();
        ret.put("port", LocalServer.port());
        ret.put("key", LocalServer.key());
        call.resolve(ret);
    }

    private String audioAlias() {
        return Build.VERSION.SDK_INT >= 33 ? "audio33" : "audioLegacy";
    }

    @PluginMethod
    public void scan(PluginCall call) {
        if (getPermissionState(audioAlias()) != PermissionState.GRANTED) {
            requestPermissionForAlias(audioAlias(), call, "audioPermCallback");
            return;
        }
        doScan(call);
    }

    @PermissionCallback
    private void audioPermCallback(PluginCall call) {
        if (getPermissionState(audioAlias()) == PermissionState.GRANTED) {
            doScan(call);
        } else {
            call.reject("Permiso de música denegado. Actívalo en Ajustes > Apps > JcMUsiC > Permisos.");
        }
    }

    private void doScan(final PluginCall call) {
        new Thread(() -> {
            JSArray list = new JSArray();
            Cursor c = null;
            try {
                Uri collection = Build.VERSION.SDK_INT >= 29
                    ? MediaStore.Audio.Media.getContentUri(MediaStore.VOLUME_EXTERNAL)
                    : MediaStore.Audio.Media.EXTERNAL_CONTENT_URI;
                String[] projection = new String[] {
                    MediaStore.Audio.Media._ID,
                    MediaStore.Audio.Media.TITLE,
                    MediaStore.Audio.Media.ARTIST,
                    MediaStore.Audio.Media.ALBUM,
                    MediaStore.Audio.Media.DURATION,
                    MediaStore.Audio.Media.MIME_TYPE,
                    MediaStore.Audio.Media.SIZE,
                    MediaStore.Audio.Media.DISPLAY_NAME,
                    MediaStore.Audio.Media.DATE_ADDED
                };
                String selection = MediaStore.Audio.Media.IS_MUSIC + " != 0 OR " + MediaStore.Audio.Media.DURATION + " >= 30000";
                c = getContext().getContentResolver().query(collection, projection, selection, null, MediaStore.Audio.Media.TITLE + " ASC");
                if (c != null) {
                    int iId = c.getColumnIndexOrThrow(MediaStore.Audio.Media._ID);
                    int iTitle = c.getColumnIndexOrThrow(MediaStore.Audio.Media.TITLE);
                    int iArtist = c.getColumnIndexOrThrow(MediaStore.Audio.Media.ARTIST);
                    int iAlbum = c.getColumnIndexOrThrow(MediaStore.Audio.Media.ALBUM);
                    int iDur = c.getColumnIndexOrThrow(MediaStore.Audio.Media.DURATION);
                    int iMime = c.getColumnIndexOrThrow(MediaStore.Audio.Media.MIME_TYPE);
                    int iSize = c.getColumnIndexOrThrow(MediaStore.Audio.Media.SIZE);
                    int iName = c.getColumnIndexOrThrow(MediaStore.Audio.Media.DISPLAY_NAME);
                    int iAdded = c.getColumnIndexOrThrow(MediaStore.Audio.Media.DATE_ADDED);
                    while (c.moveToNext()) {
                        long id = c.getLong(iId);
                        Uri uri = ContentUris.withAppendedId(MediaStore.Audio.Media.EXTERNAL_CONTENT_URI, id);
                        JSObject o = new JSObject();
                        o.put("id", String.valueOf(id));
                        o.put("uri", uri.toString());
                        o.put("title", c.getString(iTitle));
                        o.put("artist", c.getString(iArtist));
                        o.put("album", c.getString(iAlbum));
                        o.put("duration", c.getLong(iDur));
                        o.put("mime", c.getString(iMime));
                        o.put("size", c.getLong(iSize));
                        o.put("name", c.getString(iName));
                        o.put("dateAdded", c.getLong(iAdded));
                        list.put(o);
                    }
                }
                JSObject ret = new JSObject();
                ret.put("tracks", list);
                call.resolve(ret);
            } catch (Exception e) {
                call.reject("Error leyendo la música: " + e.getMessage());
            } finally {
                if (c != null) c.close();
            }
        }).start();
    }

    @PluginMethod
    public void startService(PluginCall call) {
        if (Build.VERSION.SDK_INT >= 33 && !askedNotifications && getPermissionState("notifications") != PermissionState.GRANTED) {
            askedNotifications = true;
            requestPermissionForAlias("notifications", call, "notifPermCallback");
            return;
        }
        doStartService(call);
    }

    @PermissionCallback
    private void notifPermCallback(PluginCall call) {
        doStartService(call);
    }

    private void doStartService(PluginCall call) {
        String title = call.getString("title", "JcMUsiC");
        Context ctx = getContext();
        Intent i = new Intent(ctx, PlaybackService.class);
        i.putExtra("title", title);
        try {
            if (PlaybackService.running) {
                ctx.startService(i);
            } else {
                ContextCompat.startForegroundService(ctx, i);
            }
            call.resolve();
        } catch (Exception e) {
            call.reject("No se pudo iniciar el servicio: " + e.getMessage());
        }
    }

    /** Título de la canción que suena en la radio actual (metadatos ICY). */
    @PluginMethod
    public void radioMeta(PluginCall call) {
        JSObject ret = new JSObject();
        ret.put("title", RadioProxy.currentTitle);
        call.resolve(ret);
    }

    @PluginMethod
    public void stopService(PluginCall call) {
        Context ctx = getContext();
        ctx.stopService(new Intent(ctx, PlaybackService.class));
        call.resolve();
    }

    /* ================= Voz de doblaje (TextToSpeech de Android) ================= */

    private TextToSpeech tts;
    private boolean ttsReady = false;
    private final List<PluginCall> ttsWaiting = new ArrayList<>();

    @PluginMethod
    public void ttsInit(PluginCall call) {
        if (ttsReady) {
            call.resolve(voicesResult());
            return;
        }
        synchronized (ttsWaiting) {
            ttsWaiting.add(call);
        }
        if (tts != null) return;
        tts = new TextToSpeech(getContext(), status -> {
            ttsReady = status == TextToSpeech.SUCCESS;
            if (ttsReady) {
                pickSpanish(null);
                tts.setOnUtteranceProgressListener(new UtteranceProgressListener() {
                    @Override
                    public void onStart(String id) { ttsEvent("start", id); }
                    @Override
                    public void onDone(String id) { ttsEvent("done", id); }
                    @Override
                    public void onError(String id) { ttsEvent("error", id); }
                    @Override
                    public void onStop(String id, boolean interrupted) { ttsEvent("stop", id); }
                });
            }
            List<PluginCall> list;
            synchronized (ttsWaiting) {
                list = new ArrayList<>(ttsWaiting);
                ttsWaiting.clear();
            }
            for (PluginCall c : list) {
                if (ttsReady) c.resolve(voicesResult());
                else c.reject("El teléfono no tiene un motor de voz. Instala 'Servicios de voz de Google' desde Play Store.");
            }
            if (!ttsReady) {
                try { tts.shutdown(); } catch (Exception ignored) {}
                tts = null;
            }
        });
    }

    private void ttsEvent(String ev, String id) {
        JSObject o = new JSObject();
        o.put("ev", ev);
        o.put("id", id);
        notifyListeners("tts", o);
    }

    /** Elige la voz: la pedida por nombre o, si no, español latino (EE. UU./México/Latinoamérica). */
    private String pickSpanish(String name) {
        if (tts == null) return null;
        Voice chosen = null;
        try {
            if (tts.getVoices() != null) {
                if (name != null && !name.isEmpty()) {
                    for (Voice v : tts.getVoices()) if (v.getName().equals(name)) chosen = v;
                }
                if (chosen == null) {
                    String[] prefs = { "US", "MX", "419", "CO", "AR", "CL", "PE" };
                    for (String c : prefs) {
                        for (Voice v : tts.getVoices()) {
                            Locale l = v.getLocale();
                            boolean installed = v.getFeatures() == null || !v.getFeatures().contains(TextToSpeech.Engine.KEY_FEATURE_NOT_INSTALLED);
                            if ("es".equals(l.getLanguage()) && c.equalsIgnoreCase(l.getCountry()) && installed && !v.isNetworkConnectionRequired()) {
                                if (chosen == null || v.getQuality() > chosen.getQuality()) chosen = v;
                            }
                        }
                        if (chosen != null) break;
                    }
                }
            }
        } catch (Exception ignored) {}
        if (chosen != null) {
            tts.setVoice(chosen);
            return chosen.getName();
        }
        int r = tts.setLanguage(new Locale("es", "US"));
        if (r < 0) r = tts.setLanguage(new Locale("es", "MX"));
        if (r < 0) tts.setLanguage(new Locale("es"));
        return null;
    }

    private JSObject voicesResult() {
        JSObject ret = new JSObject();
        JSArray arr = new JSArray();
        try {
            if (tts != null && tts.getVoices() != null) {
                for (Voice v : tts.getVoices()) {
                    Locale l = v.getLocale();
                    if (!"es".equals(l.getLanguage())) continue;
                    boolean installed = v.getFeatures() == null || !v.getFeatures().contains(TextToSpeech.Engine.KEY_FEATURE_NOT_INSTALLED);
                    JSObject o = new JSObject();
                    o.put("name", v.getName());
                    o.put("lang", l.toLanguageTag());
                    o.put("quality", v.getQuality());
                    o.put("network", v.isNetworkConnectionRequired());
                    o.put("installed", installed);
                    arr.put(o);
                }
            }
        } catch (Exception ignored) {}
        ret.put("voices", arr);
        Voice cur = null;
        try { cur = tts != null ? tts.getVoice() : null; } catch (Exception ignored) {}
        ret.put("current", cur != null ? cur.getName() : "");
        return ret;
    }

    @PluginMethod
    public void ttsSetVoice(PluginCall call) {
        if (!ttsReady) { call.reject("voz no iniciada"); return; }
        String used = pickSpanish(call.getString("name", ""));
        JSObject ret = new JSObject();
        ret.put("current", used == null ? "" : used);
        call.resolve(ret);
    }

    @PluginMethod
    public void ttsSpeak(PluginCall call) {
        if (!ttsReady || tts == null) { call.reject("voz no iniciada"); return; }
        String text = call.getString("text", "");
        String id = call.getString("id", String.valueOf(System.nanoTime()));
        float rate = call.getFloat("rate", 1f);
        float pitch = call.getFloat("pitch", 1f);
        boolean flush = Boolean.TRUE.equals(call.getBoolean("flush", false));
        tts.setSpeechRate(Math.max(0.5f, Math.min(2.5f, rate)));
        tts.setPitch(Math.max(0.5f, Math.min(2f, pitch)));
        Bundle params = new Bundle();
        params.putFloat(TextToSpeech.Engine.KEY_PARAM_VOLUME, call.getFloat("volume", 1f));
        int r = tts.speak(text, flush ? TextToSpeech.QUEUE_FLUSH : TextToSpeech.QUEUE_ADD, params, id);
        if (r == TextToSpeech.ERROR) call.reject("no se pudo hablar");
        else call.resolve();
    }

    @PluginMethod
    public void ttsStop(PluginCall call) {
        if (tts != null) tts.stop();
        call.resolve();
    }

    @Override
    protected void handleOnDestroy() {
        if (tts != null) {
            try { tts.shutdown(); } catch (Exception ignored) {}
            tts = null;
            ttsReady = false;
        }
        super.handleOnDestroy();
    }

    /* ================= Descargas de video ================= */

    @PluginMethod
    public void dlStart(PluginCall call) {
        String job = call.getString("job");
        String vUrl = call.getString("vUrl");
        if (job == null || vUrl == null) { call.reject("faltan datos de la descarga"); return; }
        String aUrl = call.getString("aUrl", "");
        long vLen = parseLen(call.getString("vLen", "0"));
        long aLen = parseLen(call.getString("aLen", "0"));
        String ua = call.getString("ua", "Mozilla/5.0");
        VideoDownloader.start(getContext(), job, call.getString("title", "video"), vUrl, vLen, aUrl, aLen,
            ua, call.getString("aUa", ua), new VideoDownloader.Listener() {
                @Override
                public void progress(String j, String phase, long got, long total) {
                    JSObject o = new JSObject();
                    o.put("job", j); o.put("phase", phase); o.put("got", got); o.put("total", total);
                    notifyListeners("dl", o);
                }
                @Override
                public void done(String j, String uri, long size) {
                    JSObject o = new JSObject();
                    o.put("job", j); o.put("phase", "done"); o.put("uri", uri); o.put("size", size);
                    notifyListeners("dl", o, true);
                }
                @Override
                public void error(String j, String message) {
                    JSObject o = new JSObject();
                    o.put("job", j); o.put("phase", "error"); o.put("message", message);
                    notifyListeners("dl", o, true);
                }
            });
        JSObject ret = new JSObject();
        ret.put("job", job);
        call.resolve(ret);
    }

    private static long parseLen(String s) {
        try { return Long.parseLong(s); } catch (Exception e) { return 0; }
    }

    @PluginMethod
    public void dlCancel(PluginCall call) {
        String job = call.getString("job");
        if (job != null) VideoDownloader.cancel(job);
        call.resolve();
    }

    @PluginMethod
    public void mediaDelete(PluginCall call) {
        JSObject ret = new JSObject();
        ret.put("ok", VideoDownloader.delete(getContext(), call.getString("uri", "")));
        call.resolve(ret);
    }

    @PluginMethod
    public void mediaExists(PluginCall call) {
        JSObject ret = new JSObject();
        ret.put("ok", VideoDownloader.exists(getContext(), call.getString("uri", "")));
        call.resolve(ret);
    }

    /* ================= Pantalla completa y pantalla encendida ================= */

    @PluginMethod
    public void fullscreen(PluginCall call) {
        final boolean on = Boolean.TRUE.equals(call.getBoolean("on", false));
        final Activity act = getActivity();
        if (act == null) { call.resolve(); return; }
        act.runOnUiThread(() -> {
            act.setRequestedOrientation(on ? ActivityInfo.SCREEN_ORIENTATION_SENSOR_LANDSCAPE : ActivityInfo.SCREEN_ORIENTATION_UNSPECIFIED);
            Window w = act.getWindow();
            WindowInsetsControllerCompat c = WindowCompat.getInsetsController(w, w.getDecorView());
            if (on) {
                c.setSystemBarsBehavior(WindowInsetsControllerCompat.BEHAVIOR_SHOW_TRANSIENT_BARS_BY_SWIPE);
                c.hide(WindowInsetsCompat.Type.systemBars());
            } else {
                c.show(WindowInsetsCompat.Type.systemBars());
            }
            call.resolve();
        });
    }

    @PluginMethod
    public void keepAwake(PluginCall call) {
        final boolean on = Boolean.TRUE.equals(call.getBoolean("on", false));
        final Activity act = getActivity();
        if (act == null) { call.resolve(); return; }
        act.runOnUiThread(() -> {
            if (on) act.getWindow().addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
            else act.getWindow().clearFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
            call.resolve();
        });
    }
}
