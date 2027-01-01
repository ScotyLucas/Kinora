import Foundation
import Testing
@testable import KinoraKit

@Suite struct LibraryFilterTests {
    private func decode<T: Decodable>(_ json: String, as: T.Type) throws -> T {
        try JSONDecoder.kinora.decode(T.self, from: Data(json.utf8))
    }
    private func library(_ kind: String = "movies") throws -> Library { try decode(#"{"id":3,"name":"L","kind":"\#(kind)"}"#, as: Library.self) }
    private func facets() throws -> LibraryFacets {
        try decode("""
        {"genres":[{"value":"Dráma","count":12},{"value":"Sci-Fi","label":"Tudományos","count":4}],"tags":[],
         "streaming":[{"id":8,"name":"Netflix","logo":"https://x/n.jpg","count":5},{"id":99,"name":"Kis Szolgáltató","count":1},
                      {"id":1899,"name":"Max","count":2}],"region":"HU","fields":[],"sorts":[{"value":"title","label":"Cím"}]}
        """, as: LibraryFacets.self)
    }
    /// The rules as the server reads them: percent-decoded from the address.
    private func sent(_ f: LibraryFilter, kind: String = "movies", sort: LibrarySort = .init()) throws -> [String: Any] {
        let path = try LibraryQuery(library: library(kind), filter: f, sort: sort).path(offset: 60, limit: 30, year: 2026)
        let items = try #require(URLComponents(string: path)?.queryItems)
        #expect(items.map(\.name) == ["rules", "offset", "limit"])
        #expect(items[1].value == "60" && items[2].value == "30")
        return try #require(try JSONSerialization.jsonObject(with: Data((items[0].value ?? "").utf8)) as? [String: Any])
    }
    private func lines(_ set: [String: Any]) -> [String] {
        (set["rules"] as? [[String: Any]] ?? []).map { "\($0["field"] ?? "") \($0["op"] ?? "") \($0["value"] ?? "")" }
    }

    @Test func everyFilterAsRules() throws {
        var f = LibraryFilter()
        f.services = [1899, 8]
        f.genres = ["Dráma", "Sci-Fi & Fantasy"]
        f.tags = ["a+b;c=d"]
        f.years = .decade(1990)
        f.runtime = .medium
        f.minRating = 7
        f.favorites = true
        f.watched = .unwatched
        f.title = " űr? "
        let set = try sent(f, sort: LibrarySort(.runtime, reversed: true))
        #expect(lines(set) == ["library is 3", "streaming is 8,1899", "genre is Dráma", "genre is Sci-Fi & Fantasy", "tag is a+b;c=d",
                               "year gte 1990", "year lte 1999", "runtime gte 90", "runtime lte 120", "community_rating gte 7",
                               "played is 0", "favorite is 1", "title contains űr?"])
        #expect(set["match"] as? String == "all" && set["sort"] as? String == "runtime" && set["order"] as? String == "asc")
    }

    @Test func flagsAreJSONBooleansAndTextIsEncoded() throws {
        var f = LibraryFilter()
        f.watched = .watched
        f.genres = ["A&B;C"]
        let path = try LibraryQuery(library: library(), filter: f, sort: .init()).path(offset: 0, limit: 60)
        #expect(path.contains("%22value%22:true"))
        #expect(path.contains("A%26B%3BC"))
    }

    @Test func openEnds() throws {
        var f = LibraryFilter()
        #expect(lines(try sent(f)) == ["library is 3"])
        f.runtime = .short // unknown lengths (0) are left out
        #expect(lines(try sent(f)) == ["library is 3", "runtime gte 1", "runtime lte 90"])
        f.runtime = .veryLong
        #expect(lines(try sent(f)) == ["library is 3", "runtime gte 150"])
        #expect(lines(try sent(f, kind: "shows")) == ["library is 3"])
        f.runtime = nil
        f.years = .recent
        #expect(lines(try sent(f)) == ["library is 3", "year gte 2024"])
        f.years = .older
        #expect(lines(try sent(f)) == ["library is 3", "year lte 1979"])
    }

    @Test func choosing() throws {
        var f = LibraryFilter()
        f.toggle(.genre("Dráma")); f.toggle(.service(8)); f.toggle(.rating(7)); f.toggle(.years(.thisYear)); f.toggle(.favorites)
        #expect(f.count == 5 && !f.isEmpty)
        #expect(f.active(try facets()).map(\.label) == ["Netflix", "Dráma", L("Idei"), "★ 7+", L("Csak kedvencek")])
        f.toggle(.rating(8)) // one choice only
        #expect(f.minRating == 8)
        f.toggle(.rating(8)); f.toggle(.genre("Dráma")); f.toggle(.service(8)); f.toggle(.years(.any)); f.toggle(.favorites)
        #expect(f.isEmpty)
        f.watched = .watched
        f.genres = ["X"]
        f.clear()
        #expect(f.count == 0 && f.watched == .watched && !f.isEmpty)
    }

    @Test func options() throws {
        var f = LibraryFilter()
        let x = try facets()
        #expect(f.options(.streaming, x).map(\.label) == ["Netflix", "HBO Max"]) // the big ones only
        f.services = [99]
        #expect(f.options(.streaming, x).count == 3)
        #expect(f.options(.genre, x).map(\.label) == ["Dráma", "Tudományos"])
        #expect(f.fields(for: try library(), x) == [.streaming, .genre, .years, .runtime, .rating])
        #expect(LibraryFilter().fields(for: try library("shows"), nil) == [.years, .rating])
        #expect(f.summary(.genre, x) == L("Műfajok"))
        f.genres = ["Sci-Fi"]
        #expect(f.summary(.genre, x) == "Tudományos")
        f.genres = ["Sci-Fi", "Elveszett"]
        #expect(f.summary(.genre, x) == L("Műfajok · {0}", 2))
    }

    @Test func olderServerWithoutStreaming() throws {
        let x = try decode(#"{"genres":null,"sorts":[]}"#, as: LibraryFacets.self)
        #expect(LibraryFilter().options(.streaming, x).isEmpty)
    }

    @Test func sort() throws {
        #expect(LibrarySort(rawValue: "title") == LibrarySort(.title)) // as earlier versions kept it
        #expect(LibrarySort(rawValue: "community_rating-") == LibrarySort(.communityRating, reversed: true))
        #expect(LibrarySort(rawValue: "x") == nil)
        var s = LibrarySort()
        #expect(s.ascending)
        s.choose(.title)
        #expect(!s.ascending && s.rawValue == "title-")
        s.choose(.runtime)
        #expect(!s.ascending && !s.reversed)
        #expect(s.usable(in: try library()) == s)
        #expect(s.usable(in: try library("shows")) == LibrarySort())
    }
}
