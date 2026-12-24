import SwiftUI
import KinoraKit

extension View {
    /// A sheet on the Mac: a real panel size (it would shrink to its content) and a solid background
    /// (the default lets the page behind show through its top). Nothing changes on iPhone and iPad.
    @ViewBuilder func macSheet(width: CGFloat = 640, height: CGFloat = 720) -> some View {
        if Platform.isMac {
            frame(minWidth: width, idealWidth: width, minHeight: height, idealHeight: height)
                .presentationBackground(Theme.black)
        } else {
            self
        }
    }

    /// What the content of every sheet and full-screen cover needs. Passed on by hand: on the Mac (Catalyst) they do
    /// not inherit the environment, and a view that reads the model without it ends the app.
    func sheetEnvironment(_ model: AppModel) -> some View {
        environment(model).environment(\.locale, Language.shared.locale)
    }

    /// Lets a page put the cursor into its search field (iOS 18 and later).
    @ViewBuilder func searchFocusedIfAvailable(_ focus: FocusState<Bool>.Binding) -> some View {
        if #available(iOS 18.0, *) { searchFocused(focus) } else { self }
    }
}

#if targetEnvironment(macCatalyst)

/// What the Mac sidebar can show: one of the main sections, or a library straight away.
enum SidebarItem: Hashable {
    case tab(AppModel.Tab)
    case library(Library)

    var tab: AppModel.Tab {
        switch self {
        case .tab(let t): t
        case .library: .libraries
        }
    }
}

/// The signed-in Mac window: a sidebar like Music or TV instead of the iPad's tab bar,
/// with every library listed in it, and the account at its foot.
struct MacShell: View {
    @Environment(AppModel.self) private var model
    @State private var selection: SidebarItem? = .tab(.home)
    @State private var libraries: [Library] = []

    var body: some View {
        NavigationSplitView {
            sidebar
                .navigationSplitViewColumnWidth(min: 200, ideal: 228, max: 320)
        } detail: {
            detail
        }
        .onAppear { follow(model.tab) }
        .onChange(of: model.tab) { _, tab in follow(tab) }
        .onChange(of: selection) { _, item in
            if let item, model.tab != item.tab { model.tab = item.tab }
        }
        .task(id: model.me?.profile?.id) { await loadLibraries() }
    }

    // MARK: - sidebar

    private var sidebar: some View {
        List(selection: $selection) {
            Section {
                row(L("Kezdőlap"), "house", .tab(.home))
                row(L("Keresés"), "magnifyingglass", .tab(.search))
                if model.canRequest { row(L("Felfedezés"), "sparkles", .tab(.discover)) }
                row(L("Letöltések"), "arrow.down.circle", .tab(.downloads))
            }
            Section(L("Könyvtárak")) {
                if libraries.isEmpty {
                    row(L("Összes könyvtár"), "square.grid.2x2", .tab(.libraries))
                } else {
                    ForEach(libraries) { lib in
                        row(lib.name, Self.icon(lib.kind), .library(lib))
                    }
                }
            }
        }
        .listStyle(.sidebar)
        .safeAreaInset(edge: .bottom, spacing: 0) { footer }
    }

    private func row(_ title: String, _ icon: String, _ item: SidebarItem) -> some View {
        Label(title, systemImage: icon).tag(item)
    }

    /// Who is watching, with the account menu, and the way into a friend's watch party.
    private var footer: some View {
        VStack(spacing: 0) {
            Divider().overlay(Theme.rule)
            HStack(spacing: 8) {
                AccountMenu(inSidebar: true)
                Spacer(minLength: 0)
                Button { model.partyJoinVisible = true } label: {
                    Image(systemName: "person.2.wave.2")
                        .font(.system(size: 14, weight: .semibold))
                        .frame(width: 30, height: 30)
                        .contentShape(.rect)
                }
                .buttonStyle(.plain)
                .foregroundStyle(Theme.plaster)
                .help(L("Csatlakozás watch partyhoz"))
                .accessibilityLabel(L("Csatlakozás watch partyhoz"))
            }
            .padding(.horizontal, 14)
            .padding(.vertical, 10)
        }
    }

    // MARK: - detail

    @ViewBuilder private var detail: some View {
        @Bindable var model = model
        switch selection ?? .tab(.home) {
        case .tab(.home):
            NavigationStack(path: $model.homePath) { HomeTab().browseDestinations() }
        case .tab(.libraries):
            NavigationStack { LibrariesView().browseDestinations() }
        case .tab(.search):
            NavigationStack { SearchView().browseDestinations() }
        case .tab(.discover):
            DiscoverTab()
        case .tab(.downloads):
            NavigationStack { DownloadsView() }
        case .library(let lib):
            NavigationStack { LibraryView(library: lib).browseDestinations() }
                .id(lib.id)
        }
    }

    // MARK: -

    /// A link, a widget or a menu command picked a section: the sidebar follows.
    private func follow(_ tab: AppModel.Tab) {
        guard selection?.tab != tab else { return }
        if tab == .libraries, let first = libraries.first {
            selection = .library(first)
        } else {
            selection = .tab(tab)
        }
    }

    private func loadLibraries() async {
        guard let list = try? await model.api({ try await $0.libraries() }) else { return }
        libraries = list
        // "All libraries" was showing while the list loaded: open the first one in its place.
        if selection == .tab(.libraries), let first = list.first { selection = .library(first) }
    }

    static func icon(_ kind: String) -> String {
        switch kind {
        case "movies": "film"
        case "shows": "tv"
        default: "rectangle.stack"
        }
    }
}

/// The Mac menu bar: the sections on ⌘1–⌘4, search on ⌘F, settings on ⌘, — like any Mac app.
struct KinoraCommands: Commands {
    var model: AppModel

    var body: some Commands {
        // One window only: no "New Window".
        CommandGroup(replacing: .newItem) {}
        CommandGroup(replacing: .appSettings) {
            Button(L("Beállítások…")) { model.settingsVisible = true }
                .keyboardShortcut(",")
                .disabled(!signedIn)
        }
        CommandMenu(L("Ugrás")) {
            Group {
                Button(L("Kezdőlap")) { go(.home) }.keyboardShortcut("1")
                Button(L("Könyvtárak")) { go(.libraries) }.keyboardShortcut("2")
                Button(L("Felfedezés")) { go(.discover) }.keyboardShortcut("3").disabled(!model.canRequest)
                Button(L("Letöltések")) { go(.downloads) }.keyboardShortcut("4")
                Button(L("Keresés")) { go(.search) }.keyboardShortcut("f")
                Divider()
                Button(L("Napló")) { model.journalVisible = true }.keyboardShortcut("j")
                Button(L("Csatlakozás watch partyhoz")) { model.partyJoinVisible = true }
                    .keyboardShortcut("p", modifiers: [.command, .shift])
                if model.me?.profileLocked != true {
                    Divider()
                    Button(L("Profilváltás")) { model.switchProfile() }
                        .keyboardShortcut("k", modifiers: [.command, .shift])
                }
            }
            .disabled(!signedIn)
        }
    }

    private var signedIn: Bool { model.screen == .home && !model.playerVisible }

    private func go(_ tab: AppModel.Tab) {
        model.settingsVisible = false
        model.journalVisible = false
        model.tab = tab
    }
}

/// The Mac window: a usable minimum size and one unified bar with the page's title.
@MainActor enum MacWindow {
    /// While a film plays the bar above it shows no page title: only the window buttons on black.
    static func playing(_ on: Bool) {
        for case let scene as UIWindowScene in UIApplication.shared.connectedScenes {
            scene.titlebar?.titleVisibility = on ? .hidden : .visible
        }
    }

    static func configure() {
        for case let scene as UIWindowScene in UIApplication.shared.connectedScenes {
            scene.sizeRestrictions?.minimumSize = CGSize(width: 980, height: 620)
            if let bar = scene.titlebar {
                bar.toolbarStyle = .unified
                bar.separatorStyle = .none
            }
        }
    }
}

/// The Mac's own pointer feedback: the card lifts a little and casts a shadow under the mouse.
private struct MacHoverLift: ViewModifier {
    var cornerRadius: CGFloat
    @State private var hovering = false

    func body(content: Content) -> some View {
        content
            .overlay {
                RoundedRectangle(cornerRadius: cornerRadius)
                    .strokeBorder(Theme.plasterBright.opacity(hovering ? 0.35 : 0), lineWidth: 1)
            }
            .scaleEffect(hovering ? 1.03 : 1)
            .shadow(color: .black.opacity(hovering ? 0.55 : 0), radius: 14, y: 8)
            .animation(.easeOut(duration: 0.16), value: hovering)
            .onHover { hovering = $0 }
    }
}

extension View {
    func macHoverLift(cornerRadius: CGFloat) -> some View {
        modifier(MacHoverLift(cornerRadius: cornerRadius))
    }
}
#endif
