package com.jc.retroamp;

import android.content.Context;
import android.content.SharedPreferences;
import com.yausername.youtubedl_android.YoutubeDL;
import com.yausername.youtubedl_android.YoutubeDLRequest;
import com.yausername.youtubedl_android.YoutubeDLResponse;
import java.io.File;
import java.util.ArrayList;
import java.util.Iterator;
import java.util.List;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.Future;
import org.json.JSONArray;
import org.json.JSONObject;

/**
 * Motor yt-dlp dentro de la APK (Python 3.12 + yt-dlp de youtubedl-android).
 * QuickJS (libqjs.so) resuelve los desafíos JavaScript de YouTube: sin un motor JS,
 * YouTube entrega enlaces que responden 403 y el video no carga.
 *
 * info() devuelve un JSON recortado con lo que usa la app: formatos con su User-Agent,
 * subtítulos y la pista original de subtítulos automáticos.
 */
final class YtDlp {
    private YtDlp() {}

    private static final ExecutorService EXEC = Executors.newSingleThreadExecutor();
    private static volatile boolean ready = false;
    private static volatile String initError = null;
    private static volatile String version = null;
    private static volatile String lastUpdate = "";
    private static File binDir, cacheDir;
    private static Future<?> initJob;

    private static final String PREFS = "jcmusic_ytdlp";
    private static final long SEMANA = 7L * 24 * 3600 * 1000;

    /** Arranca el motor en segundo plano (la primera vez descomprime Python, unos segundos). */
    static synchronized void start(final Context ctx) {
        if (initJob != null) return;
        final Context app = ctx.getApplicationContext();
        initJob = EXEC.submit(() -> {
            try {
                binDir = new File(app.getApplicationInfo().nativeLibraryDir);
                cacheDir = new File(app.getCacheDir(), "yt-dlp");
                cacheDir.mkdirs();
                YoutubeDL.getInstance().init(app);
                ready = true;
                // El yt-dlp de la librería es de nov-2025: se actualiza al primer arranque y luego cada semana
                SharedPreferences p = app.getSharedPreferences(PREFS, Context.MODE_PRIVATE);
                long last = p.getLong("lastUpdate", 0);
                if (YoutubeDL.getInstance().version(app) == null || System.currentTimeMillis() - last > SEMANA) {
                    try {
                        YoutubeDL.UpdateStatus st = YoutubeDL.getInstance().updateYoutubeDL(app, YoutubeDL.UpdateChannel._STABLE);
                        p.edit().putLong("lastUpdate", System.currentTimeMillis()).apply();
                        lastUpdate = String.valueOf(st);
                    } catch (Exception e) {
                        lastUpdate = "sin actualizar: " + e.getMessage();
                    }
                }
                version = readVersion(app);
            } catch (Throwable e) {
                initError = e.getClass().getSimpleName() + ": " + e.getMessage();
            }
        });
    }

    static File quickJs() { return binDir == null ? null : new File(binDir, "libqjs.so"); }

    private static void waitInit(Context ctx) throws Exception {
        start(ctx);
        initJob.get();
        if (!ready) throw new Exception("motor yt-dlp no disponible: " + initError);
    }

    private static String readVersion(Context ctx) {
        String v = YoutubeDL.getInstance().version(ctx);
        if (v != null) return v;
        try {
            YoutubeDLRequest r = new YoutubeDLRequest(new ArrayList<String>());
            r.addOption("--version");
            YoutubeDLResponse resp = YoutubeDL.getInstance().execute(r, null, false, null);
            String[] lines = resp.getOut().trim().split("\n");
            return lines[lines.length - 1].trim();
        } catch (Exception e) {
            return null;
        }
    }

    static JSONObject status(Context ctx) {
        JSONObject o = new JSONObject();
        try {
            o.put("ready", ready);
            o.put("error", initError == null ? "" : initError);
            o.put("version", version == null ? "" : version);
            File q = quickJs();
            o.put("quickjs", q != null && q.exists());
            o.put("lastUpdate", lastUpdate);
        } catch (Exception ignored) {}
        return o;
    }

    /** Actualiza yt-dlp desde GitHub. Devuelve el estado y la versión nueva. */
    static JSONObject update(final Context ctx, final boolean nightly) throws Exception {
        waitInit(ctx);
        Future<JSONObject> f = EXEC.submit(() -> {
            YoutubeDL.UpdateStatus st = YoutubeDL.getInstance().updateYoutubeDL(ctx,
                nightly ? YoutubeDL.UpdateChannel._NIGHTLY : YoutubeDL.UpdateChannel._STABLE);
            ctx.getSharedPreferences(PREFS, Context.MODE_PRIVATE).edit()
                .putLong("lastUpdate", System.currentTimeMillis()).apply();
            version = readVersion(ctx);
            JSONObject o = new JSONObject();
            o.put("status", String.valueOf(st));
            o.put("version", version == null ? "" : version);
            return o;
        });
        return f.get();
    }

    /** Información del video con yt-dlp (-J). clients: lista opcional de clientes de YouTube. */
    static String info(final Context ctx, final String id, final String clients) throws Exception {
        waitInit(ctx);
        Future<String> f = EXEC.submit(() -> {
            YoutubeDLRequest r = new YoutubeDLRequest("https://www.youtube.com/watch?v=" + id);
            r.addOption("-J");
            r.addOption("--no-playlist");
            r.addOption("--ignore-no-formats-error");
            r.addOption("--socket-timeout", "20");
            r.addOption("--cache-dir", cacheDir.getAbsolutePath());
            File q = quickJs();
            if (q != null && q.exists()) r.addOption("--js-runtimes", "quickjs:" + q.getAbsolutePath());
            r.addOption("--remote-components", "ejs:github");
            if (clients != null && !clients.isEmpty()) r.addOption("--extractor-args", "youtube:player_client=" + clients);
            YoutubeDLResponse resp = YoutubeDL.getInstance().execute(r, "info-" + id, false, null);
            return trim(resp.getOut(), resp.getErr());
        });
        try {
            return f.get();
        } catch (java.util.concurrent.ExecutionException e) {
            Throwable c = e.getCause() != null ? e.getCause() : e;
            throw new Exception(cleanError(c.getMessage()));
        }
    }

    /** Última línea "ERROR: ..." del mensaje de yt-dlp. */
    static String cleanError(String msg) {
        if (msg == null) return "error desconocido";
        String best = null;
        for (String l : msg.split("\n")) {
            String t = l.trim();
            if (t.startsWith("ERROR:")) best = t.substring(6).trim();
        }
        if (best != null) return best;
        String t = msg.trim();
        return t.length() > 300 ? t.substring(t.length() - 300) : t;
    }

    private static String ua(JSONObject f) {
        JSONObject h = f.optJSONObject("http_headers");
        return h == null ? "" : h.optString("User-Agent", "");
    }

    private static JSONObject pickSub(JSONArray arr) throws Exception {
        if (arr == null) return null;
        JSONObject vtt = null;
        for (int i = 0; i < arr.length(); i++) {
            JSONObject s = arr.getJSONObject(i);
            String ext = s.optString("ext");
            if ("json3".equals(ext)) return s;
            if ("vtt".equals(ext)) vtt = s;
        }
        return vtt;
    }

    /** Recorta la salida de -J (puede pasar de 1 MB) a lo que necesita el reproductor. */
    static String trim(String out, String err) throws Exception {
        JSONObject src = new JSONObject(out.trim().substring(out.trim().indexOf('{')));
        JSONObject r = new JSONObject();
        for (String k : new String[] { "id", "title", "uploader", "channel", "duration", "language", "is_live", "availability" }) {
            if (src.has(k)) r.put(k, src.get(k));
        }

        JSONArray fmts = new JSONArray();
        JSONArray all = src.optJSONArray("formats");
        if (all != null) {
            for (int i = 0; i < all.length(); i++) {
                JSONObject f = all.getJSONObject(i);
                String proto = f.optString("protocol", "");
                String url = f.optString("url", "");
                if (url.isEmpty() || !(proto.equals("https") || proto.equals("http"))) continue;
                if ("mhtml".equals(f.optString("ext")) || f.optBoolean("has_drm", false)) continue;
                JSONObject o = new JSONObject();
                for (String k : new String[] { "format_id", "url", "ext", "vcodec", "acodec", "width", "height", "fps", "tbr", "abr", "vbr",
                        "filesize", "filesize_approx", "language", "language_preference", "format_note", "audio_channels", "dynamic_range" }) {
                    if (f.has(k) && !f.isNull(k)) o.put(k, f.get(k));
                }
                o.put("ua", ua(f));
                fmts.put(o);
            }
        }
        r.put("formats", fmts);

        JSONObject subs = new JSONObject();
        JSONObject s = src.optJSONObject("subtitles");
        if (s != null) {
            for (Iterator<String> it = s.keys(); it.hasNext(); ) {
                String lang = it.next();
                if (lang.startsWith("live_chat")) continue;
                JSONObject p = pickSub(s.optJSONArray(lang));
                if (p != null) subs.put(lang, new JSONObject().put("url", p.optString("url")).put("name", p.optString("name", lang)));
            }
        }
        r.put("subtitles", subs);

        JSONObject auto = new JSONObject();
        JSONArray langs = new JSONArray();
        JSONObject a = src.optJSONObject("automatic_captions");
        String vlang = src.optString("language", "");
        if (a != null) {
            for (Iterator<String> it = a.keys(); it.hasNext(); ) {
                String lang = it.next();
                langs.put(lang);
                boolean keep = lang.endsWith("-orig") || lang.equals("es") || lang.equals("es-419") || (!vlang.isEmpty() && lang.equals(vlang));
                if (!keep) continue;
                JSONObject p = pickSub(a.optJSONArray(lang));
                if (p != null) auto.put(lang, new JSONObject().put("url", p.optString("url")).put("name", p.optString("name", lang)));
            }
        }
        r.put("auto", auto);
        r.put("autoLangs", langs);

        List<String> warns = new ArrayList<>();
        if (err != null) {
            for (String l : err.split("\n")) {
                String t = l.trim();
                if (t.startsWith("WARNING:") && warns.size() < 4) warns.add(t.substring(8).trim());
            }
        }
        r.put("warnings", new JSONArray(warns));
        return r.toString();
    }
}
