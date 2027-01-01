import SwiftUI
import KinoraKit

struct LibrariesView: View {
    @Environment(AppModel.self) private var model
    @State private var libraries: [Library]?
    @State private var error: String?

    var body: some View {
        Group {
            if let libraries {
                if libraries.isEmpty {
                    ContentUnavailableView(L("Nincs könyvtár"), systemImage: "square.grid.2x2",
                                           description: Text(L("Az adminisztrátor a webes felületen adhat hozzá könyvtárat.")))
                } else {
                    List(libraries) { lib in
                        NavigationLink(value: lib) {
                            Label {
                                VStack(alignment: .leading, spacing: 2) {
                                    Text(lib.name).font(.headline)
                                    if let n = lib.count { Text(L("{0} cím", n)).font(.caption).foregroundStyle(Theme.muted) }
                                }
                            } icon: {
                                Image(systemName: icon(lib.kind)).foregroundStyle(Theme.amber)
                            }
                            .padding(.vertical, 6)
                        }
                        .listRowBackground(Theme.panel)
                    }
                    .scrollContentBackground(.hidden)
                }
            } else {
                LoadingState(error: error) { Task { await load() } }
            }
        }
        .refreshable { await load() }
        .task { if libraries == nil { await load() } }
        .kinoraScreen()
        .navigationTitle(L("Könyvtárak"))
        .toolbar { ToolbarItem(placement: .topBarTrailing) { AccountMenu() } }
    }

    private func icon(_ kind: String) -> String {
        switch kind {
        case "movies": "film"
        case "shows": "tv"
        default: "rectangle.stack"
        }
    }

    private func load() async {
        error = nil
        do { libraries = try await model.api { try await $0.libraries() } }
        catch is CancellationError {}
        catch { if libraries == nil { self.error = error.localizedDescription } }
    }
}
