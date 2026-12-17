import Foundation
import Testing
@testable import KinoraKit

// The deeper Felfedezés: title extras, people, collections, a library film's collection, and the new filters
// (internal/meta/explore.go, internal/server/requests.go).
@Suite struct ExploreTests {
    private func decode<T: Decodable>(_ json: String, as: T.Type) throws -> T {
        try JSONDecoder.kinora.decode(T.self, from: Data(json.utf8))
    }

    @Test func extras() throws {
        let x = try decode("""
        {"cast":[{"id":6384,"name":"Keanu Reeves","role":"Neo","photo":"https://img/w185/k.jpg"}],
         "crew":[{"id":9340,"name":"Lana Wachowski","role":"Director"},{"id":9339,"name":"Lilly Wachowski","role":"Director"},{"id":1,"name":"Író","role":"Writer"}],
         "keywords":[{"id":4565,"name":"disztópia"}],"studios":[{"id":174,"name":"Warner Bros."}],"networks":[],
         "collection":{"id":2344,"name":"Mátrix-gyűjtemény","backdrop":"https://img/b.jpg"},
         "recommended":[{"id":604,"title":"Újratöltve","year":2003,"kind":"movie","request":"pending"}]}
        """, as: DiscoverExtras.self)
        #expect(!x.isEmpty && x.collection?.id == 2344 && x.recommended.first?.isNew == false)
        #expect(x.crewByRole.map(\.role) == ["Director", "Writer"] && x.crewByRole[0].people.count == 2)
    }

    @Test func person() throws {
        let p = try decode("""
        {"id":6384,"name":"Keanu Reeves","bio":"Színész.","born":"1964-09-02","place":"Bejrút","department":"Acting",
         "known_for":[{"id":603,"title":"Mátrix","kind":"movie","role":"Neo","item_id":3}],
         "credits":[{"id":66732,"title":"Stranger Things","kind":"series","role":"Self"},{"id":603,"title":"Mátrix","kind":"movie","role":"Neo · Director","watched":{"at":0}}]}
        """, as: DiscoverPerson.self)
        #expect(p.knownFor.first?.role == "Neo" && p.credits.count == 2 && p.credits[1].isNew == false && p.credits[0].isNew)
        let at = DiscoverPerson.day("2024-09-03")!
        #expect(p.age(now: at) == 60)
        var dead = p; dead.died = "2000-01-01"
        #expect(dead.age() == 35)
    }

    @Test func collectionMissing() throws {
        let c = try decode("""
        {"id":2344,"name":"Mátrix","parts":[{"id":603,"title":"Mátrix","year":1999,"item_id":1},{"id":604,"title":"Újratöltve","year":2003,"request":"pending"},
         {"id":605,"title":"Forradalmak","year":2003,"watched":{"at":5}},{"id":606,"title":"Bejelentett"},{"id":607,"title":"Elutasított","year":2010,"request":"denied"}]}
        """, as: DiscoverCollection.self)
        #expect(c.have == 1 && c.asked == 1)
        // seen but not in the library can still be asked for; an announcement without a year cannot
        #expect(c.missing(year: 2026).map(\.id) == [605, 607])

        let ic = try decode("""
        {"id":2344,"name":"Mátrix","parts":[{"id":603,"title":"Mátrix","item_id":1},{"id":604,"title":"Újratöltve","request":"downloading"},{"id":605,"title":"Forradalmak"}],"have":1,"can_request":true}
        """, as: ItemTmdbCollection.self)
        #expect(ic.isShown && ic.missing == 1 && ic.canRequest == true)
        #expect(try !decode("{}", as: ItemTmdbCollection.self).isShown)
    }

    @Test func filterQuery() {
        var f = DiscoverFilter()
        f.sort = .old
        f.runtime = .short
        f.minVotes = 1000
        f.status = .coming
        f.add(.init(kind: .keyword, id: 4565, name: "disztópia"))
        f.add(.init(kind: .studio, id: 174, name: "Warner"))
        f.add(.init(kind: .network, id: 49, name: "HBO"))
        f.add(.init(kind: .noKeyword, id: 4565, name: "disztópia")) // turns the wanted keyword into a left-out one
        #expect(f.tags.count == 3 && f.count == 7)
        let movie = f.query(series: false, page: 2)
        #expect(movie.contains("sort=old") && movie.contains("runtime_max=90") && !movie.contains("runtime_min"))
        #expect(movie.contains("votes=1000") && movie.contains("nokeywords=4565") && !movie.contains("&keywords="))
        #expect(movie.contains("studios=174") && !movie.contains("networks") && !movie.contains("status"))
        let series = f.query(series: true, page: 1)
        #expect(series.contains("runtime_max=30") && series.contains("status=1,2") && series.contains("networks=49"))

        f.sort = .revenue
        f.runtime = .veryLong
        f.fit(series: true)
        #expect(f.sort == .popular && f.runtime == nil && f.status == .coming)
        f.fit(series: false)
        #expect(f.status == nil && !f.tags.contains { $0.kind == .network })
        #expect(DiscoverFilter.Sort.all(series: true).contains(.revenue) == false)
        #expect(DiscoverFilter(tag: .init(kind: .keyword, id: 1, name: "a")) == DiscoverFilter(tag: .init(kind: .keyword, id: 1, name: "b")))
    }
}
