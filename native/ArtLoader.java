package com.jc.retroamp;

import android.content.Context;
import android.graphics.Bitmap;
import android.graphics.BitmapFactory;
import android.media.MediaMetadataRetriever;
import android.net.Uri;
import android.os.Build;
import android.util.Base64;
import android.util.Size;
import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.IOException;
import java.security.MessageDigest;
import java.util.Locale;
import java.util.concurrent.Semaphore;

/** Carátulas de la música del teléfono: las lee del archivo, las reduce y las guarda en la caché de la app. */
final class ArtLoader {
    private static final Semaphore GATE = new Semaphore(3);

    private ArtLoader() {}

    /** JPEG de la carátula o null si la canción no trae ninguna. */
    static byte[] jpeg(Context ctx, String uriStr, String ver, int size) {
        size = Math.max(64, Math.min(1024, size));
        File dir = new File(ctx.getCacheDir(), "art");
        //noinspection ResultOfMethodCallIgnored
        dir.mkdirs();
        String base = hash(uriStr + "|" + ver);
        File none = new File(dir, base + ".none");
        File hit = new File(dir, base + "_" + size + ".jpg");
        if (hit.exists() && hit.length() > 0) {
            try { return read(hit); } catch (IOException ignored) {}
        }
        if (none.exists()) return null;
        boolean ok = false;
        try {
            GATE.acquire();
            ok = true;
            Bitmap b = load(ctx, Uri.parse(uriStr), size);
            if (b == null) {
                //noinspection ResultOfMethodCallIgnored
                none.createNewFile();
                return null;
            }
            ByteArrayOutputStream out = new ByteArrayOutputStream(32768);
            b.compress(Bitmap.CompressFormat.JPEG, size > 300 ? 88 : 82, out);
            byte[] data = out.toByteArray();
            try (FileOutputStream f = new FileOutputStream(hit)) { f.write(data); }
            return data;
        } catch (InterruptedException e) {
            Thread.currentThread().interrupt();
            return null;
        } catch (Exception | OutOfMemoryError e) {
            return null;
        } finally {
            if (ok) GATE.release();
        }
    }

    /** Imagen para la notificación: acepta content:// (canción), file:// o data:image/...;base64. */
    static Bitmap bitmap(Context ctx, String src, int size) {
        if (src == null || src.isEmpty()) return null;
        try {
            if (src.startsWith("data:")) {
                byte[] raw = Base64.decode(src.substring(src.indexOf(',') + 1), Base64.DEFAULT);
                return decode(raw, size);
            }
            byte[] j = jpeg(ctx, src, "", size);
            return j == null ? null : BitmapFactory.decodeByteArray(j, 0, j.length);
        } catch (Exception | OutOfMemoryError e) {
            return null;
        }
    }

    private static Bitmap load(Context ctx, Uri uri, int size) {
        // Tamaños chicos: miniatura del sistema (rápida). Grandes: la imagen original incrustada (nítida).
        if (size <= 320) {
            Bitmap t = thumb(ctx, uri, size);
            return t != null ? t : embedded(ctx, uri, size);
        }
        Bitmap e = embedded(ctx, uri, size);
        return e != null ? e : thumb(ctx, uri, size);
    }

    private static Bitmap thumb(Context ctx, Uri uri, int size) {
        if (Build.VERSION.SDK_INT < 29 || !"content".equals(uri.getScheme())) return null;
        try { return ctx.getContentResolver().loadThumbnail(uri, new Size(size, size), null); } catch (Exception e) { return null; }
    }

    private static Bitmap embedded(Context ctx, Uri uri, int size) {
        MediaMetadataRetriever r = new MediaMetadataRetriever();
        try {
            r.setDataSource(ctx, uri);
            byte[] pic = r.getEmbeddedPicture();
            return pic == null ? null : decode(pic, size);
        } catch (Exception e) {
            return null;
        } finally {
            try { r.release(); } catch (Exception ignored) {}
        }
    }

    private static Bitmap decode(byte[] data, int size) {
        BitmapFactory.Options o = new BitmapFactory.Options();
        o.inJustDecodeBounds = true;
        BitmapFactory.decodeByteArray(data, 0, data.length, o);
        int min = Math.min(o.outWidth, o.outHeight);
        if (min <= 0) return null;
        o.inSampleSize = 1;
        while (min / (o.inSampleSize * 2) >= size) o.inSampleSize *= 2;
        o.inJustDecodeBounds = false;
        Bitmap b = BitmapFactory.decodeByteArray(data, 0, data.length, o);
        if (b == null) return null;
        // Recorta al centro para que siempre sea cuadrada
        int side = Math.min(b.getWidth(), b.getHeight());
        Bitmap sq = Bitmap.createBitmap(b, (b.getWidth() - side) / 2, (b.getHeight() - side) / 2, side, side);
        return side > size ? Bitmap.createScaledBitmap(sq, size, size, true) : sq;
    }

    private static byte[] read(File f) throws IOException {
        byte[] b = new byte[(int) f.length()];
        try (FileInputStream in = new FileInputStream(f)) {
            int off = 0;
            while (off < b.length) {
                int n = in.read(b, off, b.length - off);
                if (n < 0) throw new IOException("archivo incompleto");
                off += n;
            }
        }
        return b;
    }

    private static String hash(String s) {
        try {
            byte[] d = MessageDigest.getInstance("SHA-1").digest(s.getBytes("UTF-8"));
            StringBuilder sb = new StringBuilder();
            for (int i = 0; i < 10; i++) sb.append(String.format(Locale.US, "%02x", d[i]));
            return sb.toString();
        } catch (Exception e) {
            return Integer.toHexString(s.hashCode());
        }
    }
}
