import SwiftUI
import KinoraKit

/// One library: its titles with the same filters as on the web page. A phone keeps the filters in a sheet,
/// an iPad and a Mac show them as a row of pills.
struct LibraryView: View {
    @Environment(AppModel.self) private var model
    @Environment(\.metrics) private var metrics
    @AppStorage("kinora.librarySort") private var savedSort = LibrarySort()
    @State private var browser: LibraryBrowser
    @State private var showingFilters = false
    @State private var searching = false

    init(library: Library) { _browser = State(initialValue: LibraryBrowser(library: library)) }

    private var query: LibraryQuery { browser.query(savedSort) }

    var body: some View {
        ScrollView {
            VStack(spacing: 0) {
                // an empty library has nothing to narrow
                if browser.loaded, !trulyEmpty {
                    if metrics.regular { wideBar } else { phoneBar }
                }
                content
            }
        }
        .refreshable {
            async let facets: Void = browser.loadFacets(model)
            async let list: Void = browser.load(query, model)
            _ = await (facets, list)
        }
        .task(id: query) { await browser.load(query, model) }
        .task { await browser.loadFacets(model) }
        .kinoraScreen()
        .navigationTitle(browser.library.name)
        .searchable(text: $browser.filter.title, isPresented: $searching, prompt: L("Szűrés címre…"))
        .toolbar {
            if !metrics.regular {
                // the field itself is hidden on a phone until the list is pulled down
                ToolbarItem(placement: .topBarTrailing) {
                    Button { searching = true } label: { Label(L("Szűrés címre…"), systemImage: "magnifyingglass") }
                }
                ToolbarItem(placement: .topBarTrailing) {
                    Menu { sortChoices } label: { Label(L("Rendezés"), systemImage: "arrow.up.arrow.down") }
                }
            }
        }
        .sheet(isPresented: $showingFilters) {
            LibraryFilterSheet(browser: browser).sheetEnvironment(model)
        }
    }

    private var trulyEmpty: Bool { browser.items.isEmpty && browser.filter.isEmpty && browser.shown?.filter.isEmpty == true }

    // MARK: - titles

    @ViewBuilder private var content: some View {
        if !browser.loaded {
            LoadingState(error: browser.error) { Task { await browser.load(query, model) } }
        } else if browser.items.isEmpty {
            if trulyEmpty {
                ContentUnavailableView(L("Üres könyvtár"), systemImage: "film.stack").padding(.top, 60)
            } else if browser.shown?.filter.isEmpty == false {
                ContentUnavailableView {
                    Label(L("Nincs találat"), systemImage: "line.3.horizontal.decrease")
                } description: {
                    Text(browser.noMatchText)
                } actions: {
                    Button(L("Szűrők törlése")) { browser.filter = LibraryFilter(); Haptic.select.play() }
                        .buttonStyle(.bordered)
                }
                .padding(.top, 60)
            }
        } else {
            LazyVGrid(columns: metrics.posterGrid, spacing: metrics.regular ? 28 : 20) {
                ForEach(browser.items) { item in
                    NavigationLink(value: item) { PosterCard(item: item, fillsColumn: true) }
                        .buttonStyle(.plain)
                        // right click (or a long press): play without opening the page
                        .contextMenu {
                            if item.kind == .movie {
                                Button(item.progress != nil ? L("Folytatás") : L("Lejátszás"), systemImage: "play.fill") {
                                    model.play(item)
                                }
                            }
                        }
                        .onAppear { if item.id == browser.items.last?.id { Task { await browser.more(model) } } }
                }
            }
            .padding(.horizontal, metrics.regular ? metrics.gutter : 16)
            .padding(.vertical, 16)
        }
        if browser.loadingMore { ProgressView().padding() }
        if browser.loaded, let error = browser.error {
            VStack(spacing: 10) {
                Text(error).font(.subheadline).foregroundStyle(Theme.plaster).multilineTextAlignment(.center)
                Button(L("Újra")) { Task { if browser.shown == query { await browser.more(model) } else { await browser.load(query, model) } } }
                    .buttonStyle(.bordered)
            }
            .padding()
        }
    }

    // MARK: - bars

    private var watchedSwitch: some View {
        Picker(L("Megnézve"), selection: $browser.filter.watched) {
            ForEach(LibraryFilter.Watched.allCases) { Text($0.label).tag($0) }
        }
        .pickerStyle(.segmented)
        .labelsHidden()
    }

    @ViewBuilder private var sortChoices: some View {
        let sort = savedSort.usable(in: browser.library)
        ForEach(ItemSort.all(for: browser.library)) { s in
            Button {
                var next = sort
                next.choose(s) // the current one again turns the order around
                savedSort = next
            } label: {
                if s == sort.by { Label(s.label, systemImage: sort.arrow) } else { Text(s.label) }
            }
            .accessibilityValue(s == sort.by ? sort.directionText : "")
        }
    }

    private var phoneBar: some View {
        VStack(spacing: 6) {
            watchedSwitch.padding(.horizontal, 16)
            ScrollView(.horizontal, showsIndicators: false) {
                HStack(spacing: 8) {
                    let n = browser.filter.count
                    Button { showingFilters = true } label: {
                        FilterChip(text: n > 0 ? L("Szűrők · {0}", n) : L("Szűrők"), on: n > 0, menu: false, icon: "line.3.horizontal.decrease")
                            .tapArea()
                    }
                    .buttonStyle(.plain)
                    ForEach(browser.filter.active(browser.facets)) { o in
                        Button { browser.filter.toggle(o.choice); Haptic.select.play() } label: {
                            FilterChip(text: o.label, on: false, menu: false, logo: o.logo, remove: true).tapArea()
                        }
                        .buttonStyle(.plain)
                        .accessibilityLabel(L("{0} eltávolítása a szűrőkből", o.label))
                    }
                }
                .padding(.horizontal, 16)
            }
            .animation(.easeOut(duration: 0.15), value: browser.filter.count)
        }
        .padding(.top, 8)
    }

    private var wideBar: some View {
        VStack(alignment: .leading, spacing: 14) {
            HStack(spacing: 16) {
                watchedSwitch.frame(width: 340)
                Text(browser.countText).font(.subheadline).monospacedDigit().foregroundStyle(Theme.muted)
                Spacer(minLength: 12)
                let sort = savedSort.usable(in: browser.library)
                Menu { sortChoices } label: {
                    FilterChip(text: L("Rendezés:") + " " + sort.by.label, on: false, icon: sort.arrow)
                }
                .chipMenu()
                .accessibilityValue(sort.directionText)
            }
            WrapLayout(spacing: 8) {
                ForEach(browser.fields) { LibraryFilterPill(browser: browser, field: $0) }
                Button { browser.filter.toggle(.favorites) } label: {
                    FilterChip(text: L("Csak kedvencek"), on: browser.filter.favorites, menu: false, check: browser.filter.favorites)
                }
                .buttonStyle(.plain)
                .accessibilityAddTraits(browser.filter.favorites ? .isSelected : [])
                if browser.filter.count > 0 {
                    Button { browser.filter.clear() } label: {
                        Text(L("Szűrők törlése")).font(.subheadline.weight(.medium)).foregroundStyle(Theme.muted)
                            .padding(.horizontal, 8).padding(.vertical, 7).contentShape(.rect)
                    }
                    .buttonStyle(.plain)
                }
            }
        }
        .padding(.horizontal, metrics.gutter)
        .padding(.top, 12)
    }
}
