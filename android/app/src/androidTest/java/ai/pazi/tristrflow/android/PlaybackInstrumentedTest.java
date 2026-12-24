package ai.pazi.tristrflow.android;

import static org.junit.Assert.*;

import android.app.Instrumentation;
import android.media.AudioFocusRequest;
import android.media.AudioManager;

import androidx.test.core.app.ActivityScenario;
import androidx.test.ext.junit.runners.AndroidJUnit4;
import androidx.test.platform.app.InstrumentationRegistry;

import org.json.JSONArray;
import org.json.JSONObject;
import org.junit.Test;
import org.junit.runner.RunWith;

import java.io.BufferedReader;
import java.io.InputStreamReader;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.List;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicReference;

@RunWith(AndroidJUnit4.class)
public class PlaybackInstrumentedTest {
    private final Instrumentation app = InstrumentationRegistry.getInstrumentation();

    static final class Observer implements Playback.Listener {
        final CountDownLatch audible = new CountDownLatch(1);
        final CountDownLatch paused = new CountDownLatch(1);
        final CountDownLatch seeked = new CountDownLatch(1);
        final CountDownLatch completed = new CountDownLatch(1);
        volatile String error;
        volatile int duration;
        volatile boolean playing;

        @Override public void onState(boolean playing, boolean ready) {
            this.playing = playing;
            if (ready && !playing) paused.countDown();
        }

        @Override public void onProgress(int positionMs, int durationMs, int start, int end) {
            duration = durationMs;
            if (positionMs >= 75 && start >= 0 && end > start) audible.countDown();
            if (positionMs == 1200) seeked.countDown();
        }

        @Override public void onComplete() { completed.countDown(); }

        @Override public void onError(String message) {
            error = message;
            audible.countDown();
            completed.countDown();
        }
    }

    private void exercise(String name, boolean interrupt) throws Exception {
        StringBuilder text = new StringBuilder();
        List<JSONObject> frames = new ArrayList<>();
        try (BufferedReader in = new BufferedReader(new InputStreamReader(
                app.getContext().getAssets().open(name + ".ndjson"), StandardCharsets.UTF_8))) {
            for (String line; (line = in.readLine()) != null;) {
                if (line.trim().isEmpty()) continue;
                JSONObject frame = new JSONObject(line);
                frame.put("audio", frame.remove("audio_base64"));
                JSONObject alignment = frame.optJSONObject("alignment");
                if (alignment != null) {
                    JSONArray chars = alignment.getJSONArray("characters");
                    for (int i = 0; i < chars.length(); i++) text.append(chars.getString(i));
                }
                frames.add(frame);
            }
        }

        try (ActivityScenario<MainActivity> scenario = ActivityScenario.launch(MainActivity.class)) {
            Observer observer = new Observer();
            AtomicReference<Playback> instance = new AtomicReference<>();
            scenario.onActivity(activity -> {
                Playback player = new Playback(activity, observer);
                instance.set(player);
                player.start(text.toString(), 1);
            });
            Playback player = instance.get();
            AudioManager audio = app.getTargetContext().getSystemService(AudioManager.class);
            AudioFocusRequest interruption = new AudioFocusRequest.Builder(
                    AudioManager.AUDIOFOCUS_GAIN_TRANSIENT).setOnAudioFocusChangeListener(change -> {}).build();
            try {
                player.addLine(new JSONObject().put("type", "segment").put("index", 0));
                player.addLine(frames.get(0));
                player.addLine(frames.get(1));
                assertTrue("Should hear a timed word before the HTTP request ends",
                        observer.audible.await(8, TimeUnit.SECONDS));
                assertNull(observer.error);
                assertTrue(observer.duration < 1200);
                if (interrupt) {
                    assertEquals(AudioManager.AUDIOFOCUS_REQUEST_GRANTED, audio.requestAudioFocus(interruption));
                } else {
                    app.runOnMainSync(player::pause);
                }
                assertTrue("Playback paused", observer.paused.await(3, TimeUnit.SECONDS));
                assertFalse(observer.playing);
                audio.abandonAudioFocusRequest(interruption);
                for (int i = 2; i < frames.size(); i++) player.addLine(frames.get(i));
                player.finish();
                app.runOnMainSync(() -> {
                    player.setSpeed(1.5f);
                    player.seekTo(1200);
                });
                assertTrue("Seek while paused", observer.seeked.await(3, TimeUnit.SECONDS));
                assertTrue(observer.duration >= 2700);
                assertFalse(observer.playing);
                app.runOnMainSync(player::resume);
                assertTrue("Playback should finish", observer.completed.await(8, TimeUnit.SECONDS));
                assertNull(observer.error);
            } finally {
                audio.abandonAudioFocusRequest(interruption);
                app.runOnMainSync(player::release);
            }
        }
    }

    @Test public void speechStreamsBeforeCompletionAndSeeks() throws Exception {
        exercise("mp3_44100_64", false);
    }

    @Test public void focusLossPausesUntilExplicitResume() throws Exception {
        exercise("mp3_22050_32", true);
    }
}
