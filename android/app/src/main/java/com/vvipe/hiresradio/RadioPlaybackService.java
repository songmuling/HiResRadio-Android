package com.vvipe.hiresradio;

import android.app.PendingIntent;
import android.content.Intent;
import android.media.audiofx.Equalizer;
import android.media.audiofx.Virtualizer;
import android.os.Bundle;
import androidx.annotation.NonNull;
import androidx.annotation.Nullable;
import androidx.annotation.OptIn;
import androidx.media3.common.AudioAttributes;
import androidx.media3.common.C;
import androidx.media3.common.ForwardingPlayer;
import androidx.media3.common.MediaItem;
import androidx.media3.common.PlaybackException;
import androidx.media3.common.Player;
import androidx.media3.common.util.UnstableApi;
import androidx.media3.datasource.DefaultHttpDataSource;
import androidx.media3.exoplayer.ExoPlayer;
import androidx.media3.exoplayer.source.DefaultMediaSourceFactory;
import androidx.media3.session.MediaSession;
import androidx.media3.session.MediaSessionService;

public class RadioPlaybackService extends MediaSessionService {

    public interface BridgeListener {
        void onStateChanged(String state, boolean isPlaying);
        void onError(String message);
        void onRemoteAction(String action);
        void onMediaItemTransition(String url);
    }

    public static volatile BridgeListener bridgeListener;
    private static final int[] EQ_BAND_FREQS_HZ = {100, 320, 1000, 3500, 9000};
    private static volatile boolean eqEnabled = false;
    private static volatile double[] eqGains = {0, 0, 0, 0, 0};
    private static volatile int eqWidth = 0;
    private static volatile RadioPlaybackService activeService;

    private ExoPlayer exoPlayer;
    private MediaSession mediaSession;
    private Equalizer equalizer;
    private Virtualizer virtualizer;

    public static void updateEqParams(boolean enabled, double[] gains, int width) {
        eqEnabled = enabled;
        if (gains != null && gains.length == 5) {
            eqGains = gains.clone();
        }
        eqWidth = Math.max(0, Math.min(60, width));
        RadioPlaybackService svc = activeService;
        if (svc != null) {
            svc.applyEqualizer();
        }
    }

    @OptIn(markerClass = UnstableApi.class)
    @Override
    public void onCreate() {
        super.onCreate();
        activeService = this;

        DefaultHttpDataSource.Factory httpFactory = new DefaultHttpDataSource.Factory()
                .setUserAgent("HiResRadio-Android/1.0 (Android; ExoPlayer)")
                .setAllowCrossProtocolRedirects(true)
                .setConnectTimeoutMs(12000)
                .setReadTimeoutMs(20000);

        DefaultMediaSourceFactory mediaSourceFactory = new DefaultMediaSourceFactory(this)
                .setDataSourceFactory(httpFactory);

        AudioAttributes audioAttributes = new AudioAttributes.Builder()
                .setUsage(C.USAGE_MEDIA)
                .setContentType(C.AUDIO_CONTENT_TYPE_MUSIC)
                .build();

        exoPlayer = new ExoPlayer.Builder(this)
                .setMediaSourceFactory(mediaSourceFactory)
                .setAudioAttributes(audioAttributes, true)
                .setHandleAudioBecomingNoisy(true)
                .setWakeMode(C.WAKE_MODE_NETWORK)
                .build();

        exoPlayer.addListener(new Player.Listener() {
            @Override
            public void onAudioSessionIdChanged(int audioSessionId) {
                attachEqualizer(audioSessionId);
            }

            @Override
            public void onPlaybackStateChanged(int playbackState) {
                emitState(playbackState, exoPlayer.isPlaying());
            }

            @Override
            public void onIsPlayingChanged(boolean isPlaying) {
                emitState(exoPlayer.getPlaybackState(), isPlaying);
            }

            @Override
            public void onMediaItemTransition(@Nullable MediaItem mediaItem, int reason) {
                if (reason == Player.MEDIA_ITEM_TRANSITION_REASON_AUTO && mediaItem != null) {
                    BridgeListener l = bridgeListener;
                    if (l != null) {
                        String uri = mediaItem.localConfiguration != null
                                ? mediaItem.localConfiguration.uri.toString()
                                : "";
                        l.onMediaItemTransition(uri);
                    }
                }
            }

            @Override
            public void onPlayerError(@NonNull PlaybackException error) {
                BridgeListener l = bridgeListener;
                if (l != null) {
                    l.onError(error.getMessage() != null ? error.getMessage() : "Playback error");
                }
            }
        });

        ForwardingPlayer sessionPlayer = new ForwardingPlayer(exoPlayer) {
            @Override
            public Commands getAvailableCommands() {
                return super.getAvailableCommands().buildUpon()
                        .add(COMMAND_SEEK_TO_NEXT)
                        .add(COMMAND_SEEK_TO_NEXT_MEDIA_ITEM)
                        .add(COMMAND_SEEK_TO_PREVIOUS)
                        .add(COMMAND_SEEK_TO_PREVIOUS_MEDIA_ITEM)
                        .build();
            }

            @Override
            public boolean isCommandAvailable(int command) {
                if (command == COMMAND_SEEK_TO_NEXT
                        || command == COMMAND_SEEK_TO_NEXT_MEDIA_ITEM
                        || command == COMMAND_SEEK_TO_PREVIOUS
                        || command == COMMAND_SEEK_TO_PREVIOUS_MEDIA_ITEM) {
                    return true;
                }
                return super.isCommandAvailable(command);
            }

            @Override
            public void seekToNext() {
                BridgeListener l = bridgeListener;
                if (l != null) l.onRemoteAction("next");
            }

            @Override
            public void seekToNextMediaItem() {
                BridgeListener l = bridgeListener;
                if (l != null) l.onRemoteAction("next");
            }

            @Override
            public void seekToPrevious() {
                BridgeListener l = bridgeListener;
                if (l != null) l.onRemoteAction("prev");
            }

            @Override
            public void seekToPreviousMediaItem() {
                BridgeListener l = bridgeListener;
                if (l != null) l.onRemoteAction("prev");
            }
        };

        Intent openIntent = new Intent(this, MainActivity.class);
        openIntent.setFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP | Intent.FLAG_ACTIVITY_CLEAR_TOP);
        PendingIntent sessionActivity = PendingIntent.getActivity(
                this, 0, openIntent, PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);

        mediaSession = new MediaSession.Builder(this, sessionPlayer)
                .setSessionActivity(sessionActivity)
                .build();
    }

    private void emitState(int playbackState, boolean isPlaying) {
        BridgeListener l = bridgeListener;
        if (l == null) return;
        String stateStr;
        if (playbackState == Player.STATE_BUFFERING) {
            stateStr = "waiting";
        } else if (playbackState == Player.STATE_ENDED) {
            stateStr = "ended";
        } else if (playbackState == Player.STATE_IDLE) {
            stateStr = "idle";
        } else {
            stateStr = isPlaying ? "playing" : "paused";
        }
        l.onStateChanged(stateStr, isPlaying);
    }

    private void attachEqualizer(int sessionId) {
        if (sessionId == C.AUDIO_SESSION_ID_UNSET || sessionId == 0) return;
        try {
            if (equalizer != null) {
                equalizer.release();
                equalizer = null;
            }
            equalizer = new Equalizer(0, sessionId);
        } catch (Exception ignored) {
            equalizer = null;
        }
        try {
            if (virtualizer != null) {
                virtualizer.release();
                virtualizer = null;
            }
            virtualizer = new Virtualizer(0, sessionId);
        } catch (Exception ignored) {
            virtualizer = null;
        }
        applyEqualizer();
    }

    private void applyEqualizer() {
        if (equalizer != null) {
            try {
                equalizer.setEnabled(eqEnabled);
                if (eqEnabled) {
                    short[] range = equalizer.getBandLevelRange();
                    short minMb = range[0];
                    short maxMb = range[1];
                    for (int i = 0; i < EQ_BAND_FREQS_HZ.length; i++) {
                        short band = equalizer.getBand(EQ_BAND_FREQS_HZ[i] * 1000);
                        if (band >= 0) {
                            int targetMb = (int) Math.round(eqGains[i] * 100.0);
                            short clamped = (short) Math.max(minMb, Math.min(maxMb, targetMb));
                            equalizer.setBandLevel(band, clamped);
                        }
                    }
                }
            } catch (Exception ignored) {}
        }
        if (virtualizer != null) {
            try {
                boolean virtOn = eqEnabled && eqWidth > 0;
                virtualizer.setEnabled(virtOn);
                if (virtOn && virtualizer.getStrengthSupported()) {
                    short strength = (short) Math.max(0, Math.min(1000, Math.round((eqWidth / 60.0) * 1000.0)));
                    virtualizer.setStrength(strength);
                }
            } catch (Exception ignored) {}
        }
    }

    @Nullable
    @Override
    public MediaSession onGetSession(@NonNull MediaSession.ControllerInfo controllerInfo) {
        return mediaSession;
    }

    @Override
    public void onTaskRemoved(@Nullable Intent rootIntent) {
        if (exoPlayer == null || !exoPlayer.getPlayWhenReady()
                || exoPlayer.getPlaybackState() == Player.STATE_IDLE) {
            stopSelf();
        }
    }

    @Override
    public void onDestroy() {
        activeService = null;
        if (equalizer != null) {
            try { equalizer.release(); } catch (Exception ignored) {}
            equalizer = null;
        }
        if (virtualizer != null) {
            try { virtualizer.release(); } catch (Exception ignored) {}
            virtualizer = null;
        }
        if (mediaSession != null) {
            mediaSession.release();
            mediaSession = null;
        }
        if (exoPlayer != null) {
            exoPlayer.release();
            exoPlayer = null;
        }
        super.onDestroy();
    }
}
