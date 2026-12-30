package cn.lazynote.clinicalquiz;

import android.app.Activity;
import android.content.Intent;
import android.net.Uri;
import android.os.Bundle;
import android.os.Build;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.webkit.WebResourceRequest;
import android.webkit.WebChromeClient;
import android.webkit.JavascriptInterface;
import android.view.WindowInsets;
import android.view.WindowManager;
import android.graphics.Insets;
import android.widget.Toast;
import java.io.OutputStream;
import java.io.InputStream;
import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.nio.charset.StandardCharsets;
import org.json.JSONObject;

public class MainActivity extends Activity {
    private WebView webView;
    private static final int SAVE_NOTE_FILE = 41;
    private static final int PICK_BACKUP_FILE = 42;
    private boolean pickingBackup = false;
    private String pendingExport;

    @Override protected void onCreate(Bundle state) {
        super.onCreate(state);
        if (Build.VERSION.SDK_INT >= 30) getWindow().setDecorFitsSystemWindows(true);
        webView = new WebView(this);
        WebSettings settings = webView.getSettings();
        settings.setJavaScriptEnabled(true);
        settings.setDomStorageEnabled(true);
        settings.setDatabaseEnabled(true);
        settings.setAllowFileAccess(true);
        settings.setAllowContentAccess(true);
        settings.setAllowUniversalAccessFromFileURLs(true);
        settings.setMediaPlaybackRequiresUserGesture(false);
        webView.setWebChromeClient(new WebChromeClient());
        webView.setWebViewClient(new WebViewClient() {
            @Override public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest request) {
                Uri uri = request.getUrl();
                if (uri.toString().startsWith("file:///android_asset/")) return false;
                if ("https".equals(uri.getScheme()) || "http".equals(uri.getScheme())) {
                    try { startActivity(new Intent(Intent.ACTION_VIEW, uri)); }
                    catch (Exception ignored) { }
                }
                return true;
            }
        });
        webView.addJavascriptInterface(new NoteExportBridge(), "ClinicalQuizExport");
        getWindow().setSoftInputMode(WindowManager.LayoutParams.SOFT_INPUT_ADJUST_RESIZE);
        webView.setOnApplyWindowInsetsListener((view, insets) -> {
            if (Build.VERSION.SDK_INT >= 30) {
                Insets bars = insets.getInsets(WindowInsets.Type.systemBars());
                view.setPadding(bars.left, bars.top, bars.right, bars.bottom);
                view.setBackgroundColor(0xfff3f8f7);
            } else {
                view.setPadding(insets.getSystemWindowInsetLeft(), insets.getSystemWindowInsetTop(),
                        insets.getSystemWindowInsetRight(), insets.getSystemWindowInsetBottom());
            }
            return insets;
        });
        setContentView(webView);
        webView.requestApplyInsets();
        webView.loadUrl("file:///android_asset/index.html");
    }

    public class NoteExportBridge {
        @JavascriptInterface public void saveTextFile(String filename, String content, String mimeType) {
            runOnUiThread(() -> {
                if (!String.valueOf(webView.getUrl()).startsWith("file:///android_asset/")) return;
                if (pendingExport != null) {
                    notifyExport("已有文件正在等待保存，请先完成或取消。");
                    return;
                }
                if (content == null || content.length() > 25000000) {
                    notifyExport("导出内容过大，请先缩小范围或分批保存。");
                    return;
                }
                pendingExport = content;
                Intent intent = new Intent(Intent.ACTION_CREATE_DOCUMENT);
                intent.addCategory(Intent.CATEGORY_OPENABLE);
                intent.setType("application/json".equals(mimeType) ? "application/json" : "text/markdown");
                intent.putExtra(Intent.EXTRA_TITLE, filename == null ? "医学学习笔记.md" : filename.replaceAll("[\\\\/:*?\"<>|]", "_"));
                try { startActivityForResult(intent, SAVE_NOTE_FILE); }
                catch (Exception error) {
                    pendingExport = null;
                    notifyExport("无法打开文件保存窗口，请检查系统文件管理器。");
                }
            });
        }

        @JavascriptInterface public void pickTextFile() {
            runOnUiThread(() -> {
                if (!String.valueOf(webView.getUrl()).startsWith("file:///android_asset/")) return;
                if (pickingBackup) return;
                pickingBackup = true;
                Intent intent = new Intent(Intent.ACTION_OPEN_DOCUMENT);
                intent.addCategory(Intent.CATEGORY_OPENABLE);
                intent.setType("*/*");
                try { startActivityForResult(intent, PICK_BACKUP_FILE); }
                catch (Exception error) {
                    pickingBackup = false;
                    notifyBackupError("无法打开文件选择窗口，请检查系统文件管理器。");
                }
            });
        }
    }

    private void notifyExport(String message) {
        Toast.makeText(this, message, Toast.LENGTH_SHORT).show();
        webView.evaluateJavascript("window.dispatchEvent(new CustomEvent('clinical-export-result',{detail:"
                + JSONObject.quote(message) + "}));", null);
    }

    private void notifyBackupError(String message) {
        Toast.makeText(this, message, Toast.LENGTH_SHORT).show();
        webView.evaluateJavascript("window.dispatchEvent(new CustomEvent('clinical-backup-error',{detail:"
                + JSONObject.quote(message) + "}));", null);
    }

    @Override protected void onActivityResult(int requestCode, int resultCode, Intent data) {
        super.onActivityResult(requestCode, resultCode, data);
        if (requestCode == PICK_BACKUP_FILE) {
            pickingBackup = false;
            if (resultCode != RESULT_OK || data == null || data.getData() == null) {
                notifyBackupError("已取消选择，当前学习记录没有变化。");
                return;
            }
            Uri source = data.getData();
            new Thread(() -> {
                String text = null;
                String error = null;
                try (InputStream stream = getContentResolver().openInputStream(source);
                     ByteArrayOutputStream output = new ByteArrayOutputStream()) {
                    if (stream == null) throw new IOException("empty");
                    byte[] buffer = new byte[16384];
                    int total = 0, read;
                    while ((read = stream.read(buffer)) != -1) {
                        total += read;
                        if (total > 25000000) throw new IOException("too-large");
                        output.write(buffer, 0, read);
                    }
                    text = output.toString(StandardCharsets.UTF_8.name());
                } catch (Exception exception) {
                    error = "too-large".equals(exception.getMessage())
                            ? "备份文件超过 25 MB，无法恢复。"
                            : "无法读取备份文件，请确认文件完整并有读取权限。";
                }
                final String loaded = text, problem = error;
                runOnUiThread(() -> {
                    if (loaded == null) notifyBackupError(problem == null ? "无法读取备份文件。" : problem);
                    else webView.evaluateJavascript("window.dispatchEvent(new CustomEvent('clinical-backup-loaded',{detail:{content:"
                            + JSONObject.quote(loaded) + "}}));", null);
                });
            }, "backup-read").start();
            return;
        }
        if (requestCode != SAVE_NOTE_FILE) return;
        String content = pendingExport;
        pendingExport = null;
        if (resultCode != RESULT_OK || data == null || data.getData() == null) {
            notifyExport("已取消保存，当前数据仍保留在本机。");
            return;
        }
        if (content == null) { notifyExport("保存内容已失效，请重新导出。"); return; }
        Uri target = data.getData();
        new Thread(() -> {
            boolean success = false;
            try (OutputStream stream = getContentResolver().openOutputStream(target, "wt")) {
                if (stream != null) {
                    stream.write(content.getBytes(StandardCharsets.UTF_8));
                    success = true;
                }
            } catch (Exception ignored) { }
            final boolean saved = success;
            runOnUiThread(() -> notifyExport(saved ? "文件已保存到所选位置。" : "保存失败，请重新选择位置。"));
        }, "note-export").start();
    }

    @Override public void onBackPressed() {
        webView.evaluateJavascript("(function(){var image=document.getElementById('questionImageDialog');"
                + "if(image&&image.open){image.close();return true;}var dialog=document.getElementById('questionAiDialog');"
                + "if(dialog&&dialog.open){document.getElementById('closeQuestionAi').click();return true;}"
                + "return false;})()", handled -> {
            if (!"true".equals(handled)) {
                if (webView.canGoBack()) webView.goBack(); else super.onBackPressed();
            }
        });
    }
}

