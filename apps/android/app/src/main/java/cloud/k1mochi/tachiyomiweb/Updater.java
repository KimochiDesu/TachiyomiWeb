package cloud.k1mochi.tachiyomiweb;

import android.app.Activity;
import android.app.AlertDialog;
import android.app.DownloadManager;
import android.content.ActivityNotFoundException;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.database.Cursor;
import android.net.Uri;
import android.os.Environment;
import android.os.Handler;
import android.os.Looper;
import android.provider.Settings;
import android.widget.Toast;

import org.json.JSONArray;
import org.json.JSONObject;

import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.InputStream;
import java.net.HttpURLConnection;
import java.net.URL;

/**
 * Checks GitHub for a newer release of the app and offers to install it.
 * Checks at most every 12 hours on start, or right away from the "Check for updates" shortcut.
 */
class Updater {
    static final String LATEST = "https://api.github.com/repos/KimochiDesu/TachiyomiWeb/releases/latest";
    static final long INTERVAL = 12 * 60 * 60 * 1000L;
    static final String APK_NAME = "TachiyomiWeb-update.apk";

    final Activity activity;
    final SharedPreferences prefs;
    final Handler main = new Handler(Looper.getMainLooper());
    /** downloaded update waiting for "install unknown apps" to be allowed */
    Uri pendingInstall;

    Updater(Activity activity, SharedPreferences prefs) {
        this.activity = activity;
        this.prefs = prefs;
    }

    /** @param manual from the shortcut: always checks, and says so when there's nothing new */
    void check(boolean manual) {
        long now = System.currentTimeMillis();
        if (!manual && now - prefs.getLong("updateCheckedAt", 0) < INTERVAL) return;
        prefs.edit().putLong("updateCheckedAt", now).apply();
        if (manual) toast("Checking for updates…");
        new Thread(() -> {
            try {
                JSONObject release = new JSONObject(get(LATEST));
                String tag = release.getString("tag_name");
                String apk = null;
                JSONArray assets = release.optJSONArray("assets");
                for (int i = 0; assets != null && i < assets.length(); i++) {
                    JSONObject a = assets.getJSONObject(i);
                    if (a.getString("name").endsWith(".apk")) apk = a.getString("browser_download_url");
                }
                boolean newer = compare(tag, BuildConfig.VERSION_NAME) > 0;
                String notes = release.optString("body", "");
                String url = apk;
                main.post(() -> {
                    if (activity.isFinishing()) return;
                    if (!newer || url == null) {
                        if (manual) toast("You have the latest version (" + BuildConfig.VERSION_NAME + ")");
                    } else if (manual || !tag.equals(prefs.getString("skippedVersion", null))) {
                        offer(tag, notes, url);
                    }
                });
            } catch (Exception e) {
                if (manual) main.post(() -> toast("Couldn't check for updates: " + e.getMessage()));
            }
        }).start();
    }

    void offer(String tag, String notes, String apkUrl) {
        String summary = notes.replaceAll("(?m)^#+\\s*", "").replaceAll("\\*\\*", "").trim();
        if (summary.length() > 700) summary = summary.substring(0, 700).trim() + "…";
        new AlertDialog.Builder(activity, android.R.style.Theme_Material_Dialog_Alert)
                .setTitle("Update available")
                .setMessage("Tachiyomi Web " + tag + " is available. You have " + BuildConfig.VERSION_NAME + ".\n\nDo you want to update?"
                        + (summary.isEmpty() ? "" : "\n\n" + summary))
                .setPositiveButton("Update", (d, w) -> download(apkUrl))
                .setNegativeButton("Later", null)
                .setNeutralButton("Skip this version", (d, w) -> prefs.edit().putString("skippedVersion", tag).apply())
                .show();
    }

    void download(String url) {
        File dir = activity.getExternalFilesDir(Environment.DIRECTORY_DOWNLOADS);
        if (dir != null) new File(dir, APK_NAME).delete();
        DownloadManager dm = (DownloadManager) activity.getSystemService(Context.DOWNLOAD_SERVICE);
        DownloadManager.Request r = new DownloadManager.Request(Uri.parse(url))
                .setTitle("Tachiyomi Web update")
                .setMimeType("application/vnd.android.package-archive")
                .setDestinationInExternalFilesDir(activity, Environment.DIRECTORY_DOWNLOADS, APK_NAME)
                .setNotificationVisibility(DownloadManager.Request.VISIBILITY_VISIBLE);
        long id = dm.enqueue(r);
        toast("Downloading the update…");
        watch(dm, id);
    }

    /** Waits for the download, then opens Android's installer. */
    void watch(DownloadManager dm, long id) {
        main.postDelayed(() -> {
            int status;
            try (Cursor c = dm.query(new DownloadManager.Query().setFilterById(id))) {
                if (c == null || !c.moveToFirst()) return;
                status = c.getInt(c.getColumnIndexOrThrow(DownloadManager.COLUMN_STATUS));
            }
            if (status == DownloadManager.STATUS_SUCCESSFUL) install(dm.getUriForDownloadedFile(id));
            else if (status == DownloadManager.STATUS_FAILED) toast("The update didn't download. Try again later.");
            else watch(dm, id);
        }, 700);
    }

    void install(Uri apk) {
        if (apk == null) return;
        if (!activity.getPackageManager().canRequestPackageInstalls()) {
            // Android asks once whether this app may install apps
            pendingInstall = apk;
            toast("Allow Tachiyomi Web to install the update, then go back");
            try {
                activity.startActivity(new Intent(Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES, Uri.parse("package:" + activity.getPackageName())));
            } catch (ActivityNotFoundException e) {
                toast("Couldn't open the setting to allow installing updates");
            }
            return;
        }
        pendingInstall = null;
        Intent i = new Intent(Intent.ACTION_VIEW)
                .setDataAndType(apk, "application/vnd.android.package-archive")
                .addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION | Intent.FLAG_ACTIVITY_NEW_TASK);
        try {
            activity.startActivity(i);
        } catch (ActivityNotFoundException e) {
            toast("Couldn't open the installer");
        }
    }

    /** Back from the "install unknown apps" setting. */
    void onResume() {
        if (pendingInstall != null && activity.getPackageManager().canRequestPackageInstalls()) install(pendingInstall);
    }

    void toast(String text) {
        Toast.makeText(activity, text, Toast.LENGTH_LONG).show();
    }

    static String get(String url) throws Exception {
        HttpURLConnection c = (HttpURLConnection) new URL(url).openConnection();
        c.setConnectTimeout(10000);
        c.setReadTimeout(15000);
        c.setRequestProperty("Accept", "application/vnd.github+json");
        c.setRequestProperty("User-Agent", "TachiyomiWebApp/" + BuildConfig.VERSION_NAME);
        try {
            if (c.getResponseCode() != 200) throw new Exception("GitHub said " + c.getResponseCode());
            try (InputStream in = c.getInputStream()) {
                ByteArrayOutputStream out = new ByteArrayOutputStream();
                byte[] buf = new byte[8192];
                for (int n; (n = in.read(buf)) > 0; ) out.write(buf, 0, n);
                return out.toString("UTF-8");
            }
        } finally {
            c.disconnect();
        }
    }

    /** Compares "v1.2.3" with "1.2" by number: 1 when a is newer. */
    static int compare(String a, String b) {
        String[] x = a.replaceAll("[^0-9.]", "").split("\\.");
        String[] y = b.replaceAll("[^0-9.]", "").split("\\.");
        for (int i = 0; i < Math.max(x.length, y.length); i++) {
            int p = i < x.length && !x[i].isEmpty() ? Integer.parseInt(x[i]) : 0;
            int q = i < y.length && !y[i].isEmpty() ? Integer.parseInt(y[i]) : 0;
            if (p != q) return p > q ? 1 : -1;
        }
        return 0;
    }
}
