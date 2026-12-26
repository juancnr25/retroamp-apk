package com.jc.retroamp;

import android.os.Bundle;
import androidx.activity.OnBackPressedCallback;
import com.getcapacitor.BridgeActivity;

public class MainActivity extends BridgeActivity {
    @Override
    public void onCreate(Bundle savedInstanceState) {
        registerPlugin(RetroNativePlugin.class);
        super.onCreate(savedInstanceState);
        // Barras del sistema con el color del último fondo usado, para que no destellen en blanco al abrir
        android.content.SharedPreferences sp = getSharedPreferences("jcmusic", MODE_PRIVATE);
        RetroNativePlugin.paintBars(this, sp.getString("bar", "#0e0f13"), sp.getBoolean("barLight", false));
        // Proxy de YouTube (/_ytproxy), videos descargados (/_media) y radios (/_radio) desde el mismo origen de la app
        if (this.bridge != null) {
            this.bridge.setWebViewClient(new RetroWebViewClient(this.bridge));
            // MIUI agranda el texto de las apps según el tamaño de letra del sistema.
            // Se limita a 115 % para que el reproductor quepa completo en pantalla.
            android.webkit.WebSettings ws = this.bridge.getWebView().getSettings();
            if (ws.getTextZoom() > 115) ws.setTextZoom(115);
            // El video arranca con el toque del usuario dentro de la app; no hace falta un segundo gesto
            ws.setMediaPlaybackRequiresUserGesture(false);
            // Prioridad alta para el proceso que reproduce el audio: MIUI no lo frena con la pantalla apagada
            if (android.os.Build.VERSION.SDK_INT >= 26) {
                this.bridge.getWebView().setRendererPriorityPolicy(android.webkit.WebView.RENDERER_PRIORITY_IMPORTANT, false);
            }
        }
        // Botón Atrás: primero cierra el video o el menú abierto; si no hay nada abierto, manda la app
        // al fondo sin cerrarla, así la música sigue sonando.
        getOnBackPressedDispatcher().addCallback(this, new OnBackPressedCallback(true) {
            @Override
            public void handleOnBackPressed() {
                if (bridge == null || bridge.getWebView() == null) {
                    moveTaskToBack(true);
                    return;
                }
                bridge.getWebView().evaluateJavascript("(window.__jcBack && window.__jcBack()) ? 1 : 0", v -> {
                    if (!"1".equals(v)) moveTaskToBack(true);
                });
            }
        });
    }
}
