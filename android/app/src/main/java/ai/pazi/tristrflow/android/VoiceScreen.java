package ai.pazi.tristrflow.android;

import android.graphics.Color;
import android.graphics.Typeface;
import android.text.InputType;
import android.view.View;
import android.view.ViewGroup;
import android.widget.BaseAdapter;
import android.widget.Button;
import android.widget.EditText;
import android.widget.LinearLayout;
import android.widget.ListView;
import android.widget.TextView;

import androidx.core.view.ViewCompat;

import java.util.ArrayList;
import java.util.List;
import java.util.Locale;

final class VoiceScreen extends Screen {
    private final List<Object> rows = new ArrayList<>();
    private final Adapter adapter = new Adapter();

    VoiceScreen(MainActivity app, ReaderModel model) { super(app, model); }

    @Override View create() {
        header("Voices");
        if (!compact()) line(text("Less expensive voices double your reading time. Previews use credits.", 14, muted), 8);
        EditText search = field("Find a voice", InputType.TYPE_TEXT_FLAG_NO_SUGGESTIONS);
        search.setText(model.filter);
        search.setSelection(model.filter.length());
        line(search, 12);
        message();
        ListView list = new ListView(app);
        list.setDivider(null);
        list.setAdapter(adapter);
        list.setSelector(android.R.color.transparent);
        list.setItemsCanFocus(true);
        add(column, list, FILL, 0, 1, 8, 0);
        watch(search, query -> {
            model.filter = query;
            filter();
            list.setSelection(0);
        });
        filter();
        return column;
    }

    private void filter() {
        String search = model.filter.trim().toLowerCase(Locale.ROOT);
        rows.clear();
        for (boolean recommended : new boolean[]{true, false}) {
            boolean heading = false;
            for (Service.Voice v : model.voices) {
                if (recommended != v.recommended() ||
                        !(v.name() + " " + v.price() + " " + v.description()).toLowerCase(Locale.ROOT).contains(search)) continue;
                if (!heading) rows.add(recommended ? "Recommended" : "More voices");
                heading = true;
                rows.add(v);
            }
        }
        if (rows.isEmpty()) rows.add("No voices found");
        adapter.notifyDataSetChanged();
    }

    @Override void progress() {
        if (!java.util.Objects.equals(adapter.preview, model.activePreview)) {
            adapter.preview = model.activePreview;
            adapter.notifyDataSetChanged();
        }
    }

    private final class Adapter extends BaseAdapter {
        String preview;
        @Override public int getCount() { return rows.size(); }
        @Override public Object getItem(int position) { return rows.get(position); }
        @Override public long getItemId(int position) { return position; }
        @Override public boolean isEnabled(int index) { return rows.get(index) instanceof Service.Voice; }
        @Override public boolean areAllItemsEnabled() { return false; }

        @Override public View getView(int i, View convert, ViewGroup parent) {
            Object value = rows.get(i);
            if (value instanceof String label) {
                TextView heading = text(label, 22, ink);
                heading.setTypeface(Typeface.SERIF);
                heading.setPadding(dp(4), dp(14), 0, dp(9));
                ViewCompat.setAccessibilityHeading(heading, true);
                return heading;
            }
            Service.Voice voice = (Service.Voice) value;
            boolean selected = voice.equals(model.voice);
            boolean playing = voice.id().equals(model.activePreview);
            LinearLayout container = stack();
            container.setPadding(0, 0, 0, dp(8));
            LinearLayout card = row();
            card.setBackground(shape(selected ? wash : surface, 18, selected ? accent : border));
            card.setPadding(dp(4), dp(3), dp(10), dp(3));
            LinearLayout choose = stack();
            pressable(choose, Color.TRANSPARENT, 15, 0, () -> {
                app.hideKeyboard();
                model.choose(voice);
            });
            choose.setSelected(selected);
            choose.setPadding(dp(12), dp(10), dp(8), dp(10));
            TextView title = text((selected ? "✓  " : "") + voice.name(), 16, ink);
            title.setTypeface(Typeface.create("sans-serif-medium", Typeface.NORMAL));
            choose.addView(title);
            choose.addView(text(voice.price(), 13, accent));
            flex(card, choose);
            Button button = link(playing ? "Stop" : "Preview", () -> model.speak(voice, true));
            button.setContentDescription((playing ? "Stop preview of " : "Preview ") + voice.name());
            card.addView(button);
            container.addView(card);
            return container;
        }
    }
}
