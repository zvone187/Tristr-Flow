package ai.pazi.tristrflow.android;

import static org.junit.Assert.*;

import org.json.JSONArray;
import org.json.JSONObject;
import org.junit.Rule;
import org.junit.Test;
import org.junit.rules.TemporaryFolder;

import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.IOException;
import java.nio.ByteBuffer;
import java.nio.file.Files;
import java.nio.file.Paths;
import java.util.Arrays;
import java.util.Base64;

public class PlaybackTest {
    @Rule public TemporaryFolder cache = new TemporaryFolder();

    // Reuse the repository’s recorded fixtures without shipping them in the Android app.
    private byte[] recording(String name) throws Exception {
        ByteArrayOutputStream result = new ByteArrayOutputStream();
        for (String line : Files.readAllLines(Paths.get("../../ios/TristrFlowTests/Fixtures/" + name + ".ndjson"))) {
            if (line.trim().isEmpty()) continue;
            JSONObject record = new JSONObject(line);
            if (!record.isNull("audio_base64")) {
                result.write(Base64.getDecoder().decode(record.getString("audio_base64")));
            }
        }
        return result.toByteArray();
    }

    private byte[] packets(Playback.Mp3 mp3) throws IOException {
        ByteBuffer packet = ByteBuffer.allocate(2048);
        ByteArrayOutputStream result = new ByteArrayOutputStream();
        for (int i = 0; i < mp3.count; i++) result.write(packet.array(), 0, mp3.read(i, packet));
        return result.toByteArray();
    }

    @Test public void packetIndexHandlesSplitTagsHeadersAndPayloads() throws Exception {
        for (int rate : new int[]{22050, 44100}) {
            byte[] data = recording(rate == 22050 ? "mp3_22050_32" : "mp3_44100_64");
            try (Playback.Mp3 whole = new Playback.Mp3(); Playback.Mp3 sliced = new Playback.Mp3()) {
                File dir = cache.getRoot();
                whole.open(dir);
                sliced.open(dir);
                assertEquals(0, dir.list().length);
                whole.append(data);
                for (byte b : data) sliced.append(new byte[]{b});
                assertEquals(rate, whole.rate);
                assertEquals(rate == 22050 ? 118 : 110, whole.count);
                assertEquals(whole.count, sliced.count);
                assertTrue(whole.durationMs() > 2700 && whole.durationMs() < 3200);
                assertEquals(whole.durationMs(), sliced.durationMs());
                assertEquals(38, sliced.frameAt(1000));
                assertArrayEquals(packets(whole), packets(sliced));
            }
        }
    }

    @Test public void seekingDoesNotMoveTheAppendCursorOrLeaveAudioBehind() throws Exception {
        byte[] data = recording("mp3_44100_64");
        try (Playback.Mp3 mp3 = new Playback.Mp3()) {
            mp3.open(cache.getRoot());
            mp3.append(data);
            byte[] first = packets(mp3);
            mp3.read(1, ByteBuffer.allocate(2048));
            for (int i = 1; i < 10; i++) mp3.append(data);
            assertEquals(1100, mp3.count);
            byte[] all = packets(mp3);
            assertEquals(first.length * 10, all.length);
            for (int i = 0; i < 10; i++) {
                assertArrayEquals(first, Arrays.copyOfRange(all, first.length * i, first.length * (i + 1)));
            }
        }
        assertEquals(0, cache.getRoot().list().length);
    }

    @Test public void incompleteFramesNeverReachTheDecoder() throws Exception {
        try (Playback.Mp3 mp3 = new Playback.Mp3()) {
            mp3.open(cache.getRoot());
            mp3.append(Arrays.copyOf(recording("mp3_44100_64"), 150));
            assertEquals(0, mp3.count);
            assertEquals(0, mp3.durationMs());
        }
    }

    private JSONObject alignment(String[] characters, double[] times) throws Exception {
        return new JSONObject().put("characters", new JSONArray(characters))
                .put("character_start_times_seconds", new JSONArray(times));
    }

    @Test public void highlightsUseUtf16AndAbsoluteSegmentTimes() throws Exception {
        String text = "Hi 😊!\r\nGood\u00a0morning";
        Playback.Timeline timeline = new Playback.Timeline(text);
        timeline.apply(alignment(new String[]{"H","i"," ","😊","!"},
                new double[]{0.1,0.2,0.4,0.45,0.6}));
        timeline.offsetMs = 900;
        timeline.apply(alignment(new String[]{"\n","G","o","o","d","\u00a0","m"},
                new double[]{0,0.1,0.2,0.3,0.4,0.5,0.6}));
        assertNull(timeline.at(99));
        assertEquals(0, timeline.at(100).start);
        assertEquals("😊!", text.substring(timeline.at(450).start, timeline.at(450).end));
        assertEquals("Good", text.substring(timeline.at(1000).start, timeline.at(1000).end));
        assertEquals("morning", text.substring(timeline.at(1500).start, timeline.at(1500).end));
        assertEquals(3, timeline.at(800).start);
    }

    @Test public void splitSurrogateCharacterKeepsTheNextWordsTiming() throws Exception {
        Playback.Timeline timeline = new Playback.Timeline("🚀 now");
        timeline.apply(alignment(new String[]{"\uD83D","\uDE80"," ","n"}, new double[]{0,0.1,0.15,0.2}));
        assertEquals(2, timeline.at(199).end);
        assertEquals(3, timeline.at(200).start);
    }
}
