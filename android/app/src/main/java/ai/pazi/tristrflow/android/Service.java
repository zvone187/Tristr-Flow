package ai.pazi.tristrflow.android;

import org.json.JSONArray;
import org.json.JSONObject;

import java.io.BufferedReader;
import java.io.IOException;
import java.io.InputStreamReader;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.security.MessageDigest;
import java.util.ArrayList;
import java.util.List;
import java.util.concurrent.CancellationException;

import static java.nio.charset.StandardCharsets.UTF_8;

/** The API is the only source of account, price and catalogue information. */
final class Service {
    static final String ORIGIN = "https://tristr-flow-5iy7.onrender.com";

    record Voice(String id, String name, String description, boolean recommended, int readingTimeMultiplier) {
        boolean cheaper() { return readingTimeMultiplier == 2; }
        String price() { return cheaper() ? "Less expensive" : "More expensive"; }
    }
    record Account(String email, String plan, int minutes, int extraMinutes, int characters, int extraCharacters) {
        String remaining(boolean cheaper) {
            int amount = cheaper ? extraMinutes : minutes;
            if (amount == 0 && (cheaper ? extraCharacters : characters) > 0) return "<1 min";
            return amount + " min";
        }
    }

    static final class Problem extends IOException {
        final boolean expired;
        Problem(String message) { this(message, false); }
        Problem(String message, boolean expired) {
            super(message);
            this.expired = expired;
        }
    }

    interface Connect { HttpURLConnection open(URL url) throws IOException; }
    interface FrameHandler { void receive(JSONObject frame) throws Exception; }
    private final Connect connect;
    Service() { this(url -> (HttpURLConnection) url.openConnection()); }
    Service(Connect connect) { this.connect = connect; }

    /** One stream per user action. Cancelling never disconnects the next reading. */
    static final class Stream {
        private volatile boolean cancelled;
        private volatile HttpURLConnection connection;

        void cancel(java.util.concurrent.Executor io) {
            cancelled = true;
            HttpURLConnection current = connection;
            if (current != null) io.execute(current::disconnect);
        }
        void check() { if (cancelled) throw new CancellationException(); }
    }

    String password(String email, String password, boolean signup) throws Exception {
        JSONObject body = new JSONObject().put("email", email.trim()).put("password", password);
        return signedIn(request(signup ? "/api/auth/signup" : "/api/auth/login", body, null));
    }
    String google(GoogleFlow.Grant grant) throws Exception {
        JSONObject body = new JSONObject().put("code", grant.code()).put("verifier", grant.verifier());
        return signedIn(request("/api/auth/google/desktop", body, null));
    }
    private String signedIn(JSONObject result) throws Exception {
        String token = result.getString("apiToken");
        if (!isDeviceToken(token)) throw new Problem("Sign-in could not create a device session. Please try again.");
        return token;
    }

    static boolean isDeviceToken(String token) {
        return token != null && token.matches("tfdesk_[0-9a-f]{64}");
    }

    void logout(String token) throws Exception {
        request("/api/auth/logout", new JSONObject(), token);
    }

    static String proof(String token) throws Exception {
        byte[] bytes = MessageDigest.getInstance("SHA-256")
                .digest(("TristrFlowDesktopLogout/v1:" + token).getBytes(UTF_8));
        StringBuilder text = new StringBuilder(64);
        for (byte b : bytes) text.append(Character.forDigit((b & 255) >>> 4, 16)).append(Character.forDigit(b & 15, 16));
        return text.toString();
    }

    void revoke(String proof) throws Exception {
        if (proof == null || !proof.matches("[0-9a-f]{64}")) throw new IOException();
        request("/api/auth/logout", new JSONObject().put("revocationProof", proof), null);
    }

    Account account(String token) throws Exception {
        JSONObject data = request("/api/me", null, token);
        return new Account(data.getString("email"), data.getString("plan"),
                data.getInt("minutesLeft"), data.getInt("lessExpensiveMinutesLeft"),
                data.getInt("charactersLeft"), data.getInt("lessExpensiveCharactersLeft"));
    }
    List<Voice> catalogue(String token) throws Exception {
        JSONArray voices = request("/api/voices?catalogue=all", null, token).getJSONArray("voices");
        List<Voice> results = new ArrayList<>();
        for (int i = 0; i < voices.length(); i++) {
            JSONObject item = voices.getJSONObject(i);
            String id = item.getString("voice_id");
            String name = item.getString("name");
            if (id.isEmpty() || name.trim().isEmpty()) continue;
            results.add(new Voice(id, name, item.optString("description"), item.optBoolean("recommended"),
                    item.getInt("readingTimeMultiplier")));
        }
        if (results.isEmpty()) throw new Problem("No voices are available right now. Try again shortly.");
        return results;
    }
    void read(String token, String text, String voice, Stream stream, FrameHandler handler) throws Exception {
        JSONObject body = new JSONObject().put("text", text).put("voiceId", voice).put("stability", 0.5);
        perform("/api/tts", body, token, stream, handler);
    }

    private JSONObject request(String path, JSONObject body, String token) throws Exception {
        return perform(path, body, token, null, null);
    }

    private JSONObject perform(String path, JSONObject body, String token,
                               Stream stream, FrameHandler handler) throws Exception {
        if (token != null && !isDeviceToken(token)) throw failure(401, true, path);
        HttpURLConnection c = connect.open(new URL(ORIGIN + path));
        try {
            if (stream != null) {
                stream.connection = c;
                stream.check();
            }
            c.setConnectTimeout(20_000);
            c.setReadTimeout(90_000);
            c.setUseCaches(false);
            c.setInstanceFollowRedirects(false);
            c.setRequestProperty("Accept", handler == null ? "application/json" : "application/x-ndjson");
            c.setRequestProperty("X-Tristr-Client", "android");
            if (token != null) c.setRequestProperty("Authorization", "Bearer " + token);
            if (body != null) {
                byte[] bytes = body.toString().getBytes(UTF_8);
                c.setRequestMethod("POST");
                c.setDoOutput(true);
                c.setRequestProperty("Content-Type", "application/json");
                c.setFixedLengthStreamingMode(bytes.length);
                try (OutputStream out = c.getOutputStream()) {
                    if (stream != null) stream.check();
                    out.write(bytes);
                }
            }
            int status = c.getResponseCode();
            if (status < 200 || status >= 300) throw failure(status, token != null, path);
            try (BufferedReader in = new BufferedReader(new InputStreamReader(c.getInputStream(), UTF_8))) {
                if (handler == null) {
                    StringBuilder data = new StringBuilder();
                    for (String line; (line = in.readLine()) != null; ) data.append(line);
                    return new JSONObject(data.toString());
                }
                for (String line; (line = in.readLine()) != null;) {
                    stream.check();
                    if (line.trim().isEmpty()) continue;
                    JSONObject frame = new JSONObject(line);
                    if ("error".equals(frame.optString("type")) || frame.has("error")) {
                        if ("insufficient_credits".equals(frame.optString("message"))) throw failure(402, true, path);
                        throw new Problem("We couldn’t read that text. Try another voice.");
                    }
                    if ("done".equals(frame.optString("type"))) return null;
                    handler.receive(frame);
                }
                throw new Problem("The audio stream was interrupted. Check your connection.");
            }
        } finally {
            if (stream != null) stream.connection = null;
            c.disconnect();
        }
    }

    private Problem failure(int status, boolean authenticated, String path) {
        return switch (status) {
            case 400 -> new Problem(path.equals("/api/tts") ? "Choose another voice and try again." :
                    "Check your details and try again.");
            case 401 -> authenticated ? new Problem("Please sign in again.", true) :
                    new Problem(path.endsWith("desktop") ? "Google sign-in expired. Start again." :
                            "Check your email and password.");
            case 402 -> new Problem("This reading needs more credits. Try a shorter passage or a less expensive voice.");
            case 409 -> new Problem("An account already uses this email. Sign in instead.");
            case 429 -> new Problem("Too many requests. Try again in a moment.");
            default -> new Problem("Tristr Flow is temporarily unavailable. Please try again.");
        };
    }
}
