package id.mil.tniau.diskomlekau.vidcomm;

import android.graphics.Color;
import android.os.Bundle;
import android.view.WindowManager;
import android.webkit.RenderProcessGoneDetail;
import android.webkit.WebResourceError;
import android.webkit.WebResourceRequest;
import android.webkit.WebSettings;
import android.webkit.WebView;
import com.getcapacitor.BridgeActivity;
import com.getcapacitor.BridgeWebViewClient;

public class MainActivity extends BridgeActivity {
    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);

        try {
            getWindow().addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
        } catch (Throwable ignored) {
            // Jangan biarkan flag window menghentikan startup aplikasi
        }

        // Jalankan konfigurasi WebView secara asinkron setelah Bridge & DOM siap.
        // PENTING: Jangan memanggil new BridgeWebChromeClient(bridge) di sini atau di onResume(),
        // karena BridgeWebChromeClient memanggil registerForActivityResult() yang akan
        // melempar IllegalStateException dan menyebabkan force close saat aplikasi dibuka.
        try {
            if (bridge != null && bridge.getWebView() != null) {
                final WebView webView = bridge.getWebView();
                webView.post(() -> configureWebViewSafely(webView));
            }
        } catch (Throwable ignored) {
            // Tetap buka aplikasi ke layar utama
        }
    }

    private void configureWebViewSafely(WebView webView) {
        try {
            webView.setBackgroundColor(Color.parseColor("#0f172a"));
            webView.setKeepScreenOn(true);

            WebSettings settings = webView.getSettings();
            settings.setJavaScriptEnabled(true);
            settings.setDomStorageEnabled(true);
            settings.setMediaPlaybackRequiresUserGesture(false);

            // Pasang fallback aman bila WebView gagal memuat halaman remote/lokal
            if (bridge != null) {
                webView.setWebViewClient(new BridgeWebViewClient(bridge) {
                    @Override
                    public void onReceivedError(WebView view, WebResourceRequest request, WebResourceError error) {
                        try {
                            if (request != null && request.isForMainFrame()) {
                                String failingUrl = request.getUrl() != null ? request.getUrl().toString() : "";
                                // Hanya tampilkan layar fallback untuk URL eksternal (http/https remote),
                                // atau jika file utama gagal dimuat sama sekali.
                                if (!failingUrl.isEmpty() && !failingUrl.startsWith("data:")) {
                                    renderSafeErrorPage(view);
                                    return;
                                }
                            }
                        } catch (Throwable ignored) {
                            // Lanjut ke handler default bila perlu
                        }
                        super.onReceivedError(view, request, error);
                    }

                    @Override
                    public boolean onRenderProcessGone(WebView view, RenderProcessGoneDetail detail) {
                        try {
                            // Tangani crash renderer WebView tanpa mematikan seluruh proses APK
                            if (view != null) {
                                view.reload();
                            }
                            return true;
                        } catch (Throwable ignored) {
                            return super.onRenderProcessGone(view, detail);
                        }
                    }
                });
            }
        } catch (Throwable ignored) {
            // Jangan crash jika WebView belum sepenuhnya siap di perangkat tertentu
        }
    }

    private void renderSafeErrorPage(WebView view) {
        try {
            String html = "<!doctype html><html lang='id'><head><meta charset='utf-8'/>"
                + "<meta name='viewport' content='width=device-width,initial-scale=1,viewport-fit=cover'/>"
                + "<title>VIDCOMM DISKOMLEKAU</title>"
                + "<style>"
                + "body{margin:0;min-height:100vh;display:flex;align-items:center;justify-content:center;"
                + "background:#0f172a;color:#e0f2fe;font-family:system-ui,-apple-system,sans-serif;padding:24px;text-align:center}"
                + ".card{max-width:360px;background:#1e293b;border:1px solid rgba(56,189,248,.4);border-radius:16px;padding:24px}"
                + "h2{margin:0 0 8px;color:#7dd3fc;font-size:16px;letter-spacing:.06em}"
                + "p{margin:0 0 18px;color:#cbd5e1;font-size:13px;line-height:1.5}"
                + "button{background:#38bdf8;color:#0f172a;border:0;border-radius:10px;padding:12px 20px;"
                + "font-weight:700;font-size:13px;width:100%;cursor:pointer}"
                + "</style></head><body><div class='card'>"
                + "<h2>VIDCOMM DISKOMLEKAU</h2>"
                + "<p>Koneksi halaman terputus atau gagal dimuat. Periksa jaringan lalu muat ulang aplikasi.</p>"
                + "<button onclick=\"location.href='https://localhost/'\">MUAT ULANG</button>"
                + "</div></body></html>";
            view.loadDataWithBaseURL("https://localhost/", html, "text/html", "UTF-8", null);
        } catch (Throwable ignored) {
            // Hindari exception sekunder
        }
    }
}
