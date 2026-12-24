import SwiftUI
import KinoraKit

/// Where a Felfedezés sheet can go from a title: another title, a person, a collection.
enum DiscoverDest: Hashable {
    case title(DiscoverItem)
    case person(id: Int, name: String)
    case collection(id: Int, name: String)
}

/// What the pages of a Felfedezés sheet do outside themselves.
struct DiscoverNav {
    /// Opens a library item (closes the sheet first).
    var open: (Item) -> Void
    /// A request was sent or taken back.
    var changed: () -> Void
    /// Closes the whole sheet (also from a page pushed onto it).
    var close: () -> Void
    var push: (DiscoverDest) -> Void
    /// A streaming service of "where to watch" was tapped: the Felfedezés shows what it has.
    var filterBy: ((WatchProvider) -> Void)?
    /// A keyword, studio or network was tapped: the Felfedezés lists its titles (`true`: series).
    var filterTag: ((DiscoverFilter.Tag, Bool) -> Void)?
}

/// A film or series from TMDB in a sheet with its own stack: its people, collection and recommendations
/// open in the sheet, with a back button, and close together with it.
struct DiscoverDetailSheet: View {
    @Environment(AppModel.self) private var model
    @Environment(\.dismiss) private var dismiss
    /// The first page: a title, or (from a library film's page) its collection.
    var start: DiscoverDest
    /// The title is in the library: open it there.
    var open: (Item) -> Void
    /// A request was sent or taken back.
    var changed: () -> Void
    var filterBy: ((WatchProvider) -> Void)? = nil
    var filterTag: ((DiscoverFilter.Tag, Bool) -> Void)? = nil
    @State private var path = NavigationPath()

    init(start: DiscoverDest, open: @escaping (Item) -> Void, changed: @escaping () -> Void,
         filterBy: ((WatchProvider) -> Void)? = nil, filterTag: ((DiscoverFilter.Tag, Bool) -> Void)? = nil) {
        self.start = start; self.open = open; self.changed = changed; self.filterBy = filterBy; self.filterTag = filterTag
    }

    init(item: DiscoverItem, open: @escaping (Item) -> Void, changed: @escaping () -> Void,
         filterBy: ((WatchProvider) -> Void)? = nil, filterTag: ((DiscoverFilter.Tag, Bool) -> Void)? = nil) {
        self.init(start: .title(item), open: open, changed: changed, filterBy: filterBy, filterTag: filterTag)
    }

    var body: some View {
        NavigationStack(path: $path) {
            page(start, root: true)
                .navigationDestination(for: DiscoverDest.self) { page($0, root: false) }
        }
        .presentationDetents([.large])
        .presentationBackground(Theme.black)
        // On the Mac a sheet is a small window by default: give it room for the whole page.
        .macSheet(width: 780, height: 760)
    }

    @ViewBuilder private func page(_ dest: DiscoverDest, root: Bool) -> some View {
        switch dest {
        case .title(let it): DiscoverDetailPage(item: it, nav: nav, root: root)
        case .person(let id, let name): DiscoverPersonPage(id: id, name: name, nav: nav, root: root)
        case .collection(let id, let name): DiscoverCollectionPage(id: id, name: name, nav: nav, root: root)
        }
    }

    private var nav: DiscoverNav {
        DiscoverNav(open: open, changed: changed, close: { dismiss() }, push: { path.append($0) },
                    filterBy: filterBy.map { f in { p in dismiss(); f(p) } },
                    filterTag: filterTag.map { f in { t, s in dismiss(); f(t, s) } })
    }
}

/// A film or series from TMDB: what it is, where it streams, and the request (or the way to ask for it);
/// under it the people, the collection, the tags and what to watch after it.
struct DiscoverDetailPage: View {
    enum SeasonMode: String, Hashable { case all, future, seasons }

    @Environment(AppModel.self) private var model
    var item: DiscoverItem
    var nav: DiscoverNav
    /// The sheet's first page: "Bezárás" on the left; a pushed page has the back button there.
    var root: Bool

    @State private var detail: Detail?
    @State private var error: String?
    @State private var libraries: [RequestLibraries.Lib]?
    @State private var library: Int?
    @State private var seasonMode = SeasonMode.all
    @State private var chosen = Set<Int>()
    @State private var busy = false
    @State private var actionError: String?
    @State private var sent: String?
    @State private var confirmCancel = false
    /// Other sites' ratings and the box office, loaded after the details.
    @State private var scores: Scores?
    /// The YouTube trailer, when TMDB knows one.
    @State private var trailer: Trailer?
    @State private var playingTrailer: Trailer?
    @Environment(\.horizontalSizeClass) private var hSize

    /// The film and series details in one shape.
    struct Detail {
        var id: Int
        var title: String
        var originalTitle: String?
        var facts: String
        /// TMDB's score, shown in the facts until the ratings strip arrives.
        var rating: Double?
        var overview: String?
        var poster: String?
        var watch: WhereToWatch?
        var itemId: Int?
        var request: AcqRequest?
        var followed: Bool
        var seasons: [SeasonState]
        /// The profile's watch history of it (also after the file is gone).
        var watched: Watched?
    }

    var body: some View {
            ScrollView {
                if let detail {
                    VStack(spacing: 0) {
                        if Platform.isMac { hero(detail) }
                        content(detail)
                            .frame(maxWidth: Platform.isMac ? 700 : 640, alignment: .leading)
                            .padding(.horizontal, Platform.isMac ? 40 : 20)
                            .padding(.vertical, 20)
                            .frame(maxWidth: .infinity)
                    }
                } else {
                    LoadingState(error: error) { Task { await load() } }
                }
            }
            .kinoraScreen()
            // The Mac's hero runs up under the bar.
            .toolbarBackground(Platform.isMac ? .hidden : .automatic, for: .navigationBar)
            .navigationTitle(Platform.isMac ? "" : item.title)
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                if root {
                    ToolbarItem(placement: .cancellationAction) { Button(L("Bezárás")) { nav.close() } }
                } else {
                    ToolbarItem(placement: .confirmationAction) {
                        Button { nav.close() } label: { Image(systemName: "xmark") }.accessibilityLabel(L("Bezárás"))
                    }
                }
            }
            // On the Mac the actions sit in the hero, under the title.
            .safeAreaInset(edge: .bottom) { if let detail, !Platform.isMac { actions(detail) } }
            .confirmationDialog(L("Visszavonod a kérést?"), isPresented: $confirmCancel, titleVisibility: .visible) {
                Button(L("Visszavonás"), role: .destructive) { Task { await cancel() } }
            }
        .task { if detail == nil { await load() } }
        .task { await loadScores() }
        .task { trailer = try? await model.api { [id = item.id, series = item.isSeries] in try await $0.discoverTrailer(id, series: series) } }
        .sheet(item: $playingTrailer) { TrailerSheet(title: item.title, trailer: $0).sheetEnvironment(model) }
    }

    // MARK: - content

    @ViewBuilder private func content(_ d: Detail) -> some View {
        VStack(alignment: .leading, spacing: Platform.isMac ? 26 : 18) {
            if !Platform.isMac { header(d) }

            if Platform.isMac, let o = d.overview, !o.isEmpty {
                Text(o).font(.body).foregroundStyle(Theme.plaster).lineSpacing(3)
                    .fixedSize(horizontal: false, vertical: true)
            }

            if let s = scores, !s.ratings.isEmpty {
                ScoresStrip(ratings: s.ratings, style: .compact, columns: hSize == .regular ? 4 : 2)
            }

            if let w = d.watched {
                SeenBlock(watched: w, series: item.isSeries, seasons: d.seasons)
            }

            status(d)

            if !Platform.isMac { trailerButton }

            if !Platform.isMac, let o = d.overview, !o.isEmpty {
                Text(o).font(.body).foregroundStyle(Theme.plaster).fixedSize(horizontal: false, vertical: true)
            }

            if d.itemId == nil && d.request == nil {
                if item.isSeries && !d.seasons.isEmpty { seasonPicker(d.seasons) }
                libraryPicker
            }

            if let s = scores, s.hasBoxOffice, !item.isSeries {
                VStack(alignment: .leading, spacing: 10) {
                    Text(L("Költségvetés és bevétel")).font(.headline)
                    BoxOfficeView(scores: s, style: .compact)
                }
            }

            if let w = d.watch {
                WatchBlock(watch: w, filterBy: nav.filterBy)
            }

            DiscoverExtrasView(item: item, nav: nav)
        }
    }

    /// The Mac's header: the poster blurred behind it, the poster, the title, and what can be done with it.
    @ViewBuilder private func hero(_ d: Detail) -> some View {
        HStack(alignment: .bottom, spacing: 28) {
            RemotePoster(url: d.poster, title: d.title)
                .frame(width: 180)
                .clipShape(.rect(cornerRadius: 10))
                .overlay { RoundedRectangle(cornerRadius: 10).strokeBorder(.white.opacity(0.08)) }
                .shadow(color: .black.opacity(0.55), radius: 20, y: 10)
            VStack(alignment: .leading, spacing: 8) {
                Text(d.title).font(Theme.display(36)).foregroundStyle(Theme.plasterBright)
                    .fixedSize(horizontal: false, vertical: true)
                if let o = d.originalTitle, !o.isEmpty, o != d.title {
                    Text(o).font(.subheadline).foregroundStyle(Theme.muted)
                }
                let facts = facts(d)
                if !facts.isEmpty {
                    Text(facts).font(.subheadline).foregroundStyle(Theme.plaster)
                }
                HStack(spacing: 10) {
                    actionButton(d).frame(width: 190)
                    trailerButton
                }
                .padding(.top, 10)
                ErrorText(message: actionError)
            }
            Spacer(minLength: 0)
        }
        .frame(maxWidth: 700, alignment: .leading)
        .padding(.horizontal, 40)
        .padding(.top, 24)
        .padding(.bottom, 28)
        .frame(maxWidth: .infinity)
        .background {
            GeometryReader { g in
                RemotePoster(url: d.poster, title: "")
                    .frame(width: g.size.width, height: g.size.height)
                    .scaleEffect(1.4)
                    .blur(radius: 50)
                    .opacity(0.55)
                    .clipped()
            }
            .overlay {
                LinearGradient(colors: [Theme.black.opacity(0.2), Theme.black.opacity(0.6), Theme.black],
                               startPoint: .top, endPoint: .bottom)
            }
            .ignoresSafeArea(edges: .top)
        }
    }

    @ViewBuilder private var trailerButton: some View {
        if let trailer {
            Button { playingTrailer = trailer } label: {
                Label(L("Előzetes"), systemImage: "play.rectangle.fill")
                    .font(.subheadline.weight(.semibold))
                    .padding(.horizontal, 14).padding(.vertical, 9)
                    .background(Theme.raised.opacity(Platform.isMac ? 0.7 : 1), in: .capsule)
                    .overlay { Capsule().strokeBorder(Theme.rule) }
            }
            .buttonStyle(.plain)
            .foregroundStyle(Theme.plasterBright)
        }
    }

    /// The phone and iPad header: poster and title side by side.
    @ViewBuilder private func header(_ d: Detail) -> some View {
            HStack(alignment: .top, spacing: 16) {
                RemotePoster(url: d.poster, title: d.title)
                    .frame(width: Platform.isMac ? 170 : 120)
                    .clipShape(.rect(cornerRadius: 8))
                    .shadow(color: .black.opacity(0.4), radius: 12, y: 6)
                VStack(alignment: .leading, spacing: 6) {
                    Text(d.title).font(Theme.display(Platform.isMac ? 34 : 28)).foregroundStyle(Theme.plasterBright)
                        .fixedSize(horizontal: false, vertical: true)
                    if let o = d.originalTitle, !o.isEmpty, o != d.title {
                        Text(o).font(.subheadline).foregroundStyle(Theme.muted)
                    }
                    let facts = facts(d)
                    if !facts.isEmpty {
                        Text(facts).font(.subheadline).foregroundStyle(Theme.plaster)
                    }
                }
            }
    }

    /// The facts line, with TMDB's star while no ratings strip stands in for it.
    private func facts(_ d: Detail) -> String {
        let star = (d.rating ?? 0) > 0 && scores?.ratings.isEmpty != false ? String(format: "★ %.1f", d.rating ?? 0) : nil
        return Self.join([d.facts.isEmpty ? nil : d.facts, star])
    }

    private func loadScores() async {
        guard scores == nil else { return }
        let found = try? await model.api { [item] in try await $0.discoverScores(item.id, series: item.isSeries) }
        withAnimation(.easeOut(duration: 0.25)) { scores = found }
    }

    @ViewBuilder private func status(_ d: Detail) -> some View {
        if let sent {
            Label(sent, systemImage: "checkmark.circle.fill")
                .font(.callout.weight(.semibold)).foregroundStyle(Theme.amber)
                .fixedSize(horizontal: false, vertical: true)
        }
        if let r = d.request {
            VStack(alignment: .leading, spacing: 6) {
                HStack(spacing: 8) {
                    Text(r.status.label)
                        .font(.caption.weight(.bold))
                        .padding(.horizontal, 8).padding(.vertical, 4)
                        .background(Theme.raised, in: .capsule)
                    if r.isSeries { Text(seasonsLabel(r.seasons)).font(.caption).foregroundStyle(Theme.muted) }
                    if let by = r.userName, !by.isEmpty, r.userId != model.me?.user.id {
                        Text(L("kérte: {0}", by)).font(.caption).foregroundStyle(Theme.muted)
                    }
                }
                if r.status == .downloading, let p = r.progress, p > 0 {
                    ProgressView(value: p).tint(Theme.amber)
                    Text("\(Int(p * 100))%").font(.caption).foregroundStyle(Theme.muted)
                }
                if let n = r.note, !n.isEmpty {
                    Text(Language.shared.server(n)).font(.caption).foregroundStyle(Theme.muted)
                }
            }
        } else if d.itemId != nil {
            Label(item.isSeries ? L("Van belőle a könyvtárban.") : L("Ez a film már megvan a könyvtárban."), systemImage: "checkmark.seal.fill")
                .font(.callout).foregroundStyle(Theme.amber)
        } else if d.followed {
            Label(L("Ezt a sorozatot már figyeli a szerver."), systemImage: "eye")
                .font(.callout).foregroundStyle(Theme.plaster)
        }
    }

    private func seasonPicker(_ seasons: [SeasonState]) -> some View {
        VStack(alignment: .leading, spacing: 10) {
            Text(L("Mit töltsön le?")).font(.headline)
            Picker(L("Mit töltsön le?"), selection: $seasonMode) {
                Text(L("Minden évad")).tag(SeasonMode.all)
                Text(L("Csak az új részek")).tag(SeasonMode.future)
                Text(L("Kiválasztott évadok")).tag(SeasonMode.seasons)
            }
            .pickerStyle(.segmented)
            if seasonMode == .seasons {
                VStack(spacing: 0) {
                    ForEach(seasons) { s in
                        Toggle(isOn: Binding(get: { chosen.contains(s.number) },
                                             set: { on in Haptic.select.play(); if on { chosen.insert(s.number) } else { chosen.remove(s.number) } })) {
                            VStack(alignment: .leading, spacing: 2) {
                                Text(L("{0}. évad", s.number))
                                Text([s.episodeCount.map { L("{0} rész", $0) }, (s.have ?? 0) > 0 ? L("{0} megvan", s.have ?? 0) : nil]
                                    .compactMap { $0 }.joined(separator: " · "))
                                    .font(.caption).foregroundStyle(Theme.muted)
                            }
                        }
                        .tint(Theme.amber)
                        .padding(.vertical, 8)
                        if s.id != seasons.last?.id { Divider().overlay(Theme.rule) }
                    }
                }
                .padding(.horizontal, 14)
                .background(Theme.lacquer, in: .rect(cornerRadius: 10))
            }
        }
    }

    @ViewBuilder private var libraryPicker: some View {
        if let libraries {
            if libraries.isEmpty {
                Text(item.isSeries ? L("Még nincs sorozatkönyvtár, ezért most nem lehet sorozatot kérni.")
                                   : L("Még nincs filmkönyvtár, ezért most nem lehet filmet kérni."))
                    .font(.callout).foregroundStyle(Theme.danger)
            } else if libraries.count > 1 {
                VStack(alignment: .leading, spacing: 8) {
                    Text(L("Melyik könyvtárba kerüljön?")).font(.headline)
                    Picker(L("Könyvtár"), selection: $library) {
                        ForEach(libraries) { Text($0.name).tag(Optional($0.id)) }
                    }
                    .pickerStyle(.menu)
                    .tint(Theme.plasterBright)
                    .frame(maxWidth: .infinity, alignment: .leading)
                    .kinoraField()
                }
            }
        }
    }

    // MARK: - actions

    @ViewBuilder private func actions(_ d: Detail) -> some View {
        VStack(alignment: Platform.isMac ? .trailing : .center, spacing: 8) {
            ErrorText(message: actionError)
            Group { actionButton(d) }
                // On the Mac a window-wide amber bar is too loud: a button of its own size, at the right.
                .frame(maxWidth: Platform.isMac ? 240 : .infinity)
        }
        .padding(.horizontal, 20)
        .padding(.top, Platform.isMac ? 14 : 10)
        .padding(.bottom, Platform.isMac ? 14 : 8)
        .frame(maxWidth: Platform.isMac ? .infinity : 680, alignment: .trailing)
        .frame(maxWidth: .infinity)
        .background(Theme.black.opacity(0.96))
        .overlay(alignment: .top) { if Platform.isMac { Rectangle().fill(Theme.rule).frame(height: 1) } }
    }

    @ViewBuilder private func actionButton(_ d: Detail) -> some View {
        Group {
            if let id = d.itemId {
                Button {
                    var it = Item(id: id, kind: item.isSeries ? .series : .movie, title: d.title)
                    it.year = item.year
                    nav.open(it)
                } label: { Label(L("Megnézem"), systemImage: "play.fill") }
                .buttonStyle(PrimaryButtonStyle())
            } else if let r = d.request {
                if r.cancellable && r.userId == model.me?.user.id {
                    Button(role: .destructive) { confirmCancel = true } label: { Text(L("Visszavonás")) }
                        .buttonStyle(SecondaryButtonStyle())
                        .disabled(busy)
                } else if r.removable && r.userId == model.me?.user.id {
                    // it ended without the film: clear it away, and the title can be asked for again
                    Button(role: .destructive) { Task { await cancel() } } label: { Label(L("Eltávolítás"), systemImage: "trash") }
                        .buttonStyle(SecondaryButtonStyle())
                        .disabled(busy)
                }
            } else {
                Button { Task { await request(d) } } label: {
                    if busy { ProgressView().tint(Theme.amberInk) } else { Label(L("Kérem"), systemImage: "plus") }
                }
                .buttonStyle(PrimaryButtonStyle())
                .disabled(busy || !canSend)
            }
        }
    }

    private var canSend: Bool {
        guard let libraries, !libraries.isEmpty else { return false }
        if item.isSeries && seasonMode == .seasons && chosen.isEmpty { return false }
        return libraries.count == 1 || library != nil
    }

    private func load() async {
        do {
            let d: Detail = try await model.api { [item] client in
                if item.isSeries {
                    let s = try await client.discoverSeries(item.id)
                    let seasons = s.seasons ?? []
                    let facts = [s.year.map(String.init), seasons.isEmpty ? nil : L("{0} évad", seasons.count),
                                 (s.genres ?? []).prefix(3).joined(separator: ", "), s.ended == true ? L("befejeződött") : nil]
                    return Detail(id: s.id, title: s.title, originalTitle: s.originalTitle, facts: Self.join(facts), rating: nil, overview: s.overview,
                                  poster: s.poster, watch: s.watch, itemId: s.itemId, request: s.request,
                                  followed: s.followed == true, seasons: seasons, watched: s.watched)
                }
                let m = try await client.discoverMovie(item.id)
                let runtime = (m.runtime ?? 0) > 0 ? L("{0} perc", m.runtime ?? 0) : nil
                let facts: [String?] = [m.year.map(String.init), runtime, (m.genres ?? []).prefix(3).joined(separator: ", ")]
                return Detail(id: m.id, title: m.title, originalTitle: m.originalTitle, facts: Self.join(facts), rating: m.rating,
                              overview: m.overview,
                              poster: m.poster, watch: m.watch, itemId: m.itemId, request: m.request, followed: false, seasons: [], watched: m.watched)
            }
            if d.itemId == nil && d.request == nil && libraries == nil {
                let libs = try await model.api { try await $0.requestLibraries() }
                let list = item.isSeries ? libs.shows : libs.movies
                libraries = list
                if list.count == 1 { library = list[0].id }
            }
            error = nil
            detail = d
        } catch is CancellationError {
        } catch {
            self.error = error.localizedDescription
        }
    }

    private nonisolated static func join(_ parts: [String?]) -> String {
        parts.compactMap { $0 }.filter { !$0.isEmpty }.joined(separator: " · ")
    }

    private func request(_ d: Detail) async {
        busy = true
        actionError = nil
        defer { busy = false }
        do {
            let lib = library
            let r: AcqRequest
            if item.isSeries {
                let seasons = seasonMode == .seasons ? chosen.sorted().map(String.init).joined(separator: ",") : seasonMode.rawValue
                r = try await model.api { try await $0.requestSeries(d.id, seasons: seasons, library: lib) }
            } else {
                r = try await model.api { try await $0.requestMovie(d.id, library: lib) }
            }
            Haptic.success.play()
            sent = r.status == .pending ? L("Elküldve: {0}. Az admin jóváhagyása után indul a letöltés.", d.title)
                                        : L("Kérve: {0}. A szerver már keresi.", d.title)
            detail?.request = r
            nav.changed()
        } catch {
            Haptic.error.play()
            actionError = error.localizedDescription
        }
    }

    private func cancel() async {
        guard let r = detail?.request else { return }
        busy = true
        actionError = nil
        defer { busy = false }
        do {
            try await model.api { try await $0.cancelRequest(r.id) }
            Haptic.warning.play()
            sent = nil
            nav.changed()
            nav.close()
        } catch {
            actionError = error.localizedDescription
        }
    }
}

/// Where a title streams in the server's region (TMDB, data by JustWatch).
struct WatchBlock: View {
    var watch: WhereToWatch
    /// Tapping a subscription service shows what else it has (as the web page's links do).
    var filterBy: ((WatchProvider) -> Void)? = nil

    var body: some View {
        VStack(alignment: .leading, spacing: 10) {
            Text(L("Hol nézhető? ({0})", watch.region)).font(.headline)
            let stream = watch.stream ?? []
            if stream.isEmpty {
                Text(L("Most egyik előfizetéses szolgáltatónál sem érhető el.")).font(.callout).foregroundStyle(Theme.muted)
            } else {
                providers(stream, tappable: filterBy != nil)
            }
            let other = ((watch.rent ?? []) + (watch.buy ?? [])).reduce(into: [WatchProvider]()) { acc, p in
                if !acc.contains(where: { $0.id == p.id }) && !stream.contains(where: { $0.id == p.id }) { acc.append(p) }
            }
            if !other.isEmpty {
                Text(L("Kölcsönözhető vagy megvásárolható")).font(.subheadline).foregroundStyle(Theme.muted)
                providers(other, tappable: false)
            }
            Text(L("Streaming-adatok: JustWatch, a TMDB-n keresztül")).font(.caption2).foregroundStyle(Theme.muted)
        }
    }

    private func providers(_ list: [WatchProvider], tappable: Bool) -> some View {
        ScrollView(.horizontal, showsIndicators: false) {
            HStack(spacing: 10) {
                ForEach(list) { p in
                    if tappable, let filterBy {
                        Button { filterBy(p) } label: { logo(p) }
                            .buttonStyle(.plain)
                            .help(p.name)
                            .pointerLift(cornerRadius: 9)
                    } else {
                        logo(p)
                    }
                }
            }
        }
    }

    private func logo(_ p: WatchProvider) -> some View {
        AsyncImage(url: p.logo.flatMap(URL.init(string:))) { img in
            img.resizable().scaledToFill()
        } placeholder: {
            Text(String(p.name.prefix(2))).font(.caption.weight(.bold)).foregroundStyle(Theme.plaster)
        }
        .frame(width: 40, height: 40)
        .background(Theme.raised)
        .clipShape(.rect(cornerRadius: 9))
        .accessibilityLabel(p.name)
    }
}

/// "You have seen this": when, and for a series how far into each season.
struct SeenBlock: View {
    var watched: Watched
    var series: Bool
    var seasons: [SeasonState]

    private var title: String {
        guard series else { return L("Láttad") }
        return watched.complete(seasons) ? L("Végignézted") : L("{0} részt láttál", watched.episodes ?? 0)
    }

    private var seen: [(season: SeasonState, n: Int, of: Int)] {
        seasons.compactMap { s in
            let n = watched.episodes(inSeason: s.number)
            guard n > 0 else { return nil }
            let of = max(s.episodeCount ?? n, 1)
            return (s, min(n, of), of)
        }
    }

    var body: some View {
        VStack(alignment: .leading, spacing: 12) {
            HStack(spacing: 12) {
                Image(systemName: "checkmark")
                    .font(.system(size: 15, weight: .bold))
                    .foregroundStyle(Theme.amberInk)
                    .frame(width: 34, height: 34)
                    .background(Theme.amber, in: .circle)
                    .accessibilityHidden(true)
                VStack(alignment: .leading, spacing: 2) {
                    Text(title).font(.headline).foregroundStyle(Theme.plasterBright)
                    if let d = watched.date {
                        Text(L("utoljára {0}", d.formatted(Date.FormatStyle(date: .abbreviated, time: .omitted).locale(Language.shared.locale))))
                            .font(.caption).foregroundStyle(Theme.muted)
                    }
                }
            }
            if series && !seen.isEmpty {
                Grid(alignment: .leading, horizontalSpacing: 12, verticalSpacing: 8) {
                    ForEach(seen, id: \.season.number) { row in
                        GridRow {
                            Text(L("{0}. évad", row.season.number)).font(.subheadline).foregroundStyle(Theme.plaster)
                            ProgressView(value: Double(row.n), total: Double(row.of))
                                .tint(Theme.amber)
                                .accessibilityHidden(true)
                            Text("\(row.n) / \(row.of)").font(.caption.monospacedDigit()).foregroundStyle(Theme.muted)
                        }
                        .accessibilityElement(children: .ignore)
                        .accessibilityLabel(L("{0}. évad", row.season.number) + ", " + "\(row.n) / \(row.of)")
                    }
                }
            }
        }
        .padding(14)
        .frame(maxWidth: .infinity, alignment: .leading)
        .background(Theme.amber.opacity(0.07), in: .rect(cornerRadius: 10))
        .overlay(RoundedRectangle(cornerRadius: 10).strokeBorder(Theme.amber.opacity(0.45), lineWidth: 1))
        .accessibilityElement(children: .contain)
    }
}
