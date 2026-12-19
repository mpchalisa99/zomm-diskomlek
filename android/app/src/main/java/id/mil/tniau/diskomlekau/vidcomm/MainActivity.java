package id.mil.tniau.diskomlekau.vidcomm;

import android.Manifest;
import android.content.pm.PackageManager;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.view.WindowManager;
import android.webkit.PermissionRequest;
import android.webkit.WebSettings;
import android.webkit.WebView;
import androidx.core.app.ActivityCompat;
import androidx.core.content.ContextCompat;
import com.getcapacitor.BridgeActivity;
import com.getcapacitor.BridgeWebChromeClient;
import java.util.ArrayList;
import java.util.List;

public class MainActivity extends BridgeActivity {
    private static final int RUNTIME_PERMISSIONS_REQUEST_CODE = 1001;

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);

        // Jaga layar tetap menyala saat rapat VTC berlangsung
        getWindow().addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);

        configureWebViewForWebRtc();
        requestRequiredRuntimePermissions();
    }

    @Override
    public void onResume() {
        super.onResume();
        configureWebViewForWebRtc();
    }

    private void configureWebViewForWebRtc() {
        if (bridge == null || bridge.getWebView() == null) {
            return;
        }
        WebView webView = bridge.getWebView();
        webView.setKeepScreenOn(true);
        WebSettings settings = webView.getSettings();
        // Izinkan video/audio LiveKit autoplay tanpa perlu ketukan tambahan
        settings.setMediaPlaybackRequiresUserGesture(false);
        settings.setDomStorageEnabled(true);
        settings.setJavaScriptEnabled(true);

        // Subclass BridgeWebChromeClient agar handler upload file Capacitor tetap utuh
        // sambil memastikan getUserMedia WebRTC (kamera & mic) langsung diizinkan
        // setelah izin runtime Android diberikan.
        webView.setWebChromeClient(new BridgeWebChromeClient(bridge) {
            @Override
            public void onPermissionRequest(final PermissionRequest request) {
                runOnUiThread(() -> {
                    if (request == null) {
                        return;
                    }
                    String[] resources = request.getResources();
                    boolean needsCamera = false;
                    boolean needsAudio = false;
                    for (String res : resources) {
                        if (PermissionRequest.RESOURCE_VIDEO_CAPTURE.equals(res)) {
                            needsCamera = true;
                        } else if (PermissionRequest.RESOURCE_AUDIO_CAPTURE.equals(res)) {
                            needsAudio = true;
                        }
                    }

                    boolean cameraOk = !needsCamera ||
                        ContextCompat.checkSelfPermission(MainActivity.this, Manifest.permission.CAMERA) == PackageManager.PERMISSION_GRANTED;
                    boolean audioOk = !needsAudio ||
                        ContextCompat.checkSelfPermission(MainActivity.this, Manifest.permission.RECORD_AUDIO) == PackageManager.PERMISSION_GRANTED;

                    Uri origin = request.getOrigin();
                    boolean sameAppOrigin = origin != null
                        && origin.getScheme() != null
                        && origin.getHost() != null
                        && origin.getScheme().equalsIgnoreCase(bridge.getScheme())
                        && origin.getHost().equalsIgnoreCase(bridge.getHost());

                    if (cameraOk && audioOk && sameAppOrigin) {
                        request.grant(resources);
                    } else {
                        super.onPermissionRequest(request);
                    }
                });
            }
        });
    }

    private void requestRequiredRuntimePermissions() {
        List<String> required = new ArrayList<>();
        required.add(Manifest.permission.CAMERA);
        required.add(Manifest.permission.RECORD_AUDIO);
        required.add(Manifest.permission.ACCESS_FINE_LOCATION);
        required.add(Manifest.permission.ACCESS_COARSE_LOCATION);
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
            required.add(Manifest.permission.BLUETOOTH_CONNECT);
        }

        List<String> missing = new ArrayList<>();
        for (String perm : required) {
            if (ContextCompat.checkSelfPermission(this, perm) != PackageManager.PERMISSION_GRANTED) {
                missing.add(perm);
            }
        }

        if (!missing.isEmpty()) {
            ActivityCompat.requestPermissions(
                this,
                missing.toArray(new String[0]),
                RUNTIME_PERMISSIONS_REQUEST_CODE
            );
        }
    }
}
