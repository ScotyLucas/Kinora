import SwiftUI
import KinoraKit

// Felfedezés: search TMDB or browse its lists, and ask for a film or series the server does not have
// yet. Shown only when the server allows requests from this profile (`Me.canRequest`). iPhone and
// iPad only; the Apple TV app leaves it out.

enum DiscoverRoute: Hashable { case requests }

/// The Felfedezés tab with its own stack, so a title the library has can be opened from the sheet.
struct DiscoverTab: View {
    @State private var path = NavigationPath()

    var body: some View {
        NavigationStack(path: $path) {
            DiscoverView { path.append($0) }
                .browseDestinations()
                .navigationDestination(for: DiscoverRoute.self) { _ in RequestsView { path.append($0) } }
        }
        .onAppear(perform: takeRequestsLink)
        .onChange(of: model.requestsPending) { takeRequestsLink() }
    }

    @Environment(AppModel.self) private var model

    /// A tapped request notification: straight to Kéréseim.
    private func takeRequestsLink() {
        guard model.requestsPending else { return }
        model.requestsPending = false
        path = NavigationPath([DiscoverRoute.requests])
    }
}

struct DiscoverView: View {
    enum Kind: Hashable { case movies, series }

    @Environment(AppModel.self) private var model
    @Environment(\.metrics) private var metrics
    /// Opens a library item (already in the library).
    var open: (Item) -> Void

    @State private var kind = Kind.movies
    @State private var query = ""
    @State private var shelves: [Kind: [(DiscoverList, [DiscoverItem])]] = [:]
    /// What the four big streaming services have, per kind (after the first list, like the web page).
    @State private var services: [Kind: [(WatchProvider, [DiscoverItem])]] = [:]
    @State private var options: DiscoverOptions?
    @State private var shelfError: String?
    @State private var results: (movies: [DiscoverItem], series: [DiscoverItem])?
    @State private var searchError: String?
    @State private var selected: DiscoverItem?
    /// The filters of the web page; with any set, a paged grid stands in for the shelves.
    @State private var filter = DiscoverFilter()
    /// Leaves out what the library has, someone already asked for, or the profile has seen (kept per profile).
    @State private var onlyNew = false
    @State private var browse: Browse?
    @State private var browseError: String?
    @State private var loadingMore = false
    /// A service picked from a title's "where to watch" that the filter bar does not list.
    @State private var extraProviders: [WatchProvider] = []

    /// The pages of the filtered grid loaded so far.
    struct Browse {
        var key: BrowseKey
        var items: [DiscoverItem]
        var page: Int
        var pages: Int
        var total: Int
    }

    struct BrowseKey: Hashable {
        var kind: Kind
        var filter: DiscoverFilter
    }

    private var browseKey: BrowseKey { BrowseKey(kind: kind, filter: filter) }
    private var searching: Bool { !query.trimmingCharacters(in: .whitespaces).isEmpty }

    var body: some View {
        ScrollView {
            if searching { searchBody } else { browseBody }
        }
        .scrollDismissesKeyboard(.immediately)
        .kinoraScreen()
        .navigationTitle(L("Felfedezés"))
        .searchable(text: $query, placement: .navigationBarDrawer(displayMode: .always), prompt: L("Film vagy sorozat címe…"))
        .toolbar {
            ToolbarItem(placement: .topBarLeading) {
                NavigationLink(value: DiscoverRoute.requests) {
                    Label(L("Kéréseim"), systemImage: "tray.full")
                }
            }
            ToolbarItem(placement: .topBarTrailing) { AccountMenu() }
        }
        .onAppear(perform: takeHandedQuery)
        .onAppear { onlyNew = DiscoverHide.get(model) }
        .onChange(of: onlyNew) { DiscoverHide.set(onlyNew, model) }
        .onChange(of: model.discoverQuery) { takeHandedQuery() }
        .task { if options == nil, let client = model.client { options = try? await client.discoverOptions() } }
        .task(id: kind) { if shelves[kind] == nil { await loadShelves() } }
        .task(id: filter.isEmpty ? nil : browseKey) { if !filter.isEmpty { await loadBrowse() } }
        .task(id: query) {
            let q = query.trimmingCharacters(in: .whitespaces)
            guard !q.isEmpty else { results = nil; searchError = nil; return }
            try? await Task.sleep(for: .milliseconds(350))
            guard !Task.isCancelled else { return }
            await search(q)
        }
        .refreshable {
            if searching { await search(query.trimmingCharacters(in: .whitespaces)) }
            else if filter.isEmpty { await loadShelves() } else { await loadBrowse() }
        }
        .sheet(item: $selected) { item in
            DiscoverDetailSheet(item: item, open: { lib in selected = nil; open(lib) }, changed: refresh,
                                filterBy: { p in show(p, series: item.isSeries) },
                                filterTag: { t, series in show(t, series: series) })
                // Passed on by hand: on the Mac (Catalyst) a sheet does not always inherit the environment.
                .environment(model).environment(\.locale, Language.shared.locale)
        }
    }

    /// Keeps a title unless "only what I don't have" leaves it out (the web page's rule).
    private func keep(_ it: DiscoverItem) -> Bool {
        !onlyNew || it.isNew
    }

    /// A service of a title's "where to watch": everything it has, of the title's kind.
    private func show(_ p: WatchProvider, series: Bool) {
        selected = nil
        query = ""
        if !(options?.bigProviders ?? []).contains(where: { $0.id == p.id }) && !extraProviders.contains(where: { $0.id == p.id }) {
            extraProviders.append(p)
        }
        kind = series ? .series : .movies
        filter = DiscoverFilter(providers: [p.id])
    }

    /// A keyword, studio or network of a title: its titles, of the title's kind.
    private func show(_ t: DiscoverFilter.Tag, series: Bool) {
        selected = nil
        query = ""
        kind = series ? .series : .movies
        filter = DiscoverFilter(tag: t)
    }

    // MARK: - browsing

    @ViewBuilder private var browseBody: some View {
        VStack(alignment: .leading, spacing: 20) {
            Picker(L("Filmek vagy sorozatok"), selection: $kind) {
                Text(L("Filmek")).tag(Kind.movies)
                Text(L("Sorozatok")).tag(Kind.series)
            }
            .pickerStyle(.segmented)
            .frame(maxWidth: metrics.regular ? 360 : .infinity)
            .padding(.horizontal, metrics.gutter)
            .onChange(of: kind) {
                filter.fit(series: kind == .series)  // genres, networks, the state and some orders differ
                Haptic.select.play()
            }

            DiscoverFilterBar(filter: $filter, onlyNew: $onlyNew, options: options, series: kind == .series, extra: extraProviders)
                .onChange(of: filter) { Haptic.select.play() }

            if filter.isEmpty { shelvesBody } else { resultsBody }
        }
        .padding(.vertical, 12)
    }

    @ViewBuilder private var shelvesBody: some View {
        if let rows = shelves[kind] {
            if rows.allSatisfy({ $0.1.isEmpty }) {
                ContentUnavailableView(L("Felfedezés"), systemImage: "sparkles",
                                       description: Text(L("Most nem érhetők el a listák. Próbálj rákeresni egy címre.")))
                    .padding(.top, 40)
            } else {
                Text(L("Keress rá egy címre vagy böngéssz, és kérd meg: amint jóváhagyják, a szerver letölti és beteszi a könyvtárba."))
                    .font(.callout).foregroundStyle(Theme.muted)
                    .fixedSize(horizontal: false, vertical: true)
                    .padding(.horizontal, metrics.gutter)
                ForEach(Array(rows.enumerated()), id: \.element.0) { i, row in
                    shelf(row.0.title, row.1)
                    if i == 0 {
                        ForEach(services[kind] ?? [], id: \.0.id) { p, items in
                            shelf(L("{0} – most népszerű", BigProvider.label(for: p)), items, logo: p.logo) {
                                filter = DiscoverFilter(providers: [p.id])
                            }
                        }
                    }
                }
            }
        } else {
            LoadingState(error: shelfError) { Task { await loadShelves() } }
        }
    }

    @ViewBuilder private func shelf(_ title: String, _ all: [DiscoverItem], logo: String? = nil, more: (() -> Void)? = nil) -> some View {
        let items = all.filter(keep)
        if !items.isEmpty {
            VStack(alignment: .leading, spacing: 12) {
                HStack(spacing: 10) {
                    if let logo, let url = URL(string: logo) {
                        AsyncImage(url: url) { $0.resizable().scaledToFit() } placeholder: { Theme.raised }
                            .frame(width: 30, height: 30)
                            .clipShape(.rect(cornerRadius: 6))
                            .accessibilityHidden(true)
                    }
                    Text(title)
                        .font(Theme.display(metrics.sectionTitle))
                        .accessibilityAddTraits(.isHeader)
                    Spacer(minLength: 8)
                    if let more {
                        Button(L("Összes"), action: more)
                            .font(.subheadline.weight(.semibold))
                            .foregroundStyle(Theme.amber)
                            .buttonStyle(.plain)
                    }
                }
                .padding(.horizontal, metrics.gutter)
                ScrollView(.horizontal, showsIndicators: false) {
                    LazyHStack(alignment: .top, spacing: metrics.spacing) {
                        ForEach(items, id: \.key) { it in
                            Button { selected = it } label: { DiscoverCard(item: it) }
                                .buttonStyle(.plain)
                                .frame(width: metrics.poster)
                        }
                    }
                    .padding(.horizontal, metrics.gutter)
                }
            }
        }
    }

    private func loadShelves() async {
        let k = kind
        let lists = k == .movies ? DiscoverList.movies : DiscoverList.series
        do {
            // The first list's error (acquisition switched off, no metadata key) is shown; another
            // list that fails stays empty.
            let first = try await model.api { try await $0.discover(lists[0]) }
            var rows: [(DiscoverList, [DiscoverItem])] = [(lists[0], first)]
            if let client = model.client {
                let rest = await withTaskGroup(of: (Int, [DiscoverItem]).self) { group in
                    for (i, l) in lists.enumerated().dropFirst() {
                        group.addTask { (i, (try? await client.discover(l)) ?? []) }
                    }
                    var got: [Int: [DiscoverItem]] = [:]
                    for await (i, items) in group { got[i] = items }
                    return got
                }
                for i in 1..<lists.count { rows.append((lists[i], rest[i] ?? [])) }
            }
            shelfError = nil
            shelves[k] = rows
            await loadServices(k)
        } catch is CancellationError {
        } catch {
            shelfError = error.localizedDescription
        }
    }

    /// The first four services' shelves (like the web page); a service the region lacks, or one that fails, is left out.
    private func loadServices(_ k: Kind) async {
        guard let client = model.client else { return }
        if options == nil { options = try? await client.discoverOptions() }
        let provs = Array((options?.bigProviders ?? []).prefix(4))
        guard !provs.isEmpty else { services[k] = []; return }
        let series = k == .series
        let got = await withTaskGroup(of: (Int, [DiscoverItem]).self) { group in
            for (i, p) in provs.enumerated() {
                group.addTask { (i, (try? await client.discoverBrowse(provider: p.id, series: series).results) ?? []) }
            }
            var out: [Int: [DiscoverItem]] = [:]
            for await (i, items) in group { out[i] = items }
            return out
        }
        services[k] = provs.enumerated().map { ($0.element, got[$0.offset] ?? []) }
    }

    // MARK: - filtered grid

    @ViewBuilder private var resultsBody: some View {
        if let b = browse, b.key == browseKey {
            let items = b.items.filter(keep)
            if b.total == 0 || (items.isEmpty && b.page >= b.pages) {
                ContentUnavailableView {
                    Label(L("Nincs találat ezekkel a szűrőkkel."), systemImage: "line.3.horizontal.decrease.circle")
                } description: {
                    if !filter.providers.isEmpty { Text(L("A szolgáltatók kínálata országonként más. Próbáld kevesebb szűrővel.")) }
                } actions: {
                    Button(L("Szűrők törlése")) { filter = DiscoverFilter() }
                }
                .padding(.top, 30)
            } else {
                VStack(alignment: .leading, spacing: 12) {
                    Text(L("{0} cím", b.total)).font(.callout).foregroundStyle(Theme.muted)
                    LazyVGrid(columns: metrics.posterGrid, spacing: metrics.regular ? 28 : 20) {
                        ForEach(items, id: \.key) { it in
                            Button { selected = it } label: { DiscoverCard(item: it) }
                                .buttonStyle(.plain)
                                .onAppear { if it.key == items.last?.key { Task { await loadMore() } } }
                        }
                    }
                    if loadingMore || b.page < b.pages {
                        ProgressView().frame(maxWidth: .infinity).padding(.vertical, 16)
                            .onAppear { Task { await loadMore() } }
                    }
                }
                .padding(.horizontal, metrics.regular ? metrics.gutter : 16)
            }
        } else if let browseError {
            LoadingState(error: browseError) { Task { await loadBrowse() } }
        } else {
            ProgressView().controlSize(.large).padding(.top, 60).frame(maxWidth: .infinity)
        }
    }

    private func loadBrowse() async {
        let key = browseKey
        browseError = nil
        do {
            let r = try await model.api { try await $0.discoverBrowse(key.filter, series: key.kind == .series, page: 1) }
            guard key == browseKey else { return }
            browse = Browse(key: key, items: r.results, page: r.page ?? 1, pages: r.totalPages ?? 1, total: r.total ?? r.results.count)
            await fillOnlyNew()
        } catch is CancellationError {
        } catch {
            guard key == browseKey else { return }
            browse = nil
            browseError = error.localizedDescription
        }
    }

    /// The next page of the filtered grid.
    private func loadMore() async {
        guard !loadingMore, let b = browse, b.key == browseKey, b.page < b.pages else { return }
        loadingMore = true
        defer { loadingMore = false }
        do {
            let r = try await model.api { try await $0.discoverBrowse(b.key.filter, series: b.key.kind == .series, page: b.page + 1) }
            guard var cur = browse, cur.key == b.key else { return }
            let seen = Set(cur.items.map(\.key))
            cur.items += r.results.filter { !seen.contains($0.key) }
            cur.page = r.page ?? b.page + 1
            cur.pages = r.totalPages ?? cur.pages
            browse = cur
        } catch {
            // The grid stops growing; pulling to refresh starts it over.
            if var cur = browse, cur.key == b.key { cur.pages = cur.page; browse = cur }
        }
    }

    /// With "only what I don't have", a page may keep few titles: load on until the grid fills a screen.
    private func fillOnlyNew() async {
        var tries = 0
        while onlyNew, tries < 4, let b = browse, b.key == browseKey, b.page < b.pages, b.items.filter(keep).count < 18 {
            tries += 1
            await loadMore()
        }
    }

    // MARK: - search

    @ViewBuilder private var searchBody: some View {
        if let results {
            let movies = results.movies.filter(keep), series = results.series.filter(keep)
            if movies.isEmpty && series.isEmpty {
                ContentUnavailableView.search(text: query).padding(.top, 60)
            } else {
                VStack(alignment: .leading, spacing: 28) {
                    // The kind chosen comes first, as on the web page.
                    if kind == .series && !series.isEmpty { grid(L("Sorozatok"), series) }
                    if !movies.isEmpty { grid(L("Filmek"), movies) }
                    if kind == .movies && !series.isEmpty { grid(L("Sorozatok"), series) }
                }
                .padding(.vertical, 16)
            }
        } else if let searchError {
            LoadingState(error: searchError) { Task { await search(query) } }
        } else {
            ProgressView().controlSize(.large).padding(.top, 80).frame(maxWidth: .infinity)
        }
    }

    private func grid(_ title: String, _ items: [DiscoverItem]) -> some View {
        VStack(alignment: .leading, spacing: 12) {
            Text(title).font(Theme.display(metrics.sectionTitle)).accessibilityAddTraits(.isHeader)
            LazyVGrid(columns: metrics.posterGrid, spacing: metrics.regular ? 28 : 20) {
                ForEach(items, id: \.key) { it in
                    Button { selected = it } label: { DiscoverCard(item: it) }.buttonStyle(.plain)
                }
            }
        }
        .padding(.horizontal, metrics.regular ? metrics.gutter : 16)
    }

    private func search(_ q: String) async {
        guard !q.isEmpty else { return }
        do {
            let r = try await model.api { client in
                async let mv = client.discoverSearch(q, series: false)
                async let tv = client.discoverSearch(q, series: true)
                return try await (movies: mv, series: tv)
            }
            searchError = nil
            results = r
        } catch is CancellationError {
        } catch {
            results = nil
            searchError = error.localizedDescription
        }
    }

    /// A title the library search did not find arrives in the search field.
    private func takeHandedQuery() {
        guard !model.discoverQuery.isEmpty else { return }
        query = model.discoverQuery
        model.discoverQuery = ""
    }

    /// After a request or a cancel: the cards show the new state.
    private func refresh() {
        Task {
            if searching { await search(query.trimmingCharacters(in: .whitespaces)) }
            if !filter.isEmpty { await loadBrowse() }
            shelves[kind] = nil
            await loadShelves()
        }
    }
}

// MARK: - card

/// A TMDB poster with the title and a badge for what the server knows about it.
struct DiscoverCard: View {
    var item: DiscoverItem
    /// Said in place of the server's badge, in amber (a collection shelf's "this one").
    var mark: String? = nil

    var body: some View {
        VStack(alignment: .leading, spacing: 6) {
            RemotePoster(url: item.poster, title: item.title)
                .overlay(alignment: .topLeading) { badge.padding(6) }
                .overlay(alignment: .bottomTrailing) { seenMark.padding(6) }
                .clipShape(.rect(cornerRadius: 8))
                .pointerLift(cornerRadius: 8)
            Text(item.title).font(.subheadline.weight(.semibold)).lineLimit(1)
            // no release date yet: an announced title, not a blank line
            Text(item.year.flatMap { $0 > 0 ? String($0) : nil } ?? L("Bejelentve"))
                .font(.caption).foregroundStyle(Theme.muted).lineLimit(1)
        }
        .accessibilityElement(children: .combine)
        .accessibilityValue([badgeText, seenText].compactMap { $0 }.joined(separator: ", "))
    }

    private var seenText: String? {
        guard let w = item.watched else { return nil }
        return item.isSeries ? L("{0} részt láttál", w.episodes ?? 0) : L("Láttad")
    }

    /// Seen by this profile: an amber tick (series: with the episodes watched).
    @ViewBuilder private var seenMark: some View {
        if let w = item.watched {
            HStack(spacing: 2) {
                Image(systemName: "checkmark").font(.system(size: 10, weight: .heavy))
                if item.isSeries, let n = w.episodes, n > 0 {
                    Text("\(n)").font(.caption2.weight(.bold).monospacedDigit())
                }
            }
            .foregroundStyle(Theme.amberInk)
            .padding(.horizontal, item.isSeries ? 7 : 0)
            .frame(minWidth: 22, minHeight: 22)
            .background(Theme.amber, in: .capsule)
            .shadow(color: .black.opacity(0.45), radius: 3, y: 1)
            .accessibilityHidden(true)
        }
    }

    private var badgeText: String? {
        if let mark { return mark }
        if let s = AcqRequest.Status(state: item.request) { return s.label }
        if item.itemId != nil { return item.isSeries ? L("Van belőle") : L("Könyvtárban") }
        if item.followed == true { return L("Figyelve") }
        return nil
    }

    @ViewBuilder private var badge: some View {
        if let t = badgeText {
            let st = AcqRequest.Status(state: item.request)
            let warn = st == .denied || st == .failed
            let lit = mark != nil || (item.itemId != nil && item.request == nil)
            Text(t)
                .font(.caption2.weight(.bold))
                .lineLimit(1)
                .padding(.horizontal, 7).padding(.vertical, 3)
                .foregroundStyle(lit ? Theme.amberInk : Theme.plasterBright)
                .background(lit ? Theme.amber : (warn ? Theme.danger.opacity(0.9) : Theme.black.opacity(0.78)),
                            in: .capsule)
        }
    }
}

/// A 2:3 poster from a public URL (TMDB), with the title on a placeholder while loading or missing.
struct RemotePoster: View {
    var url: String?
    var title: String

    var body: some View {
        Rectangle()
            .fill(LinearGradient(colors: [Theme.raised, Theme.panel], startPoint: .topLeading, endPoint: .bottomTrailing))
            .aspectRatio(2 / 3, contentMode: .fit)
            .overlay {
                AsyncImage(url: url.flatMap(URL.init(string:)), transaction: Transaction(animation: .easeOut(duration: 0.2))) { phase in
                    if let img = phase.image {
                        img.resizable().scaledToFill()
                    } else {
                        Text(title)
                            .font(Theme.display(18, weight: .bold))
                            .foregroundStyle(Theme.plaster.opacity(0.85))
                            .multilineTextAlignment(.center)
                            .lineLimit(3)
                            .minimumScaleFactor(0.6)
                            .padding(10)
                    }
                }
            }
            .clipped()
            .accessibilityHidden(true)
    }
}
