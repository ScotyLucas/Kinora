import Foundation
import UserNotifications
import KinoraKit

// Opens the end-to-end encrypted notification: the relay only forwards `k` (the sealed
// message) and `s` (the server's relay id) with a placeholder alert. The key of that server
// is in the App Group's Keychain, put there when the app paired with the server.
final class NotificationService: UNNotificationServiceExtension, @unchecked Sendable {
    private let lock = NSLock()
    private var handler: ((UNNotificationContent) -> Void)?
    private var content: UNMutableNotificationContent?
    private var download: Task<Void, Never>?

    override func didReceive(_ request: UNNotificationRequest, withContentHandler contentHandler: @escaping (UNNotificationContent) -> Void) {
        guard let content = request.content.mutableCopy() as? UNMutableNotificationContent else {
            return contentHandler(request.content)
        }
        lock.withLock { handler = contentHandler; self.content = content }

        let info = request.content.userInfo
        let push = PushStore.shared()
        guard let k = info["k"] as? String, let s = info["s"] as? String,
              let key = push.key(relayServer: s),
              let message = try? PushCrypto.message(k, key: key) else {
            // Not ours to open (a forgotten server, a newer format): the placeholder stays.
            return finish()
        }
        content.title = message.title
        content.body = message.body
        // A newer server says what happened under the title, and a short text under that.
        if let shown = PushPresentation.basic(message) {
            content.subtitle = shown.subtitle
            content.body = shown.body
        }
        if let tag = message.tag { content.threadIdentifier = tag }
        let pairing = push.pairing(relayServer: s)
        if let pairing { content.userInfo[PushKeys.server] = pairing.savedServerId }
        if let link = PushPresentation.link(message) { content.userInfo[PushKeys.link] = link }
        if let req = message.req { content.userInfo[PushKeys.request] = req }
        if let category = PushPresentation.category(message) { content.categoryIdentifier = category }

        let servers = ServerStore.shared()
        guard let pairing,
              let saved = servers.servers.first(where: { $0.id == pairing.savedServerId }),
              let token = servers.token(for: saved.id) else { return finish() }
        // An arrived request and a new episode say what they are; the details come from the server.
        let wantsDetail = (message.type == "request_available" || message.type == "episodes") && message.item != nil
        let paths = PushPresentation.imagePaths(message)
        guard wantsDetail || !paths.isEmpty else { return finish() }
        let episodeLine = content.subtitle.isEmpty ? message.body : content.subtitle // "Új rész · 2. évad 3. rész"
        download = Task {
            let client = Self.client(saved, token: token)
            // Without the details the server's text stays.
            if wantsDetail, let id = message.item, let detail = try? await client.item(Int(id)) {
                let shown: PushPresentation.Content?
                switch detail.item.kind {
                case .episode:
                    shown = PushPresentation.episode(detail.item, subtitle: episodeLine)
                case _ where message.type == "request_available":
                    let seasons = detail.seasons?.filter { ($0.seasonNum ?? 0) > 0 }.count
                    shown = PushPresentation.arrived(detail.item, seasons: seasons)
                default:
                    shown = nil // several new episodes: the server's range ("1. évad 2–4. rész") says it
                }
                if let shown {
                    lock.withLock {
                        self.content?.subtitle = shown.subtitle
                        self.content?.body = shown.body
                    }
                }
            }
            for path in paths where !Task.isCancelled {
                if let attachment = await Self.picture(path, client: client) {
                    lock.withLock { self.content?.attachments = [attachment] }
                    break
                }
            }
            finish()
        }
    }

    override func serviceExtensionTimeWillExpire() {
        download?.cancel()
        finish()
    }

    private func finish() {
        let (h, c) = lock.withLock {
            defer { handler = nil }
            return (handler, content)
        }
        if let h, let c { h(c) }
    }

    /// Short timeouts: the extension has about 30 seconds in all.
    private static var shortConfig: URLSessionConfiguration {
        let config = URLSessionConfiguration.ephemeral
        config.timeoutIntervalForRequest = 8
        config.timeoutIntervalForResource = 15
        return config
    }

    private static func client(_ server: SavedServer, token: String) -> KinoraClient {
        KinoraClient(server: server, token: token, session: URLSession(configuration: shortConfig))
    }

    private static func picture(_ path: String, client: KinoraClient) async -> UNNotificationAttachment? {
        let data: Data?
        if PushPresentation.isTMDB(path), let url = URL(string: path) {
            // a requested title not in the library yet: its poster, without the session token
            data = try? await URLSession(configuration: shortConfig).data(from: url).0
        } else {
            data = try? await client.data(path)
        }
        guard let data, !data.isEmpty else { return nil }
        let dir = FileManager.default.temporaryDirectory.appending(path: UUID().uuidString, directoryHint: .isDirectory)
        // Attachments take JPEG, PNG and GIF; anything else stays text only.
        let ext: String
        if data.starts(with: [0xFF, 0xD8, 0xFF]) { ext = "jpg" }
        else if data.starts(with: [0x89, 0x50, 0x4E, 0x47]) { ext = "png" }
        else if data.starts(with: [0x47, 0x49, 0x46, 0x38]) { ext = "gif" }
        else { return nil }
        let file = dir.appending(path: "picture." + ext)
        do {
            try FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)
            try data.write(to: file)
            return try UNNotificationAttachment(identifier: "picture", url: file)
        } catch {
            return nil
        }
    }
}
