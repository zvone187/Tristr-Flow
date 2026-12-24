import AuthenticationServices
import CryptoKit
import Foundation
import UIKit

/// The browser receives a challenge, never the verifier or a device credential.
/// The verifier stays in memory for the lifetime of this one authorization.
struct GoogleAuthorization {
    static let scheme = "ai.pazi.tristrflow.ios"
    private let state = randomValue()
    let verifier = randomValue()

    var url: URL {
        let challenge = Self.encoded(Data(SHA256.hash(data: Data(verifier.utf8))))
        return ServiceClient.serviceURL.appendingPathComponent("login").appending(queryItems: [
            URLQueryItem(name: "mobile", value: "ios"),
            URLQueryItem(name: "state", value: state),
            URLQueryItem(name: "challenge", value: challenge),
        ])
    }

    func code(from callback: URL) throws -> String {
        let target = "\(Self.scheme)://google/callback?"
        guard callback.absoluteString.hasPrefix(target),
              let components = URLComponents(url: callback, resolvingAgainstBaseURL: false),
              components.fragment == nil, let query = components.queryItems, query.count == 2,
              let code = query.first(where: { $0.name == "code" })?.value,
              code.wholeMatch(of: #/[a-zA-Z0-9_-]{43}/#) != nil,
              callback.absoluteString == "\(target)state=\(state)&code=\(code)"
                || callback.absoluteString == "\(target)code=\(code)&state=\(state)"
        else { throw ServiceError.server("This sign-in link is invalid. Please try again.") }
        return code
    }

    private static func randomValue() -> String {
        SymmetricKey(size: .bits256).withUnsafeBytes { encoded(Data($0)) }
    }

    private static func encoded(_ bytes: Data) -> String {
        bytes.base64EncodedString()
            .replacingOccurrences(of: "+", with: "-")
            .replacingOccurrences(of: "/", with: "_")
            .replacingOccurrences(of: "=", with: "")
    }
}

@MainActor
final class GoogleBrowser: NSObject, ASWebAuthenticationPresentationContextProviding {
    private let window: UIWindow
    private var browser: ASWebAuthenticationSession?
    private var result: CheckedContinuation<URL, Error>?

    private init(window: UIWindow) {
        self.window = window
    }

    static func open(_ url: URL) async throws -> URL {
        let windows = UIApplication.shared.connectedScenes.compactMap { ($0 as? UIWindowScene)?.keyWindow }
        guard let window = windows.first(where: { $0.windowScene?.activationState == .foregroundActive }) else {
            throw ServiceError.server("Return to Tristr Flow and try again.")
        }
        return try await GoogleBrowser(window: window).present(url)
    }

    func presentationAnchor(for session: ASWebAuthenticationSession) -> ASPresentationAnchor { window }

    private func present(_ url: URL) async throws -> URL {
        try await withTaskCancellationHandler {
            try Task.checkCancellation()
            return try await withCheckedThrowingContinuation { continuation in
                result = continuation
                let session = ASWebAuthenticationSession(url: url, callbackURLScheme: GoogleAuthorization.scheme) { callback, error in
                    Task { @MainActor in
                        if let callback, error == nil {
                            self.finish(.success(callback))
                        } else if (error as? ASWebAuthenticationSessionError)?.code == .canceledLogin {
                            self.finish(.failure(CancellationError()))
                        } else {
                            self.finish(.failure(ServiceError.server("Couldn’t open Google sign-in. Please try again.")))
                        }
                    }
                }
                browser = session
                session.presentationContextProvider = self
                if !session.start() {
                    finish(.failure(ServiceError.server("Couldn’t open Google sign-in. Please try again.")))
                }
            }
        } onCancel: {
            Task { @MainActor in
                self.browser?.cancel()
                self.finish(.failure(CancellationError()))
            }
        }
    }

    private func finish(_ response: Result<URL, Error>) {
        browser = nil
        result?.resume(with: response)
        result = nil
    }
}
