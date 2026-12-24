package ai.pazi.tristrflow.android;

import android.content.res.ColorStateList;
import android.graphics.Color;
import android.graphics.Typeface;
import android.graphics.drawable.GradientDrawable;
import android.graphics.drawable.RippleDrawable;
import android.graphics.drawable.StateListDrawable;
import android.text.Editable;
import android.text.InputType;
import android.text.SpannableString;
import android.text.TextWatcher;
import android.text.style.ForegroundColorSpan;
import android.text.style.StyleSpan;
import android.view.Gravity;
import android.view.View;
import android.view.ViewGroup;
import android.widget.Button;
import android.widget.EditText;
import android.widget.ImageView;
import android.widget.LinearLayout;
import android.widget.ScrollView;
import android.widget.TextView;

import androidx.core.view.ViewCompat;

import java.util.function.Consumer;

abstract class Screen {
    static final int FILL = ViewGroup.LayoutParams.MATCH_PARENT, WRAP = ViewGroup.LayoutParams.WRAP_CONTENT;
    final MainActivity app;
    final ReaderModel model;
    final int paper, surface, ink, muted, accent, wash, border, error;
    final LinearLayout column;

    Screen(MainActivity app, ReaderModel model) {
        this.app = app;
        this.model = model;
        paper = app.getColor(R.color.paper);
        surface = app.getColor(R.color.surface);
        ink = app.getColor(R.color.ink);
        muted = app.getColor(R.color.muted);
        accent = app.getColor(R.color.accent);
        wash = app.getColor(R.color.wash);
        border = app.getColor(R.color.border);
        error = app.getColor(R.color.error);
        column = stack();
        column.setPadding(dp(20), dp(12), dp(20), dp(12));
        column.setFocusableInTouchMode(true);
    }

    abstract View create();
    void balance() {}
    void progress() {}
    int dp(int value) { return Math.round(app.getResources().getDisplayMetrics().density * value); }
    boolean compact() { return app.getResources().getConfiguration().screenHeightDp < 560; }
    boolean narrow() { return app.getResources().getConfiguration().screenWidthDp < 360; }

    LinearLayout stack() {
        LinearLayout view = new LinearLayout(app);
        view.setOrientation(LinearLayout.VERTICAL);
        return view;
    }

    LinearLayout row() {
        LinearLayout view = new LinearLayout(app);
        view.setGravity(Gravity.CENTER_VERTICAL);
        return view;
    }

    ScrollView scroll() {
        ScrollView scroll = new ScrollView(app);
        scroll.setFillViewport(true);
        scroll.setVerticalScrollBarEnabled(false);
        scroll.addView(column, FILL, WRAP);
        return scroll;
    }

    void add(LinearLayout layout, View child, int width, int height, float weight, int top, int start) {
        LinearLayout.LayoutParams lp = new LinearLayout.LayoutParams(width, height, weight);
        lp.topMargin = dp(top);
        lp.setMarginStart(dp(start));
        layout.addView(child, lp);
    }

    void line(View child, int top) { add(column, child, FILL, WRAP, 0, top, 0); }
    void flex(LinearLayout parent, View child) { add(parent, child, 0, WRAP, 1, 0, 0); }

    GradientDrawable shape(int color, int radius, int stroke) {
        GradientDrawable bg = new GradientDrawable();
        bg.setColor(color);
        bg.setCornerRadius(dp(radius));
        if (stroke != 0) bg.setStroke(dp(1), stroke);
        return bg;
    }
    void pressable(View view, int color, int radius, int stroke, Runnable action) {
        view.setBackground(new RippleDrawable(ColorStateList.valueOf(0x29B96138),
                shape(color, radius, stroke), shape(Color.WHITE, radius, 0)));
        view.setOnClickListener(v -> action.run());
    }

    TextView text(CharSequence value, float size, int color) {
        TextView view = new TextView(app);
        view.setText(value);
        view.setTextSize(size);
        view.setTextColor(color);
        view.setLineSpacing(0, 1.1f);
        return view;
    }
    TextView centered(CharSequence value, float size, int color) {
        TextView t = text(value, size, color);
        t.setGravity(Gravity.CENTER);
        return t;
    }

    TextView headline(String first, String last, float size) {
        SpannableString words = new SpannableString(first + last);
        words.setSpan(new ForegroundColorSpan(accent), first.length(), words.length(), 0);
        words.setSpan(new StyleSpan(Typeface.ITALIC), first.length(), words.length(), 0);
        TextView title = text(words, size, ink);
        title.setTypeface(Typeface.SERIF);
        title.setLetterSpacing(-0.035f);
        ViewCompat.setAccessibilityHeading(title, true);
        return title;
    }

    Button action(String label, boolean primary, Runnable fn) {
        Button button = new Button(app);
        button.setAllCaps(false);
        button.setText(label);
        button.setTextSize(16);
        button.setMinHeight(dp(50));
        button.setMinWidth(dp(48));
        button.setStateListAnimator(null);
        button.setTextColor(primary ? paper : ink);
        button.setTypeface(Typeface.create("sans-serif-medium", Typeface.NORMAL));
        pressable(button, primary ? ink : surface, 36, primary ? 0 : border, fn);
        button.setPadding(dp(12), dp(10), dp(12), dp(10));
        return button;
    }

    void enable(View view, boolean enabled) {
        view.setEnabled(enabled);
        view.setAlpha(enabled ? 1f : .52f);
    }

    Button link(String label, Runnable fn) {
        Button button = action(label, false, fn);
        pressable(button, Color.TRANSPARENT, 28, 0, fn);
        button.setPadding(dp(10), dp(8), dp(10), dp(8));
        button.setMinHeight(dp(48));
        button.setTextColor(accent);
        button.setTextSize(14);
        return button;
    }

    EditText field(String hint, int inputType) {
        EditText edit = new EditText(app);
        edit.setSaveEnabled(false);
        edit.setSingleLine(true);
        edit.setHint(hint);
        edit.setContentDescription(hint);
        edit.setTextColor(ink);
        edit.setHintTextColor(muted);
        edit.setTextSize(16);
        edit.setInputType(InputType.TYPE_CLASS_TEXT | inputType);
        edit.setMinHeight(dp(54));
        StateListDrawable outline = new StateListDrawable();
        outline.addState(new int[]{android.R.attr.state_focused}, shape(surface, 17, accent));
        outline.addState(new int[]{}, shape(surface, 17, border));
        edit.setBackground(outline);
        edit.setPadding(dp(16), dp(12), dp(16), dp(12));
        return edit;
    }

    void watch(EditText field, Consumer<String> fn) {
        field.addTextChangedListener(new TextWatcher() {
            @Override public void beforeTextChanged(CharSequence s, int start, int count, int after) {}
            @Override public void onTextChanged(CharSequence s, int start, int before, int count) {}
            @Override public void afterTextChanged(Editable s) { fn.accept(s.toString()); }
        });
    }

    void header(String title) {
        LinearLayout bar = row();
        ImageView logo = new ImageView(app);
        logo.setImageResource(R.drawable.logo);
        bar.addView(logo, dp(40), dp(40));
        TextView name = text(title, 21, ink);
        name.setTypeface(Typeface.SERIF, Typeface.BOLD);
        name.setLetterSpacing(-0.03f);
        flex(bar, name);
        if (model.page == ReaderModel.Page.COMPOSE) {
            bar.addView(link("Account", () -> {
                app.hideKeyboard();
                model.open(ReaderModel.Page.ACCOUNT);
                model.refresh();
            }));
        } else if (model.page != ReaderModel.Page.SIGN_IN) {
            bar.addView(link(model.page == ReaderModel.Page.READING ? "Stop" : "Done", () -> {
                app.hideKeyboard();
                model.open(ReaderModel.Page.COMPOSE);
            }));
        }
        line(bar, 0);
    }

    void message() {
        if (model.message == null) return;
        TextView issue = centered(model.message, 14, error);
        issue.setAccessibilityLiveRegion(View.ACCESSIBILITY_LIVE_REGION_POLITE);
        line(issue, 12);
    }

    void legal() {
        LinearLayout links = row();
        links.setGravity(Gravity.CENTER);
        links.addView(link("Privacy policy", () -> app.browser(Service.ORIGIN + "/privacy")));
        links.addView(link("Terms of use", () -> app.browser(Service.ORIGIN + "/terms")));
        line(links, 4);
    }
}
