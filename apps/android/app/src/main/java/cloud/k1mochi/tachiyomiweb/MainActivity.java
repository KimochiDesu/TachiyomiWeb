package cloud.k1mochi.tachiyomiweb;

import android.app.Activity;
import android.app.AlertDialog;
import android.app.DownloadManager;
import android.content.ActivityNotFoundException;
import android.content.ContentValues;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.graphics.Color;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.os.Environment;
import android.provider.MediaStore;
import android.text.Html;
import android.text.InputType;
import android.util.Base64;
import android.view.View;
import android.view.ViewGroup;
import android.view.WindowInsets;
import android.view.WindowInsetsController;
import android.webkit.CookieManager;
import android.webkit.JavascriptInterface;
import android.webkit.URLUtil;
import android.webkit.ValueCallback;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceError;
import android.webkit.WebResourceRequest;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.EditText;
import android.widget.FrameLayout;
import android.widget.Toast;
import android.window.OnBackInvokedDispatcher;

import java.io.File;
import java.io.FileOutputStream;
import java.io.OutputStream;

/** Tachiyomi Web for Android: your Tachiyomi Web server in its own app. */
public class MainActivity extends Activity {
    /** Shown greyed out in the empty server box; the app has no built-in server. */
    static final String EXAMPLE_SERVER = "https://manga.example.com";
    static final String ACTION_CHANGE_SERVER = "cloud.k1mochi.tachiyomiweb.CHANGE_SERVER";
    static final String ACTION_CHECK_UPDATES = "cloud.k1mochi.tachiyomiweb.CHECK_UPDATES";
    static final int REQ_FILE = 1;
    static final int BG = 0xFF1B1B1F;

    /** Sends blob: downloads made with <a download> (backups) to the app, which saves them to Downloads. */
    static final String DOWNLOAD_HOOK = "(function(){if(window.__twHook)return;window.__twHook=1;" +
            "var c=HTMLAnchorElement.prototype.click;HTMLAnchorElement.prototype.click=function(){" +
            "if(this.download&&this.href&&this.href.indexOf('blob:')===0){var n=this.download;" +
            "fetch(this.href).then(function(r){return r.blob()}).then(function(b){var f=new FileReader();" +
            "f.onload=function(){TachiyomiApp.saveFile(n,b.type||'application/octet-stream',String(f.result).split(',')[1])};f.readAsDataURL(b)});return}" +
            "return c.call(this)}})();";

    FrameLayout root;
    WebView web;
    Uri server;
    SharedPreferences prefs;
    ValueCallback<Uri[]> fileCallback;
    View customView;
    WebChromeClient.CustomViewCallback customViewCallback;
    Updater updater;

    @Override
    protected void onCreate(Bundle state) {
        super.onCreate(state);
        prefs = getSharedPreferences("app", MODE_PRIVATE);
        updater = new Updater(this, prefs);
        getWindow().getDecorView().setBackgroundColor(BG);
        getWindow().setStatusBarColor(Color.TRANSPARENT);
        getWindow().setNavigationBarColor(Color.TRANSPARENT);

        root = new FrameLayout(this);
        root.setBackgroundColor(BG);
        web = new WebView(this);
        web.setBackgroundColor(BG);
        root.addView(web, new FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT));
        setContentView(root);

        // draw edge to edge and keep the page clear of the status bar, navigation bar, cutout and keyboard
        if (Build.VERSION.SDK_INT >= 30) {
            getWindow().setDecorFitsSystemWindows(false);
            root.setOnApplyWindowInsetsListener((v, insets) -> {
                if (customView != null) { v.setPadding(0, 0, 0, 0); return insets; }
                android.graphics.Insets i = insets.getInsets(WindowInsets.Type.systemBars() | WindowInsets.Type.displayCutout() | WindowInsets.Type.ime());
                v.setPadding(i.left, i.top, i.right, i.bottom);
                // The padding already clears the bars. Don't pass them on: newer WebViews would report
                // them to the page as env(safe-area-inset-*) and the page would leave the gap a second time.
                return WindowInsets.CONSUMED;
            });
        }

        setupWebView();
        if (Build.VERSION.SDK_INT >= 33) {
            getOnBackInvokedDispatcher().registerOnBackInvokedCallback(OnBackInvokedDispatcher.PRIORITY_DEFAULT, this::goBack);
        }

        String saved = prefs.getString("server", null);
        if (state != null) web.restoreState(state);
        if (saved == null || ACTION_CHANGE_SERVER.equals(getIntent().getAction())) {
            if (saved != null) server = Uri.parse(saved);
            askServer();
        } else {
            server = Uri.parse(saved);
            if (state == null) web.loadUrl(saved);
        }
        if (state == null) updater.check(ACTION_CHECK_UPDATES.equals(getIntent().getAction()));
    }

    @Override
    protected void onResume() {
        super.onResume();
        updater.onResume();
    }

    void setupWebView() {
        WebSettings s = web.getSettings();
        s.setJavaScriptEnabled(true);
        s.setDomStorageEnabled(true);
        s.setDatabaseEnabled(true);
        s.setMediaPlaybackRequiresUserGesture(false);
        s.setSupportZoom(false);
        s.setAllowFileAccess(false);
        s.setUserAgentString(s.getUserAgentString() + " TachiyomiWebApp/" + BuildConfig.VERSION_NAME);
        CookieManager.getInstance().setAcceptCookie(true);
        web.addJavascriptInterface(new Bridge(), "TachiyomiApp");

        web.setWebViewClient(new WebViewClient() {
            @Override
            public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest request) {
                Uri u = request.getUrl();
                if (isOwn(u)) return false;
                openExternal(u);
                return true;
            }

            @Override
            public void onPageFinished(WebView view, String url) {
                view.evaluateJavascript(DOWNLOAD_HOOK, null);
                CookieManager.getInstance().flush();
            }

            @Override
            public void onReceivedError(WebView view, WebResourceRequest request, WebResourceError error) {
                if (request.isForMainFrame()) showOffline(String.valueOf(error.getDescription()));
            }
        });

        web.setWebChromeClient(new WebChromeClient() {
            @Override
            public boolean onShowFileChooser(WebView view, ValueCallback<Uri[]> callback, FileChooserParams params) {
                if (fileCallback != null) fileCallback.onReceiveValue(null);
                fileCallback = callback;
                boolean images = true;
                for (String t : params.getAcceptTypes()) if (!t.startsWith("image/")) images = false;
                Intent i = new Intent(Intent.ACTION_GET_CONTENT).addCategory(Intent.CATEGORY_OPENABLE).setType(images ? "image/*" : "*/*");
                if (params.getMode() == FileChooserParams.MODE_OPEN_MULTIPLE) i.putExtra(Intent.EXTRA_ALLOW_MULTIPLE, true);
                try {
                    startActivityForResult(Intent.createChooser(i, null), REQ_FILE);
                    return true;
                } catch (ActivityNotFoundException e) {
                    fileCallback = null;
                    return false;
                }
            }

            @Override
            public void onShowCustomView(View view, CustomViewCallback callback) {
                if (customView != null) { callback.onCustomViewHidden(); return; }
                customView = view;
                customViewCallback = callback;
                root.addView(view, new FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT));
                setSystemBarsHidden(true);
            }

            @Override
            public void onHideCustomView() {
                if (customView == null) return;
                root.removeView(customView);
                customView = null;
                customViewCallback.onCustomViewHidden();
                customViewCallback = null;
                setSystemBarsHidden(false);
            }
        });

        web.setDownloadListener((url, userAgent, contentDisposition, mimeType, length) -> {
            if (!url.startsWith("http")) return; // blob: downloads go through DOWNLOAD_HOOK
            String name = URLUtil.guessFileName(url, contentDisposition, mimeType);
            DownloadManager.Request r = new DownloadManager.Request(Uri.parse(url))
                    .addRequestHeader("Cookie", CookieManager.getInstance().getCookie(url))
                    .addRequestHeader("User-Agent", userAgent)
                    .setMimeType(mimeType)
                    .setTitle(name)
                    .setNotificationVisibility(DownloadManager.Request.VISIBILITY_VISIBLE_NOTIFY_COMPLETED);
            if (Build.VERSION.SDK_INT >= 29) r.setDestinationInExternalPublicDir(Environment.DIRECTORY_DOWNLOADS, name);
            else r.setDestinationInExternalFilesDir(this, Environment.DIRECTORY_DOWNLOADS, name);
            ((DownloadManager) getSystemService(Context.DOWNLOAD_SERVICE)).enqueue(r);
            Toast.makeText(this, "Downloading " + name, Toast.LENGTH_SHORT).show();
        });
    }

    boolean isOwn(Uri u) {
        if (server == null || u == null || u.getHost() == null) return false;
        String scheme = u.getScheme();
        if (!"http".equals(scheme) && !"https".equals(scheme)) return false;
        return u.getHost().equalsIgnoreCase(server.getHost()) && port(u) == port(server);
    }

    static int port(Uri u) {
        return u.getPort() != -1 ? u.getPort() : ("https".equals(u.getScheme()) ? 443 : 80);
    }

    void openExternal(Uri u) {
        try {
            startActivity(new Intent(Intent.ACTION_VIEW, u));
        } catch (ActivityNotFoundException ignored) {
        }
    }

    void showOffline(String reason) {
        String host = server != null ? server.getHost() : "";
        String html = "<!doctype html><html><head><meta charset=utf-8><meta name=viewport content='width=device-width,initial-scale=1'>" +
                "<style>body{margin:0;min-height:100vh;display:flex;align-items:center;justify-content:center;background:#1b1b1f;color:#e4e1e6;font:16px sans-serif;text-align:center;padding:24px;box-sizing:border-box}" +
                "button{margin:6px;padding:12px 24px;border:0;border-radius:24px;font:inherit;background:#adc6ff;color:#102f60}button.alt{background:#303034;color:#e4e1e6}p{color:#c7c5d0}</style></head><body><div>" +
                "<h2>Can't reach your Tachiyomi Web server</h2><p>" + Html.escapeHtml(host) + "<br>" + Html.escapeHtml(reason) + "</p>" +
                "<button onclick='TachiyomiApp.retry()'>Try again</button><button class=alt onclick='TachiyomiApp.changeServer()'>Change server</button></div></body></html>";
        web.loadDataWithBaseURL(null, html, "text/html", "utf-8", null);
    }

    void askServer() {
        EditText input = new EditText(this);
        input.setInputType(InputType.TYPE_CLASS_TEXT | InputType.TYPE_TEXT_VARIATION_URI);
        input.setSingleLine(true);
        if (server != null) input.setText(server.toString().replaceAll("/$", ""));
        input.setHint(EXAMPLE_SERVER);
        FrameLayout box = new FrameLayout(this);
        int pad = (int) (20 * getResources().getDisplayMetrics().density);
        box.setPadding(pad, pad / 2, pad, 0);
        box.addView(input);
        boolean first = server == null;
        AlertDialog d = new AlertDialog.Builder(this, android.R.style.Theme_Material_Dialog_Alert)
                .setTitle("Tachiyomi Web server")
                .setMessage("Address of your Tachiyomi Web server")
                .setView(box)
                .setCancelable(!first)
                .setPositiveButton("OK", (dialog, which) -> {
                    String value = input.getText().toString().trim();
                    if (value.isEmpty()) {
                        Toast.makeText(this, "Enter your server's address", Toast.LENGTH_SHORT).show();
                        askServer();
                        return;
                    }
                    if (!value.startsWith("http://") && !value.startsWith("https://")) value = "https://" + value;
                    Uri u = Uri.parse(value);
                    if (u.getHost() == null || u.getHost().isEmpty()) {
                        Toast.makeText(this, "That isn't a web address", Toast.LENGTH_SHORT).show();
                        askServer();
                        return;
                    }
                    server = u;
                    prefs.edit().putString("server", u.toString()).apply();
                    web.clearHistory();
                    web.loadUrl(u.toString());
                })
                .setNegativeButton(first ? "Quit" : "Cancel", (dialog, which) -> {
                    if (first) finish();
                })
                .create();
        d.show();
    }

    void setSystemBarsHidden(boolean hidden) {
        if (Build.VERSION.SDK_INT >= 30) {
            WindowInsetsController c = getWindow().getInsetsController();
            if (c == null) return;
            if (hidden) {
                c.setSystemBarsBehavior(WindowInsetsController.BEHAVIOR_SHOW_TRANSIENT_BARS_BY_SWIPE);
                c.hide(WindowInsets.Type.systemBars());
            } else {
                c.show(WindowInsets.Type.systemBars());
            }
            root.requestApplyInsets();
        } else {
            getWindow().getDecorView().setSystemUiVisibility(hidden
                    ? View.SYSTEM_UI_FLAG_FULLSCREEN | View.SYSTEM_UI_FLAG_HIDE_NAVIGATION | View.SYSTEM_UI_FLAG_IMMERSIVE_STICKY
                    : 0);
        }
    }

    void goBack() {
        if (customView != null) web.getWebChromeClient().onHideCustomView();
        else if (web.canGoBack()) web.goBack();
        else finish();
    }

    @SuppressWarnings("deprecation")
    @Override
    public void onBackPressed() {
        goBack();
    }

    @Override
    protected void onNewIntent(Intent intent) {
        super.onNewIntent(intent);
        if (ACTION_CHANGE_SERVER.equals(intent.getAction())) askServer();
        if (ACTION_CHECK_UPDATES.equals(intent.getAction())) updater.check(true);
    }

    @Override
    protected void onActivityResult(int requestCode, int resultCode, Intent data) {
        super.onActivityResult(requestCode, resultCode, data);
        if (requestCode != REQ_FILE || fileCallback == null) return;
        Uri[] result = null;
        if (resultCode == RESULT_OK && data != null) {
            if (data.getClipData() != null) {
                result = new Uri[data.getClipData().getItemCount()];
                for (int i = 0; i < result.length; i++) result[i] = data.getClipData().getItemAt(i).getUri();
            } else if (data.getData() != null) {
                result = new Uri[]{data.getData()};
            }
        }
        fileCallback.onReceiveValue(result);
        fileCallback = null;
    }

    @Override
    protected void onSaveInstanceState(Bundle out) {
        super.onSaveInstanceState(out);
        web.saveState(out);
    }

    @Override
    protected void onPause() {
        super.onPause();
        CookieManager.getInstance().flush();
    }

    @Override
    protected void onDestroy() {
        web.destroy();
        super.onDestroy();
    }

    /** What the page may ask the app to do. */
    class Bridge {
        @JavascriptInterface
        public void retry() {
            runOnUiThread(() -> web.loadUrl(server.toString()));
        }

        @JavascriptInterface
        public void changeServer() {
            runOnUiThread(MainActivity.this::askServer);
        }

        @JavascriptInterface
        public void saveFile(String name, String mime, String base64) {
            String safe = name.replaceAll("[\\\\/:*?\"<>|]", "_");
            try {
                byte[] bytes = Base64.decode(base64, Base64.DEFAULT);
                String where;
                if (Build.VERSION.SDK_INT >= 29) {
                    ContentValues v = new ContentValues();
                    v.put(MediaStore.Downloads.DISPLAY_NAME, safe);
                    v.put(MediaStore.Downloads.MIME_TYPE, mime);
                    v.put(MediaStore.Downloads.IS_PENDING, 1);
                    Uri uri = getContentResolver().insert(MediaStore.Downloads.EXTERNAL_CONTENT_URI, v);
                    if (uri == null) throw new IllegalStateException("no Downloads folder");
                    try (OutputStream o = getContentResolver().openOutputStream(uri)) {
                        o.write(bytes);
                    }
                    v.clear();
                    v.put(MediaStore.Downloads.IS_PENDING, 0);
                    getContentResolver().update(uri, v, null, null);
                    where = "Downloads";
                } else {
                    File dir = getExternalFilesDir(Environment.DIRECTORY_DOWNLOADS);
                    File f = new File(dir, safe);
                    try (FileOutputStream o = new FileOutputStream(f)) {
                        o.write(bytes);
                    }
                    where = f.getParent();
                }
                String msg = "Saved " + safe + " to " + where;
                runOnUiThread(() -> Toast.makeText(MainActivity.this, msg, Toast.LENGTH_LONG).show());
            } catch (Exception e) {
                runOnUiThread(() -> Toast.makeText(MainActivity.this, "Couldn't save " + safe + ": " + e.getMessage(), Toast.LENGTH_LONG).show());
            }
        }
    }
}
