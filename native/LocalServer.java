package com.jc.retroamp;

import android.content.Context;
import android.content.res.AssetFileDescriptor;
import android.net.Uri;
import android.webkit.WebResourceResponse;
import java.io.BufferedInputStream;
import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileInputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.InetAddress;
import java.net.ServerSocket;
import java.net.Socket;
import java.net.URLDecoder;
import java.nio.charset.StandardCharsets;
import java.security.SecureRandom;
import java.util.HashMap;
import java.util.Locale;
import java.util.Map;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

/**
 * Servidor HTTP mínimo en 127.0.0.1 para la música del teléfono, las carátulas y el video.
 * El reproductor de Android maneja mejor un servidor real (Range, 206, reconexiones) que las respuestas
 * interceptadas del WebView. Sirve:
 *   /media?k=CLAVE&uri=content://...   música del teléfono y videos descargados
 *   /radio?k=CLAVE&u=DIRECCIÓN      radio en vivo
 *   /art?k=CLAVE&uri=content://...&s=TAMAÑO&v=VERSIÓN   carátula de una canción
 *   /yt?k=CLAVE&u=URL&ua=..&mime=..&clen=..   video y audio de YouTube por tramos
 * La clave aleatoria impide que otras apps del teléfono usen el servidor.
 */
public final class LocalServer {
    private static ServerSocket server;
    private static int port;
    private static String key;
    private static Context app;
    private static final ExecutorService POOL = Executors.newCachedThreadPool();

    private LocalServer() {}

    public static synchronized void start(Context ctx) throws IOException {
        if (server != null && !server.isClosed()) return;
        app = ctx.getApplicationContext();
        byte[] r = new byte[16];
        new SecureRandom().nextBytes(r);
        StringBuilder sb = new StringBuilder();
        for (byte b : r) sb.append(String.format(Locale.US, "%02x", b));
        key = sb.toString();
        server = new ServerSocket(0, 50, InetAddress.getByName("127.0.0.1"));
        port = server.getLocalPort();
        final ServerSocket ss = server;
        Thread t = new Thread(() -> {
            while (!ss.isClosed()) {
                try {
                    final Socket s = ss.accept();
                    POOL.execute(() -> handle(s));
                } catch (IOException e) {
                    if (ss.isClosed()) break;
                }
            }
        }, "jcmusic-server");
        t.setDaemon(true);
        t.start();
    }

    public static synchronized int port() { return port; }
    public static synchronized String key() { return key; }

    /* ---------------- HTTP ---------------- */

    private static void handle(Socket s) {
        try (Socket sock = s) {
            sock.setSoTimeout(30000);
            sock.setTcpNoDelay(true);
            InputStream in = new BufferedInputStream(sock.getInputStream());
            String requestLine = readLine(in);
            if (requestLine == null || requestLine.isEmpty()) return;
            Map<String, String> headers = new HashMap<>();
            String line;
            while ((line = readLine(in)) != null && !line.isEmpty()) {
                int c = line.indexOf(':');
                if (c > 0) headers.put(line.substring(0, c).trim().toLowerCase(Locale.US), line.substring(c + 1).trim());
            }
            String[] parts = requestLine.split(" ");
            if (parts.length < 2) return;
            String method = parts[0];
            boolean head = "HEAD".equals(method);
            OutputStream out = sock.getOutputStream();
            if ("OPTIONS".equals(method)) {
                writeHead(out, 204, "No Content", null, -1, null, null);
                return;
            }
            if (!"GET".equals(method) && !head) {
                sendError(out, 405, "método no permitido");
                return;
            }
            String target = parts[1];
            int q = target.indexOf('?');
            String path = q >= 0 ? target.substring(0, q) : target;
            Map<String, String> query = parseQuery(q >= 0 ? target.substring(q + 1) : "");
            if (key == null || !key.equals(query.get("k"))) {
                sendError(out, 403, "clave inválida");
                return;
            }
            String range = headers.get("range");
            if ("/media".equals(path)) serveMedia(out, query.get("uri"), range, head);
            else if ("/yt".equals(path)) serveYt(out, query, range, head);
            else if ("/art".equals(path)) serveArt(out, query, head);
            else if ("/radio".equals(path)) serveRadio(out, query.get("u"), head);
            else sendError(out, 404, "ruta desconocida");
        } catch (Exception ignored) {
            // El reproductor corta conexiones al adelantar: no es un error
        }
    }

    /**
     * Radio en vivo por el servidor interno. El reproductor del WebView no logra leer un audio sin fin
     * entregado por intercepción: por esta vía sí, con ecualizador y con el título de lo que suena.
     */
    private static void serveRadio(OutputStream out, String target, boolean head) throws IOException {
        if (target == null || target.isEmpty()) { sendError(out, 400, "falta u"); return; }
        WebResourceResponse r = RadioProxy.handle(Uri.parse("https://localhost/_radio?u=" + Uri.encode(target)));
        InputStream body = r.getData();
        try {
            if (r.getStatusCode() != 200) {
                java.util.Scanner sc = new java.util.Scanner(body, "UTF-8").useDelimiter("\\A");
                sendError(out, 502, sc.hasNext() ? sc.next() : "la radio no responde");
                return;
            }
            String h = "HTTP/1.1 200 OK\r\nContent-Type: " + r.getMimeType()
                + "\r\nCache-Control: no-store\r\nAccess-Control-Allow-Origin: *\r\nConnection: close\r\n\r\n";
            out.write(h.getBytes(StandardCharsets.ISO_8859_1));
            out.flush();
            if (head) return;
            byte[] buf = new byte[8192];
            int n;
            while ((n = body.read(buf)) >= 0) {
                if (n > 0) { out.write(buf, 0, n); out.flush(); }
            }
        } finally {
            if (body != null) body.close();
        }
    }

    private static void serveArt(OutputStream out, Map<String, String> q, boolean head) throws IOException {
        String uri = q.get("uri");
        if (uri == null || !uri.startsWith("content://media/")) { sendError(out, 400, "falta uri"); return; }
        int size = 256;
        try { size = Integer.parseInt(q.containsKey("s") ? q.get("s") : "256"); } catch (NumberFormatException ignored) {}
        byte[] img = ArtLoader.jpeg(app, uri, q.containsKey("v") ? q.get("v") : "", size);
        if (img == null) { sendError(out, 404, "sin carátula"); return; }
        String h = "HTTP/1.1 200 OK\r\nContent-Type: image/jpeg\r\nContent-Length: " + img.length
            + "\r\nCache-Control: max-age=604800\r\nAccess-Control-Allow-Origin: *\r\nConnection: close\r\n\r\n";
        out.write(h.getBytes(StandardCharsets.ISO_8859_1));
        if (!head) out.write(img);
        out.flush();
    }

    private static String mimeOf(Uri uri) {
        String t = null;
        try { if ("content".equals(uri.getScheme())) t = app.getContentResolver().getType(uri); } catch (Exception ignored) {}
        return t == null || t.isEmpty() || "application/octet-stream".equals(t) ? "video/mp4" : t;
    }

    private static void serveMedia(OutputStream out, String uriStr, String range, boolean head) throws IOException {
        if (uriStr == null || uriStr.isEmpty()) { sendError(out, 400, "falta uri"); return; }
        long total;
        FileInputStream fis;
        Uri uri = Uri.parse(uriStr);
        String mime = mimeOf(uri);
        try {
            if ("file".equals(uri.getScheme())) {
                File f = new File(uri.getPath());
                total = f.length();
                fis = new FileInputStream(f);
            } else {
                AssetFileDescriptor afd = app.getContentResolver().openAssetFileDescriptor(uri, "r");
                if (afd == null) { sendError(out, 404, "archivo no encontrado"); return; }
                total = afd.getLength();
                if (total < 0) total = afd.getParcelFileDescriptor().getStatSize();
                // Mantiene vivo el descriptor mientras se lee
                final AssetFileDescriptor keep = afd;
                fis = new FileInputStream(keep.getFileDescriptor()) {
                    @Override
                    public void close() throws IOException {
                        try { super.close(); } finally { keep.close(); }
                    }
                };
                if (afd.getStartOffset() > 0) fis.getChannel().position(afd.getStartOffset());
            }
        } catch (Exception e) {
            sendError(out, 404, "no se pudo abrir el archivo: " + e.getMessage());
            return;
        }
        try {
            long base = fis.getChannel().position();
            long[] r = parseRange(range, total);
            if (r == null) { writeHead(out, 416, "Range Not Satisfiable", mime, 0, null, "bytes */" + total); return; }
            if (r[0] > 0) fis.getChannel().position(base + r[0]);
            sendBody(out, range != null, total, r[0], r[1], mime, fis, head);
        } finally {
            try { fis.close(); } catch (IOException ignored) {}
        }
    }

    private static void serveYt(OutputStream out, Map<String, String> q, String range, boolean head) throws IOException {
        String u = q.get("u");
        String ua = q.get("ua");
        String mime = q.get("mime");
        if (u == null || !u.startsWith("https://")) { sendError(out, 400, "url inválida"); return; }
        if (ua == null) ua = "Mozilla/5.0";
        if (mime == null || mime.isEmpty()) mime = "video/mp4";
        long clen = 0;
        try { clen = Long.parseLong(q.containsKey("clen") ? q.get("clen") : "0"); } catch (NumberFormatException ignored) {}
        long total;
        try {
            total = YtProxy.totalSize(u, ua, clen);
        } catch (IOException e) {
            sendError(out, 502, "YouTube: " + e.getMessage());
            return;
        }
        if (total <= 0) { sendError(out, 502, "tamaño desconocido"); return; }
        long[] r = parseRange(range, total);
        if (r == null) { writeHead(out, 416, "Range Not Satisfiable", mime, 0, null, "bytes */" + total); return; }
        InputStream body = head ? null : new YtProxy.ChunkedStream(u, ua, r[0], r[1]);
        try {
            sendBody(out, range != null, total, r[0], r[1], mime, body, head);
        } finally {
            if (body != null) try { body.close(); } catch (IOException ignored) {}
        }
    }

    /** Devuelve {inicio, fin} o null si el rango está fuera del archivo. */
    static long[] parseRange(String range, long total) {
        long start = 0, end = total - 1;
        if (range != null && range.startsWith("bytes=")) {
            String spec = range.substring(6).split(",")[0].trim();
            int dash = spec.indexOf('-');
            String a = dash >= 0 ? spec.substring(0, dash).trim() : spec;
            String b = dash >= 0 ? spec.substring(dash + 1).trim() : "";
            try {
                if (!a.isEmpty()) {
                    start = Long.parseLong(a);
                    if (!b.isEmpty()) end = Math.min(Long.parseLong(b), total - 1);
                } else if (!b.isEmpty()) {
                    start = Math.max(0, total - Long.parseLong(b));
                }
            } catch (NumberFormatException e) {
                return new long[] { 0, total - 1 };
            }
            if (start >= total || start > end) return null;
        }
        return new long[] { start, end };
    }

    private static void sendBody(OutputStream out, boolean partial, long total, long start, long end, String mime,
                                 InputStream body, boolean head) throws IOException {
        long len = end - start + 1;
        writeHead(out, partial ? 206 : 200, partial ? "Partial Content" : "OK", mime, len,
            null, partial ? "bytes " + start + "-" + end + "/" + total : null);
        if (head || body == null) return;
        byte[] buf = new byte[64 * 1024];
        long left = len;
        while (left > 0) {
            int n = body.read(buf, 0, (int) Math.min(buf.length, left));
            if (n < 0) break;
            out.write(buf, 0, n);
            left -= n;
        }
        out.flush();
    }

    private static void writeHead(OutputStream out, int code, String reason, String mime, long len, String extra, String contentRange) throws IOException {
        StringBuilder h = new StringBuilder();
        h.append("HTTP/1.1 ").append(code).append(' ').append(reason).append("\r\n");
        if (mime != null) h.append("Content-Type: ").append(mime).append("\r\n");
        if (len >= 0) h.append("Content-Length: ").append(len).append("\r\n");
        if (contentRange != null) h.append("Content-Range: ").append(contentRange).append("\r\n");
        h.append("Accept-Ranges: bytes\r\n");
        h.append("Access-Control-Allow-Origin: *\r\n");
        h.append("Access-Control-Allow-Headers: Range\r\n");
        h.append("Access-Control-Expose-Headers: Content-Length, Content-Range, Accept-Ranges\r\n");
        h.append("Cache-Control: no-store\r\n");
        h.append("Connection: close\r\n");
        if (extra != null) h.append(extra);
        h.append("\r\n");
        out.write(h.toString().getBytes(StandardCharsets.ISO_8859_1));
    }

    private static void sendError(OutputStream out, int code, String msg) throws IOException {
        byte[] b = msg.getBytes(StandardCharsets.UTF_8);
        writeHead(out, code, "Error", "text/plain; charset=utf-8", b.length, null, null);
        out.write(b);
        out.flush();
    }

    private static String readLine(InputStream in) throws IOException {
        ByteArrayOutputStream b = new ByteArrayOutputStream(128);
        int c;
        while ((c = in.read()) >= 0) {
            if (c == '\n') break;
            if (c != '\r') b.write(c);
            if (b.size() > 16384) throw new IOException("línea demasiado larga");
        }
        if (c < 0 && b.size() == 0) return null;
        return b.toString("ISO-8859-1");
    }

    private static Map<String, String> parseQuery(String q) {
        Map<String, String> m = new HashMap<>();
        for (String p : q.split("&")) {
            if (p.isEmpty()) continue;
            int e = p.indexOf('=');
            try {
                String k = URLDecoder.decode(e >= 0 ? p.substring(0, e) : p, "UTF-8");
                String v = e >= 0 ? URLDecoder.decode(p.substring(e + 1), "UTF-8") : "";
                m.put(k, v);
            } catch (Exception ignored) {}
        }
        return m;
    }
}
