package ai.pazi.tristrflow.android;

import static org.junit.Assert.*;
import static org.junit.Assume.assumeTrue;

import android.content.Context;
import android.graphics.Bitmap;
import android.graphics.Canvas;
import android.view.View;

import androidx.test.core.app.ActivityScenario;
import androidx.test.ext.junit.runners.AndroidJUnit4;
import androidx.test.platform.app.InstrumentationRegistry;

import org.junit.Test;
import org.junit.runner.RunWith;

import java.io.ByteArrayInputStream;
import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.nio.charset.StandardCharsets;
import java.util.concurrent.atomic.AtomicBoolean;
import java.util.function.BooleanSupplier;

@RunWith(AndroidJUnit4.class)
public class AccountInstrumentedTest {
    private static final String TOKEN = "tfdesk_" + "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa";
    private final AtomicBoolean online = new AtomicBoolean(false);
    private final AtomicBoolean revoked = new AtomicBoolean(false);

    private final Service fake = new Service(url -> new HttpURLConnection(url) {
        final ByteArrayOutputStream body = new ByteArrayOutputStream();
        @Override public OutputStream getOutputStream() { return body; }
        @Override public int getResponseCode() { return 200; }
        @Override public InputStream getInputStream() throws IOException {
            String result;
            switch (url.getPath()) {
                case "/api/auth/google/desktop":
                case "/api/auth/signup":
                    result = "{\"apiToken\":\"" + TOKEN + "\"}";
                    break;
                case "/api/auth/logout":
                    if (!online.get()) throw new IOException();
                    if (body.toString().contains("revocationProof") && !body.toString().contains(TOKEN)) revoked.set(true);
                    result = "{}";
                    break;
                case "/api/me":
                    result = """
                            {"email":"reader@example.com","plan":"basic","minutesLeft":75,"lessExpensiveMinutesLeft":150,
                             "charactersLeft":70275,"lessExpensiveCharactersLeft":140550}
                            """;
                    break;
                case "/api/voices":
                    result = """
                            {"voices":[{"voice_id":"hope","name":"Hope · Your Conversational Bestie","readingTimeMultiplier":1,"recommended":true},
                                {"voice_id":"fish:alias","name":"Narrator","readingTimeMultiplier":2,"recommended":true},
                                {"voice_id":"caleb","name":"Caleb · Trusted Guide","readingTimeMultiplier":1,"recommended":true},
                                {"voice_id":"fish:sawyer","name":"Sawyer","readingTimeMultiplier":2,"recommended":true},
                                {"voice_id":"sarah","name":"Sarah · Mature & Reassuring","readingTimeMultiplier":1,"recommended":false}]}
                            """;
                    break;
                default: throw new AssertionError(url.getPath());
            }
            return new ByteArrayInputStream(result.getBytes(StandardCharsets.UTF_8));
        }
        @Override public void connect() {}
        @Override public void disconnect() {}
        @Override public boolean usingProxy() { return false; }
    });

    private ReaderModel model;
    private void await(ActivityScenario<MainActivity> scenario, BooleanSupplier predicate) throws Exception {
        AtomicBoolean met = new AtomicBoolean();
        for (int i = 0; i < 80; i++) {
            scenario.onActivity(activity -> met.set(predicate.getAsBoolean()));
            if (met.get()) return;
            Thread.sleep(100);
        }
        fail("Android did not reach expected state");
    }

    private void checkScreen(ActivityScenario<MainActivity> scenario, ReaderModel.Page page) {
        scenario.onActivity(activity -> {
            model.open(page);
            Screen screen = page == ReaderModel.Page.VOICES ?
                    new VoiceScreen(activity, model) : new HomeScreen(activity, model);
            View root = screen.create();
            screen.balance();
            int width = activity.getResources().getDisplayMetrics().widthPixels;
            int height = activity.getResources().getDisplayMetrics().heightPixels;
            root.setBackgroundColor(screen.paper);
            root.measure(View.MeasureSpec.makeMeasureSpec(width, View.MeasureSpec.EXACTLY),
                    View.MeasureSpec.makeMeasureSpec(height, View.MeasureSpec.EXACTLY));
            root.layout(0, 0, width, height);
            assertTrue(root.getMeasuredWidth() > 0);
            if ("true".equals(InstrumentationRegistry.getArguments().getString("screenshots"))) {
                Bitmap bitmap = Bitmap.createBitmap(width, height, Bitmap.Config.ARGB_8888);
                root.draw(new Canvas(bitmap));
                try (FileOutputStream stream = new FileOutputStream(new File(activity.getCacheDir(), page.name() + ".png"))) {
                    bitmap.compress(Bitmap.CompressFormat.PNG, 100, stream);
                } catch (IOException e) { throw new AssertionError(e); }
                bitmap.recycle();
            }
        });
    }

    @Test public void sharedSessionConsentAndOfflineRevocation() throws Exception {
        Context context = InstrumentationRegistry.getInstrumentation().getTargetContext();
        Vault vault = new Vault(context);
        assumeTrue(vault.read(Vault.SESSION) == null && vault.pending().isEmpty() && vault.read(Vault.ATTEMPT) == null);
        try (ActivityScenario<MainActivity> scenario = ActivityScenario.launch(MainActivity.class)) {
            scenario.onActivity(activity -> {
                model = new ReaderModel(activity.getApplication(), fake);
                model.restore(null);
            });
            await(scenario, () -> model.page == ReaderModel.Page.SIGN_IN);
            scenario.onActivity(activity -> {
                model.address = "reader@example.com";
                model.signup = true;
                model.password("test-only");
            });
            await(scenario, () -> model.voice != null && model.account != null);
            assertEquals(TOKEN, vault.read(Vault.SESSION));
            assertFalse(context.getSharedPreferences("private", Context.MODE_PRIVATE).getAll().containsValue(TOKEN));
            assertEquals(4, model.voices.stream().filter(Service.Voice::recommended).count());
            checkScreen(scenario, ReaderModel.Page.COMPOSE);
            checkScreen(scenario, ReaderModel.Page.VOICES);
            checkScreen(scenario, ReaderModel.Page.ACCOUNT);
            scenario.onActivity(activity -> {
                model.choose(model.voices.get(1));
                assertEquals("150 min", model.account.remaining(model.voice.cheaper()));
                activity.getSharedPreferences("reader", Context.MODE_PRIVATE).edit().putBoolean(HomeScreen.CONSENT, true).apply();
                model.draft = "Private test text";
                model.signOut(false);
            });
            await(scenario, () -> model.page == ReaderModel.Page.SIGN_IN);
            assertNull(vault.read(Vault.SESSION));
            assertTrue(model.draft.isEmpty());
            assertFalse(context.getSharedPreferences("reader", Context.MODE_PRIVATE).getBoolean(HomeScreen.CONSENT, false));
            assertEquals(1, vault.pending().size());
            assertEquals(Service.proof(TOKEN), vault.read(vault.pending().get(0)));
            scenario.onActivity(activity -> {
                model.onCleared();
                online.set(true);
                model = new ReaderModel(activity.getApplication(), fake);
                model.restore(null);
            });
            await(scenario, () -> model.page == ReaderModel.Page.SIGN_IN && revoked.get() && vault.pending().isEmpty());
            scenario.onActivity(activity -> model.google());
            await(scenario, () -> model.browserUrl != null);
            String login = model.browserUrl;
            String state = login.substring(login.indexOf("state=") + 6, login.indexOf("&challenge="));
            String code = "bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb";
            scenario.onActivity(activity -> {
                model.onCleared();
                model = new ReaderModel(activity.getApplication(), fake);
                model.restore("ai.pazi.tristrflow.android://google/callback?state=" + state + "&code=" + code);
            });
            await(scenario, () -> model.voice != null && model.account != null);
            assertNull(vault.read(Vault.ATTEMPT));
            scenario.onActivity(activity -> model.signOut(true));
            await(scenario, () -> model.page == ReaderModel.Page.SIGN_IN);
            scenario.onActivity(activity -> model.onCleared());
            assertNull(vault.read(Vault.SESSION));
        }
    }
}
