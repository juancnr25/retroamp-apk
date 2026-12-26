package com.jc.retroamp;

import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.app.Service;
import android.content.Context;
import android.content.Intent;
import android.content.pm.ServiceInfo;
import android.graphics.Bitmap;
import android.graphics.drawable.Icon;
import android.media.MediaMetadata;
import android.media.session.MediaSession;
import android.media.session.PlaybackState;
import android.os.Build;
import android.os.Handler;
import android.os.IBinder;
import android.os.Looper;
import android.os.PowerManager;
import android.os.SystemClock;

/**
 * Servicio de reproducción: mantiene viva la música con la pantalla apagada y publica una sesión multimedia.
 * Con ella aparecen carátula, avance y botones en la notificación, en la pantalla de bloqueo, en los audífonos
 * Bluetooth y en el auto. El audio lo reproduce el WebView, que ya pide y cede el foco de audio por su cuenta:
 * pedirlo también aquí haría que la app se pausara a sí misma.
 */
public class PlaybackService extends Service {

    /** Recibe los botones de la notificación y de los audífonos. */
    public interface Actions { void onMediaAction(String action, long value); }

    /** Lo que suena ahora. Lo escribe el complemento y lo lee el servicio (mismo proceso). */
    static final class Now {
        String title = "JcMUsiC", artist = "", album = "";
        boolean playing, live, fav, canFav;
        long duration = -1, position = 0;
        float speed = 1f;
        Bitmap art;
    }

    public static volatile boolean running = false;
    static volatile Actions actions;
    static volatile Now now = new Now();
    private static volatile PlaybackService instance;

    private static final String CHANNEL = "retroamp_playback";
    private static final int NOTIF_ID = 1;
    private static final String CMD = "com.jc.retroamp.CMD";
    private static final long IDLE_STOP_MS = 10 * 60 * 1000L;

    private final Handler main = new Handler(Looper.getMainLooper());
    private final Runnable idleStop = this::stopSelf;
    private MediaSession session;
    private PowerManager.WakeLock wakeLock;

    /** Aplica el estado nuevo si el servicio ya está en marcha. */
    static void refresh() {
        final PlaybackService s = instance;
        if (s != null) s.main.post(() -> { if (instance == s) s.apply(); });
    }

    @Override
    public IBinder onBind(Intent intent) { return null; }

    @Override
    public void onCreate() {
        super.onCreate();
        instance = this;
        createChannel();
        session = new MediaSession(this, "JcMUsiC");
        session.setCallback(new MediaSession.Callback() {
            @Override public void onPlay() { send("play", 0); }
            @Override public void onPause() { send("pause", 0); }
            @Override public void onStop() { send("stop", 0); }
            @Override public void onSkipToNext() { send("next", 0); }
            @Override public void onSkipToPrevious() { send("prev", 0); }
            @Override public void onSeekTo(long pos) { send("seek", pos); }
            @Override public void onFastForward() { send("forward", 0); }
            @Override public void onRewind() { send("rewind", 0); }
            @Override public void onCustomAction(String action, android.os.Bundle extras) { send(action, 0); }
        }, main);
        session.setSessionActivity(openApp());
        session.setActive(true);
    }

    @Override
    public int onStartCommand(Intent intent, int flags, int startId) {
        apply();
        String cmd = intent != null && CMD.equals(intent.getAction()) ? intent.getStringExtra("cmd") : null;
        if (cmd != null) send(cmd, 0);
        return START_NOT_STICKY;
    }

    @Override
    public void onTaskRemoved(Intent rootIntent) {
        // Al cerrar la app desde recientes se destruye el WebView que reproduce: el servicio ya no tiene sentido
        stopSelf();
        super.onTaskRemoved(rootIntent);
    }

    @Override
    public void onDestroy() {
        running = false;
        instance = null;
        main.removeCallbacks(idleStop);
        releaseLock();
        if (session != null) {
            session.setActive(false);
            session.release();
            session = null;
        }
        super.onDestroy();
    }

    private static void send(String action, long value) {
        Actions a = actions;
        if (a != null) a.onMediaAction(action, value);
    }

    private void apply() {
        if (session == null) return;
        Now n = now;

        MediaMetadata.Builder m = new MediaMetadata.Builder()
            .putString(MediaMetadata.METADATA_KEY_TITLE, n.title)
            .putString(MediaMetadata.METADATA_KEY_ARTIST, n.artist)
            .putString(MediaMetadata.METADATA_KEY_ALBUM, n.album)
            .putLong(MediaMetadata.METADATA_KEY_DURATION, n.live ? -1 : n.duration);
        if (n.art != null) m.putBitmap(MediaMetadata.METADATA_KEY_ALBUM_ART, n.art);
        session.setMetadata(m.build());

        long acts = PlaybackState.ACTION_PLAY | PlaybackState.ACTION_PAUSE | PlaybackState.ACTION_PLAY_PAUSE
            | PlaybackState.ACTION_SKIP_TO_NEXT | PlaybackState.ACTION_SKIP_TO_PREVIOUS | PlaybackState.ACTION_STOP;
        if (!n.live) acts |= PlaybackState.ACTION_SEEK_TO | PlaybackState.ACTION_FAST_FORWARD | PlaybackState.ACTION_REWIND;
        PlaybackState.Builder ps = new PlaybackState.Builder()
            .setActions(acts)
            .setState(n.playing ? PlaybackState.STATE_PLAYING : PlaybackState.STATE_PAUSED,
                n.live ? PlaybackState.PLAYBACK_POSITION_UNKNOWN : n.position, n.playing ? n.speed : 0f, SystemClock.elapsedRealtime());
        if (n.canFav) {
            ps.addCustomAction(new PlaybackState.CustomAction.Builder("fav", n.fav ? "Quitar de favoritas" : "Agregar a favoritas",
                n.fav ? R.drawable.jc_fav_on : R.drawable.jc_fav).build());
        }
        session.setPlaybackState(ps.build());

        Notification notif = build(n);
        try {
            if (Build.VERSION.SDK_INT >= 29) startForeground(NOTIF_ID, notif, ServiceInfo.FOREGROUND_SERVICE_TYPE_MEDIA_PLAYBACK);
            else startForeground(NOTIF_ID, notif);
            running = true;
        } catch (RuntimeException e) {
            // Android 12+ puede negar el paso a primer plano desde el fondo: la música sigue, sin notificación
            running = false;
            stopSelf();
            return;
        }

        main.removeCallbacks(idleStop);
        if (n.playing) {
            acquireLock();
        } else {
            releaseLock();
            main.postDelayed(idleStop, IDLE_STOP_MS);
        }
    }

    private Notification build(Now n) {
        Notification.Builder b = Build.VERSION.SDK_INT >= 26 ? new Notification.Builder(this, CHANNEL) : new Notification.Builder(this);
        String line = n.artist == null || n.artist.isEmpty() ? (n.live ? "En vivo" : "JcMUsiC") : n.artist;
        b.setContentTitle(n.title)
            .setContentText(line)
            .setSmallIcon(R.drawable.jc_stat)
            .setContentIntent(openApp())
            .setDeleteIntent(cmd("stop", 9))
            .setVisibility(Notification.VISIBILITY_PUBLIC)
            .setCategory(Notification.CATEGORY_TRANSPORT)
            .setOnlyAlertOnce(true)
            .setShowWhen(false)
            .setOngoing(n.playing)
            .setStyle(new Notification.MediaStyle().setMediaSession(session.getSessionToken()).setShowActionsInCompactView(0, 1, 2));
        if (n.art != null) b.setLargeIcon(n.art);
        b.addAction(action(R.drawable.jc_prev, "Anterior", "prev", 1));
        b.addAction(n.playing ? action(R.drawable.jc_pause, "Pausar", "pause", 2) : action(R.drawable.jc_play, "Reproducir", "play", 3));
        b.addAction(action(R.drawable.jc_next, "Siguiente", "next", 4));
        if (n.canFav) b.addAction(action(n.fav ? R.drawable.jc_fav_on : R.drawable.jc_fav, "Favorita", "fav", 5));
        if (Build.VERSION.SDK_INT >= 31) b.setForegroundServiceBehavior(Notification.FOREGROUND_SERVICE_IMMEDIATE);
        return b.build();
    }

    private Notification.Action action(int icon, String label, String name, int code) {
        return new Notification.Action.Builder(Icon.createWithResource(this, icon), label, cmd(name, code)).build();
    }

    private PendingIntent cmd(String name, int code) {
        Intent i = new Intent(this, PlaybackService.class).setAction(CMD).putExtra("cmd", name);
        return PendingIntent.getService(this, code, i, PendingIntent.FLAG_IMMUTABLE | PendingIntent.FLAG_UPDATE_CURRENT);
    }

    private PendingIntent openApp() {
        Intent open = new Intent(this, MainActivity.class);
        open.setFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP | Intent.FLAG_ACTIVITY_CLEAR_TOP);
        return PendingIntent.getActivity(this, 0, open, PendingIntent.FLAG_IMMUTABLE | PendingIntent.FLAG_UPDATE_CURRENT);
    }

    private void acquireLock() {
        if (wakeLock == null) {
            PowerManager pm = (PowerManager) getSystemService(Context.POWER_SERVICE);
            if (pm == null) return;
            wakeLock = pm.newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "JcMUsiC::playback");
            wakeLock.setReferenceCounted(false);
        }
        wakeLock.acquire(6 * 60 * 60 * 1000L);
    }

    private void releaseLock() {
        if (wakeLock != null && wakeLock.isHeld()) wakeLock.release();
    }

    private void createChannel() {
        if (Build.VERSION.SDK_INT < 26) return;
        NotificationManager nm = getSystemService(NotificationManager.class);
        if (nm == null || nm.getNotificationChannel(CHANNEL) != null) return;
        NotificationChannel ch = new NotificationChannel(CHANNEL, "Reproducción", NotificationManager.IMPORTANCE_LOW);
        ch.setDescription("Controles de la música en la notificación y en la pantalla de bloqueo");
        ch.setShowBadge(false);
        ch.setLockscreenVisibility(Notification.VISIBILITY_PUBLIC);
        nm.createNotificationChannel(ch);
    }
}
