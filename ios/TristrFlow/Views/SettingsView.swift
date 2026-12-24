import SwiftUI

struct SettingsView: View {
    @Environment(AppSettings.self) private var settings
    @Environment(ReadingSession.self) private var session
    @Environment(AccountSession.self) private var account
    @Environment(\.dismiss) private var dismiss

    var body: some View {
        @Bindable var settings = settings
        NavigationStack {
            Form {
                Section {
                    accountDetails
                    Button("Sign out") {
                        session.stop()
                        account.signOut()
                        dismiss()
                    }
                    .accessibilityIdentifier("signOut")
                }
                .listRowBackground(Theme.surface)

                Section {
                    NavigationLink { VoicePicker() } label: {
                        VoiceSummary(voice: settings.voice)
                    }
                    .accessibilityIdentifier("chooseVoice")

                    if !settings.voice.lessExpensive {
                        Picker("Delivery", selection: $settings.stability) {
                            ForEach(AppSettings.stabilities, id: \.value) { Text($0.label).tag($0.value) }
                        }
                    }
                    Picker("Speed", selection: $settings.speed) {
                        ForEach(AppSettings.speedSteps, id: \.self) { Text(SpeedControl.label($0)).tag($0) }
                    }
                    .onChange(of: settings.speed) { _, value in
                        if session.isActive { session.setSpeed(value) }
                    }

                    VStack(alignment: .leading) {
                        LabeledContent("Text size", value: "\(Int(settings.fontSize)) pt")
                            .monospacedDigit()
                        Slider(value: $settings.fontSize, in: 15...32, step: 1,
                               onEditingChanged: settings.fontSizeEditingChanged)
                            .accessibilityLabel("Text size")
                            .accessibilityValue("\(Int(settings.fontSize)) points")
                    }
                } header: {
                    sectionTitle("Reading")
                } footer: {
                    if session.isActive {
                        Text("Voice and delivery changes apply to your next read.")
                    }
                }
                .listRowBackground(Theme.surface)

                Section {
                    if settings.speechConsent {
                        Button("Revoke text sharing") {
                            if session.isActive { session.stop() }
                            settings.speechConsent = false
                        }
                        .accessibilityIdentifier("speechConsent")
                        .accessibilityHint("Stops reading and asks permission again before your next read.")
                    }
                    Link(destination: Theme.privacy) { linkLabel("Privacy policy") }
                    Link(destination: Theme.terms) { linkLabel("Terms of use") }
                    Link(destination: Theme.deleteAccount) { linkLabel("Delete account") }
                        .accessibilityIdentifier("deleteAccount")
                } header: {
                    sectionTitle("Account & privacy")
                } footer: {
                    Text(settings.speechConsent
                        ? "Revoking text sharing stops the current read. You’ll be asked again before the next one."
                        : "You’ll be asked before your text is shared for speech.")
                }
                .listRowBackground(Theme.surface)
            }
            .scrollContentBackground(.hidden)
            .background(Theme.background)
            .navigationTitle("Settings")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .confirmationAction) {
                    Button("Done") { dismiss() }.accessibilityIdentifier("done")
                }
            }
            .task { await account.refreshProfile() }
            .onDisappear { settings.fontSizeEditingChanged(false) }
        }
        .tint(Theme.accent)
    }

    private var accountDetails: some View {
        VStack(alignment: .leading, spacing: 10) {
            if let email = account.email {
                Label(email, systemImage: "person.crop.circle")
                    .font(.subheadline)
                    .foregroundStyle(Theme.muted)
                    .privacySensitive()
            }
            if let profile = account.profile {
                ViewThatFits(in: .horizontal) {
                    HStack { balance(profile); Spacer(); plan(profile) }
                    VStack(alignment: .leading) { plan(profile); balance(profile) }
                }
                if let left = profile.charactersLeft, let included = profile.charactersPerPeriod,
                   included > 0, (0...included).contains(left) {
                    ProgressView(value: Double(left), total: Double(included))
                        .accessibilityLabel("Credits remaining")
                }
                if let remaining = profile.characters(for: settings.voice) {
                    Text("\(remaining.formatted()) \(remaining == 1 ? "character" : "characters") left with \(settings.voice.shortName)")
                        .font(.subheadline)
                }
                Text("Less expensive voices give you twice the reading time for the same credits.")
                    .font(.footnote)
                    .foregroundStyle(Theme.muted)
            } else {
                Button("Check reading balance") { Task { await account.refreshProfile() } }
                    .buttonStyle(.borderless)
            }
        }
        .padding(.vertical, 8)
    }

    private func plan(_ profile: ServiceAccount) -> some View {
        Text("\(profile.plan.capitalized) plan")
            .font(.caption.weight(.semibold))
            .foregroundStyle(Theme.accent)
            .padding(.horizontal, 10).padding(.vertical, 5)
            .background(Theme.tint, in: Capsule())
    }

    private func balance(_ profile: ServiceAccount) -> some View {
        Text(profile.balanceLabel(for: settings.voice))
            .font(.system(.title2, design: .serif, weight: .semibold))
            .foregroundStyle(Theme.text)
            .accessibilityIdentifier("readingBalance")
    }

    private func sectionTitle(_ title: String) -> some View {
        Text(title).textCase(nil)
            .font(.system(.title3, design: .serif, weight: .semibold))
            .foregroundStyle(Theme.text)
    }

    private func linkLabel(_ title: String) -> some View {
        HStack {
            Text(title)
            Spacer()
            Image(systemName: "arrow.up.right").font(.caption).accessibilityHidden(true)
        }
    }
}

extension ServiceAccount {
    func characters(for voice: Voice) -> Int? {
        voice.lessExpensive ? lessExpensiveCharactersLeft ?? charactersLeft : charactersLeft
    }

    func balanceLabel(for voice: Voice) -> String {
        let minutes = voice.lessExpensive ? lessExpensiveMinutesLeft ?? minutesLeft : minutesLeft
        if minutes > 0 { return "About \(minutes.formatted()) min left" }
        if let left = characters(for: voice), left > 0 { return "< 1 min left" }
        return "0 min left"
    }
}

struct VoiceSummary: View {
    let voice: Voice

    var body: some View {
        HStack(spacing: 12) {
            Image(systemName: "waveform")
                .font(.headline)
                .foregroundStyle(Theme.accent)
                .frame(width: 40, height: 40)
                .background(Theme.tint, in: Circle())
                .accessibilityHidden(true)
            VStack(alignment: .leading, spacing: 4) {
                Text(voice.name).font(.subheadline.weight(.semibold)).foregroundStyle(Theme.text)
                    .fixedSize(horizontal: false, vertical: true)
                Text(voice.priceLabel).font(.footnote).foregroundStyle(Theme.muted)
            }
            Spacer(minLength: 0)
        }
        .padding(.vertical, 4)
    }
}
