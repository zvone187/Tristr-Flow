import Foundation
import Security

@MainActor
protocol TokenVault {
    func read() throws -> String?
    func store(_ token: String) throws
    func clear() throws
    func pendingRevocations() throws -> Set<String>
    func saveRevocations(_ proofs: Set<String>) throws
}

struct KeychainStore: TokenVault {
    private let record: String

    init() { record = "service-session-token" }
    private init(record: String) { self.record = record }

    private var service: String {
        #if DEBUG && targetEnvironment(simulator)
        // A simulator test must never replay a real account credential to a fixture.
        if ServiceClient.serviceURL.host == "127.0.0.1" {
            return "ai.pazi.tristrflow.fixture.\(ServiceClient.serviceURL.port ?? 0)"
        }
        #endif
        return "ai.pazi.tristrflow"
    }

    private var query: [String: Any] {
        [
            kSecClass as String: kSecClassGenericPassword,
            kSecAttrService as String: service,
            kSecAttrAccount as String: record,
        ]
    }

    // Keep only logout-only proofs when signing out offline, never old bearer tokens.
    private var revocations: Self { Self(record: "pending-revocations") }

    func pendingRevocations() throws -> Set<String> {
        guard let value = try revocations.read() else { return [] }
        return try JSONDecoder().decode(Set<String>.self, from: Data(value.utf8))
    }

    func saveRevocations(_ proofs: Set<String>) throws {
        if proofs.isEmpty { return try revocations.clear() }
        try revocations.store(String(decoding: JSONEncoder().encode(proofs), as: UTF8.self))
    }

    func read() throws -> String? {
        var lookup = query
        lookup[kSecReturnData as String] = true
        lookup[kSecMatchLimit as String] = kSecMatchLimitOne
        var result: CFTypeRef?
        let status = SecItemCopyMatching(lookup as CFDictionary, &result)
        if status == errSecItemNotFound { return nil }
        try check(status)
        guard let data = result as? Data, let token = String(data: data, encoding: .utf8), !token.isEmpty else {
            throw StorageError()
        }
        return token
    }

    func store(_ token: String) throws {
        let values: [String: Any] = [
            kSecValueData as String: Data(token.utf8),
            // Allow background playback after unlock. Do not migrate the bearer to other devices.
            kSecAttrAccessible as String: kSecAttrAccessibleAfterFirstUnlockThisDeviceOnly,
        ]
        let updated = SecItemUpdate(query as CFDictionary, values as CFDictionary)
        if updated == errSecItemNotFound {
            let item = query.merging(values) { _, value in value }
            try check(SecItemAdd(item as CFDictionary, nil))
        } else {
            try check(updated)
        }
    }

    func clear() throws {
        let status = SecItemDelete(query as CFDictionary)
        if status != errSecItemNotFound { try check(status) }
    }

    private func check(_ status: OSStatus) throws {
        guard status == errSecSuccess else { throw StorageError() }
    }

    private struct StorageError: LocalizedError {
        var errorDescription: String? { "Couldn’t access your saved sign-in. Unlock your iPhone and try again." }
    }
}
