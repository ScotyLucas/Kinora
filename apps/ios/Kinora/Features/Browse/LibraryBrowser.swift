import SwiftUI
import KinoraKit

/// The titles of one library on screen, narrowed and in order: shared by the iPhone, iPad, Mac and Apple TV pages.
/// The shown titles stay until the new ones arrive, and only the newest question's answer counts.
@MainActor @Observable
final class LibraryBrowser {
    let library: Library
    /// Kept while the library is open, also under a title's page; a new launch starts without filters.
    var filter = LibraryFilter()
    private(set) var facets: LibraryFacets?
    private(set) var items: [Item] = []
    private(set) var total = 0
    /// What the shown titles answer; nil before the first answer.
    private(set) var shown: LibraryQuery?
    private(set) var loading = false
    private(set) var loadingMore = false
    /// A later page or a new question that failed: the titles already shown stay, with this and a retry.
    private(set) var error: String?

    /// Counts the questions; an answer to an earlier one is dropped.
    @ObservationIgnored private var generation = 0

    init(library: Library) { self.library = library }

    var loaded: Bool { shown != nil }

    var fields: [LibraryFilter.Field] { filter.fields(for: library, facets) }

    func query(_ sort: LibrarySort) -> LibraryQuery {
        LibraryQuery(library: library, filter: filter, sort: sort.usable(in: library))
    }

    /// Answers `query`. The same question again (back from a title, after a playback) refreshes all the pages
    /// already loaded, so the place in a long library is kept.
    func load(_ query: LibraryQuery, _ model: AppModel) async {
        generation += 1
        let mine = generation
        loading = true
        defer { if mine == generation { loading = false } }
        if let shown, shown.filter.title != query.filter.title { // while typing
            try? await Task.sleep(for: .milliseconds(300))
            if Task.isCancelled { return }
        }
        error = nil
        do {
            let count = query == shown ? min(max(items.count, 60), 500) : 60
            let page = try await model.api { try await $0.items(query, limit: count) }
            guard mine == generation else { return }
            // past the largest page the server sends, the rest stays as it was
            let rest = query == shown && items.count > count ? Array(items.dropFirst(count)) : []
            let known = Set(page.items.map(\.id))
            items = page.items + rest.filter { !known.contains($0.id) }
            total = page.total
            shown = query
        } catch {
            guard mine == generation, !Task.isCancelled else { return }
            self.error = error.localizedDescription
        }
    }

    func more(_ model: AppModel) async {
        guard let shown, !loading, !loadingMore, items.count < total else { return }
        let mine = generation
        let offset = items.count
        loadingMore = true
        defer { loadingMore = false }
        error = nil
        do {
            let page = try await model.api { try await $0.items(shown, offset: offset) }
            guard mine == generation else { return }
            let known = Set(items.map(\.id))
            items += page.items.filter { !known.contains($0.id) }
            total = page.total
        } catch {
            guard mine == generation, !Task.isCancelled else { return }
            self.error = error.localizedDescription
        }
    }

    func loadFacets(_ model: AppModel) async {
        let id = library.id
        if let f = try? await model.api({ try await $0.facets(library: id) }) { facets = f }
    }

    // MARK: words

    var countText: String { L("{0} cím", total) }

    var showText: String {
        switch library.kind {
        case "movies": L("{0} film megjelenítése", total)
        case "shows": L("{0} sorozat megjelenítése", total)
        default: L("{0} cím megjelenítése", total)
        }
    }

    var noMatchText: String {
        switch library.kind {
        case "movies": L("Egyik filmre sem igaz mindegyik szűrő.")
        case "shows": L("Egyik sorozatra sem igaz mindegyik szűrő.")
        default: L("Egyik címre sem igaz mindegyik szűrő.")
        }
    }
}

extension LibrarySort {
    var arrow: String { ascending ? "arrow.up" : "arrow.down" }
    var directionText: String { ascending ? L("Növekvő") : L("Csökkenő") }
}
