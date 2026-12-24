package ai.pazi.tristrflow.android;

import android.app.Application;
import android.content.Context;
import android.content.SharedPreferences;
import android.os.Handler;
import android.os.Looper;

import androidx.lifecycle.AndroidViewModel;

import java.util.Collections;
import java.util.List;
import java.util.concurrent.Callable;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.function.Consumer;

/** UI state survives rotation. Never put reading text, passwords or credentials into saved state. */
public final class ReaderModel extends AndroidViewModel {
    enum Page { STARTING, RETRY, SIGN_IN, COMPOSE, VOICES, ACCOUNT, READING }
    interface Observer {
        void render();
        void playbackChanged();
        void balanceChanged();
    }

    private final ExecutorService accounts = Executors.newSingleThreadExecutor();
    private final ExecutorService worker = Executors.newFixedThreadPool(3);
    private final ExecutorService revocations = Executors.newSingleThreadExecutor();
    private final Handler main = new Handler(Looper.getMainLooper());
    private final Service service;
    private final Vault vault;
    private final SharedPreferences preferences;
    private int generation, balanceRequest;
    private boolean cleared;
    private String token;
    private Playback playback;
    private Service.Stream stream;

    Observer observer;
    Page page = Page.STARTING;
    String message, browserUrl;
    boolean signup, busy, loadingVoices, balanceStale;
    String draft = "", address = "", filter = "";
    String activePreview, reading;
    Service.Account account;
    List<Service.Voice> voices = Collections.emptyList();
    Service.Voice voice;
    float speed;
    int fontSize;
    boolean ready, playing;
    int position, duration, wordStart = -1, wordEnd = -1;

    public ReaderModel(Application app) { this(app, new Service()); }

    ReaderModel(Application app, Service service) {
        super(app);
        this.service = service;
        vault = new Vault(app);
        preferences = app.getSharedPreferences("reader", Context.MODE_PRIVATE);
        speed = preferences.getFloat("speed", 1f);
        fontSize = preferences.getInt("size", 21);
        retryRevocations();
    }

    private void retryRevocations() {
        revocations.execute(() -> {
            for (String name : vault.pending()) {
                try {
                    service.revoke(vault.read(name));
                    vault.clear(name);
                } catch (Exception offline) {
                    // This proof grants no account access. Retry at the next launch.
                    break;
                }
            }
        });
    }

    private void update() { if (observer != null) observer.render(); }
    private void progress() { if (observer != null) observer.playbackChanged(); }
    private void balance() { if (observer != null) observer.balanceChanged(); }

    void open(Page next) {
        if (page == Page.READING || activePreview != null) cancelSpeech(true);
        page = next;
        message = null;
        update();
    }

    private <T> void run(ExecutorService executor, Callable<T> operation,
                         Consumer<T> done, Consumer<Exception> failed) {
        int owner = generation;
        executor.execute(() -> {
            try {
                T result = operation.call();
                main.post(() -> { if (!cleared && owner == generation) done.accept(result); });
            } catch (Exception issue) {
                main.post(() -> { if (!cleared && owner == generation) failed.accept(issue); });
            }
        });
    }

    private static String explain(Exception issue) {
        return issue instanceof Service.Problem ? issue.getMessage() :
                "Couldn’t reach Tristr Flow. Check your connection and try again.";
    }

    private boolean invalidSession(Exception issue) {
        if (issue instanceof Service.Problem problem && problem.expired) {
            signOut(true);
            return true;
        }
        return false;
    }

    void restore(String callback) {
        if (busy || token != null) return;
        busy = true;
        page = Page.STARTING;
        update();
        run(accounts, () -> {
            String saved = vault.read(Vault.SESSION);
            if (saved != null || callback == null) return saved;
            GoogleFlow flow = GoogleFlow.parse(vault.read(Vault.ATTEMPT));
            GoogleFlow.Grant grant = flow == null ? null : flow.verify(callback, System.currentTimeMillis());
            if (grant == null) throw new Service.Problem("Google sign-in expired. Start again from this device.");
            vault.clear(Vault.ATTEMPT);
            return save(service.google(grant));
        }, this::finishLogin, issue -> {
            busy = false;
            page = callback == null ? Page.RETRY : Page.SIGN_IN;
            message = callback == null ? "Couldn’t open your saved session." : explain(issue);
            update();
        });
    }

    void google() {
        if (busy || token != null) return;
        busy = true;
        message = null;
        update();
        run(accounts, () -> {
            GoogleFlow flow = new GoogleFlow();
            vault.write(Vault.ATTEMPT, flow.serialize());
            return flow.loginUrl();
        }, url -> {
            busy = false;
            browserUrl = url;
            update();
        }, issue -> {
            busy = false;
            message = "Couldn’t start a secure session. Please try again.";
            update();
        });
    }

    void password(String password) {
        if (busy || token != null) return;
        String email = address.trim();
        boolean create = signup;
        if (!email.contains("@") || password.isEmpty() || (create && password.length() < 8)) {
            message = create ? "Enter an email and a password of at least 8 characters." :
                    "Enter your email and password.";
            update();
            return;
        }
        busy = true;
        message = null;
        update();
        run(accounts, () -> {
            vault.clear(Vault.ATTEMPT);
            return save(service.password(email, password, create));
        }, this::finishLogin, issue -> {
            busy = false;
            message = explain(issue);
            update();
        });
    }

    private String save(String fresh) throws Service.Problem {
        try {
            if (!preferences.edit().remove(HomeScreen.CONSENT).remove("voice").commit())
                throw new java.io.IOException();
            vault.write(Vault.SESSION, fresh);
            return fresh;
        } catch (Exception issue) {
            try { service.logout(fresh); } catch (Exception ignored) {}
            throw new Service.Problem("Couldn’t save your session securely. Sign in again.");
        }
    }

    private void finishLogin(String saved) {
        token = saved;
        busy = false;
        if (token == null) {
            open(Page.SIGN_IN);
            return;
        }
        address = "";
        signup = false;
        open(Page.COMPOSE);
        refresh();
        loadVoices();
    }

    void signOut(boolean expired) {
        if (busy) return;
        ++generation;
        cancelSpeech(false);
        busy = true;
        page = Page.STARTING;
        update();
        String previous = token;
        token = null;
        account = null;
        balanceStale = false;
        voice = null;
        voices = Collections.emptyList();
        draft = filter = "";
        loadingVoices = false;
        preferences.edit().remove(HomeScreen.CONSENT).remove("voice").apply();
        run(accounts, () -> {
            String current = previous;
            if (current == null) {
                try { current = vault.read(Vault.SESSION); } catch (Exception ignored) {}
            }
            vault.signOut(expired ? null : current);
            return true;
        }, done -> {
            retryRevocations();
            busy = false;
            page = Page.SIGN_IN;
            message = expired ? "Your session ended. Please sign in again." : null;
            update();
        }, issue -> {
            busy = false;
            page = Page.RETRY;
            message = "Couldn’t clear this device. Try signing out again.";
            update();
        });
    }

    void refresh() {
        if (token == null) return;
        String current = token;
        int request = ++balanceRequest;
        run(worker, () -> service.account(current), profile -> {
            if (request != balanceRequest) return;
            account = profile;
            balanceStale = false;
            balance();
        }, issue -> {
            if (invalidSession(issue) || request != balanceRequest) return;
            balanceStale = true;
            balance();
        });
    }

    void loadVoices() {
        if (token == null || loadingVoices) return;
        loadingVoices = true;
        message = null;
        update();
        String current = token;
        run(worker, () -> service.catalogue(current), list -> {
            loadingVoices = false;
            voices = list;
            String selected = preferences.getString("voice", null);
            voice = selected == null ? list.get(0) :
                    list.stream().filter(v -> v.id().equals(selected)).findFirst().orElse(null);
            if (voice == null) message = "Your previous voice isn’t available. Choose a voice to continue.";
            update();
        }, issue -> {
            loadingVoices = false;
            if (invalidSession(issue)) return;
            message = explain(issue);
            update();
        });
    }

    void choose(Service.Voice chosen) {
        preferences.edit().putString("voice", chosen.id()).apply();
        voice = chosen;
        filter = "";
        open(Page.COMPOSE);
    }

    void speed(float rate) {
        speed = rate;
        preferences.edit().putFloat("speed", rate).apply();
        if (playback != null) playback.setSpeed(rate);
    }

    void font(int size) {
        fontSize = size;
        preferences.edit().putInt("size", size).apply();
    }

    void pause() { if (playback != null && playing) playback.pause(); }
    void toggle() {
        if (playback == null) return;
        if (playing) playback.pause();
        else playback.resume();
    }
    void seek(int time) { if (playback != null) playback.seekTo(time); }

    void speak(Service.Voice selected, boolean preview) {
        if (token == null || selected == null) return;
        String current = token;
        boolean stopping = selected.id().equals(activePreview);
        cancelSpeech(true);
        if (stopping) {
            progress();
            return;
        }
        String text = preview ? "Here’s how I sound." : draft.trim();
        if (text.isEmpty()) {
            message = "Paste or type something to read aloud.";
            update();
            return;
        }
        if (preview) activePreview = selected.id();
        else {
            page = Page.READING;
            reading = text;
        }
        message = null;
        Service.Stream request = new Service.Stream();
        stream = request;
        Playback player = new Playback(getApplication(), new Playback.Listener() {
            @Override public void onState(boolean nowPlaying, boolean prepared) {
                if (stream != request) return;
                ready = prepared;
                playing = nowPlaying;
                progress();
            }
            @Override public void onProgress(int time, int length, int start, int end) {
                if (stream != request) return;
                position = time;
                duration = length;
                wordStart = start;
                wordEnd = end;
                progress();
            }
            @Override public void onComplete() {
                if (stream != request) return;
                cancelSpeech(true);
                if (!preview) page = Page.COMPOSE;
                update();
            }
            @Override public void onError(String error) { failedRead(request, new Service.Problem(error)); }
        });
        playback = player;
        if (!preview) update();
        player.start(text, speed);
        run(worker, () -> {
            service.read(current, text, selected.id(), request, player::addLine);
            player.finish();
            return true;
        }, done -> { if (stream == request) refresh(); }, issue -> failedRead(request, issue));
    }

    private void failedRead(Service.Stream request, Exception issue) {
        if (stream != request || invalidSession(issue)) return;
        cancelSpeech(true);
        if (page == Page.READING) page = Page.COMPOSE;
        message = explain(issue);
        update();
    }

    private void cancelSpeech(boolean refresh) {
        if (playback == null) return;
        Service.Stream old = stream;
        stream = null;
        // Disconnect may block while the HTTP client releases a pending read.
        old.cancel(worker);
        playback.release();
        playback = null;
        activePreview = reading = null;
        ready = playing = false;
        position = duration = 0;
        wordStart = wordEnd = -1;
        if (refresh) refresh();
    }

    @Override protected void onCleared() {
        cleared = true;
        cancelSpeech(false);
        accounts.shutdown();
        revocations.shutdown();
        worker.shutdownNow();
    }
}
