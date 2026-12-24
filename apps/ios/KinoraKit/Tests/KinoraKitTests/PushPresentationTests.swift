import Foundation
import Testing
@testable import KinoraKit

@Suite struct PushPresentationTests {
    private func arrived(item: Int64? = 7, image: String? = "/api/images/7/poster") -> PushMessage {
        PushMessage(type: "request_available", title: "Space Drama", body: "A kért film megérkezett, már nézheted.",
                    item: item, image: image)
    }

    @Test func buttonsOnlyWithATitleToOpen() {
        #expect(PushPresentation.category(arrived()) == PushPresentation.playableCategory)
        #expect(PushPresentation.category(PushMessage(type: "episodes", title: "S", body: "b", item: 3)) == PushPresentation.playableCategory)
        #expect(PushPresentation.category(arrived(item: nil)) == nil)
        #expect(PushPresentation.category(PushMessage(type: "request_denied", title: "S", body: "b", item: 3)) == nil)
    }

    @Test func arrivedFilmSaysWhatItIs() {
        var m = Item(id: 7, kind: .movie, title: "Space Drama")
        m.year = 2015
        m.runtimeSec = 7800
        m.genres = ["Sci-Fi", "Dráma", "Kaland"]
        m.overview = "Egy rövid leírás."
        let c = PushPresentation.arrived(m)
        #expect(c.subtitle == "Megérkezett a kért film")
        #expect(c.body.hasPrefix("2015 · 2 ó 10 perc · Sci-Fi\n"))
        #expect(c.body.hasSuffix("Egy rövid leírás."))
    }

    @Test func arrivedSeriesCountsSeasonsAndEpisodesWithoutOverview() {
        var s = Item(id: 1, kind: .series, title: "Other Series")
        s.year = 2020
        s.episodeCount = 24
        s.runtimeSec = 2400 // a series' length is no use here
        let c = PushPresentation.arrived(s, seasons: 3)
        #expect(c.subtitle == "Megérkezett a kért sorozat")
        #expect(c.body == "2020 · 3 évad\nMár nézheted.")
        #expect(PushPresentation.meta(s) == "2020 · 24 rész") // seasons unknown
    }

    @Test func excerptCutsAtASentenceOrAWord() {
        let short = "Rövid."
        #expect(PushPresentation.excerpt("  Rövid.\n") == short)
        let sentences = String(repeating: "a", count: 100) + ". " + String(repeating: "b ", count: 60)
        #expect(PushPresentation.excerpt(sentences) == String(repeating: "a", count: 100) + ".")
        let words = String(repeating: "szó ", count: 60)
        let cut = PushPresentation.excerpt(words)
        #expect(cut.hasSuffix("szó…"))
        #expect(cut.count <= 161)
    }

    @Test func widePictureFirstThenThePoster() {
        #expect(PushPresentation.imagePaths(arrived()) == ["/api/images/7/backdrop", "/api/images/7/poster"])
        #expect(PushPresentation.imagePaths(arrived(image: nil)).isEmpty)
        #expect(PushPresentation.imagePaths(PushMessage(type: "request_approved", title: "S", body: "b", item: 7,
                                                        image: "/api/images/7/poster")) == ["/api/images/7/poster"])
    }

    @Test func aNewRequestCarriesTheButtonsThatDecideIt() {
        let new = PushMessage(type: "request_new", title: "Új kérés", body: "anna kérte: Mátrix", req: 12)
        #expect(PushPresentation.category(new) == PushPresentation.decideCategory)
        #expect(PushPresentation.category(PushMessage(type: "request_new", title: "Új kérés", body: "b")) == nil)
        #expect(PushPresentation.link(new) == nil)
    }

    @Test func theNewerLayoutReplacesTheSentence() {
        var m = PushMessage(type: "request_denied", title: "Mátrix", body: "Elutasították a kérésedet: már megvan")
        #expect(PushPresentation.basic(m) == nil) // an older server
        m.sub = "Kérés elutasítva"
        m.text = "„már megvan”"
        #expect(PushPresentation.basic(m) == .init(subtitle: "Kérés elutasítva", body: "„már megvan”"))
        m.text = nil
        #expect(PushPresentation.basic(m)?.body == m.body)
    }

    @Test func aTapOpensTheTitleTheNaploOrKereseim() {
        #expect(PushPresentation.link(arrived()) == "kinora://item/7")
        #expect(PushPresentation.link(PushMessage(type: "request_failed", title: "S", body: "b")) == "kinora://requests")
        #expect(PushPresentation.link(PushMessage(type: "recap", title: "S", body: "b", href: "#/journal?p=year&b=9&recap=month")) == "kinora://journal?p=year&b=9&recap=month")
        #expect(PushPresentation.link(PushMessage(type: "test", title: "S", body: "b")) == nil)
    }

    @Test func aNewEpisodeSaysItsTitleAndStory() {
        var e = Item(id: 9, kind: .episode, title: "Lies")
        #expect(PushPresentation.episode(e, subtitle: "Új rész").body == "Lies")
        e.overview = "Jonas finds out."
        let c = PushPresentation.episode(e, subtitle: "Új rész · 1. évad 2. rész")
        #expect(c == .init(subtitle: "Új rész · 1. évad 2. rész", body: "Lies\nJonas finds out."))
    }

    @Test func aRequestNotInTheLibraryShowsItsTMDBPoster() {
        let p = "https://image.tmdb.org/t/p/w342/x.jpg"
        #expect(PushPresentation.imagePaths(PushMessage(type: "request_new", title: "S", body: "b", image: p)) == [p])
        #expect(PushPresentation.imagePaths(PushMessage(type: "request_new", title: "S", body: "b", image: "https://evil.example/x.jpg")).isEmpty)
    }
}
