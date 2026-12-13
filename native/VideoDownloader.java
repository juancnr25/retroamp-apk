package com.jc.retroamp;

import android.content.ContentResolver;
import android.content.ContentValues;
import android.content.Context;
import android.media.MediaCodec;
import android.media.MediaExtractor;
import android.media.MediaFormat;
import android.media.MediaMuxer;
import android.net.Uri;
import android.os.Build;
import android.os.Environment;
import android.os.PowerManager;
import android.provider.MediaStore;
import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.nio.ByteBuffer;
import java.util.Map;
import java.util.concurrent.ConcurrentHashMap;

/**
 * JcMUsiC: descarga de videos de YouTube.
 * Baja la pista de video (H.264) y la de audio (AAC) por tramos de 10 MB,
 * las une en un MP4 con MediaMuxer (sin recomprimir) y lo guarda en Películas/JcMUsiC.
 */
public final class VideoDownloader {

    public interface Listener {
        void progress(String job, String phase, long got, long total);
        void done(String job, String uri, long size);
        void error(String job, String message);
    }

    private static final long CHUNK = 10L * 1024 * 1024;
    private static final Map<String, Boolean> CANCELLED = new ConcurrentHashMap<>();

    private VideoDownloader() {}

    public static void cancel(String job) {
        CANCELLED.put(job, Boolean.TRUE);
    }

    private static boolean cancelled(String job) {
        return Boolean.TRUE.equals(CANCELLED.get(job));
    }

    public static void start(final Context ctx, final String job, final String title,
                             final String vUrl, final long vLen, final String aUrl, final long aLen,
                             final String ua, final String aUa, final Listener l) {
        Thread t = new Thread(() -> {
            PowerManager.WakeLock wl = null;
            File dir = new File(ctx.getCacheDir(), "dl");
            File vf = new File(dir, job + ".v");
            File af = new File(dir, job + ".a");
            File out = new File(dir, job + ".mp4");
            try {
                if (!dir.exists() && !dir.mkdirs()) throw new IOException("sin espacio en caché");
                PowerManager pm = (PowerManager) ctx.getSystemService(Context.POWER_SERVICE);
                if (pm != null) {
                    wl = pm.newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "JcMUsiC::download");
                    wl.acquire(3 * 60 * 60 * 1000L);
                }
                long vt = YtProxy.totalSize(vUrl, ua, vLen);
                final String ua2 = (aUa == null || aUa.isEmpty()) ? ua : aUa;
                long at = (aUrl != null && !aUrl.isEmpty()) ? YtProxy.totalSize(aUrl, ua2, aLen) : 0;
                long total = vt + at;
                long base = fetch(job, vUrl, ua, vt, vf, l, 0, total);
                if (at > 0) fetch(job, aUrl, ua2, at, af, l, base, total);
                if (cancelled(job)) throw new InterruptedException();

                File finalFile;
                if (at > 0) {
                    l.progress(job, "mux", 0, 100);
                    mux(job, vf, af, out, l);
                    finalFile = out;
                } else {
                    finalFile = vf;
                }
                if (cancelled(job)) throw new InterruptedException();
                l.progress(job, "save", 0, 100);
                String uri = save(ctx, finalFile, title);
                l.done(job, uri, finalFile.length());
            } catch (InterruptedException e) {
                l.error(job, "cancelado");
            } catch (Throwable e) {
                l.error(job, e.getMessage() == null ? e.getClass().getSimpleName() : e.getMessage());
            } finally {
                vf.delete();
                af.delete();
                out.delete();
                CANCELLED.remove(job);
                if (wl != null && wl.isHeld()) wl.release();
            }
        }, "jcmusic-dl-" + job);
        t.start();
    }

    /** Descarga un archivo completo por tramos con reintentos. Devuelve el acumulado para el progreso global. */
    private static long fetch(String job, String url, String ua, long size, File dest, Listener l,
                              long base, long total) throws IOException, InterruptedException {
        byte[] buf = new byte[256 * 1024];
        long pos = 0;
        long lastNotify = 0;
        try (OutputStream os = new FileOutputStream(dest)) {
            while (pos < size) {
                if (cancelled(job)) throw new InterruptedException();
                long end = Math.min(pos + CHUNK, size) - 1;
                int attempt = 0;
                while (true) {
                    HttpURLConnection c = null;
                    long before = pos;
                    try {
                        c = YtProxy.open(url, ua, pos, end);
                        int code = c.getResponseCode();
                        if (code != 206 && code != 200) throw new IOException("HTTP " + code);
                        if (code == 200 && pos > 0) throw new IOException("el servidor ignoró el rango");
                        try (InputStream in = c.getInputStream()) {
                            int n;
                            while (pos <= end && (n = in.read(buf)) > 0) {
                                if (cancelled(job)) throw new InterruptedException();
                                n = (int) Math.min(n, end - pos + 1);
                                os.write(buf, 0, n);
                                pos += n;
                                long now = System.currentTimeMillis();
                                if (now - lastNotify > 400) {
                                    lastNotify = now;
                                    l.progress(job, "download", base + pos, total);
                                }
                            }
                        }
                        if (pos <= end) throw new IOException("conexión cortada");
                        break;
                    } catch (IOException e) {
                        if (++attempt >= 4) throw e;
                        // Reintenta desde donde quedó
                        if (pos == before) Thread.sleep(1500L * attempt);
                        end = Math.min(pos + CHUNK, size) - 1;
                    } finally {
                        if (c != null) c.disconnect();
                    }
                }
            }
        }
        l.progress(job, "download", base + pos, total);
        return base + pos;
    }

    /** Une video y audio en un MP4, intercalando las muestras por tiempo. */
    private static void mux(String job, File vf, File af, File out, Listener l) throws IOException {
        MediaExtractor ve = new MediaExtractor();
        MediaExtractor ae = new MediaExtractor();
        MediaMuxer muxer = null;
        try {
            ve.setDataSource(vf.getAbsolutePath());
            ae.setDataSource(af.getAbsolutePath());
            int vi = selectTrack(ve, "video/");
            int ai = selectTrack(ae, "audio/");
            if (vi < 0) throw new IOException("el archivo de video no tiene imagen");
            if (ai < 0) throw new IOException("el archivo de audio no tiene sonido");
            MediaFormat vFmt = ve.getTrackFormat(vi);
            MediaFormat aFmt = ae.getTrackFormat(ai);
            long dur = vFmt.containsKey(MediaFormat.KEY_DURATION) ? vFmt.getLong(MediaFormat.KEY_DURATION) : 0;

            muxer = new MediaMuxer(out.getAbsolutePath(), MediaMuxer.OutputFormat.MUXER_OUTPUT_MPEG_4);
            int vTrack = muxer.addTrack(vFmt);
            int aTrack = muxer.addTrack(aFmt);
            muxer.start();

            int cap = 4 * 1024 * 1024;
            if (vFmt.containsKey(MediaFormat.KEY_MAX_INPUT_SIZE)) cap = Math.max(cap, vFmt.getInteger(MediaFormat.KEY_MAX_INPUT_SIZE));
            ByteBuffer buf = ByteBuffer.allocateDirect(cap);
            MediaCodec.BufferInfo info = new MediaCodec.BufferInfo();
            boolean vDone = false, aDone = false;
            long lastNotify = 0;
            while (!vDone || !aDone) {
                if (cancelled(job)) return;
                long vts = vDone ? Long.MAX_VALUE : ve.getSampleTime();
                long ats = aDone ? Long.MAX_VALUE : ae.getSampleTime();
                if (vts < 0) { vDone = true; continue; }
                if (ats < 0) { aDone = true; continue; }
                boolean useVideo = vts <= ats;
                MediaExtractor ex = useVideo ? ve : ae;
                buf.clear();
                int size = ex.readSampleData(buf, 0);
                if (size < 0) {
                    if (useVideo) vDone = true; else aDone = true;
                    continue;
                }
                info.offset = 0;
                info.size = size;
                info.presentationTimeUs = ex.getSampleTime();
                info.flags = (ex.getSampleFlags() & MediaExtractor.SAMPLE_FLAG_SYNC) != 0 ? MediaCodec.BUFFER_FLAG_KEY_FRAME : 0;
                muxer.writeSampleData(useVideo ? vTrack : aTrack, buf, info);
                if (!ex.advance()) {
                    if (useVideo) vDone = true; else aDone = true;
                }
                long now = System.currentTimeMillis();
                if (dur > 0 && now - lastNotify > 400) {
                    lastNotify = now;
                    l.progress(job, "mux", Math.min(100, info.presentationTimeUs * 100 / dur), 100);
                }
            }
            muxer.stop();
        } finally {
            if (muxer != null) {
                try { muxer.release(); } catch (Exception ignored) {}
            }
            ve.release();
            ae.release();
        }
    }

    private static int selectTrack(MediaExtractor ex, String prefix) {
        for (int i = 0; i < ex.getTrackCount(); i++) {
            String mime = ex.getTrackFormat(i).getString(MediaFormat.KEY_MIME);
            if (mime != null && mime.startsWith(prefix)) {
                ex.selectTrack(i);
                return i;
            }
        }
        return -1;
    }

    private static String safeName(String title) {
        String s = title == null ? "video" : title.replaceAll("[\\\\/:*?\"<>|\\p{Cntrl}]", " ").replaceAll("\\s+", " ").trim();
        if (s.isEmpty()) s = "video";
        if (s.length() > 90) s = s.substring(0, 90).trim();
        return s;
    }

    /** Guarda el MP4 en Películas/JcMUsiC (visible en la galería) y devuelve su URI. */
    private static String save(Context ctx, File src, String title) throws IOException {
        String name = safeName(title) + ".mp4";
        if (Build.VERSION.SDK_INT >= 29) {
            ContentResolver cr = ctx.getContentResolver();
            ContentValues v = new ContentValues();
            v.put(MediaStore.Video.Media.DISPLAY_NAME, name);
            v.put(MediaStore.Video.Media.MIME_TYPE, "video/mp4");
            v.put(MediaStore.Video.Media.RELATIVE_PATH, Environment.DIRECTORY_MOVIES + "/JcMUsiC");
            v.put(MediaStore.Video.Media.IS_PENDING, 1);
            Uri collection = MediaStore.Video.Media.getContentUri(MediaStore.VOLUME_EXTERNAL_PRIMARY);
            Uri uri = cr.insert(collection, v);
            if (uri == null) throw new IOException("no se pudo crear el archivo en Películas");
            try (InputStream in = new FileInputStream(src); OutputStream os = cr.openOutputStream(uri)) {
                if (os == null) throw new IOException("no se pudo escribir en Películas");
                copy(in, os);
            } catch (IOException e) {
                cr.delete(uri, null, null);
                throw e;
            }
            v.clear();
            v.put(MediaStore.Video.Media.IS_PENDING, 0);
            cr.update(uri, v, null, null);
            return uri.toString();
        }
        File dir = new File(ctx.getExternalFilesDir(Environment.DIRECTORY_MOVIES), "JcMUsiC");
        if (!dir.exists() && !dir.mkdirs()) throw new IOException("no se pudo crear la carpeta de videos");
        File dest = new File(dir, name);
        int n = 1;
        while (dest.exists()) dest = new File(dir, safeName(title) + " (" + (n++) + ").mp4");
        try (InputStream in = new FileInputStream(src); OutputStream os = new FileOutputStream(dest)) {
            copy(in, os);
        }
        return Uri.fromFile(dest).toString();
    }

    private static void copy(InputStream in, OutputStream os) throws IOException {
        byte[] b = new byte[512 * 1024];
        int n;
        while ((n = in.read(b)) > 0) os.write(b, 0, n);
    }

    /** Borra un video guardado por la app. */
    public static boolean delete(Context ctx, String uriStr) {
        try {
            Uri uri = Uri.parse(uriStr);
            if ("file".equals(uri.getScheme())) return new File(uri.getPath()).delete();
            return ctx.getContentResolver().delete(uri, null, null) > 0;
        } catch (Exception e) {
            return false;
        }
    }

    /** Comprueba si un video guardado sigue existiendo (el usuario pudo borrarlo desde la galería). */
    public static boolean exists(Context ctx, String uriStr) {
        try {
            Uri uri = Uri.parse(uriStr);
            if ("file".equals(uri.getScheme())) return new File(uri.getPath()).exists();
            try (android.content.res.AssetFileDescriptor fd = ctx.getContentResolver().openAssetFileDescriptor(uri, "r")) {
                return fd != null;
            }
        } catch (Exception e) {
            return false;
        }
    }
}
