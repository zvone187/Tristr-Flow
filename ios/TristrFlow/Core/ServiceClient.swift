import Foundation

struct ServiceLogin: Decodable, Sendable {
    let email: String
    let apiToken: String

    static func isDeviceToken(_ value: String) -> Bool {
        value.wholeMatch(of: #/^tfdesk_[a-f0-9]{64}$/#) != nil
    }
}

struct ServiceAccount: Decodable, Sendable {
    struct Plan: Decodable, Sendable {
        let id: String
        let characters: Int
    }

    let email: String
    let minutesLeft: Int
    let plan: String
    var lessExpensiveMinutesLeft: Int?
    var charactersLeft: Int?
    var lessExpensiveCharactersLeft: Int?
    var plans: [Plan]?
    var charactersPerPeriod: Int? { plans?.first(where: { $0.id == plan })?.characters }
}

struct SpeechRequest: Sendable {
    var text: String
    var voiceID: String
    var stability: Double
    var token: String
    var format: StreamFormat = .mp3(sampleRate: 44_100, kbps: 128)
}

struct SpeechChunk: Sendable {
    var samples: [Int16]
    var alignment: Alignment?
}

enum ServiceError: LocalizedError, Equatable {
    case unauthorized, invalidCredentials, insufficientCredits, badResponse, undecodableAudio
    case server(String)

    var errorDescription: String? {
        switch self {
        case .unauthorized: return "Please sign in to Tristr Flow again."
        case .invalidCredentials: return "The email or password is incorrect."
        case .insufficientCredits: return "You have no narration credit available for this read."
        case .badResponse: return "The service returned an incomplete or unexpected response. Please try again."
        case .undecodableAudio: return "The audio could not be decoded. Please try again."
        case .server(let message): return message
        }
    }
}

/// A redirect can replay a POST containing a password or private reading text.
final class ServiceRedirectPolicy: NSObject, URLSessionTaskDelegate {
    static let shared = ServiceRedirectPolicy()

    func urlSession(_ session: URLSession, task: URLSessionTask,
                    willPerformHTTPRedirection response: HTTPURLResponse, newRequest request: URLRequest,
                    completionHandler: @escaping (URLRequest?) -> Void) {
        completionHandler(nil)
    }
}

struct ServiceClient: Sendable {
    private let session: URLSession
    static let serviceURL: URL = {
        #if DEBUG && targetEnvironment(simulator)
        if let override = ProcessInfo.processInfo.environment["TRISTR_TEST_SERVICE_URL"],
           let url = URL(string: override), url.scheme == "http", url.host == "127.0.0.1",
           url.port != nil, url.user == nil, url.password == nil, url.query == nil, url.fragment == nil,
           url.path.isEmpty || url.path == "/" { return url }
        #endif
        return URL(string: "https://tristr-flow-5iy7.onrender.com")!
    }()

    private static let defaultSession: URLSession = {
        let config = URLSessionConfiguration.ephemeral
        config.httpShouldSetCookies = false
        config.httpCookieStorage = nil
        config.urlCredentialStorage = nil
        config.urlCache = nil
        config.timeoutIntervalForRequest = 90
        return URLSession(configuration: config, delegate: ServiceRedirectPolicy.shared, delegateQueue: nil)
    }()

    init(session: URLSession? = nil) {
        self.session = session ?? Self.defaultSession
    }

    func login(email: String, password: String) async throws -> ServiceLogin {
        try await issueDeviceSession("/api/auth/login", body: ["email": email, "password": password], passwordLogin: true)
    }

    func signup(email: String, password: String) async throws -> ServiceLogin {
        try await issueDeviceSession("/api/auth/signup", body: ["email": email, "password": password])
    }

    func googleLogin(code: String, verifier: String) async throws -> ServiceLogin {
        try await issueDeviceSession("/api/auth/google/desktop", body: ["code": code, "verifier": verifier])
    }

    func migrate(token: String) async throws -> ServiceLogin {
        try await issueDeviceSession("/api/auth/desktop-session", body: [:], token: token)
    }

    func issueDeviceSession(_ path: String, body: [String: String], token: String? = nil,
                            passwordLogin: Bool = false) async throws -> ServiceLogin {
        var request = try Self.request(path, method: "POST", token: token)
        request.httpBody = try JSONEncoder().encode(body)
        let response: ServiceLogin = try await json(request, login: passwordLogin)
        guard ServiceLogin.isDeviceToken(response.apiToken), !response.email.isEmpty else { throw ServiceError.badResponse }
        return response
    }

    func logout(_ credential: LogoutCredential) async throws {
        struct Reply: Decodable { let ok: Bool }
        var request = try Self.request("/api/auth/logout", method: "POST")
        request.timeoutInterval = 10
        switch credential {
        case .token(let token):
            guard ServiceLogin.isDeviceToken(token) else { throw ServiceError.unauthorized }
            request.setValue("Bearer \(token)", forHTTPHeaderField: "Authorization")
        case .proof(let proof):
            request.httpBody = try JSONEncoder().encode(["revocationProof": proof])
        }
        let response: Reply = try await json(request)
        guard response.ok else { throw ServiceError.badResponse }
    }

    func me(token: String) async throws -> ServiceAccount {
        try await json(Self.request("/api/me", token: token))
    }

    func voices(token: String) async throws -> [Voice] {
        struct Catalogue: Decodable {
            struct Item: Decodable {
                let voice_id: String
                let name: String
                let description: String?
                let recommended: Bool?
            }
            let voices: [Item]
        }
        var request = try Self.request("/api/voices", token: token)
        request.url?.append(queryItems: [URLQueryItem(name: "catalogue", value: "all")])
        let catalogue: Catalogue = try await json(request)
        var ids = Set<String>()
        return catalogue.voices.compactMap { item in
            guard !item.voice_id.isEmpty, !item.name.isEmpty, ids.insert(item.voice_id).inserted else { return nil }
            return Voice(id: item.voice_id, name: item.name, detail: item.description ?? "", recommended: item.recommended ?? false)
        }
    }

    private static func request(_ path: String, method: String = "GET", token: String? = nil) throws -> URLRequest {
        var request = URLRequest(url: serviceURL.appendingPathComponent(path))
        request.httpMethod = method
        request.httpShouldHandleCookies = false
        request.cachePolicy = .reloadIgnoringLocalCacheData
        request.timeoutInterval = 90
        request.setValue("application/json", forHTTPHeaderField: "Accept")
        request.setValue("ios", forHTTPHeaderField: "X-Tristr-Client")
        if method == "POST" { request.setValue("application/json", forHTTPHeaderField: "Content-Type") }
        if let token {
            guard !token.isEmpty else { throw ServiceError.unauthorized }
            request.setValue("Bearer \(token)", forHTTPHeaderField: "Authorization")
        }
        return request
    }

    private func json<T: Decodable>(_ request: URLRequest, login: Bool = false) async throws -> T {
        let (data, response) = try await session.data(for: request, delegate: ServiceRedirectPolicy.shared)
        guard let http = response as? HTTPURLResponse else { throw ServiceError.badResponse }
        guard (200..<300).contains(http.statusCode) else {
            switch (request.url?.path, http.statusCode) {
            case ("/api/auth/signup", 409):
                throw ServiceError.server("An account with that email already exists. Sign in to keep your reading time.")
            case ("/api/auth/signup", 400):
                throw ServiceError.server("Enter a valid email address and a password of at least 8 characters.")
            case ("/api/auth/google/desktop", 400), ("/api/auth/google/desktop", 401):
                throw ServiceError.server("This Google sign-in expired. Please try again.")
            default:
                throw Self.httpError(http.statusCode, login: login)
            }
        }
        guard let value = try? JSONDecoder().decode(T.self, from: data) else { throw ServiceError.badResponse }
        return value
    }

    private static func httpError(_ status: Int, login: Bool = false) -> ServiceError {
        switch status {
        case 401: return login ? .invalidCredentials : .unauthorized
        case 402: return .insufficientCredits
        case 429: return .server("Too many requests. Please try again shortly.")
        default: return .server("Tristr Flow could not complete this request (HTTP \(status)). Please try again.")
        }
    }

    func stream(_ request: SpeechRequest) -> AsyncThrowingStream<SpeechChunk, Error> {
        AsyncThrowingStream { continuation in
            let task = Task {
                do {
                    var pcm = PCM16Decoder()
                    let mp3: MP3StreamDecoder?
                    switch request.format {
                    case .mp3: mp3 = MP3StreamDecoder(sampleRate: request.format.sampleRate)
                    case .pcm: mp3 = nil
                    }
                    var producedSamples = false
                    try await readSpeech(request) { data, alignment in
                        let samples = data.map { mp3?.decode($0) ?? pcm.decode($0) } ?? []
                        if !samples.isEmpty { producedSamples = true }
                        if !samples.isEmpty || alignment != nil {
                            continuation.yield(SpeechChunk(samples: samples, alignment: alignment))
                        }
                    }
                    if let mp3 {
                        let tail = mp3.finish()
                        guard !mp3.failed else { throw ServiceError.undecodableAudio }
                        if !tail.isEmpty {
                            producedSamples = true
                            continuation.yield(SpeechChunk(samples: tail, alignment: nil))
                        }
                    }
                    guard producedSamples else { throw ServiceError.undecodableAudio }
                    continuation.finish()
                } catch {
                    continuation.finish(throwing: error)
                }
            }
            continuation.onTermination = { _ in task.cancel() }
        }
    }

    func sample(voiceID: String, token: String) async throws -> Data {
        let request = SpeechRequest(text: "Hello. This is how I sound when I read your text.",
                                    voiceID: voiceID, stability: 0.5, token: token)
        var audio = Data()
        try await readSpeech(request) { data, _ in
            if let data { audio.append(data) }
        }
        guard !audio.isEmpty else { throw ServiceError.undecodableAudio }
        return audio
    }

    private func readSpeech(_ speech: SpeechRequest, receive: (Data?, Alignment?) -> Void) async throws {
        struct Body: Encodable {
            let text: String
            let voiceId: String
            let stability: Double
        }
        var request = try Self.request("/api/tts", method: "POST", token: speech.token)
        request.setValue("application/x-ndjson", forHTTPHeaderField: "Accept")
        request.httpBody = try JSONEncoder().encode(Body(text: speech.text, voiceId: speech.voiceID, stability: speech.stability))
        let (bytes, response) = try await session.bytes(for: request, delegate: ServiceRedirectPolicy.shared)
        defer { bytes.task.cancel() }
        guard let http = response as? HTTPURLResponse else { throw ServiceError.badResponse }
        guard (200..<300).contains(http.statusCode) else { throw Self.httpError(http.statusCode) }
        var splitter = NDJSONLineSplitter()

        func handle(_ line: Data) throws -> Bool {
            let frame = try StreamLine.decode(line, fish: speech.voiceID.hasPrefix("fish:"))
            switch frame.type {
            case "done": return true
            case "error":
                if frame.message == "insufficient_credits" { throw ServiceError.insufficientCredits }
                throw ServiceError.server("Speech generation failed. Please try again.")
            case "segment": return false
            case nil:
                var audio: Data?
                if let encoded = frame.audioBase64, !encoded.isEmpty {
                    guard let data = Data(base64Encoded: encoded) else { throw ServiceError.undecodableAudio }
                    audio = data
                }
                receive(audio, frame.alignment)
                return false
            default: throw ServiceError.badResponse
            }
        }

        for try await byte in bytes {
            if let line = splitter.push(byte), try handle(line) { return }
        }
        if let tail = splitter.finish(), try handle(tail) { return }
        throw ServiceError.badResponse
    }
}
