# Tristr Flow 🔊

Tristr Flow reads highlighted text on Mac and pasted or typed text on iPhone, iPad and Android.
Sign in to the same account with Google or email to use one balance across the apps and
the [website](https://tristr-flow-5iy7.onrender.com). Less expensive voices use half
the credits per character. Voice previews and readings follow the same pricing.

## Mobile readers

The [iOS app](ios/README.md) uses SwiftUI and the [Android app](android/README.md)
uses native Android views. Both use the system browser for Google signup and login.
The backend validates the Google identity, exchanges a single-use grant for an
independently revocable device session and streams speech. Device builds use the
production service. Keep provider credentials and store signing keys outside the apps.

Both apps use the same authenticated voice catalogue, recommendations and balance
estimates. The mobile [submission files](mobile-store/README.md) include store copy,
privacy checks and review instructions. Mobile releases have their own build numbers.
The repository's version tags publish only the Mac app.

## How it works on Mac

1. **Hotkey** — `⌃ Control + ⇧ Shift + Space` (or `⌃ Control + ⌥ Option + D`), global, works in any app.
2. **Capture** — grabs the current selection from the frontmost app, then
   restores your clipboard so nothing is lost. It first presses the app's
   **Edit → Copy** menu item via Accessibility (works in Chrome, Safari, native
   apps and is immune to held modifier keys), and falls back to a clean
   synthetic ⌘C for apps with non-standard menus. (See *Chrome note* below.)
3. **Stream speech.** Tristr Flow sends the selection to its backend with your
   desktop session. The backend calls ElevenLabs or Fish Audio, meters the
   request against your account credits and streams audio and timing data.
4. **Highlight** — a frameless always-on-top overlay plays the audio and lights
   up each word in sync, auto-scrolling as it reads.

**Controls while it's open:**
- **Play/Pause** — the ❚❚/▶ button, or the **Space** key.
- **Click any word** to jump there and play from that point (within what's been
  generated so far).
- **Scroll** freely through long text.
- **Minimize to menu bar** with the **−** button. Playback continues. Click
  the Tristr Flow menu bar icon to bring the reader back, or right-click
  the icon and choose **Stop Reading**.
- **Keep on this desktop** with the pin button. When the pin is highlighted,
  the reader stays on one Mac desktop as you swipe between Spaces. Click it
  again to follow you across desktops. Tristr Flow remembers this choice.
- **Stop** — click **✕**, press **Esc**, or press the hotkey again (hard-stops
  audio instantly, even mid-stream, and aborts the request to save credits).

### Length: effectively unlimited

There's no 5000-character limit. Long selections are split into back-to-back
streamed requests, stitched into one continuous audio timeline with the
highlight kept in sync — read whole articles.

### Formatted text & resizable window

If the selection is **formatted** (bold, italics, bullet/numbered lists, headings,
code), the overlay shows it **with that formatting** — and the karaoke highlight
maps onto the styled words. It reads the clipboard's HTML flavor, then renders it
through a strict **allowlist sanitizer** (rebuilds the DOM from a safe tag list,
drops scripts, styles and unsafe copied attributes; links become plain text) with
navigation guards and a sandboxed renderer — so HTML you copied from any page is
shown safely. The spoken text is derived from the sanitized rendering, so what's
read always matches what's shown.

Images included in selected web articles appear in their original order and fit
the pop-up width without changing their original proportions, with captions
preserved. Image sources are restricted to HTTP,
HTTPS, and embedded raster images; local file URLs and active content are dropped.
Image descriptions stay out of the spoken text. Remote images load without a
referrer and may be unavailable if their site requires a login or blocks embedding.

**Resize** the overlay by dragging its edges; the size and position are
**remembered** and restored next time it opens.

### Two triggers

`Control+Shift+Space` and `Control+Option+D` are the defaults. Choose shortcuts
in Preferences. Command+C stays available for Copy. Assigning Command+X to
reading replaces Cut while Tristr Flow is running. Use Edit > Cut instead.

Tristr Flow checks both native registrations while it is running and retries a
lost registration after sleep/unlock, periodically, and whenever the tray menu
opens. The tray shows a check or warning beside each shortcut. **Read selected
text** is the prominent fallback action; it becomes a warning action when a
shortcut or macOS Accessibility permission is unavailable. **Read clipboard
text aloud** remains a separate action and never attempts selection capture.

### Voice, stability & speed

Open **Preferences** from the menu bar or press ⌘, to change your reading settings.

- New installations start with **Hope · Your Conversational Bestie**. The
  recommendations come first. Filter by price, then preview or select a voice.
- **Stability** (Creative / Natural / Robust) — the one setting the v3 model
  actually honors. Lower = more expressive but can sound *weird/unstable*;
  higher = steadier. **If a voice sounds off, bump it to Natural or Robust.**
  Default is Natural.
- **Speed** changes the playback rate on your Mac without generating the audio again.
- Choices persist across restarts. Quick switches are also in the menu-bar menu.

> **Emotion?** In v3, emotion is steered by inline tags in the *text* (e.g.
> `[excited]`, `[whispers]`). That's for content you author — it doesn't apply to
> reading arbitrary selected text (and the tags would show up in the highlight),
> so the app reads your selection verbatim. Use **Stability** to set the overall tone.

### Chrome note

Earlier the synthetic ⌘C failed in Chrome: when the hotkey fired you were still
holding Control+Option, and macOS OR-merges those live modifiers into the
synthetic event, so Chrome received Ctrl+Opt+⌘C and ignored it (native apps are
lenient, which is why it worked elsewhere). The fix presses **Edit → Copy**
directly via the Accessibility API — no keystroke, no modifier contamination —
and only falls back to ⌘C after the held keys clear.

### Why a floating overlay (and not highlighting in-place)

macOS gives no reliable, app-agnostic way to draw on top of another app's
*actual* text (we'd need each app's accessibility geometry, which is fragile and
often unavailable). So instead the overlay shows the captured text in a
teleprompter-style panel and highlights the current word there. It works
identically no matter which app the text came from.

## First run

1. Download the [signed Apple silicon installer](https://github.com/zvone187/Tristr-Flow/releases/latest), open the DMG, and move **Tristr Flow** to **Applications**. If replacing a copy, quit it first. Open the app from Applications.
2. Choose **Sign in** or **Create account**. Tristr Flow remembers the signed-in account when you quit and reopen it. Users upgrading from a personal provider key sign in here too.
3. Enable **Tristr Flow** in **System Settings > Privacy & Security > Accessibility** when prompted. Complete setup, select text in another app, and press **Control + Shift + Space**.

Open **Preferences** to view the balance shared with your Tristr Flow account. Reads and voice previews use that balance. **Sign out** returns this Mac to the login screen. Your credits remain on your account.

If Accessibility is enabled but the app still cannot read a selection, open **Setup** from the menu bar. Expand **Already enabled in System Settings?**, select **Repair permission**, confirm, then enable the installed app again. This clears only Tristr Flow's Accessibility permission. It preserves account details, other permissions and settings. If macOS prevents the reset, remove the old entry in Accessibility settings and add the copy in Applications using **+**.

### Windows and the menu bar

When Tristr Flow is active, **Command+Q** closes all its windows and stops the reading. Your shortcuts stay available. Open windows and windows minimized to the Dock keep Tristr Flow in Command+Tab. If the reader is your only window, minimizing it to the menu bar removes Tristr Flow from Command+Tab until you restore it. To quit completely, right-click the Tristr Flow menu bar icon and choose **Quit Tristr Flow**.

### Plans and billing

Choose **Plans & Billing…** from the menu bar or **Upgrade plan** in Preferences. Free accounts can compare Basic and Pro. Choose a plan, sign in with the same account in your browser and review the plan before opening Pazi Checkout. After payment, follow the verification link in your email, then return to Preferences to refresh your balance. Subscribers can manage their plan from the same account screen.

### Updates

Open **Preferences > Account** and choose **Check for updates** below your plan. You can also choose **Check for Updates…** from the menu bar. Download the update, then use the restart button once macOS verifies it. Software updates are available on every plan.

If your copy opens a browser when you download an update, install the [latest signed DMG](https://github.com/zvone187/Tristr-Flow/releases/latest) once to get the in-app updater.

### Run from source

```bash
npm install
npm start
```

A 🔊 icon appears in the menu bar. Select text, press **⌃⇧Space**.

### macOS permissions (required once)

Reading the selection (pressing Edit → Copy / sending ⌘C) needs **Accessibility**
permission:

- **System Settings → Privacy & Security → Accessibility** → enable the app
  (or "Terminal"/"Electron" when running from source).

Development builds can have a different signing identity. Use a separate development install. Never replace the signed release with a local test build on a user's Mac.

**Read clipboard text aloud** in the menu bar is available even without Accessibility.

## Build an installable app

Use `npm run dist` for local packaging. Only distribute the Developer ID signed and notarized DMG produced by the release workflow. The version tag must match the version in package.json.

## Config

Configure development defaults for the service address, voice and shortcuts in
[.env.example](.env.example). Provider credentials belong on the backend.

### Product analytics

PostHog records operational events such as app launch, shortcut registration,
read trigger, selection-capture outcome, reading/playback lifecycle, settings,
onboarding, account-mode actions, update checks, overlay controls, voice usage,
and browser-extension reads. The full taxonomy and suggested funnels are in
[`docs/analytics.md`](docs/analytics.md).
It does **not** send selected text, clipboard contents, HTML, email addresses, or
API/service tokens, voice identifiers, URLs, or arbitrary renderer values.
The backend attributes signed-in events to the authenticated account. Before
sign-in, events use a random installation ID. Events are filtered against the
desktop catalog. Set `POSTHOG_DISABLED=true` to disable desktop analytics.

## Files

| File | Role |
| --- | --- |
| `src/main.js` | App lifecycle, global hotkey, tray, orchestration |
| `src/selection.js` | Captures the current selection via ⌘C (clipboard-safe) |
| `src/service.js` | Calls the authenticated Tristr Flow voice and TTS endpoints |
| `src/overlay.{html,css,js}` | The floating karaoke overlay |
| `src/config.js` | Loads desktop defaults and the backend address |
| `src/preload.js` | Secure IPC bridge to the overlay |
