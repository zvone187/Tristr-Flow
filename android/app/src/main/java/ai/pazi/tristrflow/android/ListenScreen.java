package ai.pazi.tristrflow.android;

import android.app.AlertDialog;
import android.graphics.Typeface;
import android.text.Layout;
import android.text.Spannable;
import android.text.style.BackgroundColorSpan;
import android.view.Gravity;
import android.view.View;
import android.widget.Button;
import android.widget.LinearLayout;
import android.widget.ScrollView;
import android.widget.SeekBar;
import android.widget.TextView;

import java.text.DecimalFormat;
import java.util.Locale;

final class ListenScreen extends Screen {
    private final BackgroundColorSpan highlight;
    private ScrollView passage;
    private TextView copy, timing;
    private Button toggle, speed;
    private SeekBar seek;
    private boolean scrubbing;
    private int previousWord = -1;
    private final float[] rates = {.75f, 1f, 1.25f, 1.5f, 1.75f, 2f, 2.5f, 3f};

    ListenScreen(MainActivity app, ReaderModel model) {
        super(app, model);
        highlight = new BackgroundColorSpan(app.getColor(R.color.word));
    }

    @Override View create() {
        header("Reading");
        passage = new ScrollView(app);
        passage.setBackground(shape(surface, 18, border));
        copy = text("", model.fontSize, ink);
        copy.setText(model.reading, TextView.BufferType.SPANNABLE);
        copy.setTypeface(Typeface.SERIF);
        copy.setLineSpacing(0, 1.35f);
        copy.setPadding(dp(16), dp(16), dp(16), dp(16));
        passage.addView(copy, FILL, WRAP);
        add(column, passage, FILL, 0, 1, 10, 0);
        if (!compact()) line(centered(model.voice.name(), 15, muted), 15);
        seek = new SeekBar(app);
        seek.setContentDescription("Reading position");
        seek.setMinimumHeight(dp(48));
        seek.setOnSeekBarChangeListener(new SeekBar.OnSeekBarChangeListener() {
            @Override public void onProgressChanged(SeekBar bar, int value, boolean user) {
                if (user && !scrubbing) model.seek(value);
            }
            @Override public void onStartTrackingTouch(SeekBar bar) { scrubbing = true; }
            @Override public void onStopTrackingTouch(SeekBar bar) { model.seek(bar.getProgress()); scrubbing = false; }
        });
        line(seek, 0);
        timing = centered("", 13, muted);
        line(timing, 0);
        LinearLayout controls = row();
        Button back = link("−10 s", () -> model.seek(model.position - 10_000));
        back.setContentDescription("Go back ten seconds");
        controls.addView(back, dp(76), WRAP);
        toggle = action("Pause", true, model::toggle);
        flex(controls, toggle);
        speed = link(rate(model.speed), this::speedPicker);
        speed.setContentDescription("Reading speed");
        controls.addView(speed, dp(76), WRAP);
        controls.setGravity(Gravity.CENTER);
        line(controls, 12);
        return column;
    }

    private String rate(float value) { return new DecimalFormat("0.##").format(value) + "×"; }
    private void speedPicker() {
        String[] speeds = new String[rates.length];
        int active = 1;
        for (int i = 0; i < rates.length; i++) {
            speeds[i] = rate(rates[i]);
            if (model.speed == rates[i]) active = i;
        }
        new AlertDialog.Builder(app).setTitle("Reading speed").setSingleChoiceItems(speeds, active, (d, index) -> {
            model.speed(rates[index]);
            speed.setText(rate(model.speed));
            d.dismiss();
        }).show();
    }

    private static String time(int ms) {
        return String.format(Locale.ROOT, "%d:%02d", ms / 60_000, (ms / 1000) % 60);
    }

    @Override void progress() {
        passage.setKeepScreenOn(model.playing);
        toggle.setText(model.playing ? "Pause" : "Resume");
        enable(seek, model.ready);
        if (!scrubbing) {
            seek.setMax(Math.max(1, model.duration));
            seek.setProgress(model.position);
        }
        timing.setText(model.ready ? time(model.position) + "  /  " + time(model.duration) : "Preparing audio…");
        if (previousWord == model.wordStart) return;
        previousWord = model.wordStart;
        Spannable text = (Spannable) copy.getText();
        text.removeSpan(highlight);
        if (model.wordStart < 0 || model.wordEnd <= model.wordStart || model.wordEnd > text.length()) return;
        text.setSpan(highlight, model.wordStart, model.wordEnd, Spannable.SPAN_EXCLUSIVE_EXCLUSIVE);
        Layout layout = copy.getLayout();
        if (layout == null) return;
        int line = layout.getLineForOffset(model.wordStart);
        int y = layout.getLineTop(line) + copy.getPaddingTop();
        if (y < passage.getScrollY() || y + copy.getLineHeight() > passage.getScrollY() + passage.getHeight() - dp(14))
            passage.smoothScrollTo(0, Math.max(0, y - passage.getHeight() / 3));
    }
}
