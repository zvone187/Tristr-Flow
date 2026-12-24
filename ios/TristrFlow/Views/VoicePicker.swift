import SwiftUI

struct VoicePicker: View {
    @Environment(AppSettings.self) private var settings
    @Environment(ReadingSession.self) private var session
    @Environment(AccountSession.self) private var account
    @Environment(\.dismiss) private var dismiss

    @State private var catalogueFailed = false
    @State private var catalogue: [Voice] = []
    @State private var previewer = VoicePreviewer()
    @State private var loading = false
    @State private var query = ""
    @State private var price: Filter = .all

    private enum Filter: String, CaseIterable {
        case all = "All prices"
        case less = "Less expensive"
        case more = "More expensive"

        func includes(_ voice: Voice) -> Bool {
            switch self {
            case .all: true
            case .less: voice.lessExpensive
            case .more: !voice.lessExpensive
            }
        }
    }

    var body: some View {
        let matches = filteredVoices
        let picks = matches.filter(\.recommended)
        let others = matches.filter { !$0.recommended }
        List {
            VStack(alignment: .leading, spacing: 12) {
                Text("Less expensive voices give you twice the reading time. Previews use credits.")
                    .font(.subheadline)
                    .foregroundStyle(Theme.muted)
                filters
                if loading {
                    ProgressView("Loading voices…").font(.footnote)
                } else if catalogueFailed {
                    HStack {
                        Text("Some voices are unavailable.").font(.footnote)
                        Spacer()
                        Button("Retry") { Task { await loadVoices() } }.buttonStyle(.borderless)
                    }
                }
            }
            .listRowBackground(Color.clear)
            // Inset grouped lists mask even transparent rows at their corners.
            .listRowInsets(EdgeInsets(top: 12, leading: 12, bottom: 12, trailing: 12))

            voiceSection("Recommended", voices: picks)
            voiceSection(picks.isEmpty ? "Voices" : "More voices", voices: others)
            if matches.isEmpty && !loading {
                ContentUnavailableView {
                    Label("No matching voices", systemImage: "waveform")
                } actions: {
                    Button("Clear filters") { query = ""; price = .all }
                }
                .listRowBackground(Color.clear)
            }
        }
        .scrollContentBackground(.hidden)
        .background(Theme.background)
        .scrollDismissesKeyboard(.interactively)
        .safeAreaInset(edge: .bottom) {
            if let error = previewer.error {
                Text(error).font(.footnote).foregroundStyle(.red)
                    .frame(maxWidth: .infinity).padding().background(Theme.surface)
                    .accessibilityIdentifier("previewError")
            }
        }
        .navigationTitle("Reading voice")
        .navigationBarTitleDisplayMode(.inline)
        .task(id: account.token) { await loadVoices() }
        .onChange(of: previewer.loadingID) { previous, current in
            if previous != nil && previous != current { Task { await account.refreshProfile() } }
        }
        .onDisappear { previewer.stop() }
    }

    private var filters: some View {
        HStack(spacing: 10) {
            HStack(spacing: 8) {
                Image(systemName: "magnifyingglass").foregroundStyle(Theme.muted)
                TextField("Search voices", text: $query, prompt: Text("Search voices").foregroundColor(Theme.muted))
                    .textInputAutocapitalization(.never).autocorrectionDisabled()
                    .submitLabel(.search)
                    .accessibilityIdentifier("voiceSearch")
                if !query.isEmpty {
                    Button { query = "" } label: {
                        Image(systemName: "xmark.circle.fill").foregroundStyle(Theme.muted)
                    }
                    .buttonStyle(.plain)
                    .accessibilityLabel("Clear search")
                }
            }
            .padding(.horizontal, 12).frame(minHeight: 46).paperCard(radius: 12)
            Menu {
                Picker("Price", selection: $price) {
                    ForEach(Filter.allCases, id: \.self) { Text($0.rawValue).tag($0) }
                }
            } label: {
                Label(price.rawValue, systemImage: price == .all ? "line.3.horizontal.decrease.circle" : "line.3.horizontal.decrease.circle.fill")
                    .font(.subheadline.weight(.medium))
                    .frame(minWidth: 44, minHeight: 44)
            }
            .accessibilityIdentifier("priceFilter")
        }
    }

    @ViewBuilder
    private func voiceSection(_ title: String, voices: [Voice]) -> some View {
        if !voices.isEmpty {
            Section {
                ForEach(voices) { voice in
                    let selected = voice.id == settings.voiceID
                    VoiceRow(voice: voice, selected: selected,
                             loading: previewer.loadingID == voice.id,
                             playing: previewer.playingID == voice.id) {
                        previewer.stop()
                        settings.select(voice)
                        dismiss()
                    } onPreview: {
                        guard let token = account.token else { return }
                        if session.phase == .preparing { session.togglePlay() } else { session.pause() }
                        previewer.toggle(voice, token: token, analytics: settings.analytics) { account.invalidate(token: $0) }
                    }
                    .listRowBackground(selected ? Theme.tint : Theme.surface)
                }
            } header: {
                Text(title)
                    .font(.system(.title3, design: .serif, weight: .semibold))
                    .textCase(nil)
                    .foregroundStyle(Theme.text)
                    .listRowInsets(EdgeInsets(top: 0, leading: 0, bottom: 8, trailing: 0))
            }
        }
    }

    private func loadVoices() async {
        guard let token = account.token else { return }
        loading = true
        catalogueFailed = false
        defer { loading = false }
        do {
            let result = try await ServiceClient().voices(token: token)
            guard !Task.isCancelled, account.token == token else {
                settings.analytics.capture(.voiceList(.cancelled, count: 0))
                return
            }
            catalogue = result
            if let current = result.first(where: { $0.id == settings.voiceID }), current.name != settings.voiceName {
                settings.voiceName = current.name
            }
            settings.analytics.capture(.voiceList(.success, count: voices.count))
        } catch {
            guard !Task.isCancelled, account.token == token else {
                settings.analytics.capture(.voiceList(.cancelled, count: 0))
                return
            }
            settings.analytics.capture(.voiceList(.failed, count: 0))
            if let serviceError = error as? ServiceError, case .unauthorized = serviceError {
                account.invalidate(token: token)
            } else {
                catalogueFailed = true
            }
        }
    }

    private var voices: [Voice] {
        // A unified catalogue is authoritative, including recommendation order.
        // If only the original list of lower-cost voices arrived, keep built-ins.
        var voices = catalogue
        if catalogue.allSatisfy({ $0.lessExpensive && !$0.recommended }) {
            voices = Voice.curated + catalogue
        }
        if !voices.contains(where: { $0.id == settings.voiceID }) {
            voices.append(settings.voice)
        }
        return voices
    }

    private var filteredVoices: [Voice] {
        let search = query.trimmingCharacters(in: .whitespacesAndNewlines)
        return voices.filter { voice in
            price.includes(voice)
                && (search.isEmpty || voice.name.localizedStandardContains(search)
                    || voice.detail.localizedStandardContains(search))
        }
    }
}

private struct VoiceRow: View {
    let voice: Voice
    let selected: Bool
    let loading: Bool
    let playing: Bool
    let onSelect: () -> Void
    let onPreview: () -> Void

    var body: some View {
        HStack(spacing: 12) {
            Button(action: onSelect) {
                HStack(spacing: 10) {
                    Image(systemName: selected ? "checkmark.circle.fill" : "circle")
                        .font(.title3)
                        .foregroundStyle(selected ? Theme.accent : Theme.muted)
                        .accessibilityHidden(true)
                    VStack(alignment: .leading, spacing: 4) {
                        Text(voice.name).font(.body.weight(.medium)).foregroundStyle(Theme.text)
                            .fixedSize(horizontal: false, vertical: true)
                        if !voice.detail.isEmpty {
                            Text(voice.detail).font(.caption).foregroundStyle(Theme.muted).lineLimit(2)
                        }
                        Text(voice.priceLabel)
                            .font(.caption.weight(.semibold))
                            .foregroundStyle(voice.lessExpensive ? Theme.accent : Theme.muted)
                    }
                    Spacer(minLength: 0)
                }
                .contentShape(Rectangle())
                .padding(.vertical, 4)
            }
            .buttonStyle(.plain)
            .accessibilityLabel("\(voice.name), \(voice.priceLabel)")
            .accessibilityIdentifier("voice-\(voice.id)")
            .accessibilityHint(voice.detail)
            .accessibilityAddTraits(selected ? .isSelected : [])
            Button(action: onPreview) {
                Group {
                    if loading { ProgressView() } else { Image(systemName: playing ? "stop.fill" : "play.fill") }
                }
                .foregroundStyle(Theme.accent)
                .frame(width: 44, height: 44)
                .background(selected ? Theme.surface : Theme.soft, in: Circle())
            }
            .buttonStyle(.plain)
            .accessibilityLabel(loading || playing ? "Stop preview" : "Preview \(voice.name)")
            .accessibilityIdentifier("preview-\(voice.id)")
        }
    }
}
