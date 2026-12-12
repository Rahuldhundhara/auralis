package com.auralis.music;

import android.Manifest;
import android.app.Activity;
import android.app.AlarmManager;
import android.app.PendingIntent;
import android.content.ActivityNotFoundException;
import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.content.IntentFilter;
import android.content.pm.PackageManager;
import android.graphics.Color;
import android.media.AudioDeviceCallback;
import android.media.AudioDeviceInfo;
import android.media.AudioManager;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.os.Environment;
import android.os.SystemClock;
import android.provider.DocumentsContract;
import android.provider.Settings;
import android.speech.RecognitionListener;
import android.speech.RecognizerIntent;
import android.speech.SpeechRecognizer;
import android.util.Log;
import android.view.View;
import android.view.ViewGroup;
import android.view.Window;
import android.webkit.ConsoleMessage;
import android.webkit.CookieManager;
import android.webkit.PermissionRequest;
import android.webkit.RenderProcessGoneDetail;
import android.webkit.ValueCallback;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceRequest;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.FrameLayout;
import android.widget.Toast;

import com.google.android.gms.auth.api.signin.GoogleSignIn;
import com.google.android.gms.auth.api.signin.GoogleSignInAccount;
import com.google.android.gms.auth.api.signin.GoogleSignInClient;
import com.google.android.gms.auth.api.signin.GoogleSignInOptions;
import com.google.android.gms.common.api.ApiException;

import androidx.activity.result.ActivityResultLauncher;
import androidx.activity.result.contract.ActivityResultContracts;
import androidx.annotation.NonNull;
import androidx.annotation.Nullable;
import androidx.appcompat.app.AppCompatActivity;
import androidx.core.content.ContextCompat;
import androidx.core.content.FileProvider;
import androidx.core.graphics.Insets;
import androidx.core.view.ViewCompat;
import androidx.core.view.WindowCompat;
import androidx.core.view.WindowInsetsCompat;
import androidx.core.view.WindowInsetsControllerCompat;

import org.json.JSONObject;

import java.io.File;
import java.io.InputStream;
import java.util.ArrayList;
import java.util.Locale;

public class MainActivity extends AppCompatActivity {
    private static final String TAG = "AuralisMain";
    private static final String LOCAL_HOST = "127.0.0.1";
    /** Firebase Web client ID used to exchange a Google ID token for Firebase Auth. */
    private static final String GOOGLE_WEB_CLIENT_ID =
            "883821121712-6fi80lm7tti5l22hjsl8s3qjjg71djcd.apps.googleusercontent.com";

    private WebView webView;
    private FrameLayout root;
    private LocalServer server;
    private ValueCallback<Uri[]> fileCallback;
    private PermissionRequest pendingPermissionRequest;
    private ActivityResultLauncher<Intent> filePicker;
    private ActivityResultLauncher<Intent> loginLauncher;
    private ActivityResultLauncher<Intent> googleLauncher;
    private GoogleSignInClient googleSignInClient;
    private ActivityResultLauncher<String> microphonePermission;
    private BroadcastReceiver mediaReceiver;
    private BroadcastReceiver audioOutputReceiver;
    private AudioDeviceCallback audioDeviceCallback;
    private AudioManager audioManager;
    private SpeechRecognizer speechRecognizer;
    private boolean voiceSearchWanted;
    private float safeTopDp;
    private float safeBottomDp;
    private float safeLeftDp;
    private float safeRightDp;
    private boolean imeOpen;

    @Override
    protected void onCreate(@Nullable Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        // Draw behind the status/navigation bars, then hand their exact sizes
        // to the renderer as CSS variables. The renderer keeps the status bar
        // area as app background/logo while padding real controls inside it.
        WindowCompat.setDecorFitsSystemWindows(getWindow(), false);
        applySystemBars(true);

        server = new LocalServer(this);
        Exception startupError = null;
        for (int attempt = 0; attempt < 4; attempt += 1) {
            try {
                server.start();
                startupError = null;
                break;
            } catch (Exception error) {
                startupError = error;
                try {
                    server.stop();
                } catch (Throwable ignored) {
                }
                if (attempt < 3) {
                    try {
                        Thread.sleep(180);
                    } catch (InterruptedException interrupted) {
                        Thread.currentThread().interrupt();
                        break;
                    }
                    server = new LocalServer(this);
                }
            }
        }
        if (startupError != null) {
            Toast.makeText(this, "Auralis could not start its local player: " + startupError.getMessage(), Toast.LENGTH_LONG).show();
            finish();
            return;
        }

        webView = new WebView(this);
        webView.setLayoutParams(new FrameLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT));
        webView.setBackgroundColor(Color.rgb(11, 11, 15));
        configureWebView();
        FrameLayout root = new FrameLayout(this);
        root.setBackgroundColor(Color.rgb(11, 11, 15));
        root.addView(webView);
        setContentView(root);
        this.root = root;
        installInsetListener(root);
        // Chromium starts touch scrolling only in a focused WebView. Claim
        // focus up front so the first swipe works without needing a tap.
        webView.requestFocus();

        registerLaunchers();
        GoogleSignInOptions googleOptions = new GoogleSignInOptions.Builder(GoogleSignInOptions.DEFAULT_SIGN_IN)
                .requestIdToken(GOOGLE_WEB_CLIENT_ID)
                .requestEmail()
                .build();
        googleSignInClient = GoogleSignIn.getClient(this, googleOptions);
        registerMediaReceiver();
        registerAudioOutputWatchers();
        webView.loadUrl(server.origin() + "/index.html");
        YtDlpManager.get(this).initialize();
    }

    private void registerMediaReceiver() {
        mediaReceiver = new BroadcastReceiver() {
            @Override
            public void onReceive(Context context, Intent intent) {
                if (webView == null) return;
                String action = intent.getStringExtra(PlaybackService.EXTRA_ACTION);
                if (action == null) return;
                String script = "window.__auralisNativeEvent && window.__auralisNativeEvent('media-key',"
                        + JSONObject.quote(action) + ");";
                webView.evaluateJavascript(script, null);
            }
        };
        IntentFilter filter = new IntentFilter(PlaybackService.ACTION_MEDIA);
        if (Build.VERSION.SDK_INT >= 33) {
            registerReceiver(mediaReceiver, filter, Context.RECEIVER_NOT_EXPORTED);
        } else {
            registerReceiver(mediaReceiver, filter);
        }
    }

    /**
     * Pause as soon as the audio output changes (Bluetooth connected/disconnected,
     * wired headset removed, USB device changed). The media element lives in the
     * WebView, so we forward a dedicated "pause" media action to it instead of
     * toggling — the song must never resume by accident.
     */
    private void registerAudioOutputWatchers() {
        audioOutputReceiver = new BroadcastReceiver() {
            @Override
            public void onReceive(Context context, Intent intent) {
                pauseRenderer();
            }
        };
        IntentFilter filter = new IntentFilter(AudioManager.ACTION_AUDIO_BECOMING_NOISY);
        if (Build.VERSION.SDK_INT >= 33) {
            registerReceiver(audioOutputReceiver, filter, Context.RECEIVER_NOT_EXPORTED);
        } else {
            registerReceiver(audioOutputReceiver, filter);
        }
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
            audioManager = (AudioManager) getSystemService(Context.AUDIO_SERVICE);
            if (audioManager != null) {
                audioDeviceCallback = new AudioDeviceCallback() {
                    @Override
                    public void onAudioDevicesAdded(AudioDeviceInfo[] added) {
                        if (hasMediaOutput(added)) pauseRenderer();
                    }

                    @Override
                    public void onAudioDevicesRemoved(AudioDeviceInfo[] removed) {
                        if (hasMediaOutput(removed)) pauseRenderer();
                    }
                };
                audioManager.registerAudioDeviceCallback(audioDeviceCallback, null);
            }
        }
    }

    private boolean hasMediaOutput(AudioDeviceInfo[] devices) {
        if (devices == null) return false;
        for (AudioDeviceInfo device : devices) {
            if (device == null || !device.isSink()) continue;
            int type = device.getType();
            if (type == AudioDeviceInfo.TYPE_BLUETOOTH_A2DP
                    || type == AudioDeviceInfo.TYPE_BLUETOOTH_SCO
                    || type == AudioDeviceInfo.TYPE_WIRED_HEADSET
                    || type == AudioDeviceInfo.TYPE_WIRED_HEADPHONES
                    || type == AudioDeviceInfo.TYPE_USB_DEVICE
                    || type == AudioDeviceInfo.TYPE_USB_HEADSET) {
                return true;
            }
        }
        return false;
    }

    private void pauseRenderer() {
        runOnUiThread(() -> {
            if (webView == null) return;
            String script = "window.__auralisNativeEvent && window.__auralisNativeEvent('media-key',"
                    + JSONObject.quote("pause") + ");";
            webView.evaluateJavascript(script, null);
        });
    }

    private void registerLaunchers() {
        filePicker = registerForActivityResult(new ActivityResultContracts.StartActivityForResult(), result -> {
            if (fileCallback == null) return;
            Uri[] uris = null;
            if (result.getResultCode() == Activity.RESULT_OK && result.getData() != null) {
                Intent data = result.getData();
                if (data.getClipData() != null) {
                    int count = data.getClipData().getItemCount();
                    uris = new Uri[count];
                    for (int i = 0; i < count; i++) uris[i] = data.getClipData().getItemAt(i).getUri();
                } else if (data.getData() != null) {
                    uris = new Uri[]{data.getData()};
                }
            }
            fileCallback.onReceiveValue(uris);
            fileCallback = null;
        });

        loginLauncher = registerForActivityResult(new ActivityResultContracts.StartActivityForResult(), result -> {
            String cookie = result.getResultCode() == Activity.RESULT_OK && result.getData() != null
                    ? result.getData().getStringExtra(LoginActivity.EXTRA_COOKIE) : "";
            dispatchLoginResult(cookie == null ? "" : cookie);
        });

        googleLauncher = registerForActivityResult(new ActivityResultContracts.StartActivityForResult(), result -> {
            String token = "";
            if (result.getResultCode() == Activity.RESULT_OK && result.getData() != null) {
                try {
                    GoogleSignInAccount account = GoogleSignIn.getSignedInAccountFromIntent(result.getData())
                            .getResult(ApiException.class);
                    if (account != null && account.getIdToken() != null) token = account.getIdToken();
                } catch (ApiException error) {
                    Log.w(TAG, "Google sign-in failed", error);
                }
            }
            dispatchGoogleToken(token);
        });

        microphonePermission = registerForActivityResult(new ActivityResultContracts.RequestPermission(), granted -> {
            if (pendingPermissionRequest != null) {
                if (granted) pendingPermissionRequest.grant(pendingPermissionRequest.getResources());
                else pendingPermissionRequest.deny();
                pendingPermissionRequest = null;
            }
            if (voiceSearchWanted) {
                voiceSearchWanted = false;
                if (granted) beginVoiceRecognition();
                else dispatchVoicePayload("error", "Microphone permission is needed for voice search.");
            }
        });
    }

    private void startVoiceSearch() {
        runOnUiThread(() -> {
            if (checkSelfPermission(Manifest.permission.RECORD_AUDIO) == PackageManager.PERMISSION_GRANTED) {
                beginVoiceRecognition();
                return;
            }
            voiceSearchWanted = true;
            microphonePermission.launch(Manifest.permission.RECORD_AUDIO);
        });
    }

    private void cancelVoiceSearch() {
        runOnUiThread(() -> {
            voiceSearchWanted = false;
            releaseVoiceRecognizer();
            dispatchVoicePayload("cancelled", "");
        });
    }

    private void beginVoiceRecognition() {
        if (!SpeechRecognizer.isRecognitionAvailable(this)) {
            dispatchVoicePayload("error", "Voice search is not available on this device.");
            return;
        }
        releaseVoiceRecognizer();
        try {
            speechRecognizer = SpeechRecognizer.createSpeechRecognizer(this);
            speechRecognizer.setRecognitionListener(new RecognitionListener() {
                @Override
                public void onReadyForSpeech(Bundle params) {
                    dispatchVoicePayload("ready", "");
                }

                @Override
                public void onBeginningOfSpeech() {
                }

                @Override
                public void onRmsChanged(float rmsdB) {
                }

                @Override
                public void onBufferReceived(byte[] buffer) {
                }

                @Override
                public void onEndOfSpeech() {
                }

                @Override
                public void onError(int error) {
                    dispatchVoicePayload("error", voiceErrorMessage(error));
                    releaseVoiceRecognizer();
                }

                @Override
                public void onResults(Bundle results) {
                    ArrayList<String> matches = results == null ? null
                            : results.getStringArrayList(SpeechRecognizer.RESULTS_RECOGNITION);
                    String text = matches == null || matches.isEmpty() || matches.get(0) == null
                            ? "" : matches.get(0).trim();
                    if (text.isEmpty()) {
                        dispatchVoicePayload("error", "I didn't catch that. Try again.");
                    } else {
                        dispatchVoicePayload("final", text);
                    }
                    releaseVoiceRecognizer();
                }

                @Override
                public void onPartialResults(Bundle partialResults) {
                    ArrayList<String> matches = partialResults == null ? null
                            : partialResults.getStringArrayList(SpeechRecognizer.RESULTS_RECOGNITION);
                    if (matches != null && !matches.isEmpty() && matches.get(0) != null) {
                        String text = matches.get(0).trim();
                        if (!text.isEmpty()) dispatchVoicePayload("partial", text);
                    }
                }

                @Override
                public void onEvent(int eventType, Bundle params) {
                }
            });
            Intent intent = new Intent(RecognizerIntent.ACTION_RECOGNIZE_SPEECH);
            intent.putExtra(RecognizerIntent.EXTRA_LANGUAGE_MODEL, RecognizerIntent.LANGUAGE_MODEL_FREE_FORM);
            intent.putExtra(RecognizerIntent.EXTRA_PARTIAL_RESULTS, true);
            intent.putExtra(RecognizerIntent.EXTRA_MAX_RESULTS, 3);
            intent.putExtra(RecognizerIntent.EXTRA_CALLING_PACKAGE, getPackageName());
            speechRecognizer.startListening(intent);
        } catch (Throwable error) {
            Log.w(TAG, "voice search failed to start", error);
            dispatchVoicePayload("error", "Voice search could not start. Try again.");
            releaseVoiceRecognizer();
        }
    }

    private void releaseVoiceRecognizer() {
        SpeechRecognizer recognizer = speechRecognizer;
        speechRecognizer = null;
        if (recognizer == null) return;
        try {
            recognizer.cancel();
        } catch (Throwable ignored) {
        }
        try {
            recognizer.destroy();
        } catch (Throwable ignored) {
        }
    }

    private void dispatchVoicePayload(String type, String text) {
        if (webView == null) return;
        try {
            JSONObject payload = new JSONObject();
            payload.put("type", type);
            if (text != null && !text.isEmpty()) {
                payload.put("text", text);
                if ("error".equals(type)) payload.put("message", text);
            }
            String script = "window.__auralisVoiceResult && window.__auralisVoiceResult("
                    + JSONObject.quote(payload.toString()) + ");";
            webView.evaluateJavascript(script, null);
        } catch (Throwable error) {
            Log.w(TAG, "voice result dispatch failed", error);
        }
    }

    private static String voiceErrorMessage(int error) {
        switch (error) {
            case SpeechRecognizer.ERROR_AUDIO:
                return "The microphone could not be opened.";
            case SpeechRecognizer.ERROR_INSUFFICIENT_PERMISSIONS:
                return "Microphone permission is needed for voice search.";
            case SpeechRecognizer.ERROR_NETWORK:
            case SpeechRecognizer.ERROR_NETWORK_TIMEOUT:
                return "Voice search needs a network connection.";
            case SpeechRecognizer.ERROR_NO_MATCH:
                return "I didn't catch that. Try again.";
            case SpeechRecognizer.ERROR_RECOGNIZER_BUSY:
                return "Voice search is already listening.";
            case SpeechRecognizer.ERROR_SPEECH_TIMEOUT:
                return "No speech detected. Try again.";
            default:
                return "Voice search could not start. Try again.";
        }
    }

    private void configureWebView() {
        WebSettings settings = webView.getSettings();
        settings.setJavaScriptEnabled(true);
        settings.setDomStorageEnabled(true);
        settings.setDatabaseEnabled(true);
        settings.setMediaPlaybackRequiresUserGesture(false);
        settings.setJavaScriptCanOpenWindowsAutomatically(false);
        settings.setSupportMultipleWindows(false);
        settings.setAllowFileAccess(false);
        settings.setAllowContentAccess(true);
        settings.setLoadsImagesAutomatically(true);
        settings.setBlockNetworkImage(false);
        settings.setMixedContentMode(WebSettings.MIXED_CONTENT_ALWAYS_ALLOW);
        settings.setUserAgentString(settings.getUserAgentString());
        settings.setCacheMode(WebSettings.LOAD_DEFAULT);
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            settings.setSafeBrowsingEnabled(false);
            // Audio is decoded inside the WebView renderer. Keep that renderer
            // at foreground priority even when the activity is not visible,
            // otherwise Android can throttle it and the decoder underruns.
            webView.setRendererPriorityPolicy(WebView.RENDERER_PRIORITY_IMPORTANT, false);
        }
        CookieManager.getInstance().setAcceptCookie(true);
        CookieManager.getInstance().setAcceptThirdPartyCookies(webView, true);

        if (BuildConfig.DEBUG) WebView.setWebContentsDebuggingEnabled(true);

        webView.addJavascriptInterface(new NativeBridge(), "AuralisNative");
        webView.setWebViewClient(new WebViewClient() {
            @Override
            public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest request) {
                return handleNavigation(request.getUrl());
            }

            @Override
            public boolean shouldOverrideUrlLoading(WebView view, String url) {
                return handleNavigation(Uri.parse(url));
            }

            @Override
            public void onPageFinished(WebView view, String url) {
                super.onPageFinished(view, url);
                // The document (and its <html>) is new after every navigation,
                // so re-apply the inset variables the CSS depends on.
                injectSafeArea();
            }

            @Override
            public boolean onRenderProcessGone(WebView view, RenderProcessGoneDetail detail) {
                Log.e(TAG, "WebView renderer gone, crashed=" + (detail != null && detail.didCrash()));
                if (webView == view) {
                    webView = null;
                    if (root != null) root.removeView(view);
                    view.destroy();
                    if (root != null) {
                        root.post(() -> {
                            if (!isFinishing() && !isDestroyed()) recreate();
                        });
                    } else if (!isFinishing() && !isDestroyed()) {
                        recreate();
                    }
                }
                return true;
            }
        });
        webView.setWebChromeClient(new WebChromeClient() {
            @Override
            public boolean onConsoleMessage(ConsoleMessage message) {
                Log.d(TAG, message.message() + " @" + message.sourceId() + ":" + message.lineNumber());
                return true;
            }

            @Override
            public void onPermissionRequest(final PermissionRequest request) {
                boolean wantsAudio = false;
                for (String resource : request.getResources()) {
                    if (PermissionRequest.RESOURCE_AUDIO_CAPTURE.equals(resource)) wantsAudio = true;
                }
                if (!wantsAudio) {
                    request.deny();
                    return;
                }
                if (checkSelfPermission(Manifest.permission.RECORD_AUDIO) == PackageManager.PERMISSION_GRANTED) {
                    request.grant(request.getResources());
                } else {
                    pendingPermissionRequest = request;
                    microphonePermission.launch(Manifest.permission.RECORD_AUDIO);
                }
            }

            @Override
            public boolean onShowFileChooser(WebView view, ValueCallback<Uri[]> callback, FileChooserParams params) {
                if (fileCallback != null) fileCallback.onReceiveValue(null);
                fileCallback = callback;
                Intent intent = new Intent(Intent.ACTION_OPEN_DOCUMENT);
                intent.addCategory(Intent.CATEGORY_OPENABLE);
                String[] accept = params.getAcceptTypes();
                String type = "*/*";
                if (accept != null && accept.length > 0 && accept[0] != null && !accept[0].isEmpty()) {
                    type = accept[0].split(",")[0].trim();
                }
                intent.setType(type);
                try {
                    filePicker.launch(intent);
                } catch (ActivityNotFoundException error) {
                    fileCallback = null;
                    return false;
                }
                return true;
            }
        });
    }

    private boolean handleNavigation(Uri uri) {
        if (uri == null) return false;
        String scheme = uri.getScheme();
        String host = uri.getHost();
        if ("http".equalsIgnoreCase(scheme) || "https".equalsIgnoreCase(scheme)) {
            if (LOCAL_HOST.equals(host) || "localhost".equalsIgnoreCase(host)) return false;
            // Firebase Auth / Google OAuth redirects must stay inside the
            // WebView, otherwise sign-in opens Chrome and never comes back.
            String lower = host == null ? "" : host.toLowerCase(Locale.ROOT);
            if (lower.endsWith(".firebaseapp.com")
                    || lower.endsWith(".web.app")
                    || lower.endsWith(".google.com")
                    || lower.equals("google.com")
                    || lower.endsWith(".gstatic.com")) {
                return false;
            }
            openExternal(uri.toString());
            return true;
        }
        if ("mailto".equalsIgnoreCase(scheme) || "tel".equalsIgnoreCase(scheme)) {
            openExternal(uri.toString());
            return true;
        }
        return false;
    }

    /**
     * Edge-to-edge system bars: transparent windows so the app background and
     * the cropped logo reach the top of the screen. Icon contrast follows the
     * app theme instead of being permanently light.
     */
    private void applySystemBars(boolean dark) {
        Window window = getWindow();
        window.setStatusBarColor(Color.TRANSPARENT);
        window.setNavigationBarColor(Color.TRANSPARENT);
        if (Build.VERSION.SDK_INT >= 29) {
            window.setStatusBarContrastEnforced(false);
            window.setNavigationBarContrastEnforced(false);
        }
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
            window.setNavigationBarDividerColor(Color.TRANSPARENT);
        }
        WindowInsetsControllerCompat controller = WindowCompat.getInsetsController(window, window.getDecorView());
        controller.setAppearanceLightStatusBars(!dark);
        controller.setAppearanceLightNavigationBars(!dark);
    }

    /**
     * Keep the WebView full-bleed but tell CSS how much room the system bars
     * occupy. The renderer pads the search bar and the bottom dock, while the
     * background/logo deliberately continues behind both bars. The IME is
     * handled by shrinking the root, which preserves adjustResize behaviour.
     */
    private void installInsetListener(View rootView) {
        ViewCompat.setOnApplyWindowInsetsListener(rootView, (view, insets) -> {
            Insets bars = insets.getInsets(
                    WindowInsetsCompat.Type.systemBars() | WindowInsetsCompat.Type.displayCutout());
            float density = getResources().getDisplayMetrics().density;
            safeTopDp = bars.top / density;
            int ime = insets.getInsets(WindowInsetsCompat.Type.ime()).bottom;
            imeOpen = ime > 0;
            // While the keyboard is up it covers the navigation bar, so the
            // renderer must not reserve the bar inset above the keyboard.
            safeBottomDp = imeOpen ? 0f : bars.bottom / density;
            safeLeftDp = bars.left / density;
            safeRightDp = bars.right / density;
            if (view.getPaddingBottom() != ime) {
                view.setPadding(0, 0, 0, ime);
            }
            injectSafeArea();
            return WindowInsetsCompat.CONSUMED;
        });
        ViewCompat.requestApplyInsets(rootView);
    }

    private void injectSafeArea() {
        if (webView == null) return;
        String top = String.format(Locale.US, "%.2f", safeTopDp);
        String bottom = String.format(Locale.US, "%.2f", safeBottomDp);
        String left = String.format(Locale.US, "%.2f", safeLeftDp);
        String right = String.format(Locale.US, "%.2f", safeRightDp);
        String script = "(function(){var d=document.documentElement;if(!d)return;"
                + "d.style.setProperty('--safe-top','" + top + "px');"
                + "d.style.setProperty('--safe-bottom','" + bottom + "px');"
                + "d.style.setProperty('--safe-left','" + left + "px');"
                + "d.style.setProperty('--safe-right','" + right + "px');"
                + "d.classList.toggle('ime-open'," + (imeOpen ? "true" : "false") + ");"
                + "d.classList.add('has-safe-area');})();";
        webView.evaluateJavascript(script, null);
    }

    private void openExternal(String raw) {
        try {
            Uri uri = Uri.parse(raw);
            String scheme = uri.getScheme();
            if (!"http".equalsIgnoreCase(scheme) && !"https".equalsIgnoreCase(scheme)
                    && !"mailto".equalsIgnoreCase(scheme) && !"tel".equalsIgnoreCase(scheme)) return;
            Intent intent = new Intent(Intent.ACTION_VIEW, uri);
            intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            startActivity(intent);
        } catch (Throwable error) {
            Log.w(TAG, "Could not open " + raw, error);
        }
    }

    private void openLocalFile(String path) {
        File file = new File(path);
        if (!file.exists()) {
            Toast.makeText(this, "That file is no longer available.", Toast.LENGTH_SHORT).show();
            return;
        }
        if (file.isDirectory()) {
            openLocalFolder(file);
            return;
        }
        try {
            Uri uri = FileProvider.getUriForFile(this, getPackageName() + ".files", file);
            Intent intent = new Intent(Intent.ACTION_VIEW);
            intent.setDataAndType(uri, mimeOf(file.getName()));
            intent.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION | Intent.FLAG_ACTIVITY_NEW_TASK);
            startActivity(intent);
        } catch (Throwable error) {
            Toast.makeText(this, "The file is stored at " + path, Toast.LENGTH_LONG).show();
        }
    }

    private void showLocalFolder(String path) {
        File file = new File(path);
        File folder = file.isDirectory() ? file : file.getParentFile();
        if (folder == null || !folder.exists() || !folder.isDirectory()) {
            Toast.makeText(this, "That folder is no longer available.", Toast.LENGTH_SHORT).show();
            return;
        }
        openLocalFolder(folder);
    }

    private void openLocalFolder(File folder) {
        try {
            File external = Environment.getExternalStorageDirectory();
            String externalPath = external.getCanonicalPath();
            String folderPath = folder.getCanonicalPath();
            if (folderPath.equals(externalPath)) {
                Intent intent = new Intent(Intent.ACTION_VIEW);
                intent.setDataAndType(DocumentsContract.buildRootUri(
                        "com.android.externalstorage.documents", "primary"),
                        DocumentsContract.Document.MIME_TYPE_DIR);
                intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                startActivity(intent);
                return;
            }
            if (folderPath.startsWith(externalPath + File.separator)) {
                String relative = folderPath.substring(externalPath.length() + 1);
                // Uri.Builder leaves slashes in document IDs unescaped, which
                // makes DocumentsUI truncate the path. Encode the full doc ID
                // so it opens the exact folder.
                Uri uri = Uri.parse("content://com.android.externalstorage.documents/document/"
                        + Uri.encode("primary:" + relative));
                Intent intent = new Intent(Intent.ACTION_VIEW);
                intent.setDataAndType(uri, DocumentsContract.Document.MIME_TYPE_DIR);
                intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                startActivity(intent);
                return;
            }
            Toast.makeText(this, "Folder: " + folderPath, Toast.LENGTH_LONG).show();
        } catch (ActivityNotFoundException missing) {
            Toast.makeText(this, "No file manager is available. Folder: " + folder.getAbsolutePath(),
                    Toast.LENGTH_LONG).show();
        } catch (Throwable error) {
            Toast.makeText(this, "Folder: " + folder.getAbsolutePath(), Toast.LENGTH_LONG).show();
        }
    }

    private static String mimeOf(String name) {
        String lower = name.toLowerCase(java.util.Locale.ROOT);
        if (lower.endsWith(".m4a")) return "audio/mp4";
        if (lower.endsWith(".mp3")) return "audio/mpeg";
        if (lower.endsWith(".opus")) return "audio/opus";
        if (lower.endsWith(".webm")) return "audio/webm";
        if (lower.endsWith(".wav")) return "audio/wav";
        return "*/*";
    }

    private void dispatchGoogleToken(String token) {
        if (webView == null) return;
        String script = "window.__auralisGoogleToken && window.__auralisGoogleToken("
                + JSONObject.quote(token == null ? "" : token) + ");";
        webView.evaluateJavascript(script, null);
    }

    private void dispatchLoginResult(String cookie) {
        if (webView == null) return;
        try {
            JSONObject payload = new JSONObject();
            payload.put("cookie", cookie);
            String script = "window.__auralisNativeEvent && window.__auralisNativeEvent('login',"
                    + JSONObject.quote(payload.toString()) + ");";
            webView.evaluateJavascript(script, null);
        } catch (Throwable error) {
            Log.w(TAG, "login result dispatch failed", error);
        }
    }

    private void requestNotificationPermissionIfNeeded() {
        if (Build.VERSION.SDK_INT >= 33
                && checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED) {
            requestPermissions(new String[]{Manifest.permission.POST_NOTIFICATIONS}, 912);
        }
    }

    @Override
    protected void onResume() {
        super.onResume();
        // The renderer can lose document focus after the app was backgrounded;
        // refocus it so touch panning resumes with the next swipe.
        if (webView != null) webView.requestFocus();
    }

    @Override
    public void onBackPressed() {
        if (webView == null) {
            moveTaskToBack(true);
            return;
        }
        String script = "(function(){"
                + "var overlay=document.querySelector('.modal-layer,.now-playing,.queue-drawer,.context-menu');"
                + "if(overlay){window.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',code:'Escape',bubbles:true}));return true;}"
                + "var search=document.querySelector('.search-popover');"
                + "if(search){var input=document.querySelector('.top-search input');"
                + "if(input){input.focus();input.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',code:'Escape',bubbles:true}));}return true;}"
                + "if(window.__auralisAndroidBack&&window.__auralisAndroidBack())return true;"
                + "return false;})()";
        webView.evaluateJavascript(script, value -> {
            if (!"true".equals(value)) moveTaskToBack(true);
        });
    }

    @Override
    protected void onDestroy() {
        // The WebView (and therefore the audio element) is destroyed with this
        // activity, so no playback notification should outlive it.
        PlaybackService.stop(this);
        releaseVoiceRecognizer();
        if (mediaReceiver != null) {
            try {
                unregisterReceiver(mediaReceiver);
            } catch (Throwable ignored) {
            }
            mediaReceiver = null;
        }
        if (audioOutputReceiver != null) {
            try {
                unregisterReceiver(audioOutputReceiver);
            } catch (Throwable ignored) {
            }
            audioOutputReceiver = null;
        }
        if (audioManager != null && audioDeviceCallback != null) {
            try {
                audioManager.unregisterAudioDeviceCallback(audioDeviceCallback);
            } catch (Throwable ignored) {
            }
            audioDeviceCallback = null;
            audioManager = null;
        }
        if (server != null) server.stop();
        YtDlpManager.get(this).cancelResolves();
        if (webView != null) {
            webView.removeJavascriptInterface("AuralisNative");
            webView.destroy();
            webView = null;
        }
        root = null;
        super.onDestroy();
    }

    /** Methods exposed to the renderer. Only this WebView can call them. */
    public final class NativeBridge {
        @android.webkit.JavascriptInterface
        public String downloadsDir() {
            return YtDlpManager.get(MainActivity.this).downloadsDir().getAbsolutePath();
        }

        /**
         * Firebase Web SDK config derived from the app's google-services.json.
         * The renderer needs the apiKey/projectId to initialise Auth and Firestore;
         * keeping one source of truth avoids a second hand-maintained config file.
         */
        @android.webkit.JavascriptInterface
        public String firebaseConfig() {
            try (InputStream stream = getAssets().open("www/google-services.json")) {
                java.io.ByteArrayOutputStream buffer = new java.io.ByteArrayOutputStream();
                byte[] chunk = new byte[8192];
                int read;
                while ((read = stream.read(chunk)) > 0) buffer.write(chunk, 0, read);
                JSONObject root = new JSONObject(buffer.toString("UTF-8"));
                JSONObject info = root.optJSONObject("project_info");
                String projectId = info == null ? "" : info.optString("project_id", "");
                org.json.JSONArray clients = root.optJSONArray("client");
                JSONObject client = clients == null || clients.length() == 0 ? null : clients.optJSONObject(0);
                org.json.JSONArray apiKeys = client == null ? null : client.optJSONArray("api_key");
                JSONObject apiKeyObject = apiKeys == null || apiKeys.length() == 0 ? null : apiKeys.optJSONObject(0);
                JSONObject clientInfo = client == null ? null : client.optJSONObject("client_info");
                String apiKey = apiKeyObject == null ? "" : apiKeyObject.optString("current_key", "");
                String appId = clientInfo == null ? "" : clientInfo.optString("mobilesdk_app_id", "");
                if (apiKey.isEmpty() || projectId.isEmpty()) return "";
                JSONObject config = new JSONObject();
                config.put("apiKey", apiKey);
                config.put("authDomain", projectId + ".firebaseapp.com");
                config.put("projectId", projectId);
                config.put("storageBucket", info.optString("storage_bucket", projectId + ".appspot.com"));
                config.put("messagingSenderId", info.optString("project_number", ""));
                config.put("appId", appId);
                config.put("databaseURL", info.optString("firebase_url", ""));
                return config.toString();
            } catch (Throwable error) {
                Log.w(TAG, "firebaseConfig failed", error);
                return "";
            }
        }

        @android.webkit.JavascriptInterface
        public int appVersionCode() {
            return BuildConfig.VERSION_CODE;
        }

        @android.webkit.JavascriptInterface
        public boolean canInstallUnknownApps() {
            if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) return true;
            try {
                return getPackageManager().canRequestPackageInstalls();
            } catch (Throwable error) {
                Log.w(TAG, "canRequestPackageInstalls failed", error);
                return false;
            }
        }

        @android.webkit.JavascriptInterface
        public void openInstallSettings() {
            runOnUiThread(() -> {
                try {
                    Intent settingsIntent = new Intent(
                            android.provider.Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES,
                            Uri.parse("package:" + getPackageName()));
                    settingsIntent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                    startActivity(settingsIntent);
                } catch (Throwable error) {
                    Log.w(TAG, "could not open install settings", error);
                }
            });
        }

        @android.webkit.JavascriptInterface
        public void installUpdate(String path) {
            runOnUiThread(() -> {
                try {
                    File file = new File(path);
                    if (!file.isFile()) {
                        Toast.makeText(MainActivity.this, "Update file is missing. Please download it again.", Toast.LENGTH_LONG).show();
                        return;
                    }
                    if (!canInstallUnknownApps()) {
                        openInstallSettings();
                        return;
                    }
                    Uri uri = androidx.core.content.FileProvider.getUriForFile(
                            MainActivity.this, getPackageName() + ".files", file);
                    Intent install = new Intent(Intent.ACTION_VIEW);
                    install.setDataAndType(uri, "application/vnd.android.package-archive");
                    install.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);
                    install.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                    try {
                        startActivity(install);
                    } catch (Throwable firstError) {
                        // Some OEM skins only answer the dedicated install action.
                        Intent fallback = new Intent(Intent.ACTION_INSTALL_PACKAGE);
                        fallback.setDataAndType(uri, "application/vnd.android.package-archive");
                        fallback.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);
                        fallback.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                        startActivity(fallback);
                    }
                } catch (Throwable error) {
                    Log.w(TAG, "update install failed", error);
                    Toast.makeText(MainActivity.this, "Could not open the installer: " + error.getMessage(), Toast.LENGTH_LONG).show();
                }
            });
        }

        @android.webkit.JavascriptInterface
        public void googleSignIn() {
            runOnUiThread(() -> {
                if (googleSignInClient == null || googleLauncher == null) {
                    dispatchGoogleToken("");
                    return;
                }
                // Clear the last signed-in account so the system always shows
                // the account picker instead of silently reusing it.
                googleSignInClient.signOut().addOnCompleteListener(task ->
                        googleLauncher.launch(googleSignInClient.getSignInIntent()));
            });
        }

        @android.webkit.JavascriptInterface
        public String appInfo() {
            return YtDlpManager.get(MainActivity.this).appInfoJson();
        }

        @android.webkit.JavascriptInterface
        public void openExternalUrl(String url) {
            runOnUiThread(() -> openExternal(url));
        }

        @android.webkit.JavascriptInterface
        public void openFile(String path) {
            runOnUiThread(() -> openLocalFile(path));
        }

        @android.webkit.JavascriptInterface
        public void showInFolder(String path) {
            // Downloads stay private to Auralis on Android: never hand a path
            // to the system file manager.
        }

        @android.webkit.JavascriptInterface
        public void showMessage(String message) {
            runOnUiThread(() -> Toast.makeText(MainActivity.this, message, Toast.LENGTH_SHORT).show());
        }

        @android.webkit.JavascriptInterface
        public void scheduleDailyNotification(String title, String message) {
            runOnUiThread(() -> {
                requestNotificationPermissionIfNeeded();
                try {
                    Intent intent = new Intent(MainActivity.this, DailyNotificationReceiver.class);
                    intent.putExtra("title", title);
                    intent.putExtra("messages", message);
                    int flags = PendingIntent.FLAG_UPDATE_CURRENT;
                    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) flags |= PendingIntent.FLAG_IMMUTABLE;
                    PendingIntent pending = PendingIntent.getBroadcast(MainActivity.this, 7701, intent, flags);
                    AlarmManager alarms = (AlarmManager) getSystemService(ALARM_SERVICE);
                    if (alarms == null) return;
                    alarms.setInexactRepeating(
                            AlarmManager.ELAPSED_REALTIME_WAKEUP,
                            SystemClock.elapsedRealtime() + AlarmManager.INTERVAL_DAY,
                            AlarmManager.INTERVAL_DAY,
                            pending);
                } catch (Throwable error) {
                    Log.w(TAG, "daily notification scheduling failed", error);
                }
            });
        }

        @android.webkit.JavascriptInterface
        public void closeApp() {
            runOnUiThread(() -> finishAffinity());
        }

        @android.webkit.JavascriptInterface
        public void relaunch() {
            // Recreate this activity instead of killing the process: the local
            // server must release its fixed port before the new instance binds it.
            runOnUiThread(MainActivity.this::recreate);
        }

        @android.webkit.JavascriptInterface
        public void login() {
            runOnUiThread(() -> {
                Intent intent = new Intent(MainActivity.this, LoginActivity.class);
                loginLauncher.launch(intent);
            });
        }

        @android.webkit.JavascriptInterface
        public void setTheme(boolean dark) {
            runOnUiThread(() -> applySystemBars(dark));
        }

        @android.webkit.JavascriptInterface
        public void setPlayback(
                boolean playing,
                String title,
                String artist,
                String artwork,
                double positionMs,
                double durationMs,
                boolean liked,
                String trackId,
                boolean buffering) {
            runOnUiThread(() -> {
                if (playing) requestNotificationPermissionIfNeeded();
                PlaybackService.update(
                        MainActivity.this,
                        playing,
                        title,
                        artist,
                        artwork,
                        Math.round(Math.max(0d, positionMs)),
                        Math.round(Math.max(0d, durationMs)),
                        liked,
                        trackId,
                        buffering);
            });
        }

        @android.webkit.JavascriptInterface
        public void stopPlayback() {
            runOnUiThread(() -> {
                PlaybackService.stop(MainActivity.this);
            });
        }

        @android.webkit.JavascriptInterface
        public void startVoiceSearch() {
            MainActivity.this.startVoiceSearch();
        }

        @android.webkit.JavascriptInterface
        public void cancelVoiceSearch() {
            MainActivity.this.cancelVoiceSearch();
        }

        @android.webkit.JavascriptInterface
        public void openAppSettings() {
            runOnUiThread(() -> {
                Intent intent = new Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS,
                        Uri.parse("package:" + getPackageName()));
                startActivity(intent);
            });
        }
    }
}
