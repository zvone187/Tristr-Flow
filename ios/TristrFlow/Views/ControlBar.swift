import SwiftUI

/// Progress, times, play/pause and the ‹ speed › stepper under the text.
struct ControlBar: View {
    @Environment(ReadingSession.self) private var session
    @Environment(AppSettings.self) private var settings
    let voice: Voice

    var body: some View {
        VStack(spacing: 10) {
            ProgressView(value: min(session.currentTime, total), total: total)
                .tint(Theme.accent)
                .accessibilityHidden(true)

            HStack {
                Text(Self.clock(session.currentTime))
                    .accessibilityIdentifier("currentTime")
                    .accessibilityValue(String(format: "%.2f", session.currentTime))
                Spacer()
                Text(status)
                    .foregroundStyle(Theme.muted)
                    .multilineTextAlignment(.center)
                    .accessibilityIdentifier("status")
                Spacer()
                // "+" while more audio is still streaming in.
                Text(Self.clock(session.duration) + (session.isComplete ? "" : "+"))
                    .accessibilityIdentifier("duration")
                    .accessibilityValue(session.isComplete ? "complete" : "streaming")
            }
            .font(.footnote.monospacedDigit())

            ViewThatFits(in: .horizontal) {
                HStack(spacing: 8) {
                    speedControl.frame(maxWidth: .infinity, alignment: .leading)
                    playButton
                    replayButton.frame(maxWidth: .infinity, alignment: .trailing)
                }
                VStack {
                    HStack { playButton; replayButton }
                    speedControl
                }
            }
        }
        .padding(.horizontal, 20)
        .padding(.top, 12)
        .padding(.bottom, 6)
        .foregroundStyle(Theme.text)
        .background(Theme.surface.ignoresSafeArea(edges: .bottom))
        .overlay(alignment: .top) { Divider() }
    }

    private var total: Double { max(session.duration, 0.01) }

    private var speedControl: some View {
        SpeedControl(speed: session.speed) { value in
            session.setSpeed(value)
            settings.speed = value
        }
    }

    private var replayButton: some View {
        Button {
            let target = max(0, session.currentTime - 10)
            session.seek(toWord: session.timeline?.wordIndex(at: target) ?? 0)
        } label: {
            Image(systemName: "gobackward.10").font(.title2)
                .frame(width: 48, height: 48)
                .background(Theme.soft, in: Circle())
        }
        .disabled(session.currentTime <= 0 || session.generatedWords == 0)
        .accessibilityLabel("Replay the last 10 seconds")
        .accessibilityIdentifier("replayTenSeconds")
    }

    private var playButton: some View {
        Button {
            session.togglePlay()
        } label: {
            ZStack {
                Circle().fill(Theme.text)
                if session.phase == .preparing {
                    ProgressView().tint(Theme.background)
                } else {
                    Image(systemName: session.phase == .playing ? "pause.fill" : "play.fill")
                        .font(.system(size: 24, weight: .bold))
                        .foregroundStyle(Theme.background)
                        .offset(x: session.phase == .playing ? 0 : 2)
                }
            }
            .frame(width: 64, height: 64)
            .shadow(color: .black.opacity(0.1), radius: 5, y: 2)
        }
        .buttonStyle(.plain)
        .accessibilityIdentifier("playPause")
        .accessibilityLabel(session.phase == .playing || session.phase == .preparing ? "Pause" : "Play")
    }

    private var status: String {
        if let notice = session.notice { return notice }
        if session.isBuffering { return "Buffering…" }
        switch session.phase {
        case .preparing: return "Preparing…"
        case .playing: return voice.shortName
        case .paused: return "Paused"
        case .finished: return "Done. Tap a word to replay."
        default: return ""
        }
    }

    static func clock(_ seconds: Double) -> String {
        let s = max(0, Int(seconds.rounded(.down)))
        return String(format: "%d:%02d", s / 60, s % 60)
    }
}

/// The playback speeds match the desktop reader.
struct SpeedControl: View {
    let speed: Double
    let onChange: (Double) -> Void

    private let steps = AppSettings.speedSteps
    private var index: Int {
        steps.enumerated().min(by: { abs($0.element - speed) < abs($1.element - speed) })?.offset ?? 1
    }

    var body: some View {
        HStack(spacing: 0) {
            Button { onChange(steps[max(0, index - 1)]) } label: {
                Image(systemName: "chevron.left").frame(width: 44, height: 44)
            }
            .disabled(index == 0)
            .accessibilityLabel("Slower")
            .accessibilityIdentifier("slower")

            Text(Self.label(speed))
                .font(.subheadline.weight(.semibold).monospacedDigit())
                .frame(minWidth: 44)
                .accessibilityIdentifier("speed")

            Button { onChange(steps[min(steps.count - 1, index + 1)]) } label: {
                Image(systemName: "chevron.right").frame(width: 44, height: 44)
            }
            .disabled(index == steps.count - 1)
            .accessibilityLabel("Faster")
            .accessibilityIdentifier("faster")
        }
        .background(Capsule().fill(Theme.soft))
    }

    static func label(_ speed: Double) -> String { String(format: "%g×", speed) }
}
