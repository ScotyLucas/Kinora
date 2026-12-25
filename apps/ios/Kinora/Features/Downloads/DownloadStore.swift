import Foundation
import UIKit
import KinoraKit

/// A title saved on the device for offline viewing.
struct SavedDownload: Codable, Identifiable, Equatable {
    var item: Item
    var quality: String
    var size: Int64
    var savedAt: Date
    /// Subtitle tracks; `url` is the file name next to the video.
    var subtitles: [SubtitleTrack]
    var segments: [Segment]?
    var chapters: [Chapter]?
    /// The profiles that downloaded it; only they see it (offline too). nil: saved before profiles were
    /// recorded, shown to every profile except kids profiles.
    var profiles: [Int]?
    /// The server it came from; nil: saved before servers were recorded.
    var server: String?
    var id: Int { item.id }
}

/// Offline downloads: the server transcodes to MP4 first, then the file comes over a
/// background URLSession, so it continues while the app is suspended.
@MainActor @Observable
final class DownloadStore {
    enum Phase: Equatable {
        var isFailed: Bool { if case .failed = self { true } else { false } }
        var isPreparingPhase: Bool { if case .preparing = self { true } else { false } }

        /// The server is preparing the file (0...1).
        case preparing(Double)
        /// The file is coming to the device (0...1).
        case transferring(Double)
        /// The connection broke at this fraction; continues from there once the network is back.
        case interrupted(Double)
        case failed(String)
    }

    /// A download in progress; kept on disk so it survives a restart.
    struct Pending: Codable {
        var item: Item
        var key: String
        var quality: String
        var subtitles: [SubtitleTrack] = []
        var segments: [Segment]?
        var chapters: [Chapter]?
        /// The profile that started it.
        var profile: Int?
        var server: String?
    }

    static let shared = DownloadStore()

    private(set) var saved: [SavedDownload] = []
    private(set) var phases: [Int: Phase] = [:] { didSet { phasesChanged(from: oldValue) } }
    private var pending: [Int: Pending] = [:]
    private var client: KinoraClient?
    private var poller: Task<Void, Never>?
    private let session: URLSession
    private let bridge = SessionBridge()

    let dir: URL

    private init() {
        let base = FileManager.default.urls(for: .applicationSupportDirectory, in: .userDomainMask)[0]
        var d = base.appendingPathComponent("Downloads", isDirectory: true)
        try? FileManager.default.createDirectory(at: d, withIntermediateDirectories: true)
        var values = URLResourceValues()
        values.isExcludedFromBackup = true
        try? d.setResourceValues(values)
        dir = d
        let config = URLSessionConfiguration.background(withIdentifier: Self.sessionID)
        config.sessionSendsLaunchEvents = true
        config.isDiscretionary = false
        config.allowsCellularAccess = true
        config.timeoutIntervalForRequest = 120 // the server is silent for up to 45 seconds while a file is prepared
        config.httpMaximumConnectionsPerHost = 12 // waiting requests must not block the ready ones
        session = URLSession(configuration: config, delegate: bridge, delegateQueue: nil)
        bridge.dir = d
        bridge.store = self
        load()
        session.getAllTasks { tasks in
            let running = Dictionary(tasks.compactMap { t in t.taskDescription.flatMap(Int.init).map { ($0, t.countOfBytesReceived > 0) } },
                                     uniquingKeysWith: { $0 || $1 })
            Task { @MainActor in self.resume(running: running) }
        }
        // Network back, or the app in front again: interrupted downloads continue.
        let center = NotificationCenter.default
        center.addObserver(forName: NetworkStatus.cameOnline, object: nil, queue: .main) { _ in
            MainActor.assumeIsolated { DownloadStore.shared.retryInterrupted() }
        }
        center.addObserver(forName: UIApplication.willEnterForegroundNotification, object: nil, queue: .main) { _ in
            MainActor.assumeIsolated {
                DownloadStore.shared.retryInterrupted()
                DownloadStore.shared.requestMissing()
            }
        }
    }

    // MARK: - profiles

    /// The profile in use (online, or the last one used when the app starts offline). Every profile sees only
    /// its own downloads, so a kids profile never finds a title another profile saved.
    private(set) var profileID: Int?
    private(set) var profileIsKids = false

    func use(profile: Profile?) {
        profileID = profile?.id
        profileIsKids = profile?.isKids ?? false
    }

    private func isVisible(_ owners: [Int]?) -> Bool {
        OfflineAccess.canSee(owners: owners, profileID: profileID, isKids: profileIsKids)
    }

    /// The current profile's saved titles.
    var visible: [SavedDownload] { saved.filter { isVisible($0.profiles) } }

    /// The current profile's downloads in progress.
    var visiblePhases: [Int: Phase] { phases.filter { id, _ in isVisible(pending[id]?.profile.map { [$0] }) } }

    // MARK: - queries

    /// A saved title the current profile may see.
    func download(for id: Int) -> SavedDownload? { saved.first { $0.id == id && isVisible($0.profiles) } }

    /// A saved title, whoever saved it.
    private func savedAny(_ id: Int) -> SavedDownload? { saved.first { $0.id == id } }

    func fileURL(_ d: SavedDownload) -> URL { dir.appendingPathComponent("\(d.id).mp4") }

    /// Playback info for a saved title, with subtitles pointing at the local files.
    func localInfo(for item: Item) -> PlaybackInfo? {
        guard let d = download(for: item.id), FileManager.default.fileExists(atPath: fileURL(d).path) else { return nil }
        let subs = d.subtitles.filter(\.isOnDevice).map { t in
            var t = t
            t.url = dir.appendingPathComponent(t.url).absoluteString
            return t
        }
        return .local(url: fileURL(d).absoluteString, item: d.item, subtitles: subs, segments: d.segments, chapters: d.chapters)
    }

    func pendingTitle(_ id: Int) -> String {
        guard let i = pending[id]?.item else { return L("Letöltés") }
        return [i.seriesTitle, i.episodeLabel, i.title].compactMap { $0 }.joined(separator: " · ")
    }

    var usedBytes: Int64 { saved.reduce(0) { $0 + $1.size } }

    // MARK: - actions

    /// Signed in: polling of server-side jobs can continue.
    func attach(_ client: KinoraClient) {
        self.client = client
        if pending.values.contains(where: { phases[$0.item.id].isPreparing }) { poll() }
        requestMissing()
        fetchMissingSubtitles(client)
    }

    /// Why a new download can't start: the space limit is reached or the device is almost full.
    func roomError() -> String? {
        let limit = Int64(AppSettings.downloadLimitGB) * 1_000_000_000
        if limit > 0, usedBytes >= limit {
            return L("Elérted a letöltésekre beállított {0} GB-os keretet. Törölj valamit, vagy emeld a keretet a beállításokban.", AppSettings.downloadLimitGB)
        }
        let free = (try? dir.resourceValues(forKeys: [.volumeAvailableCapacityForImportantUsageKey]))?
            .volumeAvailableCapacityForImportantUsage ?? .max
        if free < 1_500_000_000 { return L("Kevés a szabad hely az eszközön (1,5 GB alatt).") }
        return nil
    }

    func start(_ item: Item, quality: String, client: KinoraClient) async throws {
        // Another profile on this device saved it already: no second copy, it just becomes this profile's too.
        // (The title page that offers the download comes from the server, so this profile may see the title.)
        if let pid = profileID, let i = saved.firstIndex(where: { $0.id == item.id }),
           FileManager.default.fileExists(atPath: fileURL(saved[i]).path) {
            var owners = saved[i].profiles ?? []
            if !owners.contains(pid) { owners.append(pid) }
            saved[i].profiles = owners
            persist()
            return
        }
        if let room = roomError() { throw DownloadError(message: room) }
        self.client = client
        let job = try await client.createDownload(item.id, quality: quality)
        var p = Pending(item: item, key: job.key, quality: quality)
        p.profile = profileID
        p.server = await client.server.id
        p.subtitles = (try? await client.subtitleStreams(item.id)) ?? []
        // Skip markers and chapters for offline use; a stream session the request opened is stopped.
        if let info = try? await client.playback(item.id, PlaybackRequest(start: 0)) {
            if let s = info.session { try? await client.stopStream(s) }
            p.segments = info.segments
            p.chapters = info.chapters
        }
        pending[item.id] = p
        persist()
        phases[item.id] = job.isDone ? .transferring(0) : .preparing(job.progress ?? 0)
        await request(p)
        if !job.isDone { poll() }
    }

    /// Queues every episode of a season that is not saved or on its way yet; returns how many started.
    @discardableResult
    func startAll(_ episodes: [Item], quality: String, client: KinoraClient) async throws -> Int {
        // Leaving the app right after the tap must not stop the list halfway.
        let background = UIApplication.shared.beginBackgroundTask(withName: "kinora.startAll")
        defer { UIApplication.shared.endBackgroundTask(background) }
        var started = 0
        for ep in episodes where download(for: ep.id) == nil && phases[ep.id] == nil {
            do { try await start(ep, quality: quality, client: client); started += 1 }
            catch where started > 0 { break }
        }
        return started
    }

    /// Watched to the end: removed when the user asked for that.
    func watched(_ id: Int) {
        if AppSettings.deleteWatchedDownloads { delete(id) }
    }

    private func cancelTasks(_ id: Int) {
        session.getAllTasks { tasks in
            tasks.filter { $0.taskDescription == String(id) }.forEach { $0.cancel() }
        }
    }

    func cancel(_ id: Int) {
        cancelTasks(id)
        pending[id] = nil
        phases[id] = nil
        dropResumeData(id)
        persist()
    }

    func delete(_ id: Int) {
        guard let d = download(for: id) else { return }
        // Saved by other profiles too: only this profile lets go of it.
        if let rest = OfflineAccess.afterDelete(owners: d.profiles, profileID: profileID),
           let i = saved.firstIndex(where: { $0.id == id }) {
            saved[i].profiles = rest
            persist()
            return
        }
        try? FileManager.default.removeItem(at: fileURL(d))
        for t in d.subtitles { try? FileManager.default.removeItem(at: dir.appendingPathComponent(t.url)) }
        saved.removeAll { $0.id == id }
        persist()
    }

    // MARK: - server side

    private func poll() {
        guard poller == nil else { return }
        poller = Task { [weak self] in
            while let self, !Task.isCancelled {
                let waiting = self.pending.values.filter { self.phases[$0.item.id].isPreparing }
                if waiting.isEmpty { break }
                if let c = self.client, let list = try? await c.downloads() {
                    for p in waiting {
                        guard let job = list.jobs.first(where: { $0.key == p.key }) else {
                            self.phases[p.item.id] = .failed(L("A szerver elvetette a letöltést."))
                            continue
                        }
                        if job.isDone { self.transfer(p) }
                        else if job.isFailed {
                            self.phases[p.item.id] = .failed(job.error ?? L("Sikertelen átkódolás."))
                            self.cancelTasks(p.item.id)
                        }
                        else { self.phases[p.item.id] = .preparing(job.progress ?? 0) }
                    }
                }
                try? await Task.sleep(for: .seconds(3))
            }
            self?.poller = nil
        }
    }

    /// The file is ready: fetched now, unless its waiting request is receiving it already.
    private func transfer(_ p: Pending) {
        let id = p.item.id
        phases[id] = .transferring(0)
        Task {
            // The waiting request is answered within a second, and a small file is here by now.
            try? await Task.sleep(for: .seconds(3))
            let tasks = await session.allTasks.filter { $0.taskDescription == String(id) }
            if tasks.contains(where: { $0.countOfBytesReceived > 0 }) { return }
            guard pending[id] != nil else { return }
            tasks.forEach { $0.cancel() } // still waiting, maybe put off by the system
            await request(p)
        }
    }

    /// Hands the file to the system's downloader, ready or not. The server answers when it is, so the
    /// download goes on without the app, which can't ask while it is suspended.
    private func request(_ p: Pending) async {
        let id = p.item.id
        guard let client, var request = await client.downloadRequest(p.key) else {
            if pending[id] != nil { phases[id] = .failed(L("A szerver nem érhető el.")) }
            return
        }
        guard pending[id] != nil else { return }
        request.allowsCellularAccess = !AppSettings.downloadsWifiOnly
        enqueue(id, request)
        Task { await fetchSubtitles(id) }
    }

    private func enqueue(_ id: Int, _ request: URLRequest, after delay: TimeInterval = 0) {
        let task = session.downloadTask(with: request)
        task.taskDescription = String(id)
        if delay > 0 { task.earliestBeginDate = Date(timeIntervalSinceNow: delay) }
        task.resume()
    }

    /// Requests the files that are being prepared and that nothing waits for (started by an older version
    /// of the app, or dropped by the system when the app was force quit).
    private func requestMissing() {
        guard client != nil else { return }
        Task {
            let asked = Set(await session.allTasks.compactMap { $0.taskDescription.flatMap(Int.init) })
            for p in pending.values where phases[p.item.id].isPreparing && !asked.contains(p.item.id) { await request(p) }
        }
    }

    /// The file wasn't ready, or the wait for it broke off: asked for again later. The request is the one that
    /// ended, because the app may run in the background here, without a signed-in client.
    fileprivate func notReady(_ id: Int, _ request: URLRequest?, after delay: TimeInterval) {
        guard pending[id] != nil, let request else { return }
        if !phases[id].isPreparing { phases[id] = .preparing(0) }
        enqueue(id, request, after: delay)
        if client != nil { poll() }
    }

    /// Subtitles are small and come with the session token, next to the video. Those that didn't make it
    /// before the app was suspended are fetched when it runs again, also when the video is saved by then.
    private func fetchSubtitles(_ id: Int) async {
        guard let client else { return }
        for t in pending[id]?.subtitles ?? savedAny(id)?.subtitles ?? [] where !t.isOnDevice {
            guard let data = try? await client.data(t.url) else { continue }
            let name = "\(id).\(t.idx).vtt"
            func place(_ tracks: inout [SubtitleTrack]) {
                if let i = tracks.firstIndex(where: { $0.idx == t.idx }) { tracks[i].url = name }
            }
            if pending[id] != nil { place(&pending[id]!.subtitles) }
            else if let i = saved.firstIndex(where: { $0.id == id }) { place(&saved[i].subtitles) }
            else { return } // cancelled or deleted meanwhile
            try? data.write(to: dir.appendingPathComponent(name))
        }
        persist()
    }

    private func fetchMissingSubtitles(_ client: KinoraClient) {
        Task {
            let server = await client.server.id
            for d in saved where d.server == server && d.subtitles.contains(where: { !$0.isOnDevice }) { await fetchSubtitles(d.id) }
        }
    }

    // MARK: - background launches

    static let sessionID = "kinora.downloads"
    private var backgroundDone: (() -> Void)?

    func handleBackgroundEvents(_ done: @escaping () -> Void) { backgroundDone = done }

    fileprivate func eventsDelivered() {
        backgroundDone?()
        backgroundDone = nil
    }

    private func resume(running: [Int: Bool]) {
        for (id, _) in pending where phases[id] == nil {
            // A transfer the system still runs, one broken off earlier, or a job to check again on the server.
            // A running one without a byte yet is still waiting for the server.
            if let receiving = running[id] { phases[id] = receiving ? .transferring(0) : .preparing(0) }
            else if hasResumeData(id) { phases[id] = .interrupted(0) }
            else { phases[id] = .preparing(0) }
        }
        if client != nil { poll() }
        requestMissing()
        retryInterrupted()
    }

    // MARK: - continuing a broken transfer

    private var retries: [Int: Int] = [:]
    private var retryTimer: Task<Void, Never>?

    private func resumeURL(_ id: Int) -> URL { dir.appendingPathComponent("\(id).resume") }
    private func hasResumeData(_ id: Int) -> Bool { FileManager.default.fileExists(atPath: resumeURL(id).path) }
    private func dropResumeData(_ id: Int) { try? FileManager.default.removeItem(at: resumeURL(id)) }

    /// Starts the interrupted transfers again: from where they stopped when the system left resume
    /// data (the server answers the rest with a range request), from the start otherwise.
    func retryInterrupted() {
        for (id, phase) in phases {
            guard case .interrupted(let f) = phase, let p = pending[id] else { continue }
            // Resume data carries no cellular setting: wait for Wi-Fi when the user asked for that.
            if AppSettings.downloadsWifiOnly && NetworkStatus.shared.isExpensive { continue }
            if let data = try? Data(contentsOf: resumeURL(id)) {
                dropResumeData(id) // used up; a failed attempt leaves fresh resume data or none
                phases[id] = .transferring(f)
                let task = session.downloadTask(withResumeData: data)
                task.taskDescription = String(id)
                task.resume()
            } else if client != nil {
                transfer(p)
            }
        }
        scheduleRetry()
    }

    /// While the app runs, tries again after a growing pause (the network may be back without a
    /// path change, or the server was restarting).
    private func scheduleRetry() {
        guard retryTimer == nil, phases.values.contains(where: { if case .interrupted = $0 { true } else { false } }) else { return }
        let attempt = phases.compactMap { id, ph -> Int? in if case .interrupted = ph { retries[id] ?? 0 } else { nil } }.min() ?? 0
        retryTimer = Task { [weak self] in
            try? await Task.sleep(for: .seconds(min(120, 5 * pow(2, Double(attempt)))))
            guard let self, !Task.isCancelled else { return }
            self.retryTimer = nil
            self.retryInterrupted()
        }
    }

    // MARK: - session events (from the bridge)

    fileprivate func progressed(_ id: Int, _ fraction: Double) {
        if pending[id] != nil { phases[id] = .transferring(fraction) }
    }

    fileprivate func finished(_ id: Int, size: Int64) {
        guard let p = pending[id] else { return }
        retries[id] = nil
        dropResumeData(id)
        var owners = savedAny(id)?.profiles ?? []
        if let pid = p.profile, !owners.contains(pid) { owners.append(pid) }
        saved.removeAll { $0.id == id }
        saved.insert(SavedDownload(item: p.item, quality: p.quality, size: size, savedAt: .now,
                                   subtitles: p.subtitles, segments: p.segments, chapters: p.chapters,
                                   profiles: p.profile == nil ? nil : owners, server: p.server), at: 0)
        pending[id] = nil
        phases[id] = nil
        persist()
    }

    fileprivate func failed(_ id: Int, _ message: String) {
        guard pending[id] != nil else { return }
        retries[id] = nil
        dropResumeData(id) // a server error: a range request against it would not help
        phases[id] = .failed(message)
    }

    /// The connection broke (or the system stopped the transfer). Kept with its resume data and
    /// tried again: at once (the system may have woken the app in the background just for this),
    /// then whenever the network comes back or the app returns to the front.
    fileprivate func interrupted(_ id: Int, resumeData: Data?, request: URLRequest?) {
        guard pending[id] != nil else { return }
        // Nothing had arrived: the wait for the file broke off, not its transfer. Without a signed-in client
        // (woken in the background) the same request is all there is to start over with.
        if resumeData == nil, client == nil || phases[id] == nil || phases[id].isPreparing { return notReady(id, request, after: 15) }
        var fraction = 0.0
        switch phases[id] {
        case .transferring(let f)?, .interrupted(let f)?: fraction = f
        default: break
        }
        if let resumeData { try? resumeData.write(to: resumeURL(id), options: .atomic) }
        let attempt = (retries[id] ?? 0) + 1
        retries[id] = attempt
        phases[id] = .interrupted(fraction)
        if attempt == 1 { retryInterrupted() } else { scheduleRetry() }
    }

    // MARK: - Live Activity

    /// Counts what ended and shows the running downloads on the lock screen.
    private func phasesChanged(from old: [Int: Phase]) {
        for (id, was) in old where !was.isFailed {
            switch phases[id] {
            case .failed?: LiveActivities.downloadEnded(failed: true)
            case nil where savedAny(id) != nil: LiveActivities.downloadEnded(failed: false)
            default: break
            }
        }
        let running = phases.filter { !$0.value.isFailed }.sorted { $0.key < $1.key }
        let front = running.first { if case .transferring = $0.value { true } else { false } } ?? running.first
        let total = running.reduce(0.0) { sum, e in
            switch e.value {
            // Preparing on the server counts as the first half, the transfer as the second.
            case .preparing(let f): sum + f * 0.5
            case .transferring(let f), .interrupted(let f): sum + 0.5 + f * 0.5
            case .failed: sum
            }
        }
        LiveActivities.downloadsChanged(
            active: running.count,
            title: front.map { pendingTitle($0.key) } ?? "",
            fraction: running.isEmpty ? 1 : total / Double(running.count),
            preparing: running.allSatisfy { $0.value.isPreparingPhase })
    }

    // MARK: - persistence

    private var indexURL: URL { dir.appendingPathComponent("index.json") }
    private var pendingURL: URL { dir.appendingPathComponent("pending.json") }

    private func load() {
        saved = (try? Data(contentsOf: indexURL)).flatMap { try? JSONDecoder().decode([SavedDownload].self, from: $0) } ?? []
        pending = (try? Data(contentsOf: pendingURL)).flatMap { try? JSONDecoder().decode([Int: Pending].self, from: $0) } ?? [:]
    }

    private func persist() {
        try? JSONEncoder().encode(saved).write(to: indexURL, options: .atomic)
        try? JSONEncoder().encode(pending).write(to: pendingURL, options: .atomic)
    }
}

struct DownloadError: LocalizedError {
    var message: String
    var errorDescription: String? { message }
}

private extension Optional where Wrapped == DownloadStore.Phase {
    var isPreparing: Bool { if case .preparing? = self { true } else { false } }
}

/// URLSession delegate; the file must be moved before the callback returns.
private final class SessionBridge: NSObject, URLSessionDownloadDelegate, @unchecked Sendable {
    var dir: URL?
    weak var store: DownloadStore?

    func urlSession(_ session: URLSession, downloadTask: URLSessionDownloadTask, didWriteData _: Int64,
                    totalBytesWritten written: Int64, totalBytesExpectedToWrite total: Int64) {
        guard let id = downloadTask.taskDescription.flatMap(Int.init), total > 0,
              let code = (downloadTask.response as? HTTPURLResponse)?.statusCode, code == 200 || code == 206 else { return }
        let f = Double(written) / Double(total)
        Task { @MainActor [weak store] in store?.progressed(id, f) }
    }

    func urlSession(_ session: URLSession, downloadTask: URLSessionDownloadTask, didFinishDownloadingTo location: URL) {
        guard let id = downloadTask.taskDescription.flatMap(Int.init), let dir else { return }
        let code = (downloadTask.response as? HTTPURLResponse)?.statusCode ?? 0
        guard code == 200 || code == 206 else {
            let retryAfter = (downloadTask.response as? HTTPURLResponse)?.value(forHTTPHeaderField: "Retry-After")
            if let delay = DownloadWait.retryDelay(status: code, retryAfter: retryAfter) {
                let request = downloadTask.originalRequest
                Task { @MainActor [weak store] in store?.notReady(id, request, after: delay) }
                return
            }
            Task { @MainActor [weak store] in store?.failed(id, L("A szerver hibát adott ({0}).", code)) }
            return
        }
        let dest = dir.appendingPathComponent("\(id).mp4")
        try? FileManager.default.removeItem(at: dest)
        do {
            try FileManager.default.moveItem(at: location, to: dest)
            let size = (try? FileManager.default.attributesOfItem(atPath: dest.path)[.size] as? Int64) ?? 0
            Task { @MainActor [weak store] in store?.finished(id, size: size) }
        } catch {
            Task { @MainActor [weak store] in store?.failed(id, L("Nem sikerült menteni a fájlt.")) }
        }
    }

    func urlSession(_ session: URLSession, task: URLSessionTask, didCompleteWithError error: (any Error)?) {
        guard let error, let id = task.taskDescription.flatMap(Int.init) else { return }
        let data = (error as NSError).userInfo[NSURLSessionDownloadTaskResumeData] as? Data
        // Cancelled by the user (no resume data); the system cancelling it, e.g. after a force quit, leaves some.
        if (error as? URLError)?.code == .cancelled && data == nil { return }
        let request = task.originalRequest
        Task { @MainActor [weak store] in store?.interrupted(id, resumeData: data, request: request) }
    }

    /// Everything that happened while the app was suspended is handled; it may be suspended again.
    func urlSessionDidFinishEvents(forBackgroundURLSession session: URLSession) {
        Task { @MainActor [weak store] in store?.eventsDelivered() }
    }
}

private extension SubtitleTrack {
    /// Fetched: `url` is the file name next to the video, no longer the path on the server.
    var isOnDevice: Bool { !url.contains("/") }
}
