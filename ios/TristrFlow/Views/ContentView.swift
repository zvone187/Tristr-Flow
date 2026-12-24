import SwiftUI

struct ContentView: View {
    @Environment(ReadingSession.self) private var session
    @Environment(AppSettings.self) private var settings
    @Environment(AccountSession.self) private var account
    @State private var draft = ""
    @State private var showingSettings = false
    @State private var choosingVoice = false
    @State private var requestingConsent = false
    @State private var readingVoice = Voice.fallback
    @Environment(\.scenePhase) private var scenePhase

    var body: some View {
        NavigationStack {
            Group {
                switch account.phase {
                case .restoring:
                    ProgressView("Checking your sign-in…")
                case .restoreFailed, .signOutFailed:
                    ContentUnavailableView {
                        Label("Account unavailable", systemImage: "person.crop.circle.badge.exclamationmark")
                    } description: {
                        Text(account.message ?? "Try connecting again.")
                    } actions: {
                        if account.phase == .restoreFailed {
                            Button("Retry") { Task { await account.restore() } }
                                .buttonStyle(.borderedProminent)
                        }
                        Button("Sign Out") { account.signOut() }
                    }
                case .signedOut, .signingIn:
                    SignInView()
                case .signedIn:
                    if session.isActive {
                        ReaderScreen(voice: readingVoice, onRetry: read, onOpenSettings: { showingSettings = true })
                    } else {
                        ComposeView(draft: $draft, onRead: read, chooseVoice: { choosingVoice = true })
                    }
                }
            }
            .frame(maxWidth: .infinity, maxHeight: .infinity)
            .background(Theme.background.ignoresSafeArea())
            .navigationTitle("Tristr Flow")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .principal) { Wordmark() }
                if account.phase == .signedIn && session.isActive {
                    ToolbarItem(placement: .topBarLeading) {
                        Button("Edit") { session.stop() }
                            .accessibilityIdentifier("editText")
                    }
                }
                if account.phase == .signedIn {
                    ToolbarItem(placement: .topBarTrailing) {
                        Button { showingSettings = true } label: { Image(systemName: "gearshape") }
                            .accessibilityLabel("Settings")
                            .accessibilityIdentifier("settings")
                    }
                }
            }
            .sheet(isPresented: $showingSettings) { SettingsView() }
            .sheet(isPresented: $choosingVoice) {
                NavigationStack {
                    VoicePicker()
                        .toolbar {
                            ToolbarItem(placement: .confirmationAction) {
                                Button("Done") { choosingVoice = false }
                            }
                        }
                }
            }
            .sheet(isPresented: $requestingConsent) {
                SpeechConsentView(voice: settings.voice) {
                    requestingConsent = false
                    settings.speechConsent = true
                    read()
                }
            }
        }
        .task { await account.restore() }
        .onChange(of: screenEvent, initial: true) { _, event in
            if let event { ProductAnalytics.shared.capture(event) }
        }
        .onChange(of: account.phase, initial: true) { old, new in
            if new == .signedOut { settings.speechConsent = false }
            guard old == .signedIn, new != .signedIn else { return }
            showingSettings = false
            choosingVoice = false
            requestingConsent = false
            draft = ""
        }
        .onChange(of: session.isActive) { _, active in
            if !active { Task { await account.refreshProfile() } }
        }
        .onChange(of: scenePhase) { _, phase in
            if phase == .active { Task { await account.refreshProfile() } }
        }
    }

    private var screenEvent: ProductEvent? {
        switch account.phase {
        case .signedOut, .signingIn:
            return .screenViewed(.signIn)
        case .signedIn:
            if showingSettings || choosingVoice { return .screenViewed(.settings) }
            return .screenViewed(session.isActive ? .reader : .compose)
        case .restoring, .restoreFailed, .signOutFailed:
            return nil
        }
    }

    private func read() {
        guard let token = account.token else { return }
        guard settings.speechConsent else {
            requestingConsent = true
            return
        }
        readingVoice = settings.voice
        session.start(text: draft, settings: settings, token: token, onUnauthorized: { account.invalidate(token: $0) })
    }
}

/// The text with the karaoke highlight, plus the transport controls.
struct ReaderScreen: View {
    @Environment(ReadingSession.self) private var session
    @Environment(AppSettings.self) private var settings
    let voice: Voice
    let onRetry: () -> Void
    let onOpenSettings: () -> Void

    var body: some View {
        VStack(spacing: 0) {
            if case .failed(let message) = session.phase {
                ContentUnavailableView {
                    Label("Couldn't read this aloud", systemImage: "exclamationmark.triangle")
                } description: {
                    Text(message)
                } actions: {
                    Button("Try again", action: onRetry).buttonStyle(.borderedProminent).tint(Theme.accent)
                    Button("Settings", action: onOpenSettings)
                }
                .accessibilityIdentifier("failure")
            } else if let timeline = session.timeline {
                ReaderTextView(
                    timeline: timeline,
                    currentWord: session.currentWord,
                    generatedWords: session.generatedWords,
                    followToken: session.followToken,
                    fontSize: settings.fontSize,
                    onTapWord: { session.seek(toWord: $0) }
                )
                ControlBar(voice: voice)
            }
        }
        .frame(maxWidth: 760)
    }
}

private struct SpeechConsentView: View {
    @Environment(\.dismiss) private var dismiss
    let voice: Voice
    let onContinue: () -> Void

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 16) {
                Image(systemName: "lock.shield")
                    .font(.largeTitle).foregroundStyle(Theme.accent)
                    .accessibilityHidden(true)
                Text("Share text for speech?")
                    .font(.system(.title, design: .serif, weight: .semibold))
                    .accessibilityAddTraits(.isHeader)
                Text("When you tap Read aloud, Tristr Flow sends your text to ElevenLabs or Fish Audio to generate speech. Your choice of voice determines which provider receives it.")
                Text("\(voice.shortName) uses \(voice.lessExpensive ? "Fish Audio" : "ElevenLabs"). Reading uses your account credits.")
                Text("This permission applies to both providers. Revoke it anytime in Settings.")
                    .font(.subheadline).foregroundStyle(Theme.muted)
                Link("Privacy policy", destination: Theme.privacy)
                    .frame(minHeight: 44)
                Button("Continue", action: onContinue)
                    .buttonStyle(PrimaryAction())
                    .accessibilityIdentifier("continueReading")
                Button("Cancel") { dismiss() }
                    .frame(maxWidth: .infinity, minHeight: 44)
                    .accessibilityIdentifier("cancelReading")
            }
            .frame(maxWidth: 480)
            .padding(24)
        }
        .background(Theme.background)
        .presentationDetents([.height(580), .large])
        .presentationDragIndicator(.visible)
    }
}
