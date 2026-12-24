import Foundation

struct Voice: Identifiable, Hashable, Sendable {
    let id: String
    let name: String
    let detail: String
    var tag: String?
    var recommended = false

    var lessExpensive: Bool { id.hasPrefix("fish:") }
    var priceLabel: String { lessExpensive ? "Less expensive" : "More expensive" }

    var shortName: String {
        name.components(separatedBy: " · ").first ?? name
    }

    /// Built-in reading voices supported by the hosted service.
    static let curated: [Voice] = [
        Voice(id: "uYXf8XasLslADfZ2MB4u", name: "Hope · Your Conversational Bestie",
              detail: "Bubbly, gossipy, genuine best-friend energy.", tag: "Default", recommended: true),
        Voice(id: "AaOhDHYJ1XLZk74lXhdE", name: "Caleb · Trusted Guide",
              detail: "A relaxed American voice with a warm, conversational tone.", recommended: true),
        Voice(id: "zGjIP4SZlMnY9m93k97r", name: "Hope · Clear, Relatable & Charismatic",
              detail: "The podcaster. Warm, conversational, easy to listen to."),
        Voice(id: "EXAVITQu4vr4xnSDxMaL", name: "Sarah · Mature & Reassuring", detail: "Confident, calm, trustworthy."),
        Voice(id: "cgSgspJ2msm6clMCkdW9", name: "Jessica · Playful, Bright, Warm", detail: "Friendly and upbeat."),
        Voice(id: "FGY2WhTYpPnrIDTdsKH5", name: "Laura · Enthusiast, Quirky", detail: "Lively with attitude."),
        Voice(id: "21m00Tcm4TlvDq8ikWAM", name: "Rachel · Calm Narration", detail: "A calm, steady voice for long reads."),
        Voice(id: "pFZP5JQG7iQjIQuC4Bku", name: "Lily · Velvety", detail: "Smooth, expressive."),
    ]

    static let fallback = curated[0]
}
