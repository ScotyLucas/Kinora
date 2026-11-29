import SwiftUI
import KinoraKit

extension Trailer {
    /// The Apple TV YouTube app's link to the video.
    var tvAppURL: URL? { key.isEmpty ? nil : URL(string: "youtube://watch/\(key)") }
}

/// A trailer on Apple TV when the YouTube app is not installed: the video's link as a QR code, which
/// the phone's camera opens in YouTube. Menu closes it.
struct TVTrailerQRView: View {
    var item: Item
    var trailer: Trailer
    @Environment(\.dismiss) private var dismiss

    var body: some View {
        ZStack {
            TVBackdrop(item: item)
            Theme.black.opacity(0.7).ignoresSafeArea()
            HStack(spacing: 100) {
                if let url = trailer.watchURL {
                    PartyQRCode(url: url, size: 420)
                }
                VStack(alignment: .leading, spacing: 24) {
                    Text(item.title).font(.title3.weight(.semibold)).foregroundStyle(Theme.amber)
                    Text(L("Az előzetes a telefonodon")).font(Theme.display(64)).lineLimit(2).minimumScaleFactor(0.7)
                    Text(L("Olvasd be a kódot a telefonod kamerájával: az előzetes a YouTube-on nyílik meg."))
                        .font(.title3).foregroundStyle(Theme.plasterBright).lineSpacing(6)
                    if let name = trailer.name, !name.isEmpty {
                        Text(name).font(.callout).foregroundStyle(Theme.muted)
                    }
                    Button { dismiss() } label: { Label(L("Bezárás"), systemImage: "xmark") }
                        .buttonStyle(TVPillStyle())
                        .padding(.top, 20)
                }
                .frame(maxWidth: 820, alignment: .leading)
            }
            .padding(80)
        }
    }
}
