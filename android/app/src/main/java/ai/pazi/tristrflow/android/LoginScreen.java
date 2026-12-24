package ai.pazi.tristrflow.android;

import android.graphics.Color;
import android.graphics.drawable.Drawable;
import android.text.InputType;
import android.view.Gravity;
import android.view.View;
import android.view.inputmethod.EditorInfo;
import android.widget.Button;
import android.widget.EditText;
import android.widget.ImageView;
import android.widget.LinearLayout;
import android.widget.ProgressBar;
import android.widget.TextView;

final class LoginScreen extends Screen {
    LoginScreen(MainActivity app, ReaderModel model) { super(app, model); }

    @Override View create() {
        column.setGravity(Gravity.CENTER);
        if (model.page == ReaderModel.Page.STARTING) {
            line(new ProgressBar(app), 0);
            line(centered("Tristr Flow", 18, ink), 16);
            return column;
        }
        if (model.page == ReaderModel.Page.RETRY) {
            line(headline("Welcome ", "back." , 31), 0);
            message();
            line(action("Try again", true, () -> model.restore(null)), 16);
            line(link("Sign out", () -> model.signOut(false)), 4);
            return scroll();
        }

        if (!compact()) {
            header("Tristr Flow");
            ImageView image = new ImageView(app);
            image.setImageResource(R.drawable.lake);
            image.setScaleType(ImageView.ScaleType.CENTER_CROP);
            image.setBackground(shape(surface, 22, 0));
            image.setClipToOutline(true);
            add(column, image, FILL, dp(Math.min(140,
                    app.getResources().getConfiguration().screenHeightDp / 6)), 0, 12, 0);
        }
        TextView title = headline("Your text, ", "out loud.", narrow() ? 28 : 33);
        title.setGravity(Gravity.CENTER);
        line(title, 14);

        LinearLayout modes = row();
        modes.setPadding(dp(4), dp(4), dp(4), dp(4));
        modes.setBackground(shape(wash, 26, 0));
        flex(modes, choice("Sign in", false));
        flex(modes, choice("Create account", true));
        line(modes, 18);

        Button google = action("Continue with Google", false, () -> {
            app.hideKeyboard();
            model.google();
        });
        Drawable mark = app.getDrawable(R.drawable.google_g);
        if (mark != null) {
            mark.setBounds(0, 0, dp(20), dp(20));
            google.setCompoundDrawablesRelative(mark, null, null, null);
            google.setCompoundDrawablePadding(dp(8));
            google.setPadding(dp(22), dp(10), dp(22), dp(10));
        }
        enable(google, !model.busy);
        line(google, 18);
        LinearLayout divider = row();
        for (int i = 0; i < 2; i++) {
            View rule = new View(app);
            rule.setBackgroundColor(border);
            add(divider, rule, 0, dp(1), 1f, 0, 0);
            if (i == 0) divider.addView(centered("    or use email    ", 13, muted));
        }
        line(divider, 14);

        EditText email = field("Email", InputType.TYPE_TEXT_VARIATION_EMAIL_ADDRESS);
        email.setAutofillHints(View.AUTOFILL_HINT_USERNAME);
        email.setText(model.address);
        watch(email, value -> model.address = value);
        email.setImeOptions(EditorInfo.IME_ACTION_NEXT);
        email.setEnabled(!model.busy);
        line(email, 14);

        EditText password = field(model.signup ? "Password (8+ characters)" : "Password",
                InputType.TYPE_TEXT_VARIATION_PASSWORD);
        password.setAutofillHints(View.AUTOFILL_HINT_PASSWORD);
        password.setImeOptions(EditorInfo.IME_ACTION_DONE);
        password.setEnabled(!model.busy);
        line(password, 10);
        message();
        Runnable send = () -> {
            app.hideKeyboard();
            model.password(password.getText().toString());
            password.getText().clear();
        };
        Button submit = action(model.busy ? "Please wait…" : model.signup ?
                "Create account" : "Sign in", true, send);
        enable(submit, !model.busy);
        password.setOnEditorActionListener((view, action, key) -> {
            if (action != EditorInfo.IME_ACTION_DONE) return false;
            send.run();
            return true;
        });
        line(submit, 14);
        line(centered("Use the same account on your phone, Mac and the web.", 13, muted), 16);
        legal();
        return scroll();
    }

    private Button choice(String label, boolean create) {
        Runnable select = () -> {
            if (model.signup == create) return;
            model.signup = create;
            model.open(ReaderModel.Page.SIGN_IN);
        };
        boolean active = model.signup == create;
        Button button = link(label, select);
        button.setSelected(active);
        button.setEnabled(!model.busy);
        button.setTextColor(active ? ink : muted);
        pressable(button, active ? surface : Color.TRANSPARENT, 24, 0, select);
        return button;
    }
}
