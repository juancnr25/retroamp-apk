package com.jc.retroamp;

import android.content.Context;
import android.content.res.AssetFileDescriptor;
import android.net.Uri;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import java.io.ByteArrayInputStream;
import java.io.File;
import java.io.FileInputStream;
import java.io.FilterInputStream;
import java.io.IOException;
import java.io.InputStream;
import java.util.HashMap;
import java.util.Map;

/**
 * Sirve los videos descargados (content:// o file://) dentro de la app en /_media?uri=...
 * con soporte de Range, para poder adelantar y retroceder sin cargar el archivo completo.
 */
public final class MediaProxy {
    private MediaProxy() {}

    public static WebResourceResponse handle(Context ctx, WebResourceRequest request) {
        String uriStr = request.getUrl().getQueryParameter("uri");
        if (uriStr == null || uriStr.isEmpty()) return error(400, "falta uri");
        try {
            Uri uri = Uri.parse(uriStr);
            long total;
            FileInputStream fis;
            if ("file".equals(uri.getScheme())) {
                File f = new File(uri.getPath());
                total = f.length();
                fis = new FileInputStream(f);
            } else {
                AssetFileDescriptor afd = ctx.getContentResolver().openAssetFileDescriptor(uri, "r");
                if (afd == null) return error(404, "video no encontrado");
                total = afd.getLength();
                if (total < 0) total = afd.getParcelFileDescriptor().getStatSize();
                fis = afd.createInputStream();
            }
            if (total <= 0) {
                fis.close();
                return error(404, "video vacío");
            }
            long start = 0, end = total - 1;
            boolean partial = false;
            String range = header(request, "Range");
            if (range != null && range.startsWith("bytes=")) {
                String spec = range.substring(6).split(",")[0].trim();
                int dash = spec.indexOf('-');
                String a = dash >= 0 ? spec.substring(0, dash).trim() : spec;
                String b = dash >= 0 ? spec.substring(dash + 1).trim() : "";
                if (!a.isEmpty()) {
                    start = Long.parseLong(a);
                    if (!b.isEmpty()) end = Math.min(Long.parseLong(b), total - 1);
                } else if (!b.isEmpty()) {
                    start = Math.max(0, total - Long.parseLong(b));
                }
                if (start >= total) {
                    fis.close();
                    return error(416, "rango fuera de límites");
                }
                partial = true;
            }
            if (start > 0) fis.getChannel().position(fis.getChannel().position() + start);
            Map<String, String> headers = new HashMap<>();
            headers.put("Accept-Ranges", "bytes");
            headers.put("Content-Length", String.valueOf(end - start + 1));
            headers.put("Cache-Control", "no-store");
            if (partial) headers.put("Content-Range", "bytes " + start + "-" + end + "/" + total);
            InputStream body = new Limited(fis, end - start + 1);
            return new WebResourceResponse("video/mp4", null, partial ? 206 : 200, partial ? "Partial Content" : "OK", headers, body);
        } catch (Exception e) {
            return error(500, e.getMessage() == null ? "error" : e.getMessage());
        }
    }

    private static String header(WebResourceRequest r, String name) {
        Map<String, String> h = r.getRequestHeaders();
        if (h == null) return null;
        for (Map.Entry<String, String> e : h.entrySet()) {
            if (e.getKey() != null && e.getKey().equalsIgnoreCase(name)) return e.getValue();
        }
        return null;
    }

    private static WebResourceResponse error(int code, String msg) {
        return new WebResourceResponse("text/plain", "utf-8", code, "Error", new HashMap<>(), new ByteArrayInputStream(msg.getBytes()));
    }

    /** Corta el flujo en la cantidad de bytes pedida. */
    static final class Limited extends FilterInputStream {
        private long left;

        Limited(InputStream in, long len) {
            super(in);
            left = len;
        }

        @Override
        public int read() throws IOException {
            if (left <= 0) return -1;
            int r = super.read();
            if (r >= 0) left--;
            return r;
        }

        @Override
        public int read(byte[] b, int off, int len) throws IOException {
            if (left <= 0) return -1;
            int r = super.read(b, off, (int) Math.min(len, left));
            if (r > 0) left -= r;
            return r;
        }

        @Override
        public int available() throws IOException {
            return (int) Math.min(super.available(), left);
        }
    }
}
