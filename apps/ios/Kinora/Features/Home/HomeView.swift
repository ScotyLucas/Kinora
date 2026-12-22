import SwiftUI
import KinoraKit

/// Signed in with a profile: home, libraries, search, Felfedezés (when requests are on) and downloads tabs.
struct HomeView: View {
    @Environment(AppModel.self) private var model
    /// Requested titles that reached the library since the user last looked.
    @State private var arrived: [AcqRequest] = []

    var body: some View {
        @Bindable var model = model
        sections
        // A widget link that arrived while signing in.
        .onAppear { model.handlePendingLink() }
        .task(id: model.me?.profile?.id) { await announceArrivals() }
        .alert(L("Megérkezett, amit kértél"), isPresented: Binding(get: { !arrived.isEmpty && !model.playerVisible },
                                                                set: { if !$0 { arrived = [] } })) {
            Button("OK", role: .cancel) {}
        } message: {
            Text(arrived.prefix(5).map(\.title).joined(separator: "\n"))
        }
        // A new profile sees its own home: rebuild everything when it changes.
        .id(model.me?.profile?.id)
        .sheet(isPresented: $model.settingsVisible) { SettingsView().macSheet() }
        .sheet(isPresented: $model.journalVisible) { JournalSheet().macSheet(width: 760, height: 780) }
        .alert(L("Watch party"), isPresented: Binding(get: { model.partyError != nil && !model.playerVisible && !model.partyJoinVisible },
                                                   set: { if !$0 { model.partyError = nil } })) {
            Button("OK", role: .cancel) {}
        } message: {
            Text(model.partyError ?? "")
        }
        .fullScreenCover(isPresented: Binding(get: { model.playerVisible && model.player != nil },
                                              set: { model.playerVisible = $0 })) {
            // Passed on by hand: on the Mac (Catalyst) the cover does not inherit the environment.
            if let p = model.player { PlayerView(player: p).environment(model).environment(\.locale, Language.shared.locale) }
        }
    }

    /// The iPhone and iPad tab bar; on the Mac a sidebar instead.
    @ViewBuilder private var sections: some View {
        #if targetEnvironment(macCatalyst)
        MacShell()
        #else
        @Bindable var model = model
        TabView(selection: $model.tab) {
            NavigationStack(path: $model.homePath) { HomeTab().browseDestinations() }
                .tabItem { Label(L("Kezdőlap"), systemImage: "house") }
                .tag(AppModel.Tab.home)
            NavigationStack { LibrariesView().browseDestinations() }
                .tabItem { Label(L("Könyvtárak"), systemImage: "square.grid.2x2") }
                .tag(AppModel.Tab.libraries)
            NavigationStack { SearchView().browseDestinations() }
                .tabItem { Label(L("Keresés"), systemImage: "magnifyingglass") }
                .tag(AppModel.Tab.search)
            if model.canRequest {
                DiscoverTab()
                    .tabItem { Label(L("Felfedezés"), systemImage: "sparkles") }
                    .tag(AppModel.Tab.discover)
            }
            NavigationStack { DownloadsView() }
                .tabItem { Label(L("Letöltések"), systemImage: "arrow.down.circle") }
                .tag(AppModel.Tab.downloads)
        }
        #endif
    }
}

extension HomeView {
    /// Like the web client: titles the user asked for that arrived are announced once.
    private func announceArrivals() async {
        guard model.canRequest else { return }
        if let list = try? await model.api({ try await $0.unseenRequests() }), !list.isEmpty {
            arrived = list
        }
    }
}

struct HomeTab: View {
    @Environment(AppModel.self) private var model
    @State private var data: HomeData?
    @State private var error: String?
    /// Last month's Napló card, in the first week of a month.
    @State private var recap: MonthRecapCard.Recap?
    @Environment(\.metrics) private var metrics

    var body: some View {
        ScrollView {
            if let data {
                LazyVStack(alignment: .leading, spacing: 28) {
                    if let hero = data.hero { HeroCard(item: hero) }
                    if let recap { MonthRecapCard(recap: recap) { self.recap = nil } }
                    ForEach(data.rows) { row in
                        if !row.items.isEmpty { Shelf(row: row) }
                    }
                    if data.hero == nil && data.rows.allSatisfy({ $0.items.isEmpty }) {
                        ContentUnavailableView(L("Még üres a könyvtár"),
                                               systemImage: "film.stack",
                                               description: Text(L("Az adminisztrátor a webes felületen adhat hozzá könyvtárat.")))
                            .padding(.top, 60)
                    }
                }
                .padding(.bottom, 24)
            } else {
                LoadingState(error: error) { Task { await load() } }
            }
        }
        .refreshable { await load() }
        .task { if data == nil { await load() } }
        .task { recap = await MonthRecapCard.load(model) }
        .onChange(of: model.playbackGeneration) { Task { await load() } }
        .kinoraScreen()
        .navigationTitle(L("Kezdőlap"))
        // On the Mac the bar stays: hidden, it would keep the last page's title and back button.
        .toolbar(Platform.isMac ? .automatic : .hidden, for: .navigationBar)
        // On the Mac the sidebar carries the name, the account and the watch party.
        .safeAreaInset(edge: .top) { if !Platform.isMac { header } }
        .sheet(isPresented: Binding(get: { model.partyJoinVisible }, set: { model.partyJoinVisible = $0 })) {
            PartyJoinView().macSheet(width: 520, height: 600)
        }
    }

    private var header: some View {
        HStack {
            BrandMark(size: 28)
            Spacer()
            Button { model.partyJoinVisible = true } label: {
                Image(systemName: "person.2.wave.2")
                    .font(.system(size: 17, weight: .semibold))
                    .frame(width: 44, height: 44)
                    .contentShape(.rect)
            }
            .foregroundStyle(Theme.plaster)
            .accessibilityLabel(L("Csatlakozás watch partyhoz"))
            AccountMenu()
        }
        .padding(.horizontal, metrics.gutter)
        .padding(.vertical, 8)
        .clearOfWindowControls()
        .background(Theme.black.opacity(0.92))
    }

    private func load() async {
        error = nil
        do {
            let d = try await model.api { try await $0.home() }
            data = d
            Spotlight.index((d.hero.map { [$0] } ?? []) + d.rows.flatMap(\.items))
        }
        catch is CancellationError {}
        catch { if data == nil { self.error = error.localizedDescription } }
    }
}

/// The featured title at the top of home: the picture opens its page; below the title, as on the web and the TV,
/// Play (or Resume) and Details – one tap to watch the title the page is suggesting.
private struct HeroCard: View {
    var item: Item
    @Environment(AppModel.self) private var model
    @Environment(\.verticalSizeClass) private var vSize
    @Environment(\.metrics) private var metrics

    /// A series' next episode (as on its title page), so Play starts it right from the hero.
    @State private var next: Item?

    /// What Play starts: the film or episode itself, or the series' next episode once it is known.
    private var playTarget: Item? {
        item.kind == .movie || item.kind == .episode ? item : next
    }

    /// A phone on its side has a 170 pt strip for the hero: no room for a button row there.
    private var showsActions: Bool {
        vSize != .compact && playTarget != nil
    }

    var body: some View {
        ZStack(alignment: .bottomLeading) {
            NavigationLink(value: item) {
                ArtworkView(item: item, kind: .backdrop)
                    .heroFrame(metrics.heroRatio(16 / 10), compactHeight: vSize == .compact,
                               // a Mac window: the first row stays in view under the picture
                               maxHeight: Platform.isMac ? 440 : nil)
                    .overlay {
                        // The title block starts above the middle (two lines of title, the overview, the
                        // buttons): the dim starts early enough that white text stays readable on a bright sky.
                        LinearGradient(stops: [.init(color: .clear, location: 0.1),
                                               .init(color: Theme.black.opacity(0.55), location: 0.45),
                                               .init(color: Theme.black.opacity(0.95), location: 1)],
                                       startPoint: .top, endPoint: .bottom)
                    }
            }
            .buttonStyle(.plain)
            .accessibilityLabel(item.title)

            VStack(alignment: .leading, spacing: 6) {
                Group {
                    Text(item.title)
                        .font(Theme.display(metrics.regular ? 48 : 34, weight: .bold))
                        .lineLimit(2)
                    Text(Format.meta(item)).font(metrics.regular ? .subheadline : .footnote).foregroundStyle(Theme.plaster)
                    if let o = item.overview, !o.isEmpty {
                        Text(o).font(metrics.regular ? .subheadline : .footnote).foregroundStyle(Theme.muted).lineLimit(2)
                    }
                }
                .shadow(color: .black.opacity(0.45), radius: 6, y: 1)
                .allowsHitTesting(false) // a tap on the words still opens the page underneath
                if showsActions {
                    HStack(spacing: 10) {
                        Button { if let t = playTarget { Haptic.tap.play(); model.play(t) } } label: {
                            Label(playTarget?.progress != nil ? L("Folytatás") : L("Lejátszás"), systemImage: "play.fill")
                        }
                        .buttonStyle(PrimaryButtonStyle())
                        NavigationLink(value: item) {
                            Label(L("Részletek"), systemImage: "info.circle")
                        }
                        .buttonStyle(SecondaryButtonStyle())
                    }
                    .frame(maxWidth: metrics.regular ? 420 : nil)
                    .padding(.top, 10)
                }
            }
            .frame(maxWidth: metrics.regular ? 640 : nil, alignment: .leading)
            .padding(metrics.regular ? 32 : 20)
        }
        .clipShape(.rect(cornerRadius: 14))
        .pointerLift(cornerRadius: 14)
        .padding(.horizontal, metrics.regular ? metrics.gutter : 16)
        .task(id: [item.id, model.playbackGeneration]) { // after watching, the next one moves on
            guard item.kind == .series, let client = model.client else { next = nil; return }
            next = try? await client.item(item.id).playNext
        }
    }
}

/// A titled horizontal row of cards.
private struct Shelf: View {
    @Environment(AppModel.self) private var model
    @Environment(\.metrics) private var metrics
    var row: HomeRow

    /// Nil when the row gives no reasons at all, empty when only this title has none.
    private func reason(_ item: Item) -> String? {
        guard let all = row.reasons, !all.isEmpty else { return nil }
        return all[String(item.id)].map(Language.shared.server) ?? ""
    }

    var body: some View {
        VStack(alignment: .leading, spacing: 12) {
            Text(Language.shared.server(row.title))
                .font(Theme.display(metrics.sectionTitle, weight: .bold))
                .padding(.horizontal, metrics.gutter)
                .accessibilityAddTraits(.isHeader)
            ScrollView(.horizontal, showsIndicators: false) {
                LazyHStack(alignment: .top, spacing: metrics.spacing) {
                    ForEach(row.items) { item in
                        NavigationLink(value: item) {
                            if row.style == .landscape { WideCard(item: item) } else { PosterCard(item: item, reason: reason(item)) }
                        }
                        .buttonStyle(.plain)
                        .contextMenu {
                            if let why = row.reasons?[String(item.id)] { Text(Language.shared.server(why)) }
                            if item.kind == .movie || item.kind == .episode {
                                Button(item.progress != nil ? L("Folytatás") : L("Lejátszás"), systemImage: "play.fill") {
                                    model.play(item)
                                }
                            }
                        }
                    }
                }
                .padding(.horizontal, metrics.gutter)
            }
            // a card lifting under the pointer is not cut off by the row
            .scrollClipDisabled()
        }
    }
}
