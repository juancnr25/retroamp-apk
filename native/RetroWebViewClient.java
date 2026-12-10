package com.jc.retroamp;

import android.net.Uri;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.webkit.WebView;
import com.getcapacitor.Bridge;
import com.getcapacitor.BridgeWebViewClient;

/** Intercepta /_ytproxy (YouTube), /_media (videos descargados) y /_radio desde el mismo origen de la app. */
public class RetroWebViewClient extends BridgeWebViewClient {

    private final Bridge appBridge;

    public RetroWebViewClient(Bridge bridge) {
        super(bridge);
        this.appBridge = bridge;
    }

    @Override
    public WebResourceResponse shouldInterceptRequest(WebView view, WebResourceRequest request) {
        Uri u = request.getUrl();
        String path = u.getPath();
        if (path != null && path.startsWith("/_ytproxy")) {
            return YtProxy.handle(request);
        }
        if (path != null && path.startsWith("/_media")) {
            return MediaProxy.handle(appBridge.getContext(), request);
        }
        if (path != null && path.startsWith("/_radio")) {
            return RadioProxy.handle(request);
        }
        return super.shouldInterceptRequest(view, request);
    }
}
