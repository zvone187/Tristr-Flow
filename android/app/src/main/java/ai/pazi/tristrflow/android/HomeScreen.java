package ai.pazi.tristrflow.android;

import android.app.AlertDialog;
import android.content.Context;
import android.content.SharedPreferences;
import android.graphics.Typeface;
import android.text.InputType;
import android.view.Gravity;
import android.view.View;
import android.view.inputmethod.EditorInfo;
import android.widget.Button;
import android.widget.EditText;
import android.widget.LinearLayout;
import android.widget.SeekBar;
import android.widget.TextView;

import java.util.Locale;

final class HomeScreen extends Screen {
    static final String CONSENT = "speech_consent_v1";
    private final SharedPreferences preferences;
    private TextView allowance, address;
    private Button read;
    private final boolean details;

    HomeScreen(MainActivity app, ReaderModel model) {
        super(app, model);
        preferences = app.getSharedPreferences("reader", Context.MODE_PRIVATE);
        details = model.page == ReaderModel.Page.ACCOUNT;
    }

    @Override View create() {
        header(details ? "Account" : "Tristr Flow");
        if (details) return account();

        if (!compact()) line(headline("Ready to ", "listen?", 32), 13);
        EditText editor = field("Paste or type text to read aloud…",
                InputType.TYPE_TEXT_FLAG_CAP_SENTENCES | InputType.TYPE_TEXT_FLAG_MULTI_LINE);
        editor.setSingleLine(false);
        editor.setGravity(Gravity.TOP | Gravity.START);
        editor.setImeOptions(EditorInfo.IME_FLAG_NO_PERSONALIZED_LEARNING | EditorInfo.IME_FLAG_NO_EXTRACT_UI);
        editor.setImportantForAutofill(View.IMPORTANT_FOR_AUTOFILL_NO);
        editor.setTextSize(18);
        editor.setLineSpacing(0, 1.24f);
        editor.setText(model.draft);
        editor.setSelection(model.draft.length());
        editor.setPadding(dp(18), dp(16), dp(18), dp(16));
        int height = Math.max(130, Math.min(370,
                app.getResources().getConfiguration().screenHeightDp - 530));
        add(column, editor, FILL, dp(height), 0, 16, 0);

        LinearLayout controls = row();
        TextView count = text("", 13, muted);
        flex(controls, count);
        controls.addView(link("Paste", () -> {
            editor.requestFocus();
            editor.onTextContextMenuItem(android.R.id.pasteAsPlainText);
        }));
        controls.addView(link("Clear", () -> editor.setText("")));
        line(controls, 3);

        Service.Voice chosen = model.voice;
        String label = chosen != null ? chosen.name() : model.loadingVoices ?
                "Loading voices…" : model.voices.isEmpty() ? "Reload voices" : "Choose a voice";
        LinearLayout picker = row();
        LinearLayout name = stack();
        TextView selected = text(label, 16, ink);
        selected.setTypeface(Typeface.create("sans-serif-medium", Typeface.NORMAL));
        name.addView(selected);
        if (chosen != null) name.addView(text(chosen.price(), 13, accent));
        flex(picker, name);
        picker.addView(text(chosen == null ? "›" : "Change  ›", 14, accent));
        pressable(picker, surface, 18, border, () -> {
            app.hideKeyboard();
            if (model.voices.isEmpty()) model.loadVoices();
            else model.open(ReaderModel.Page.VOICES);
        });
        picker.setPadding(dp(16), dp(14), dp(16), dp(14));
        enable(picker, !model.loadingVoices);
        line(picker, 5);
        allowance = centered("", 14, muted);
        line(allowance, 13);
        message();

        read = action("Read aloud", true, this::read);
        line(read, 14);
        Runnable check = () -> {
            String text = model.draft.trim();
            int words = text.isEmpty() ? 0 : text.split("\\s+").length;
            count.setText(words == 1 ? "1 word" : words + " words");
            enable(read, !text.isEmpty() && chosen != null);
        };
        watch(editor, input -> { model.draft = input; check.run(); });
        check.run();
        line(centered("Reading and previews use your account credits.", 13, muted), 12);
        return scroll();
    }

    @Override void balance() {
        Service.Account profile = model.account;
        if (address != null) address.setText(profile == null ? "Your account" : profile.email());
        if (model.balanceStale) {
            allowance.setText(R.string.balance_unavailable);
            allowance.setOnClickListener(v -> model.refresh());
        } else if (profile == null) {
            allowance.setText(R.string.checking_balance);
        } else {
            allowance.setOnClickListener(null);
            if (details) {
                allowance.setText(app.getString(R.string.balance_details, profile.plan().toUpperCase(Locale.ROOT),
                        profile.remaining(false), profile.remaining(true)));
            } else {
                allowance.setText(model.voice == null ? "" :
                        app.getString(R.string.balance_estimate, profile.remaining(model.voice.cheaper())));
            }
        }
    }

    private void read() {
        app.hideKeyboard();
        if (preferences.getBoolean(CONSENT, false)) {
            model.speak(model.voice, false);
            return;
        }
        new AlertDialog.Builder(app)
                .setTitle("Share text for speech?")
                .setMessage("Tristr Flow sends the text you choose to ElevenLabs or Fish Audio, depending on your voice. They process it to generate speech. You can turn this permission off in Account.")
                .setNegativeButton("Cancel", null)
                .setNeutralButton("Privacy policy", (d, which) -> app.browser(Service.ORIGIN + "/privacy"))
                .setPositiveButton("Continue", (d, which) -> {
                    preferences.edit().putBoolean(CONSENT, true).apply();
                    model.speak(model.voice, false);
                }).show();
    }

    private View account() {
        address = text("", 19, ink);
        line(address, 18);
        allowance = text("", 15, ink);
        allowance.setBackground(shape(surface, 18, border));
        allowance.setPadding(dp(18), dp(18), dp(18), dp(18));
        allowance.setLineSpacing(0, 1.3f);
        line(allowance, 14);
        line(text("Both estimates use the same balance. Less expensive voices give you twice the reading time.", 14, muted), 10);

        TextView size = text("Reading size", 16, ink);
        line(size, 24);
        SeekBar adjust = new SeekBar(app);
        adjust.setMin(16);
        adjust.setMax(32);
        adjust.setProgress(model.fontSize);
        adjust.setMinimumHeight(dp(48));
        adjust.setContentDescription("Reading text size");
        TextView sample = headline("The stillness of ", "the lake.", model.fontSize);
        adjust.setOnSeekBarChangeListener(new SeekBar.OnSeekBarChangeListener() {
            @Override public void onProgressChanged(SeekBar bar, int n, boolean user) {
                if (user) {
                    sample.setTextSize(n);
                    model.font(n);
                }
            }
            @Override public void onStartTrackingTouch(SeekBar bar) {}
            @Override public void onStopTrackingTouch(SeekBar bar) {}
        });
        line(adjust, 4);
        line(sample, 0);

        if (preferences.getBoolean(CONSENT, false)) {
            line(link("Turn off text sharing", () -> {
                preferences.edit().remove(CONSENT).apply();
                model.open(ReaderModel.Page.ACCOUNT);
            }), 18);
        } else {
            line(text("You’ll be asked before your text is shared for speech.", 14, muted), 18);
        }
        legal();
        line(action("Sign out", false, () -> model.signOut(false)), 12);
        Button deletion = link("Delete account", () -> app.browser(Service.ORIGIN + "/delete-account"));
        deletion.setTextColor(error);
        line(deletion, 8);
        return scroll();
    }
}
