package com.vvipe.hiresradio;

import android.Manifest;
import android.content.ComponentName;
import android.content.pm.PackageManager;
import android.net.Uri;
import android.os.Build;
import android.os.Handler;
import android.os.Looper;
import androidx.core.app.ActivityCompat;
import androidx.core.content.ContextCompat;
import androidx.media3.common.MediaItem;
import androidx.media3.common.MediaMetadata;
import androidx.media3.session.MediaController;
import androidx.media3.session.SessionToken;

import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import com.google.common.util.concurrent.ListenableFuture;

@CapacitorPlugin(name = "NativeAudio")
public class NativeAudioPlugin extends Plugin {

    private final Handler mainHandler = new Handler(Looper.getMainLooper());
    private MediaController mediaController;
    private ListenableFuture<MediaController> controllerFuture;
    private boolean notificationAsked = false;

    private final Runnable ticker = new Runnable() {
        @Override
        public void run() {
            if (mediaController != null && mediaController.isPlaying()) {
                long posMs = Math.max(0, mediaController.getCurrentPosition());
                long durMs = mediaController.getDuration();
                JSObject ev = new JSObject();
                ev.put("currentTime", posMs / 1000.0);
                ev.put("duration", durMs > 0 ? durMs / 1000.0 : 0);
                notifyListeners("timeUpdate", ev);
                mainHandler.postDelayed(this, 500);
            }
        }
    };

    @Override
    public void load() {
        RadioPlaybackService.bridgeListener = new RadioPlaybackService.BridgeListener() {
            @Override
            public void onStateChanged(String state, boolean isPlaying) {
                mainHandler.post(() -> {
                    JSObject ev = new JSObject();
                    ev.put("state", state);
                    ev.put("isPlaying", isPlaying);
                    notifyListeners("stateChange", ev);
                    mainHandler.removeCallbacks(ticker);
                    if (isPlaying) {
                        mainHandler.post(ticker);
                    }
                });
            }

            @Override
            public void onError(String message) {
                mainHandler.post(() -> {
                    JSObject ev = new JSObject();
                    ev.put("message", message);
                    notifyListeners("playbackError", ev);
                });
            }

            @Override
            public void onRemoteAction(String action) {
                mainHandler.post(() -> {
                    JSObject ev = new JSObject();
                    ev.put("action", action);
                    notifyListeners("remoteAction", ev);
                });
            }

            @Override
            public void onMediaItemTransition(String url) {
                mainHandler.post(() -> {
                    JSObject ev = new JSObject();
                    ev.put("url", url != null ? url : "");
                    notifyListeners("trackTransition", ev);
                });
            }
        };
    }

    private void requestNotificationPermissionOnce() {
        if (notificationAsked || Build.VERSION.SDK_INT < 33) return;
        notificationAsked = true;
        if (ContextCompat.checkSelfPermission(getContext(), Manifest.permission.POST_NOTIFICATIONS)
                != PackageManager.PERMISSION_GRANTED && getActivity() != null) {
            ActivityCompat.requestPermissions(
                    getActivity(),
                    new String[]{Manifest.permission.POST_NOTIFICATIONS},
                    1001
            );
        }
    }

    private void withController(Runnable action) {
        mainHandler.post(() -> {
            if (mediaController != null) {
                action.run();
                return;
            }
            if (controllerFuture == null) {
                SessionToken token = new SessionToken(
                        getContext(),
                        new ComponentName(getContext(), RadioPlaybackService.class)
                );
                controllerFuture = new MediaController.Builder(getContext(), token).buildAsync();
            }
            controllerFuture.addListener(() -> {
                try {
                    mediaController = controllerFuture.get();
                    action.run();
                } catch (Exception e) {
                    controllerFuture = null;
                }
            }, ContextCompat.getMainExecutor(getContext()));
        });
    }

    private MediaMetadata buildMetadata(String title, String artist, String artworkUrl) {
        MediaMetadata.Builder mb = new MediaMetadata.Builder()
                .setTitle(title != null && !title.isEmpty() ? title : "Hi-Res Radio")
                .setArtist(artist != null ? artist : "");
        if (artworkUrl != null && artworkUrl.startsWith("http")) {
            mb.setArtworkUri(Uri.parse(artworkUrl));
        }
        return mb.build();
    }

    @PluginMethod
    public void playUrl(PluginCall call) {
        String url = call.getString("url");
        if (url == null || url.trim().isEmpty()) {
            call.reject("Missing url");
            return;
        }
        String title = call.getString("title", "Hi-Res Radio");
        String artist = call.getString("artist", "");
        String artworkUrl = call.getString("artworkUrl", "");
        boolean autoPlay = call.getBoolean("autoPlay", true);
        double startPosSec = call.getDouble("startPosition", 0.0);
        long startPosMs = Math.max(0L, Math.round(startPosSec * 1000.0));

        requestNotificationPermissionOnce();
        withController(() -> {
            MediaItem item = new MediaItem.Builder()
                    .setUri(url)
                    .setMediaMetadata(buildMetadata(title, artist, artworkUrl))
                    .build();
            if (startPosMs > 0) {
                mediaController.setMediaItem(item, startPosMs);
            } else {
                mediaController.setMediaItem(item);
            }
            mediaController.prepare();
            mediaController.setPlayWhenReady(autoPlay);
            call.resolve();
        });
    }

    @PluginMethod
    public void queueNextUrl(PluginCall call) {
        String url = call.getString("url");
        if (url == null || url.trim().isEmpty()) {
            call.reject("Missing url");
            return;
        }
        String title = call.getString("title", "Hi-Res Radio");
        String artist = call.getString("artist", "");
        String artworkUrl = call.getString("artworkUrl", "");

        withController(() -> {
            MediaItem nextItem = new MediaItem.Builder()
                    .setUri(url)
                    .setMediaMetadata(buildMetadata(title, artist, artworkUrl))
                    .build();
            int count = mediaController.getMediaItemCount();
            int curIdx = mediaController.getCurrentMediaItemIndex();
            if (count > curIdx + 1) {
                mediaController.replaceMediaItem(curIdx + 1, nextItem);
            } else {
                mediaController.addMediaItem(nextItem);
            }
            call.resolve();
        });
    }

    @PluginMethod
    public void pause(PluginCall call) {
        withController(() -> {
            mediaController.pause();
            call.resolve();
        });
    }

    @PluginMethod
    public void resume(PluginCall call) {
        requestNotificationPermissionOnce();
        withController(() -> {
            mediaController.play();
            call.resolve();
        });
    }

    @PluginMethod
    public void stop(PluginCall call) {
        withController(() -> {
            mediaController.stop();
            mediaController.clearMediaItems();
            call.resolve();
        });
    }

    @PluginMethod
    public void seekTo(PluginCall call) {
        double sec = call.getDouble("position", 0.0);
        long ms = Math.max(0L, Math.round(sec * 1000.0));
        withController(() -> {
            mediaController.seekTo(ms);
            call.resolve();
        });
    }

    @PluginMethod
    public void setVolume(PluginCall call) {
        float vol = call.getFloat("volume", 1.0f);
        float clamped = Math.max(0f, Math.min(1f, vol));
        withController(() -> {
            mediaController.setVolume(clamped);
            call.resolve();
        });
    }

    @PluginMethod
    public void setMetadata(PluginCall call) {
        String title = call.getString("title", "Hi-Res Radio");
        String artist = call.getString("artist", "");
        String artworkUrl = call.getString("artworkUrl", "");
        withController(() -> {
            MediaItem current = mediaController.getCurrentMediaItem();
            if (current != null) {
                MediaItem updated = current.buildUpon()
                        .setMediaMetadata(buildMetadata(title, artist, artworkUrl))
                        .build();
                mediaController.replaceMediaItem(mediaController.getCurrentMediaItemIndex(), updated);
            }
            call.resolve();
        });
    }

    @PluginMethod
    public void setEq(PluginCall call) {
        boolean enabled = call.getBoolean("enabled", false);
        JSArray arr = call.getArray("gains");
        double[] gains = new double[]{0, 0, 0, 0, 0};
        if (arr != null) {
            for (int i = 0; i < Math.min(5, arr.length()); i++) {
                try {
                    gains[i] = arr.getDouble(i);
                } catch (Exception ignored) {}
            }
        }
        int width = call.getInt("width", 0);
        RadioPlaybackService.updateEqParams(enabled, gains, width);
        call.resolve();
    }

    @PluginMethod
    public void getState(PluginCall call) {
        withController(() -> {
            JSObject ret = new JSObject();
            ret.put("isPlaying", mediaController.isPlaying());
            long posMs = Math.max(0, mediaController.getCurrentPosition());
            long durMs = mediaController.getDuration();
            ret.put("currentTime", posMs / 1000.0);
            ret.put("duration", durMs > 0 ? durMs / 1000.0 : 0);
            call.resolve(ret);
        });
    }

    @Override
    protected void handleOnDestroy() {
        mainHandler.removeCallbacks(ticker);
        RadioPlaybackService.bridgeListener = null;
        if (controllerFuture != null) {
            MediaController.releaseFuture(controllerFuture);
            controllerFuture = null;
        }
        mediaController = null;
        super.handleOnDestroy();
    }
}
