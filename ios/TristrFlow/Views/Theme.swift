import SwiftUI
import UIKit

/// Match the desktop reader's paper, warm ink and terracotta highlights.
enum Theme {
    private static func dynamic(light: UIColor, dark: UIColor) -> UIColor {
        UIColor { $0.userInterfaceStyle == .dark ? dark : light }
    }

    private static func rgb(_ r: CGFloat, _ g: CGFloat, _ b: CGFloat, _ a: CGFloat = 1) -> UIColor {
        UIColor(red: r / 255, green: g / 255, blue: b / 255, alpha: a)
    }

    static let backgroundUI = dynamic(light: rgb(252, 250, 246), dark: rgb(33, 29, 26))
    static let surfaceUI = dynamic(light: .white, dark: rgb(43, 38, 34))
    static let textUI = dynamic(light: rgb(36, 34, 30), dark: rgb(252, 246, 237))
    static let pendingTextUI = dynamic(light: rgb(117, 110, 102), dark: rgb(179, 167, 156))
    static let wordBackgroundUI = dynamic(light: rgb(255, 217, 168), dark: rgb(245, 147, 105))
    static let wordTextUI = dynamic(light: rgb(90, 50, 22), dark: rgb(38, 32, 27))
    static let sentenceBackgroundUI = dynamic(light: rgb(210, 105, 63, 0.1), dark: rgb(210, 105, 63, 0.17))

    static let background = Color(backgroundUI)
    static let surface = Color(surfaceUI)
    static let text = Color(textUI)
    static let muted = Color(dynamic(light: rgb(105, 97, 89), dark: rgb(192, 182, 170)))
    static let accent = Color(dynamic(light: rgb(175, 66, 27), dark: rgb(255, 164, 122)))
    static let tint = Color(dynamic(light: rgb(251, 233, 216), dark: rgb(75, 48, 36)))
    static let border = Color(dynamic(light: rgb(228, 222, 213), dark: rgb(73, 65, 58)))
    static let soft = Color(dynamic(light: rgb(243, 239, 232), dark: rgb(56, 50, 44)))

    static let lake = NSDataAsset(name: "Lake").flatMap { UIImage(data: $0.data) }
    static let privacy = URL(string: "https://tristr-flow-5iy7.onrender.com/privacy")!
    static let terms = URL(string: "https://tristr-flow-5iy7.onrender.com/terms")!
    static let deleteAccount = URL(string: "https://tristr-flow-5iy7.onrender.com/delete-account")!
}

struct Wordmark: View {
    var body: some View {
        HStack(spacing: 2) {
            Image("BrandMark").resizable().frame(width: 38, height: 38)
                .accessibilityHidden(true)
            Text("Tristr Flow")
                .font(.system(.title3, design: .serif, weight: .semibold))
                .foregroundStyle(Theme.text)
                .lineLimit(1)
                .minimumScaleFactor(0.75)
        }
    }
}

struct PrimaryAction: ButtonStyle {
    @Environment(\.isEnabled) private var isEnabled

    func makeBody(configuration: Configuration) -> some View {
        configuration.label
            .font(.headline)
            .foregroundStyle(isEnabled ? Theme.background : Theme.muted)
            .padding(.horizontal, 16)
            .padding(.vertical, 12)
            .frame(maxWidth: .infinity, minHeight: 50)
            .background(isEnabled ? Theme.text : Theme.soft, in: Capsule())
            .opacity(configuration.isPressed ? 0.8 : 1)
    }
}

extension View {
    func paperCard(radius: CGFloat = 18, focused: Bool = false) -> some View {
        let shape = RoundedRectangle(cornerRadius: radius, style: .continuous)
        return background(Theme.surface, in: shape)
            .overlay(shape.strokeBorder(focused ? Theme.accent : Theme.border, lineWidth: focused ? 1.5 : 1))
    }
}
