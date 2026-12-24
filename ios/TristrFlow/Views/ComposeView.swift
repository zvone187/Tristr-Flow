import SwiftUI

struct ComposeView: View {
    @Binding var draft: String
    let onRead: () -> Void
    let chooseVoice: () -> Void
    @Environment(AppSettings.self) private var settings
    @Environment(AccountSession.self) private var account
    @Environment(\.verticalSizeClass) private var verticalSize
    @Environment(\.dynamicTypeSize) private var typeSize
    @FocusState private var editing: Bool

    var body: some View {
        GeometryReader { area in
            ScrollView {
                VStack(spacing: compact ? 8 : 16) {
                    if !editing {
                        voiceButton
                    }
                    editor
                    readAction
                }
                .frame(minHeight: area.size.height)
                .frame(maxWidth: 680)
                .frame(maxWidth: .infinity)
            }
            .scrollBounceBehavior(.basedOnSize)
            .scrollDismissesKeyboard(.interactively)
        }
        .padding(.horizontal, compact ? 12 : 20)
        .padding(.vertical, compact ? 6 : 12)
    }

    private var compact: Bool { editing || verticalSize == .compact }

    private var voiceButton: some View {
        Button(action: chooseVoice) {
            HStack(spacing: 8) {
                VoiceSummary(voice: settings.voice)
                Image(systemName: "chevron.up.chevron.down")
                    .font(.subheadline.weight(.semibold))
                    .foregroundStyle(Theme.muted)
            }
            .padding(.horizontal, 14)
            .padding(.vertical, 10)
            .paperCard()
        }
        .buttonStyle(.plain)
        .accessibilityLabel("Choose voice, \(settings.voice.name), \(settings.voice.priceLabel)")
        .accessibilityIdentifier("chooseVoice")
    }

    private var editor: some View {
        VStack(spacing: 0) {
            ZStack(alignment: .topLeading) {
                TextEditor(text: $draft)
                    .focused($editing)
                    .font(.body)
                    .foregroundStyle(Theme.text)
                    .scrollContentBackground(.hidden)
                    .privacySensitive()
                    .padding(10)
                    .accessibilityLabel("Text to read aloud")
                    .accessibilityIdentifier("composeEditor")
                if draft.isEmpty {
                    Text("Paste or type the text you want to hear…")
                        .font(.body)
                        .foregroundStyle(Theme.muted)
                        .padding(.horizontal, 15)
                        .padding(.vertical, 18)
                        .allowsHitTesting(false)
                        .accessibilityHidden(true)
                }
            }
            .frame(minHeight: compact ? 94 : 170, maxHeight: .infinity)
            Divider()
            HStack(spacing: 14) {
                // A native PasteButton avoids unsolicited clipboard access.
                PasteButton(payloadType: String.self) { strings in
                    let text = strings.joined(separator: "\n")
                    DispatchQueue.main.async {
                        draft = text
                        if !text.isEmpty { ProductAnalytics.shared.capture(.textPasted) }
                    }
                }
                .labelStyle(.titleAndIcon)
                .buttonBorderShape(.capsule)
                .tint(Theme.accent)
                .accessibilityIdentifier("paste")

                if !draft.isEmpty {
                    Button("Clear", role: .destructive) { draft = "" }
                }
                Spacer(minLength: 0)
                if !typeSize.isAccessibilitySize {
                    Text(wordCount)
                        .font(.footnote.monospacedDigit())
                        .foregroundStyle(Theme.muted)
                }
                if editing {
                    Button("Done") { editing = false }
                        .fontWeight(.medium)
                }
            }
            .frame(minHeight: 50)
            .font(.subheadline)
            .padding(.horizontal, 12)
            .padding(.vertical, 3)
        }
        .paperCard(focused: editing)
    }

    private var readAction: some View {
        VStack(spacing: 10) {
            if let profile = account.profile {
                HStack(spacing: 6) {
                    Image(systemName: "clock").accessibilityHidden(true)
                    Text(profile.balanceLabel(for: settings.voice))
                        .accessibilityIdentifier("editorBalance")
                    Text("with \(settings.voice.shortName)").lineLimit(1)
                }
                .font(.subheadline)
                .foregroundStyle(Theme.muted)
            }
            Button {
                editing = false
                onRead()
            } label: {
                Label("Read aloud", systemImage: "play.fill")
            }
            .buttonStyle(PrimaryAction())
            .disabled(draft.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty)
            .accessibilityIdentifier("readAloud")
            if !editing {
                Text("Reading uses credits and shares your text with Tristr Flow and its speech provider.")
                    .font(.footnote)
                    .multilineTextAlignment(.center)
                    .foregroundStyle(Theme.muted)
            }
        }
    }

    private var wordCount: String {
        let n = draft.split(whereSeparator: { $0.isWhitespace }).count
        return n == 1 ? "1 word" : "\(n.formatted()) words"
    }
}
