package ai.pazi.tristrflow.android;

import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.content.IntentFilter;
import android.media.AudioAttributes;
import android.media.AudioFocusRequest;
import android.media.AudioFormat;
import android.media.AudioManager;
import android.media.AudioTrack;
import android.media.MediaCodec;
import android.media.MediaFormat;
import android.media.PlaybackParams;
import android.os.Build;
import android.os.Handler;
import android.os.Looper;
import android.os.SystemClock;

import org.json.JSONArray;
import org.json.JSONObject;

import java.io.File;
import java.io.IOException;
import java.io.RandomAccessFile;
import java.nio.ByteBuffer;
import java.nio.channels.FileChannel;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.Base64;

/**
 * One authenticated speech response. The HTTP worker indexes complete MP3 packets,
 * the audio worker decodes only enough for playback, and all UI callbacks run on main.
 */
final class Playback {
    interface Listener {
        void onState(boolean playing, boolean ready);
        void onProgress(int positionMs, int durationMs, int wordStart, int wordEnd);
        void onComplete();
        void onError(String message);
    }

    private final Context context;
    private final Listener listener;
    private final Handler ui = new Handler(Looper.getMainLooper());
    private final AudioManager audio;
    private final AudioAttributes attributes = new AudioAttributes.Builder()
            .setContentType(AudioAttributes.CONTENT_TYPE_SPEECH)
            .setUsage(AudioAttributes.USAGE_MEDIA).build();
    private final AudioFocusRequest focus;
    private final BroadcastReceiver unplugged = new BroadcastReceiver() {
        @Override public void onReceive(Context ignored, Intent intent) {
            if (AudioManager.ACTION_AUDIO_BECOMING_NOISY.equals(intent.getAction())) pause();
        }
    };

    private boolean registered;
    private volatile boolean focused;
    private boolean ready;
    private int displayedPosition;
    private volatile boolean playing;
    private volatile boolean stopped;
    private volatile float speed;
    private volatile int seekMs = -1;
    private volatile boolean finished;
    private final Object transport = new Object();
    private Timeline timeline;
    private final Mp3 mp3 = new Mp3();

    Playback(Context context, Listener listener) {
        this.context = context.getApplicationContext();
        this.listener = listener;
        audio = this.context.getSystemService(AudioManager.class);
        focus = new AudioFocusRequest.Builder(AudioManager.AUDIOFOCUS_GAIN)
                .setAudioAttributes(attributes)
                .setWillPauseWhenDucked(true)
                .setOnAudioFocusChangeListener(change -> {
                    if (change < 0 && focused) pause();
                }, ui).build();
    }

    void start(String text, float speed) {
        timeline = new Timeline(text);
        setSpeed(speed);
        IntentFilter filter = new IntentFilter(AudioManager.ACTION_AUDIO_BECOMING_NOISY);
        if (Build.VERSION.SDK_INT >= 33) context.registerReceiver(unplugged, filter, Context.RECEIVER_NOT_EXPORTED);
        else context.registerReceiver(unplugged, filter);
        registered = true;
        playing = true;
        listener.onState(true, false);
        new Thread(this::render, "Tristr speech").start();
    }

    void pause() {
        if (stopped) return;
        playing = false;
        abandonFocus();
        listener.onState(false, ready);
    }

    void resume() {
        if (stopped) return;
        playing = true;
        if (ready && !focused) {
            focused = audio.requestAudioFocus(focus) == AudioManager.AUDIOFOCUS_REQUEST_GRANTED;
            playing = focused;
        }
        synchronized (transport) { transport.notifyAll(); }
        listener.onState(playing, ready);
    }

    void seekTo(int positionMs) {
        if (!ready || stopped) return;
        synchronized (transport) {
            seekMs = Math.max(0, Math.min(positionMs, mp3.durationMs()));
            transport.notifyAll();
        }
    }

    private void awaitResumeOrSeek() throws InterruptedException {
        synchronized (transport) {
            while (!stopped && seekMs < 0 && (!playing || !focused)) transport.wait();
        }
    }

    void setSpeed(float speed) {
        this.speed = Math.max(0.5f, Math.min(3f, speed));
    }

    private void abandonFocus() {
        if (focused) audio.abandonAudioFocusRequest(focus);
        focused = false;
    }

    void stop() {
        if (stopped) return;
        stopped = true;
        playing = false;
        synchronized (transport) { transport.notifyAll(); }
        abandonFocus();
        if (registered) context.unregisterReceiver(unplugged);
    }

    void release() { stop(); }

    // Called sequentially on the HTTP worker. A network chunk can split any MP3 packet.
    void addLine(JSONObject record) throws Exception {
        if (stopped || finished) throw new IOException("Speech stream closed");
        String type = record.optString("type");
        if ("segment".equals(type)) {
            timeline.offsetMs = mp3.durationMs();
            return;
        }
        if ("done".equals(type)) return;
        if (!type.isEmpty() || record.has("error")) throw new IOException("Speech request failed");
        if (!record.isNull("audio")) {
            byte[] data = Base64.getDecoder().decode(record.getString("audio"));
            synchronized (mp3) {
                if (stopped) throw new IOException("Speech stream closed");
                if (mp3.file == null) mp3.open(context.getCacheDir());
                mp3.append(data);
                mp3.notifyAll();
            }
        }
        JSONObject alignment = record.optJSONObject("alignment");
        if (alignment != null) timeline.apply(alignment);
    }

    void finish() throws IOException {
        synchronized (mp3) {
            if (mp3.count == 0) throw new IOException("No playable audio");
            finished = true;
            mp3.notifyAll();
        }
        ui.post(() -> {
            if (!stopped && ready && !playing) display(displayedPosition);
        });
    }

    private void report(int positionMs) {
        ui.post(() -> {
            if (!stopped) display(positionMs);
        });
    }

    private void display(int positionMs) {
        int duration = mp3.durationMs();
        displayedPosition = Math.min(positionMs, duration);
        Word word = timeline.at(displayedPosition);
        listener.onProgress(displayedPosition, duration, word == null ? -1 : word.start,
                word == null ? -1 : word.end);
    }

    private void render() {
        try {
            synchronized (mp3) {
                while (!stopped && !finished && mp3.durationMs() < 250) mp3.wait(100);
            }
            if (stopped) return;
            ui.post(() -> {
                if (stopped) return;
                ready = true;
                if (playing) resume();
                else listener.onState(false, true);
            });
            report(0);
            int startMs = 0;
            while (!stopped) {
                awaitResumeOrSeek();
                if (stopped) return;
                if (seekMs >= 0) {
                    synchronized (transport) {
                        startMs = seekMs;
                        seekMs = -1;
                    }
                    report(startMs);
                    if (!playing) continue;
                }
                if (!playFrom(startMs)) continue;
                ui.post(() -> {
                    if (stopped) return;
                    stop();
                    listener.onComplete();
                });
                return;
            }
        } catch (Exception error) {
            ui.post(() -> {
                if (stopped) return;
                stop();
                listener.onError("Couldn’t play the audio. Please try again.");
            });
        } finally {
            synchronized (mp3) { mp3.close(); }
        }
    }

    // An MP3 packet can reference a bit reservoir in preceding packets.
    // Decode a short preroll after seeking, dropping the PCM up to the target.
    private boolean playFrom(int startMs) throws Exception {
        int first = Math.max(0, mp3.frameAt(startMs) - 12);
        MediaCodec decoder = MediaCodec.createDecoderByType(MediaFormat.MIMETYPE_AUDIO_MPEG);
        AudioTrack track = null;
        try {
            decoder.configure(MediaFormat.createAudioFormat(MediaFormat.MIMETYPE_AUDIO_MPEG,
                    mp3.rate, mp3.channels), null, null, 0);
            decoder.start();
            int mask = mp3.channels == 1 ? AudioFormat.CHANNEL_OUT_MONO : AudioFormat.CHANNEL_OUT_STEREO;
            int minBytes = AudioTrack.getMinBufferSize(mp3.rate, mask, AudioFormat.ENCODING_PCM_16BIT);
            int bytesPerSample = 2 * mp3.channels;
            track = new AudioTrack.Builder().setAudioAttributes(attributes)
                    .setAudioFormat(new AudioFormat.Builder().setSampleRate(mp3.rate)
                            .setEncoding(AudioFormat.ENCODING_PCM_16BIT).setChannelMask(mask).build())
                    .setBufferSizeInBytes(Math.max(4 * minBytes, mp3.rate * bytesPerSample / 3)).build();
            if (Build.VERSION.SDK_INT >= 31) track.setStartThresholdInFrames(mp3.rate / 10);

            int packet = first;
            int discard = (int) ((long) startMs * mp3.rate / 1000 - (long) first * mp3.samples);
            long submittedBytes = 0;
            long lastReport = 0;
            long drainSince = 0;
            float appliedSpeed = 0;
            boolean eos = false;
            boolean drained = false;
            MediaCodec.BufferInfo info = new MediaCodec.BufferInfo();
            while (!stopped && seekMs < 0) {
                if (!playing || !focused) {
                    if (track.getPlayState() == AudioTrack.PLAYSTATE_PLAYING) track.pause();
                    drainSince = 0;
                    awaitResumeOrSeek();
                    continue;
                }
                float requestedSpeed = speed;
                if (appliedSpeed != requestedSpeed) {
                    track.setPlaybackParams(new PlaybackParams().allowDefaults().setPitch(1f).setSpeed(requestedSpeed));
                    appliedSpeed = requestedSpeed;
                }
                if (track.getPlayState() != AudioTrack.PLAYSTATE_PLAYING) track.play();
                long played = Integer.toUnsignedLong(track.getPlaybackHeadPosition());
                long now = SystemClock.elapsedRealtime();
                if (now - lastReport >= 50) {
                    report(startMs + (int) (played * 1000 / mp3.rate));
                    lastReport = now;
                }
                if (drained) {
                    // Some output devices hold a partial period when stretching short clips.
                    if (drainSince == 0) {
                        drainSince = now;
                        if (played == 0 && submittedBytes > 0) {
                            int frames = (int) (submittedBytes / bytesPerSample);
                            // Short previews and seeks close to the end can be smaller
                            // than the stream buffer required to start a new track.
                            if (Build.VERSION.SDK_INT >= 31) track.setStartThresholdInFrames(1);
                            else if (frames < track.getBufferSizeInFrames()) track.setBufferSizeInFrames(frames);
                        }
                    }
                    if (played >= submittedBytes / bytesPerSample || now - drainSince > 2000) {
                        if (played == 0 && startMs == 0) throw new IOException("Empty audio output");
                        return true;
                    }
                    Thread.sleep(10);
                    continue;
                }

                boolean complete = finished;
                if (!eos && (complete || packet < mp3.count)) {
                    int input = decoder.dequeueInputBuffer(0);
                    if (input >= 0) {
                        eos = complete && packet == mp3.count;
                        int size = eos ? 0 : mp3.read(packet, decoder.getInputBuffer(input));
                        decoder.queueInputBuffer(input, 0, size, mp3.timeUs(packet),
                                eos ? MediaCodec.BUFFER_FLAG_END_OF_STREAM : 0);
                        packet++;
                    }
                }
                int output = decoder.dequeueOutputBuffer(info, 5_000);
                if (output == MediaCodec.INFO_OUTPUT_FORMAT_CHANGED) {
                    MediaFormat format = decoder.getOutputFormat();
                    if (format.getInteger(MediaFormat.KEY_SAMPLE_RATE) != mp3.rate ||
                            format.getInteger(MediaFormat.KEY_CHANNEL_COUNT) != mp3.channels) {
                        throw new IOException("Unexpected decoded audio format");
                    }
                }
                if (output == MediaCodec.INFO_TRY_AGAIN_LATER && packet == mp3.count && !finished) {
                    synchronized (mp3) {
                        if (!stopped && !finished && packet == mp3.count) mp3.wait(40);
                    }
                }
                if (output < 0) continue;
                drained = (info.flags & MediaCodec.BUFFER_FLAG_END_OF_STREAM) != 0;
                if (info.size > 0) {
                    ByteBuffer pcm = decoder.getOutputBuffer(output);
                    int skip = Math.min(discard, info.size / bytesPerSample);
                    discard -= skip;
                    pcm.position(info.offset + skip * bytesPerSample);
                    while (pcm.hasRemaining() && !stopped && seekMs < 0) {
                        if (!playing || !focused) {
                            track.pause();
                            awaitResumeOrSeek();
                            if (stopped || seekMs >= 0) break;
                            track.play();
                        }
                        int n = track.write(pcm, pcm.remaining(), AudioTrack.WRITE_NON_BLOCKING);
                        if (n < 0) throw new IOException("Audio output failed");
                        submittedBytes += n;
                        if (n == 0) Thread.sleep(6);
                    }
                }
                decoder.releaseOutputBuffer(output, false);
            }
            return false;
        } finally {
            if (track != null) track.release();
            decoder.release();
        }
    }

    /**
     * Seekable MP3 packet index. Only compressed bytes go to disk. Unlink the
     * private cache file immediately so even process death leaves no recording.
     */
    static final class Mp3 implements AutoCloseable {
        private static final int[] MPEG1_KBPS = {0,32,40,48,56,64,80,96,112,128,160,192,224,256,320,0};
        private static final int[] MPEG2_KBPS = {0,8,16,24,32,40,48,56,64,80,96,112,128,144,160,0};
        private static final int[] RATES = {44100,48000,32000};
        private RandomAccessFile file;
        private byte[] tail = new byte[0];
        private volatile int[] offsets = new int[1024];
        private int skip;
        volatile int count;
        int rate, channels, samples;

        void open(File cache) throws IOException {
            File path = File.createTempFile("read-", ".tmp", cache);
            file = new RandomAccessFile(path, "rw");
            if (!path.delete()) {
                close();
                throw new IOException("Cache unavailable");
            }
        }

        int durationMs() { return (int) (timeUs(count) / 1000); }
        long timeUs(int packet) { return rate == 0 ? 0 : (long) packet * samples * 1_000_000 / rate; }
        int frameAt(int ms) { return (int) ((long) ms * rate / (1000L * samples)); }

        void append(byte[] chunk) throws IOException {
            byte[] data = Arrays.copyOf(tail, tail.length + chunk.length);
            System.arraycopy(chunk, 0, data, tail.length, chunk.length);
            int p = 0;
            while (p + 4 <= data.length) {
                if (skip > 0) {
                    int n = Math.min(skip, data.length - p);
                    p += n;
                    skip -= n;
                    continue;
                }
                if (data[p] == 'I' && data[p+1] == 'D' && data[p+2] == '3') {
                    if (p + 10 > data.length) break;
                    for (int j = 6; j < 10; j++) skip = (skip << 7) | (data[p+j] & 127);
                    p += 10;
                    continue;
                }
                int mode = data[p+1] & 255;
                int version = (mode >> 3) & 3;
                int index = (data[p+2] >> 2) & 3;
                int kbps = (version == 3 ? MPEG1_KBPS : MPEG2_KBPS)[(data[p+2] >> 4) & 15];
                // Layer III in MPEG-1, MPEG-2 or MPEG-2.5.
                if (data[p] != -1 || (mode & 0xe6) != 0xe2 || version == 1 || index == 3 || kbps == 0) {
                    p++;
                    continue;
                }
                int hz = RATES[index] >> (version == 3 ? 0 : version == 2 ? 1 : 2);
                int channelCount = (data[p+3] & 0xc0) == 0xc0 ? 1 : 2;
                int size = (version == 3 ? 144000 : 72000) * kbps / hz + ((data[p+2] >> 1) & 1);
                if (p + size > data.length) break;
                if (count == 0) {
                    rate = hz;
                    channels = channelCount;
                    samples = version == 3 ? 1152 : 576;
                }
                if (rate != hz || channels != channelCount) throw new IOException("Inconsistent stream");
                if (count + 1 == offsets.length) offsets = Arrays.copyOf(offsets, offsets.length * 2);
                file.write(data, p, size);
                offsets[count + 1] = Math.addExact(offsets[count], size);
                count++;
                p += size;
            }
            tail = Arrays.copyOfRange(data, p, data.length);
        }

        int read(int packet, ByteBuffer buffer) throws IOException {
            int[] index = offsets;
            int offset = index[packet], size = index[packet + 1] - offset;
            FileChannel channel = file.getChannel();
            buffer.clear();
            buffer.limit(size);
            while (buffer.hasRemaining()) {
                if (channel.read(buffer, offset + buffer.position()) <= 0) throw new IOException("Short audio packet");
            }
            return size;
        }

        @Override public void close() {
            if (file != null) {
                try { file.close(); } catch (IOException ignored) { }
            }
        }
    }

    static final class Word {
        final int start, end, ms;
        Word(int start, int end, int ms) { this.start = start; this.end = end; this.ms = ms; }
    }

    // Both Java strings and Android's text spans use UTF-16 indices. A server
    // alignment element can contain either one code unit or a full code point.
    static final class Timeline {
        private final String text;
        private final ArrayList<Word> words = new ArrayList<>();
        private int cursor;
        int offsetMs;

        Timeline(String text) { this.text = text; }

        private boolean space(int index) {
            char c = text.charAt(index);
            return Character.isWhitespace(c) || Character.isSpaceChar(c) || c == '\u0085';
        }

        synchronized void apply(JSONObject alignment) {
            JSONArray chars = alignment.optJSONArray("characters");
            JSONArray starts = alignment.optJSONArray("character_start_times_seconds");
            if (chars == null || starts == null) return;
            for (int i = 0; i < Math.min(chars.length(), starts.length()); i++) {
                String value = chars.optString(i, "");
                if (value.isEmpty()) continue;
                int at = cursor;
                while (at < cursor + 7 && at < text.length() && !text.startsWith(value, at)) at++;
                if (at >= cursor + 7 || at == text.length()) continue;
                cursor = at + value.length();
                Word previous = words.isEmpty() ? null : words.get(words.size() - 1);
                if (space(at) || (previous != null && at < previous.end)) continue;
                int start = at;
                while (start > 0 && !space(start - 1)) start--;
                int end = at + 1;
                while (end < text.length() && !space(end)) end++;
                int ms = offsetMs + (int) Math.round(starts.optDouble(i, 0) * 1000);
                words.add(new Word(start, end, Math.max(ms, previous == null ? 0 : previous.ms)));
            }
        }

        synchronized Word at(int ms) {
            int lo = 0, hi = words.size();
            while (lo < hi) {
                int mid = (lo + hi) >>> 1;
                if (words.get(mid).ms <= ms) lo = mid + 1;
                else hi = mid;
            }
            return lo == 0 ? null : words.get(lo - 1);
        }
    }
}
