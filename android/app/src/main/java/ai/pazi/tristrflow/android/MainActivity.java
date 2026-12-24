package ai.pazi.tristrflow.android;

import android.content.ActivityNotFoundException;
import android.content.Intent;
import android.net.Uri;
import android.os.Bundle;
import android.view.Gravity;
import android.view.View;
import android.view.inputmethod.InputMethodManager;
import android.widget.FrameLayout;
import android.widget.Toast;

import androidx.activity.ComponentActivity;
import androidx.activity.OnBackPressedCallback;
import androidx.core.graphics.Insets;
import androidx.core.view.ViewCompat;
import androidx.core.view.WindowCompat;
import androidx.core.view.WindowInsetsCompat;
import androidx.lifecycle.ViewModelProvider;

public final class MainActivity extends ComponentActivity implements ReaderModel.Observer {
    private ReaderModel model;
    private FrameLayout root;
    private Screen current;
    private final OnBackPressedCallback back = new OnBackPressedCallback(false) {
        @Override public void handleOnBackPressed() {
            hideKeyboard();
            model.open(ReaderModel.Page.COMPOSE);
        }
    };

    @Override protected void onCreate(Bundle state) {
        super.onCreate(state);
        WindowCompat.setDecorFitsSystemWindows(getWindow(), false);
        root = new FrameLayout(this);
        root.setBackgroundColor(getColor(R.color.paper));
        ViewCompat.setOnApplyWindowInsetsListener(root, (view, insets) -> {
            Insets area = insets.getInsets(WindowInsetsCompat.Type.systemBars() |
                    WindowInsetsCompat.Type.displayCutout() | WindowInsetsCompat.Type.ime());
            view.setPadding(area.left, area.top, area.right, area.bottom);
            return insets;
        });
        setContentView(root);
        boolean light = (getResources().getConfiguration().uiMode & android.content.res.Configuration.UI_MODE_NIGHT_MASK)
                    != android.content.res.Configuration.UI_MODE_NIGHT_YES;
        WindowCompat.getInsetsController(getWindow(), root).setAppearanceLightNavigationBars(light);
        WindowCompat.getInsetsController(getWindow(), root).setAppearanceLightStatusBars(light);
        getOnBackPressedDispatcher().addCallback(this, back);
        model = new ViewModelProvider(this).get(ReaderModel.class);
        if (model.page == ReaderModel.Page.STARTING) model.restore(consumeCallback(getIntent()));
    }

    private String consumeCallback(Intent intent) {
        if (!Intent.ACTION_VIEW.equals(intent.getAction())) return null;
        String link = intent.getDataString();
        setIntent(new Intent(this, MainActivity.class));
        return link;
    }

    @Override protected void onNewIntent(Intent intent) {
        super.onNewIntent(intent);
        String callback = consumeCallback(intent);
        if (callback != null && model.page == ReaderModel.Page.SIGN_IN) model.restore(callback);
    }

    @Override protected void onStart() {
        super.onStart();
        model.observer = this;
        render();
        model.refresh();
    }

    @Override protected void onStop() {
        model.observer = null;
        if (!isChangingConfigurations()) model.pause();
        super.onStop();
    }

    void browser(String url) {
        try {
            startActivity(new Intent(Intent.ACTION_VIEW, Uri.parse(url)).addCategory(Intent.CATEGORY_BROWSABLE));
        } catch (ActivityNotFoundException e) {
            Toast.makeText(this, "Open a browser to continue.", Toast.LENGTH_LONG).show();
        }
    }

    void hideKeyboard() {
        getSystemService(InputMethodManager.class).hideSoftInputFromWindow(root.getWindowToken(), 0);
    }

    @Override public void render() {
        String launch = model.browserUrl;
        model.browserUrl = null;
        back.setEnabled(switch (model.page) {
            case READING, ACCOUNT, VOICES -> true;
            default -> false;
        });
        current = switch (model.page) {
            case SIGN_IN, STARTING, RETRY -> new LoginScreen(this, model);
            case COMPOSE, ACCOUNT -> new HomeScreen(this, model);
            case READING -> new ListenScreen(this, model);
            case VOICES -> new VoiceScreen(this, model);
        };
        View page = current.create();
        root.removeAllViews();
        int max = current.dp(model.page == ReaderModel.Page.SIGN_IN ? 480 : 710);
        int width = Math.min(max, getResources().getDisplayMetrics().widthPixels);
        root.addView(page, new FrameLayout.LayoutParams(width, FrameLayout.LayoutParams.MATCH_PARENT, Gravity.CENTER));
        current.balance();
        current.progress();
        if (launch != null) browser(launch);
    }

    @Override public void playbackChanged() { current.progress(); }
    @Override public void balanceChanged() { current.balance(); }
}
