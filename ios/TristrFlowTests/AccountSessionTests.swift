import CryptoKit
import SwiftUI
import XCTest
@testable import TristrFlow

private let savedToken = "tfdesk_" + String(repeating: "1", count: 64)
private let newToken = "tfdesk_" + String(repeating: "2", count: 64)

@MainActor
final class AccountSessionTests: XCTestCase {
    func testLifecycleTracksLaunchOnceAndOnlyRealForegroundChanges() {
        var activity = AppActivity()
        let phases: [ScenePhase] = [.inactive, .active, .inactive, .active, .inactive,
                                    .background, .background, .inactive, .active, .active]
        XCTAssertEqual(phases.compactMap { activity.event(for: $0) },
                       [.appLaunched, .appBackgrounded, .appForegrounded])
    }

    func testAnalyticsTracksOnlyCurrentAccountTransitions() async {
        let events = AccountEvents()
        let vault = MemoryVault(savedToken)
        let service = SessionService()
        let account = AccountSession(client: service, vault: vault, analytics: events)
        await account.restore()
        account.invalidate(token: "a-stale-request")
        account.invalidate(token: savedToken)
        service.loginError = ServiceError.invalidCredentials
        await account.signIn(email: "private@example.org", password: "private-password")
        service.loginError = nil
        await account.signIn(email: "private@example.org", password: "private-password")
        account.signOut()
        account.signOut()
        XCTAssertEqual(events.recorded, [
            .account(action: .restore, outcome: .success),
            .account(action: .expired, outcome: .success),
            .account(action: .login, outcome: .rejected),
            .account(action: .login, outcome: .success),
            .account(action: .logout, outcome: .success),
        ])
    }
    func testLoginStoresBearerAndSignOutRemovesIt() async {
        let vault = MemoryVault()
        let service = SessionService()
        let events = AccountEvents()
        let account = AccountSession(client: service, vault: vault, analytics: events)
        await account.restore()
        XCTAssertEqual(events.recorded, [.account(action: .restore, outcome: .noSession)])
        await account.signIn(email: "  reader@example.org  ", password: " typed password ")
        XCTAssertEqual(service.submittedEmail, "reader@example.org")
        XCTAssertEqual(service.submittedPassword, " typed password ")
        XCTAssertEqual(account.email, "reader@example.org")
        XCTAssertEqual(vault.token, newToken)
        XCTAssertEqual(account.phase, .signedIn)

        var stopped = false
        account.onSignOut = { stopped = true }
        let revoked = expectation(description: "Device session revoked")
        service.didRevoke = { revoked.fulfill() }
        account.signOut()
        XCTAssertTrue(stopped)
        XCTAssertNil(vault.token)
        XCTAssertNil(account.token)
        XCTAssertNil(account.email)
        XCTAssertNil(account.profile)
        XCTAssertEqual(account.phase, .signedOut)
        await fulfillment(of: [revoked], timeout: 2)
        XCTAssertEqual(service.revocations, [.token(newToken)])
    }

    func testSignupTrimsEmailAndRejectsShortPasswordsBeforeMakingARequest() async {
        let service = SessionService()
        let vault = MemoryVault()
        let account = AccountSession(client: service, vault: vault)
        await account.restore()
        await account.signUp(email: "reader@example.org", password: "short")
        XCTAssertFalse(service.signedUp)
        XCTAssertNotNil(account.message)
        account.clearMessage()
        XCTAssertNil(account.message)
        await account.signUp(email: " reader@example.org ", password: "password")
        XCTAssertTrue(service.signedUp)
        XCTAssertEqual(service.submittedEmail, "reader@example.org")
        XCTAssertEqual(account.profile?.minutesLeft, 8)
        XCTAssertEqual(vault.token, newToken)
    }

    func testGoogleBrowserReceivesOnlyChallengeAndReturnsSingleUseCode() async throws {
        let service = SessionService()
        let vault = MemoryVault()
        var challenge: String?
        let code = String(repeating: "b", count: 43)
        let account = AccountSession(client: service, vault: vault) { url in
            XCTAssertEqual(url.scheme, "https")
            XCTAssertEqual(url.host, "tristr-flow-5iy7.onrender.com")
            XCTAssertEqual(url.path, "/login")
            let query = try XCTUnwrap(URLComponents(url: url, resolvingAgainstBaseURL: false)?.queryItems)
            XCTAssertEqual(query.map(\.name), ["mobile", "state", "challenge"])
            XCTAssertEqual(query[0].value, "ios")
            let state = try XCTUnwrap(query[1].value)
            XCTAssertEqual(state.count, 43)
            challenge = query[2].value
            return try XCTUnwrap(URL(string: "ai.pazi.tristrflow.ios://google/callback?state=\(state)&code=\(code)"))
        }
        await account.restore()
        await account.signInWithGoogle()
        let verifier = try XCTUnwrap(service.googleVerifier)
        XCTAssertEqual(verifier.count, 43)
        let expected = Data(SHA256.hash(data: Data(verifier.utf8))).base64EncodedString()
            .replacingOccurrences(of: "+", with: "-").replacingOccurrences(of: "/", with: "_")
            .replacingOccurrences(of: "=", with: "")
        XCTAssertEqual(challenge, expected)
        XCTAssertEqual(service.googleCode, code)
        XCTAssertEqual(account.phase, .signedIn)
        XCTAssertEqual(vault.token, newToken)
        XCTAssertEqual(account.profile?.email, account.email)
    }

    func testGoogleRejectsUnboundMalformedAndDuplicateCallbacks() throws {
        let attempt = GoogleAuthorization()
        let query = try XCTUnwrap(URLComponents(url: attempt.url, resolvingAgainstBaseURL: false)?.queryItems)
        let state = try XCTUnwrap(query.first(where: { $0.name == "state" })?.value)
        let code = String(repeating: "c", count: 43)
        let base = "ai.pazi.tristrflow.ios://google/callback"
        let args = "?state=\(state)&code=\(code)"
        for value in ["https://google/callback" + args, "ai.pazi.tristrflow.ios://evil/callback" + args,
                      "ai.pazi.tristrflow.ios://google:42/callback" + args,
                      base + "/extra" + args, base + args + "#fragment", base + args + "&state=\(state)",
                      base + args + "&code=\(code)", base + "?state=\(code)&code=\(code)",
                      base + "?state=\(state)&code=short", base + "?code=\(code)&code=\(code)"] {
            let url = try XCTUnwrap(URL(string: value))
            XCTAssertThrowsError(try attempt.code(from: url))
        }
        XCTAssertThrowsError(try GoogleAuthorization().code(from: URL(string: base + args)!))
    }

    func testGoogleCancellationDoesNotAuthenticateOrReportAnError() async {
        let service = SessionService()
        let vault = MemoryVault()
        let account = AccountSession(client: service, vault: vault) { _ in throw CancellationError() }
        await account.restore()
        await account.signInWithGoogle()
        XCTAssertEqual(account.phase, .signedOut)
        XCTAssertNil(service.googleCode)
        XCTAssertNil(vault.token)
        XCTAssertNil(account.message)
    }

    func testMigrationIsSavedBeforeProfileLookupAndNeverReissuedOnRetry() async {
        let service = SessionService()
        let vault = MemoryVault("shared-credential")
        let account = AccountSession(client: service, vault: vault)
        service.profile = { token in
            XCTAssertEqual(token, newToken)
            XCTAssertEqual(vault.token, newToken)
            throw URLError(.notConnectedToInternet)
        }
        await account.restore()
        XCTAssertEqual(account.phase, .restoreFailed)
        service.profile = { _ in ServiceAccount(email: "reader@example.org", minutesLeft: 8, plan: "free") }
        await account.restore()
        XCTAssertEqual(service.migrations, ["shared-credential"])
        XCTAssertEqual(account.token, newToken)
        XCTAssertEqual(account.phase, .signedIn)
    }

    func testOfflineSignOutRetriesWithOnlyALogoutProofAtNextLaunch() async throws {
        let service = SessionService()
        let vault = MemoryVault(savedToken)
        let account = AccountSession(client: service, vault: vault)
        await account.restore()
        service.revocationError = URLError(.notConnectedToInternet)
        let offline = expectation(description: "Offline revocation attempted")
        service.didRevoke = { offline.fulfill() }
        account.signOut()
        await fulfillment(of: [offline], timeout: 2)
        let proof = try XCTUnwrap(vault.pending.first)
        XCTAssertEqual(proof.count, 64)
        XCTAssertFalse(proof.contains(savedToken))
        XCTAssertNil(vault.token)
        service.revocationError = nil
        let retried = expectation(description: "Proof retried")
        service.didRevoke = { retried.fulfill() }
        let nextLaunch = AccountSession(client: service, vault: vault)
        await nextLaunch.restore()
        await fulfillment(of: [retried], timeout: 2)
        XCTAssertTrue(vault.pending.isEmpty)
        XCTAssertEqual(service.revocations, [.token(savedToken), .proof(proof)])
        XCTAssertEqual(nextLaunch.phase, .signedOut)
    }

    func testInterruptedSignOutCannotRestoreTheCredentialQueuedForRevocation() async throws {
        let service = SessionService()
        let vault = MemoryVault(savedToken)
        let account = AccountSession(client: service, vault: vault)
        await account.restore()
        service.revocationError = URLError(.notConnectedToInternet)
        vault.clearError = URLError(.cannotWriteToFile)
        account.signOut()
        XCTAssertEqual(account.phase, .signOutFailed)
        XCTAssertEqual(vault.token, savedToken)
        vault.clearError = nil
        let nextLaunch = AccountSession(client: service, vault: vault)
        await nextLaunch.restore()
        XCTAssertEqual(nextLaunch.phase, .signedOut)
        XCTAssertNil(nextLaunch.token)
        XCTAssertNil(vault.token)
    }

    func testFailedMigrationKeepsOriginalAndRevokesTheUnstoredDeviceToken() async {
        let service = SessionService()
        let vault = MemoryVault("shared-credential")
        let revoked = expectation(description: "Unstored session revoked")
        service.didRevoke = { revoked.fulfill() }
        vault.writeError = URLError(.cannotWriteToFile)
        let account = AccountSession(client: service, vault: vault)
        await account.restore()
        await fulfillment(of: [revoked], timeout: 2)
        XCTAssertEqual(vault.token, "shared-credential")
        XCTAssertEqual(service.revocations, [.token(newToken)])
        XCTAssertEqual(account.phase, .restoreFailed)
    }

    func testAStaleLoginIsRevokedAndCannotReopenTheReader() async throws {
        let service = SessionService()
        let vault = MemoryVault()
        let account = AccountSession(client: service, vault: vault)
        let revoked = expectation(description: "Late session revoked")
        service.didRevoke = { revoked.fulfill() }
        await account.restore()
        await account.authenticate {
            account.signOut()
            return ServiceLogin(email: "reader@example.org", apiToken: newToken)
        }
        await fulfillment(of: [revoked], timeout: 2)
        XCTAssertEqual(account.phase, .signedOut)
        XCTAssertNil(vault.token)
        XCTAssertEqual(service.revocations, [.token(newToken)])
    }

    func testNetworkFailureDuringRestorationPreservesBearerForRetry() async {
        let vault = MemoryVault(savedToken)
        let service = SessionService()
        service.profile = { _ in throw URLError(.notConnectedToInternet) }
        let events = AccountEvents()
        let account = AccountSession(client: service, vault: vault, analytics: events)
        await account.restore()
        XCTAssertEqual(account.phase, .restoreFailed)
        XCTAssertNil(account.token)
        XCTAssertEqual(vault.token, savedToken)

        service.profile = { token in
            XCTAssertEqual(token, savedToken)
            return ServiceAccount(email: "reader@example.org", minutesLeft: 8, plan: "free")
        }
        await account.restore()
        XCTAssertEqual(account.phase, .signedIn)
        XCTAssertEqual(account.token, savedToken)
        XCTAssertEqual(events.recorded, [.account(action: .restore, outcome: .failed),
                                        .account(action: .restore, outcome: .success)])
    }

    func testUnauthorizedRestorationRemovesOnlyRejectedBearer() async {
        let vault = MemoryVault(savedToken)
        let service = SessionService()
        service.profile = { _ in throw ServiceError.unauthorized }
        let account = AccountSession(client: service, vault: vault)
        await account.restore()
        XCTAssertEqual(account.phase, .signedOut)
        XCTAssertNil(vault.token)
        service.profile = { _ in ServiceAccount(email: "reader@example.org", minutesLeft: 8, plan: "free") }
        await account.signIn(email: "reader@example.org", password: "password")
        account.invalidate(token: savedToken)
        XCTAssertEqual(account.token, newToken)
        account.invalidate(token: newToken)
        XCTAssertNil(vault.token)
        XCTAssertEqual(account.phase, .signedOut)
    }

    func testLateRestoreCannotUndoSignOut() async {
        let vault = MemoryVault(savedToken)
        let lookupStarted = expectation(description: "Profile lookup started")
        var response: CheckedContinuation<ServiceAccount, Never>?
        let service = SessionService()
        service.profile = { _ in
            await withCheckedContinuation {
                response = $0
                lookupStarted.fulfill()
            }
        }
        let account = AccountSession(client: service, vault: vault)
        let restore = Task { await account.restore() }
        await fulfillment(of: [lookupStarted], timeout: 2)
        account.signOut()
        response?.resume(returning: ServiceAccount(email: "reader@example.org", minutesLeft: 2, plan: "free"))
        await restore.value
        XCTAssertNil(account.token)
        XCTAssertNil(vault.token)
        XCTAssertEqual(account.phase, .signedOut)
    }

    func testLoginFailsClosedWhenBearerCannotBeStored() async {
        let vault = MemoryVault()
        vault.writeError = URLError(.cannotWriteToFile)
        let account = AccountSession(client: SessionService(), vault: vault)
        await account.restore()
        await account.signIn(email: "reader@example.org", password: "password")
        XCTAssertEqual(account.phase, .signedOut)
        XCTAssertNil(account.token)
        XCTAssertNotNil(account.message)
    }

    func testFailedKeychainDeletionLocksReaderUntilSignOutCanFinish() async {
        let vault = MemoryVault(savedToken)
        let account = AccountSession(client: SessionService(), vault: vault)
        await account.restore()
        vault.clearError = URLError(.cannotWriteToFile)
        account.signOut()
        XCTAssertEqual(account.phase, .signOutFailed)
        XCTAssertNil(account.token)
        await account.restore()
        XCTAssertEqual(account.phase, .signOutFailed)
        vault.clearError = nil
        account.signOut()
        XCTAssertEqual(account.phase, .signedOut)
        XCTAssertNil(vault.token)
    }
}

@MainActor
private final class MemoryVault: TokenVault {
    var token: String?
    var writeError: Error?
    var clearError: Error?
    var pending = Set<String>()
    func pendingRevocations() throws -> Set<String> { pending }
    func saveRevocations(_ proofs: Set<String>) throws { pending = proofs }
    init(_ token: String? = nil) { self.token = token }
    func read() throws -> String? { token }
    func store(_ token: String) throws {
        if let writeError { throw writeError }
        self.token = token
    }
    func clear() throws {
        if let clearError { throw clearError }
        token = nil
    }
}

@MainActor
private final class SessionService: AccountService {
    var submittedEmail: String?
    var submittedPassword: String?
    var loginError: Error?
    var signedUp = false
    var googleCode: String?
    var googleVerifier: String?
    var migrations = [String]()
    var revocations = [LogoutCredential]()
    var revocationError: Error?
    var didRevoke: (() -> Void)?
    var profile: (String) async throws -> ServiceAccount = { _ in
        ServiceAccount(email: "reader@example.org", minutesLeft: 8, plan: "free")
    }
    func login(email: String, password: String) async throws -> ServiceLogin {
        submittedEmail = email
        submittedPassword = password
        if let loginError { throw loginError }
        return ServiceLogin(email: email, apiToken: newToken)
    }
    func signup(email: String, password: String) async throws -> ServiceLogin {
        signedUp = true
        return try await login(email: email, password: password)
    }
    func googleLogin(code: String, verifier: String) async throws -> ServiceLogin {
        googleCode = code
        googleVerifier = verifier
        return ServiceLogin(email: "reader@example.org", apiToken: newToken)
    }
    func migrate(token: String) async throws -> ServiceLogin {
        migrations.append(token)
        return ServiceLogin(email: "reader@example.org", apiToken: newToken)
    }
    func logout(_ credential: LogoutCredential) async throws {
        revocations.append(credential)
        didRevoke?()
        if let revocationError { throw revocationError }
    }
    func me(token: String) async throws -> ServiceAccount { try await profile(token) }
}

private final class AccountEvents: ProductTracking {
    private(set) var recorded: [ProductEvent] = []
    func capture(_ event: ProductEvent) { recorded.append(event) }
}
