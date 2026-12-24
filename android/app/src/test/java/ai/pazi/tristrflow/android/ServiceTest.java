package ai.pazi.tristrflow.android;

import static org.junit.Assert.*;

import org.json.JSONObject;
import org.junit.Test;

import java.io.ByteArrayInputStream;
import java.io.ByteArrayOutputStream;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URI;
import java.net.URL;
import java.security.MessageDigest;
import java.util.ArrayList;
import java.util.Base64;
import java.util.List;

import static java.nio.charset.StandardCharsets.UTF_8;

public class ServiceTest {
    private static final String TOKEN = "tfdesk_" + "a".repeat(64);
    private static final String LOGIN = "{\"apiToken\":\"" + TOKEN + "\"}";

    private static final class Fake extends HttpURLConnection {
        final ByteArrayOutputStream out = new ByteArrayOutputStream();
        final String result;
        final int status;
        boolean closed;
        Fake(URL url, int status, String result) {
            super(url);
            this.status = status;
            this.result = result;
        }
        @Override public int getResponseCode() { return status; }
        @Override public InputStream getInputStream() { return new ByteArrayInputStream(result.getBytes(UTF_8)); }
        @Override public OutputStream getOutputStream() { return out; }
        @Override public void connect() {}
        @Override public void disconnect() { closed = true; }
        @Override public boolean usingProxy() { return false; }
        JSONObject body() throws org.json.JSONException { return new JSONObject(out.toString(UTF_8)); }
    }

    private Fake sent;
    private Service service(int status, String value) {
        return new Service(url -> {
            assertEquals("https", url.getProtocol());
            assertEquals("tristr-flow-5iy7.onrender.com", url.getHost());
            return sent = new Fake(url, status, value);
        });
    }

    @Test public void loginAndSignupRequireRevocableDeviceSessions() throws Exception {
        Service service = service(200, LOGIN);
        for (boolean create : new boolean[]{true, false}) {
            assertEquals(TOKEN, service.password(" test@example.com ", "password", create));
            assertEquals("/api/auth/" + (create ? "signup" : "login"), sent.getURL().getPath());
            assertEquals("android", sent.getRequestProperty("X-Tristr-Client"));
            assertNull(sent.getRequestProperty("Authorization"));
            assertEquals("test@example.com", sent.body().getString("email"));
            assertFalse(sent.getInstanceFollowRedirects());
            assertFalse(sent.getUseCaches());
            assertTrue(sent.closed);
        }
        assertThrows(Service.Problem.class, () ->
                service(200, "{\"apiToken\":\"account-wide\"}").password("a", "b", false));
    }

    @Test public void googleUsesFixedRedirectAndOneTimeProofExchange() throws Exception {
        GoogleFlow flow = new GoogleFlow();
        String[] login = URI.create(flow.loginUrl()).getQuery().split("&");
        assertEquals("mobile=android", login[0]);
        String state = login[1].substring("state=".length());
        String code = "x".repeat(43);
        String url = "ai.pazi.tristrflow.android://google/callback?state=" + state + "&code=" + code;
        long now = System.currentTimeMillis();
        GoogleFlow restored = GoogleFlow.parse(flow.serialize());
        assertNotNull(restored);
        GoogleFlow.Grant grant = restored.verify(url, now);
        assertNotNull(grant);
        assertEquals("challenge=" + Base64.getUrlEncoder().withoutPadding().encodeToString(
                MessageDigest.getInstance("SHA-256").digest(grant.verifier().getBytes(UTF_8))), login[2]);
        assertFalse(flow.loginUrl().contains(grant.verifier()));
        assertEquals(TOKEN, service(200, LOGIN).google(grant));
        assertEquals("/api/auth/google/desktop", sent.getURL().getPath());
        assertEquals(grant.verifier(), sent.body().getString("verifier"));
        assertEquals(code, sent.body().getString("code"));
        assertEquals("android", sent.getRequestProperty("X-Tristr-Client"));
        assertNull(restored.verify(url, now + 601000));
        assertNull(new GoogleFlow().verify(url, now));
        for (String invalid : List.of(url + "#bad", url + "&state=" + state, url + "&code=" + code,
                url.replace("google/", "google@external/"), url.replace("google/", "google:9000/"),
                url.replace("callback", "callback/"), url.replace("android:", "ios:"), url.replace(code, "tiny"))) {
            assertNull(restored.verify(invalid, now));
        }
    }

    @Test public void offlineLogoutUsesOnlyTheProof() throws Exception {
        String proof = Service.proof(TOKEN);
        assertEquals("0984f37efc52832cb44ada20369817119b7ef541106e97a78662d453703e3054", proof);
        service(200, "{}").revoke(proof);
        assertEquals("/api/auth/logout", sent.getURL().getPath());
        assertNull(sent.getRequestProperty("Authorization"));
        assertEquals(proof, sent.body().getString("revocationProof"));
        assertFalse(sent.out.toString(UTF_8).contains(TOKEN));
    }

    @Test public void readsBothPricesAndOnlyShowsAvailableVoices() throws Exception {
        Service.Account account = service(200, """
                {"email":"a@example.com","plan":"basic","minutesLeft":0,"lessExpensiveMinutesLeft":1,
                 "charactersLeft":430,"lessExpensiveCharactersLeft":860}
                """).account(TOKEN);
        assertEquals("Bearer " + TOKEN, sent.getRequestProperty("Authorization"));
        assertEquals("<1 min", account.remaining(false));
        assertEquals("1 min", account.remaining(true));
        List<Service.Voice> voices = service(200, """
                {"voices":[{"voice_id":"hope","name":"Hope","readingTimeMultiplier":1,"recommended":true},
                {"voice_id":"fish:alias","name":"Narrator","readingTimeMultiplier":2,"recommended":true}]}
                """).catalogue(TOKEN);
        assertEquals("/api/voices?catalogue=all", sent.getURL().getFile());
        assertEquals("More expensive", voices.get(0).price());
        assertEquals("Less expensive", voices.get(1).price());
        assertTrue(voices.get(1).recommended());
    }

    @Test public void streamsFramesAndRejectsTruncationOrCancellation() throws Exception {
        List<JSONObject> frames = new ArrayList<>();
        String audio = "{\"type\":\"segment\",\"index\":0}\n{\"audio\":\"AA==\"}\n";
        service(200, audio + "{\"type\":\"done\"}").read(TOKEN, "Test", "fish:id", new Service.Stream(), frames::add);
        assertEquals(2, frames.size());
        assertEquals("application/x-ndjson", sent.getRequestProperty("Accept"));
        assertEquals("fish:id", sent.body().getString("voiceId"));
        assertEquals("Test", sent.body().getString("text"));
        assertFalse(sent.body().has("price"));
        assertThrows(Service.Problem.class, () ->
                service(200, audio).read(TOKEN, "Test", "id", new Service.Stream(), frames::add));
        Service.Stream cancelled = new Service.Stream();
        cancelled.cancel(Runnable::run);
        assertThrows(java.util.concurrent.CancellationException.class, () ->
                service(200, audio).read(TOKEN, "Test", "id", cancelled, frames::add));
        assertEquals(0, sent.out.size());
    }

    @Test public void exhaustedCreditsAndOutagesKeepUsersSignedIn() {
        for (int status : List.of(401, 402, 429, 503, 302)) {
            Service.Problem error = assertThrows(Service.Problem.class, () ->
                    service(status, "raw provider error").read(TOKEN, "Test", "id", new Service.Stream(), frame -> {}));
            assertEquals(status == 401, error.expired);
            assertFalse(error.getMessage().contains("provider error"));
        }
    }
}
