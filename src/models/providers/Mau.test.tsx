import { fromMauAuthors, fromMauTitle, mau, mauOAuth, toMauAuthors, toMauTitle } from "./Mau"
import { ProviderConnection, ProviderError } from "../Provider"

const conn: ProviderConnection = { accessToken: "at1", refreshToken: "rt1", expiresAt: Date.now() + 3600_000, scope: "" }

const reply = (status: number, body?: any) => ({ ok: status >= 200 && status < 300, status, json: async () => body })

const apiBook = (id: string, more: any = {}) => ({
    id, work_id: "w" + id, title: "Book " + id, authors: ["An Author"], people: [], first_year: null, cover: null,
    state: "inactive", added_at: 1700000000000, tags: [], rating: null, notes: "", reading: null, ...more,
})

// Records requests, answering each with `answer`.
const fakeFetch = (answer: (method: string, url: URL, init: any) => any) => {
    const requests: { method: string, url: URL, init: any }[] = []
    global.fetch = (async (url: string, init: any) => {
        const req = { method: init?.method || "GET", url: new URL(url), init }
        requests.push(req)
        return answer(req.method, req.url, init)
    }) as any
    return requests
}

// jsdom has no Web Crypto (needed for PKCE): use Node's.
beforeAll(() => {
    const { webcrypto } = require("crypto")
    const { TextEncoder } = require("util")
    Object.defineProperty(window, "crypto", { value: webcrypto, configurable: true })
    if (!(global as any).TextEncoder) (global as any).TextEncoder = TextEncoder
})

describe("the mau adapter", () => {
    afterEach(() => sessionStorage.clear())

    it("sends the browser to mau to sign in, with PKCE", async () => {
        let target = ""
        await mauOAuth.begin(url => target = url)
        const url = new URL(target)
        expect(url.origin + url.pathname).toBe("https://maubooks.org/oauth/authorize")
        expect(url.searchParams.get("client_id")).toBe(window.location.origin + "/")
        expect(url.searchParams.get("redirect_uri")).toBe(window.location.origin + "/profile")
        expect(url.searchParams.get("scope")).toBe("profile:read books:write books:delete reading:write ratings:write notes:write catalog:search")
        expect(url.searchParams.get("code_challenge_method")).toBe("S256")
        expect(url.searchParams.get("code_challenge")).toMatch(/^[A-Za-z0-9_-]{43}$/)
        expect(mau.isConnectCallback(`?code=c&state=${url.searchParams.get("state")}`)).toBe(true)
        expect(mau.isConnectCallback("?q=1")).toBe(false)
    })

    it("refuses answers that aren't mau's, or from another sign-in", async () => {
        sessionStorage.setItem("dinky.mau.oauth", JSON.stringify({ verifier: "v".repeat(43), state: "s1" }))
        await expect(mau.finishConnect("?code=c&state=s1&iss=https://evil.example")).rejects.toThrow(/didn't come from the provider/)
        sessionStorage.setItem("dinky.mau.oauth", JSON.stringify({ verifier: "v".repeat(43), state: "s1" }))
        await expect(mau.finishConnect("?code=c&state=s2&iss=https://maubooks.org")).rejects.toThrow(/didn't come from the provider/)
    })

    it("gets tokens and the reader's name when signed in", async () => {
        sessionStorage.setItem("dinky.mau.oauth", JSON.stringify({ verifier: "v".repeat(43), state: "s1" }))
        const requests = fakeFetch((method, url) => url.pathname === "/oauth/token"
            ? reply(200, { access_token: "mau_at_1", refresh_token: "mau_rt_1", token_type: "Bearer", expires_in: 3600, scope: "profile:read books:write" })
            : reply(200, { id: "u1", username: "rri", display_name: "R. Reader" }))
        const res = await mau.finishConnect("?code=c1&state=s1&iss=https%3A%2F%2Fmaubooks.org")
        expect(res).toMatchObject({ accessToken: "mau_at_1", refreshToken: "mau_rt_1", username: "rri", displayName: "R. Reader" })
        const token = new URLSearchParams(requests[0].init.body)
        expect(token.get("grant_type")).toBe("authorization_code")
        expect(token.get("code")).toBe("c1")
        expect(token.get("code_verifier")).toBe("v".repeat(43))
        expect(requests[1].init.headers.Authorization).toBe("Bearer mau_at_1")
        expect(sessionStorage.getItem("dinky.mau.oauth")).toBeNull()
        expect(mau.hasAllScopes(res)).toBe(false)
    })

    it("lists every book, a page at a time, in the providers' terms", async () => {
        const requests = fakeFetch((method, url) => url.searchParams.get("after")
            ? reply(200, { books: [apiBook("b2", { state: "active", rating: 4, reading: { started_on: "2025-01-02", finished_on: null, position: 10, total: 100 } })], next: null })
            : reply(200, { books: [apiBook("b1")], next: "b1" }))
        const books = await mau.listBooks(conn)
        expect(requests.map(r => r.url.search)).toEqual(["?limit=200", "?limit=200&after=b1"])
        expect(books[1]).toEqual({
            id: "b2", title: "Book b2", authors: ["An Author"], state: "active", addedAt: 1700000000000, rating: 4, notes: "",
            reading: { startedOn: "2025-01-02", finishedOn: undefined, position: 10, total: 100 },
        })
    })

    it("gets one book, or nothing if the library doesn't have it", async () => {
        fakeFetch((method, url) => url.pathname.endsWith("/b1") ? reply(200, apiBook("b1", { authors: ["N/A"] })) : reply(404, { error: "not_found", message: "No such book." }))
        expect(await mau.getBook(conn, "b1")).toMatchObject({ id: "b1", authors: [] })
        expect(await mau.getBook(conn, "b2")).toBeUndefined()
    })

    it("makes changes with the right calls", async () => {
        const requests = fakeFetch((method) => method === "DELETE" ? reply(200, { ok: true }) : reply(200, apiBook("b1")))
        await mau.editBook(conn, "b1", { title: "Emma!", rating: 3 })
        await mau.setState(conn, "b1", "active")
        await mau.setState(conn, "b1", "inactive")
        await mau.setState(conn, "b1", "finished")
        await mau.removeBook(conn, "b1")
        expect(requests.map(r => `${r.method} ${r.url.pathname}`)).toEqual([
            "PATCH /api/v1/books/b1",
            "POST /api/v1/books/b1/start",
            "POST /api/v1/books/b1/pause",
            "POST /api/v1/books/b1/finish",
            "DELETE /api/v1/books/b1",
        ])
        expect(JSON.parse(requests[0].init.body)).toEqual({ title: "Emma!", rating: 3 })
        expect(requests[2].init.body).toBeUndefined()
        expect(requests.every(r => r.init.credentials === "omit")).toBe(true)
    })

    describe("adding books", () => {
        const search = (results: any[], errors: string[] = []) => reply(200, { isbn: null, sources: ["Open Library"], errors, results })
        const result = (title: string, authors: string[], more: any = {}) =>
            ({ provider: "openlibrary", source_id: "OL1W", title, authors, edition_count: 3, book_id: null, ...more })

        it("adds the catalog's book when a search finds it", async () => {
            const requests = fakeFetch((method, url) => url.pathname.endsWith("/catalog/search")
                ? search([result("Emma: A Novel", ["Austen"], { source_id: "OL2W" }), result("Middlemarch", ["George Eliot"])])
                : reply(201, apiBook("b9", { title: "Middlemarch", authors: ["George Eliot"] })))
            const added = await mau.addBook(conn, { title: "Middlemarch (Penguin Classics)", authors: ["George Eliot"] })
            expect(requests[0].url.searchParams.get("q")).toBe("Middlemarch (Penguin Classics) George Eliot")
            expect(JSON.parse(requests[1].init.body)).toEqual({ catalog: { provider: "openlibrary", source_id: "OL1W" } })
            expect(added).toMatchObject({ id: "b9", title: "Middlemarch" })
        })

        it("uses the reader's own book when they have it already", async () => {
            const requests = fakeFetch((method, url) => url.pathname.endsWith("/catalog/search")
                ? search([result("Middlemarch", ["George Eliot"], { book_id: "b5" })])
                : reply(200, apiBook("b5")))
            const added = await mau.addBook(conn, { title: "Middlemarch", authors: ["George Eliot"] })
            expect(requests.map(r => `${r.method} ${r.url.pathname}`)).toEqual(["GET /api/v1/catalog/search", "GET /api/v1/books/b5"])
            expect(added.id).toBe("b5")
        })

        it("enters a book by hand when the catalog doesn't have it", async () => {
            const requests = fakeFetch((method, url) => url.pathname.endsWith("/catalog/search")
                ? search([result("Middlemarch", ["Someone Else"]), result("Family Recipes 2", ["Grandma"])])
                : reply(201, apiBook("b7")))
            await mau.addBook(conn, { title: "Family Recipes", authors: ["Grandma"] })
            expect(JSON.parse(requests[1].init.body)).toEqual({ manual: { title: "Family Recipes", authors: ["Grandma"] } })
        })

        it("enters a book by hand when the search result has expired", async () => {
            const requests = fakeFetch((method, url) => url.pathname.endsWith("/catalog/search")
                ? search([result("Middlemarch", ["George Eliot"])])
                : JSON.parse(requests[requests.length - 1].init.body).catalog
                    ? reply(404, { error: "not_found", message: "Search again." })
                    : reply(201, apiBook("b8")))
            await mau.addBook(conn, { title: "Middlemarch", authors: ["George Eliot"] })
            expect(JSON.parse(requests[2].init.body)).toEqual({ manual: { title: "Middlemarch", authors: ["George Eliot"] } })
        })

        it("tries again later when the catalog's sources don't answer", async () => {
            fakeFetch(() => search([], ["Open Library: timed out"]))
            const err: ProviderError = await mau.addBook(conn, { title: "Middlemarch", authors: ["George Eliot"] }).catch(e => e)
            expect(err.transient).toBe(true)
        })

        it("enters a book without authors by hand, with author N/A, without searching", async () => {
            const requests = fakeFetch(() => reply(201, apiBook("b6", { title: "A blog post", authors: ["N/A"] })))
            const added = await mau.addBook(conn, { title: "A blog post", authors: [] })
            expect(requests.map(r => `${r.method} ${r.url.pathname}`)).toEqual(["POST /api/v1/books"])
            expect(JSON.parse(requests[0].init.body)).toEqual({ manual: { title: "A blog post", authors: ["N/A"] } })
            expect(added.authors).toEqual([])
        })
    })

    describe("books without a title", () => {
        it("are recorded with title N/A, which never shows, and round-trip unchanged", () => {
            expect(toMauTitle("")).toBe("N/A")
            expect(toMauTitle("  ")).toBe("N/A")
            expect(toMauTitle("Emma")).toBe("Emma")
            expect(fromMauTitle("N/A")).toBe("")
            expect(fromMauTitle(" n/a ")).toBe("")
            expect(fromMauTitle("Emma")).toBe("Emma")
            ;["", "Emma"].forEach(t => expect(fromMauTitle(toMauTitle(t))).toBe(t))
            ;["N/A", "Emma"].forEach(t => expect(toMauTitle(fromMauTitle(t))).toBe(t))
        })

        it("are entered by hand as N/A, without searching", async () => {
            const requests = fakeFetch(() => reply(201, apiBook("b6", { title: "N/A", authors: ["Grandma"] })))
            const added = await mau.addBook(conn, { title: "", authors: ["Grandma"] })
            expect(requests.map(r => `${r.method} ${r.url.pathname}`)).toEqual(["POST /api/v1/books"])
            expect(JSON.parse(requests[0].init.body)).toEqual({ manual: { title: "N/A", authors: ["Grandma"] } })
            expect(added.title).toBe("")
        })

        it("are edited to N/A, never to the catalog's title", async () => {
            const requests = fakeFetch(() => reply(200, apiBook("b1", { title: "N/A" })))
            const edited = await mau.editBook(conn, "b1", { title: "" })
            expect(JSON.parse(requests[0].init.body)).toEqual({ title: "N/A" })
            expect(edited.title).toBe("")
        })

        it("are taken when they have authors", () => {
            expect(mau.accepts({ title: "", authors: ["Grandma"] })).toBe(true)
            expect(mau.accepts({ title: "", authors: [] })).toBe(false)
        })
    })

    describe("books without authors", () => {
        it("are recorded with author N/A, which never shows", () => {
            expect(toMauAuthors([])).toEqual(["N/A"])
            expect(toMauAuthors(["  ", "n/a"])).toEqual(["N/A"])
            expect(toMauAuthors(["Jane Austen", "N/A"])).toEqual(["Jane Austen"])
            expect(fromMauAuthors(["N/A"])).toEqual([])
            expect(fromMauAuthors([" n/a "])).toEqual([])
            expect(fromMauAuthors(["Jane Austen", "N/A"])).toEqual(["Jane Austen"])
            expect(fromMauAuthors(undefined)).toEqual([])
        })

        it("round-trip unchanged", () => {
            const cases = [[], ["Jane Austen"], ["Terry Pratchett", "Neil Gaiman"]]
            cases.forEach(authors => expect(fromMauAuthors(toMauAuthors(authors))).toEqual(authors))
            const theirs = [["N/A"], ["Jane Austen"]]
            theirs.forEach(authors => expect(toMauAuthors(fromMauAuthors(authors))).toEqual(authors))
        })

        it("are edited to N/A, never to the catalog's authors", async () => {
            const requests = fakeFetch(() => reply(200, apiBook("b1", { authors: ["N/A"] })))
            const edited = await mau.editBook(conn, "b1", { title: "A post", authors: [] })
            expect(JSON.parse(requests[0].init.body)).toEqual({ title: "A post", authors: ["N/A"] })
            expect(edited.authors).toEqual([])
        })

        it("show without authors when listed", async () => {
            fakeFetch(() => reply(200, { books: [apiBook("b1", { authors: ["N/A"] })], next: null }))
            expect((await mau.listBooks(conn))[0].authors).toEqual([])
        })
    })

    it("reports mau's errors", async () => {
        fakeFetch(() => reply(403, { error: "insufficient_scope", message: "This needs books:write." }))
        const err: ProviderError = await mau.editBook(conn, "b1", { title: "x" }).catch(e => e)
        expect(err).toBeInstanceOf(ProviderError)
        expect(err.insufficientScope).toBe(true)
        expect(err.message).toBe("This needs books:write.")
    })

    it("takes any book with a title", () => {
        expect(mau.accepts({ title: "Emma", authors: ["Jane Austen"] })).toBe(true)
        expect(mau.accepts({ title: "A blog post", authors: [] })).toBe(true)
        expect(mau.accepts({ title: " ", authors: [] })).toBe(false)
        expect(mau.bookUrl("b1")).toBe("https://maubooks.org/catalog/b1")
    })
})
