import CryptoKit
import Foundation
import Observation

enum LogoutCredential: Equatable, Sendable {
    case token(String)
    case proof(String)
}

@MainActor
protocol AccountService {
    func login(email: String, password: String) async throws -> ServiceLogin
    func signup(email: String, password: String) async throws -> ServiceLogin
    func googleLogin(code: String, verifier: String) async throws -> ServiceLogin
    func migrate(token: String) async throws -> ServiceLogin
    func logout(_ credential: LogoutCredential) async throws
    func me(token: String) async throws -> ServiceAccount
}

extension ServiceClient: AccountService {}

@MainActor
@Observable
final class AccountSession {
    enum Phase { case restoring, signedOut, signingIn, signedIn, restoreFailed, signOutFailed }

    private(set) var phase: Phase = .restoring
    private(set) var email: String?
    private(set) var token: String?
    private(set) var profile: ServiceAccount?
    private(set) var message: String?
    @ObservationIgnored var onSignOut: (() -> Void)?
    @ObservationIgnored private let client: any AccountService
    @ObservationIgnored private let vault: any TokenVault
    @ObservationIgnored private let analytics: (any ProductTracking)?
    @ObservationIgnored private let openBrowser: @MainActor (URL) async throws -> URL
    @ObservationIgnored private var generation = 0
    @ObservationIgnored private var profileRequest = 0
    @ObservationIgnored private var restoring = false
    @ObservationIgnored private var revoking = Set<String>()

    convenience init() {
        self.init(client: ServiceClient(), vault: KeychainStore(), analytics: ProductAnalytics.shared)
    }

    init(client: any AccountService, vault: any TokenVault, analytics: (any ProductTracking)? = nil,
         openBrowser: @escaping @MainActor (URL) async throws -> URL = { try await GoogleBrowser.open($0) }) {
        self.client = client
        self.vault = vault
        self.analytics = analytics
        self.openBrowser = openBrowser
    }

    func restore() async {
        guard !restoring, phase == .restoring || phase == .restoreFailed else { return }
        restoring = true
        defer { restoring = false }
        retryRevocations()
        generation += 1
        let operation = generation
        phase = .restoring
        message = nil
        do {
            guard var saved = try vault.read() else {
                phase = .signedOut
                analytics?.capture(.account(action: .restore, outcome: .noSession))
                return
            }
            if try vault.pendingRevocations().contains(Self.proof(for: saved)) {
                // A previous sign-out was interrupted after queuing revocation.
                clearSession(expired: false)
                return
            }
            // Migrate account-wide credentials from an earlier iOS install once.
            // Saving the scoped token first keeps it available if the profile fetch fails.
            if !ServiceLogin.isDeviceToken(saved) {
                let device = try await client.migrate(token: saved)
                try store(device, for: operation)
                saved = device.apiToken
            }
            let current = try await client.me(token: saved)
            guard operation == generation else { return }
            token = saved
            email = current.email
            profile = current
            phase = .signedIn
            analytics?.capture(.account(action: .restore, outcome: .success))
        } catch {
            guard operation == generation else { return }
            if case ServiceError.unauthorized = error {
                analytics?.capture(.account(action: .restore, outcome: .rejected))
                clearSession(expired: true)
            } else {
                phase = .restoreFailed
                message = error.localizedDescription
                analytics?.capture(.account(action: .restore, outcome: .failed))
            }
        }
    }

    func clearMessage() {
        if phase == .signedOut { message = nil }
    }

    func signIn(email input: String, password: String) async {
        let address = input.trimmingCharacters(in: .whitespacesAndNewlines)
        guard phase == .signedOut, !address.isEmpty, !password.isEmpty else { return }
        await authenticate { try await client.login(email: address, password: password) }
    }

    func signUp(email input: String, password: String) async {
        let address = input.trimmingCharacters(in: .whitespacesAndNewlines)
        guard phase == .signedOut else { return }
        guard !address.isEmpty, password.utf16.count >= 8 else {
            message = "Enter your email and a password of at least 8 characters."
            return
        }
        await authenticate { try await client.signup(email: address, password: password) }
    }

    func signInWithGoogle() async {
        await authenticate {
            let attempt = GoogleAuthorization()
            let callback = try await openBrowser(attempt.url)
            let code = try attempt.code(from: callback)
            try Task.checkCancellation()
            return try await client.googleLogin(code: code, verifier: attempt.verifier)
        }
    }

    func authenticate(_ request: () async throws -> ServiceLogin) async {
        guard phase == .signedOut else { return }
        retryRevocations()
        generation += 1
        let operation = generation
        phase = .signingIn
        message = nil
        do {
            let login = try await request()
            try store(login, for: operation)
            token = login.apiToken
            email = login.email
            phase = .signedIn
            analytics?.capture(.account(action: .login, outcome: .success))
            await refreshProfile()
        } catch {
            guard operation == generation else { return }
            phase = .signedOut
            if error is CancellationError {
                analytics?.capture(.account(action: .login, outcome: .cancelled))
                return
            }
            message = error.localizedDescription
            if case ServiceError.invalidCredentials = error {
                analytics?.capture(.account(action: .login, outcome: .rejected))
            } else {
                analytics?.capture(.account(action: .login, outcome: .failed))
            }
        }
    }

    private func store(_ login: ServiceLogin, for operation: Int) throws {
        guard ServiceLogin.isDeviceToken(login.apiToken) else { throw ServiceError.badResponse }
        do {
            guard operation == generation, !Task.isCancelled else { throw CancellationError() }
            try vault.store(login.apiToken)
        } catch {
            revoke(login.apiToken)
            throw error
        }
    }

    func refreshProfile() async {
        guard phase == .signedIn, let token else { return }
        profileRequest += 1
        let request = profileRequest
        do {
            let current = try await client.me(token: token)
            guard token == self.token, request == profileRequest else { return }
            email = current.email
            profile = current
        } catch ServiceError.unauthorized {
            invalidate(token: token)
        } catch {
            // Keep the last confirmed balance if the connection temporarily drops.
        }
    }

    func invalidate(token rejectedToken: String) {
        guard rejectedToken == token else { return }
        clearSession(expired: true)
    }

    func signOut() {
        guard phase != .signedOut else { return }
        clearSession(expired: false)
    }

    private func clearSession(expired: Bool) {
        generation += 1
        if !expired, let token = token ?? (try? vault.read()) { revoke(token) }
        onSignOut?()
        email = nil
        token = nil
        profile = nil
        do {
            try vault.clear()
            phase = .signedOut
            message = expired ? "Your sign-in expired. Sign in again." : nil
            analytics?.capture(.account(action: expired ? .expired : .logout, outcome: .success))
        } catch {
            phase = .signOutFailed
            message = "Couldn’t remove your saved sign-in. Unlock your iPhone and tap Sign Out again."
            analytics?.capture(.account(action: expired ? .expired : .logout, outcome: .failed))
        }
    }

    private static func proof(for token: String) -> String {
        let digest = SHA256.hash(data: Data(("TristrFlowDesktopLogout/v1:" + token).utf8))
        return digest.map { String(format: "%02x", $0) }.joined()
    }

    private func revoke(_ token: String) {
        guard ServiceLogin.isDeviceToken(token) else { return }
        let proof = Self.proof(for: token)
        if var pending = try? vault.pendingRevocations() {
            pending.insert(proof)
            try? vault.saveRevocations(pending)
        }
        sendRevocation(.token(token), proof: proof)
    }

    private func retryRevocations() {
        guard let pending = try? vault.pendingRevocations() else { return }
        for proof in pending.prefix(4) { sendRevocation(.proof(proof), proof: proof) }
    }

    private func sendRevocation(_ credential: LogoutCredential, proof: String) {
        guard revoking.insert(proof).inserted else { return }
        Task {
            defer { revoking.remove(proof) }
            do {
                try await client.logout(credential)
                var pending = try vault.pendingRevocations()
                pending.remove(proof)
                try vault.saveRevocations(pending)
            } catch {
                // Retry using a logout-only proof on the next launch or sign-in.
            }
        }
    }
}
