import SwiftUI
import WebKit
import KinoraKit

/// A title's YouTube trailer in the app: YouTube's own embedded player in a sheet, with a way out to the
/// YouTube app. Swiping the sheet away stops it.
struct TrailerSheet: View {
    var title: String
    var trailer: Trailer
    @Environment(\.dismiss) private var dismiss
    @Environment(\.openURL) private var openURL

    var body: some View {
        NavigationStack {
            VStack(spacing: 0) {
                YouTubeEmbed(key: trailer.key)
                    .aspectRatio(16 / 9, contentMode: .fit)
                    .background(Theme.black)
                    .clipShape(.rect(cornerRadius: 10))
                    .padding(.horizontal, 16)
                    .padding(.top, 8)
                if let name = trailer.name, !name.isEmpty {
                    Text(name)
                        .font(.footnote)
                        .foregroundStyle(Theme.muted)
                        .frame(maxWidth: .infinity, alignment: .leading)
                        .padding(.horizontal, 16)
                        .padding(.top, 10)
                }
                Spacer(minLength: 0)
            }
            .frame(maxWidth: 900)
            .frame(maxWidth: .infinity)
            .kinoraScreen()
            .navigationTitle(title)
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) {
                    Button(L("Bezárás")) { dismiss() }
                }
                ToolbarItem(placement: .primaryAction) {
                    Button(L("Megnyitás a YouTube-ban"), systemImage: "arrow.up.right.square") {
                        // the YouTube app when it is installed, else Safari
                        guard let app = trailer.appURL, let web = trailer.watchURL else { return }
                        UIApplication.shared.open(app) { ok in if !ok { openURL(web) } }
                    }
                }
            }
        }
        .presentationDetents([.medium, .large])
        .presentationDragIndicator(.visible)
    }
}

/// YouTube's privacy-enhanced embed. It is loaded from an HTML page with an https base URL: the player
/// refuses to start without a referrer.
private struct YouTubeEmbed: UIViewRepresentable {
    var key: String

    func makeUIView(context: Context) -> WKWebView {
        let config = WKWebViewConfiguration()
        config.allowsInlineMediaPlayback = true
        config.allowsPictureInPictureMediaPlayback = true
        config.mediaTypesRequiringUserActionForPlayback = []
        let view = WKWebView(frame: .zero, configuration: config)
        view.isOpaque = false
        view.backgroundColor = .black
        view.scrollView.isScrollEnabled = false
        load(view)
        return view
    }

    func updateUIView(_ view: WKWebView, context: Context) {}

    static func dismantleUIView(_ view: WKWebView, coordinator: ()) {
        view.loadHTMLString("", baseURL: nil) // stops the sound when the sheet goes
    }

    private func load(_ view: WKWebView) {
        let id = key.addingPercentEncoding(withAllowedCharacters: .alphanumerics.union(.init(charactersIn: "-_"))) ?? ""
        let lang = Language.shared.code
        let html = """
        <!doctype html><html><head><meta name="viewport" content="width=device-width,initial-scale=1">
        <style>html,body{margin:0;height:100%;background:#000}iframe{position:absolute;inset:0;width:100%;height:100%;border:0}</style>
        </head><body><iframe src="https://www.youtube-nocookie.com/embed/\(id)?autoplay=1&playsinline=1&rel=0&hl=\(lang)"
        allow="autoplay; encrypted-media; picture-in-picture; fullscreen" allowfullscreen
        referrerpolicy="strict-origin-when-cross-origin"></iframe></body></html>
        """
        view.loadHTMLString(html, baseURL: URL(string: "https://kinora.app/"))
    }
}
