import { AppState, empty } from "./AppState"
import { Ext } from "./ExternalBook"
import { ProviderAdapter, ProviderConnection, ProviderError, ReadingState, RemoteBook } from "./Provider"
import { ProviderLink } from "./ProviderLink"
import { ProviderDevice, ProviderSync } from "./ProviderSync"
import { Work } from "./Work"

jest.mock("./Storage", () => {
    const stores: Record<string, Record<string, any>> = { settings: {}, books: {} }
    return {
        STORE_BOOKS: "books",
        STORE_SETTINGS: "settings",
        __stores: stores,
        // Plain functions: the Jest config resets jest.fn mocks between tests.
        storage: {
            get: async (s: string, k: string) => stores[s][k] ?? null,
            getAll: async (s: string) => ({ ...stores[s] }),
            set: async (s: string, k: string, v: any) => { stores[s][k] = JSON.parse(JSON.stringify(v)) },
            setMany: async (s: string, items: Record<string, any>) => { Object.assign(stores[s], JSON.parse(JSON.stringify(items))) },
            delete: async (s: string, k: string) => { delete stores[s][k] },
            clear: async (s: string) => { stores[s] = {} },
        },
    }
})

const stores: Record<string, Record<string, any>> = jest.requireMock("./Storage").__stores

const remote = (id: string, title: string, authors: string[], state: ReadingState = "inactive", more: Partial<RemoteBook> = {}): RemoteBook => ({
    id, title, authors, state, addedAt: 1700000000000, rating: 0, notes: "", ...more,
})

// An in-memory provider: its library, and the calls made to it.
class FakeProvider implements ProviderAdapter {
    id = "acme"
    name = "Acme"
    icon = "acme.svg"
    url = "https://acme.example"
    books: Record<string, RemoteBook> = {}
    calls: string[] = []
    // Errors to throw instead (by call), once.
    failures: Record<string, ProviderError> = {}
    validTokens = new Set(["at1", "at2"])
    username = "reader"
    private nextId = 1

    private check(call: string, conn: ProviderConnection) {
        this.calls.push(call)
        const failure = this.failures[call]
        if (failure) {
            delete this.failures[call]
            throw failure
        }
        if (!this.validTokens.has(conn.accessToken)) {
            throw new ProviderError(401, "bad token", "invalid_token")
        }
    }

    private found(id: string) {
        const b = this.books[id]
        if (!b) throw new ProviderError(404, "No such book.", "not_found")
        return b
    }

    beginConnect = async () => { }
    isConnectCallback = (search: string) => search.includes("code=")
    finishConnect = async (): Promise<ProviderConnection> =>
        ({ accessToken: "at1", refreshToken: "rt1", expiresAt: Date.now() + 3600_000, scope: "all", username: this.username })
    refreshConnection = async (conn: ProviderConnection) => {
        this.calls.push("refresh")
        const failure = this.failures.refresh
        if (failure) {
            delete this.failures.refresh
            throw failure
        }
        return { ...conn, accessToken: "at2", refreshToken: "rt2", expiresAt: Date.now() + 3600_000 }
    }
    revoke = async () => { this.calls.push("revoke") }
    hasAllScopes = () => true
    bookUrl = (id: string) => `https://acme.example/books/${id}`
    accepts = (b: { title: string, authors: string[] }) => !!b.title || b.authors.length > 0

    listBooks = async (conn: ProviderConnection) => {
        this.check("list", conn)
        return Object.values(this.books).map(b => ({ ...b }))
    }
    getBook = async (conn: ProviderConnection, id: string) => {
        this.check(`get ${id}`, conn)
        return this.books[id] && { ...this.books[id] }
    }
    addBook = async (conn: ProviderConnection, b: { title: string, authors: string[] }) => {
        this.check(`add ${b.title}`, conn)
        // Like a catalog: a known title comes back as the catalog has it.
        const title = b.title === "Middlemarch (Penguin)" ? "Middlemarch" : b.title
        const id = "n" + this.nextId++
        this.books[id] = remote(id, title, b.authors)
        return { ...this.books[id] }
    }
    editBook = async (conn: ProviderConnection, id: string, edits: any) => {
        this.check(`edit ${id} ${Object.keys(edits).sort().join(",")}`, conn)
        Object.assign(this.found(id), edits)
        return { ...this.books[id] }
    }
    setState = async (conn: ProviderConnection, id: string, state: ReadingState) => {
        this.check(`${state} ${id}`, conn)
        this.found(id).state = state
        return { ...this.books[id] }
    }
    removeBook = async (conn: ProviderConnection, id: string) => {
        this.check(`remove ${id}`, conn)
        this.found(id)
        delete this.books[id]
    }
}

// A device: its app state (items and the synced link), and a ProviderSync.
// Devices sharing a `box` stand for devices whose cloud sync has caught up
// with each other.
const device = (provider: FakeProvider, shared?: { state: AppState }, onPublish?: (box: { state: AppState }) => void) => {
    const box = shared || { state: empty() }
    const notes: string[] = []
    const published: boolean[] = []
    let dev: ProviderDevice = {}
    const sync = new ProviderSync(provider, {
        setDevice: d => dev = d,
        notify: note => { note && notes.push(note) },
        latest: async () => box.state,
        link: () => box.state.external?.links[provider.id],
        putWorks: works => {
            box.state = { ...box.state, contents: { ...box.state.contents, works: { ...box.state.contents.works, ...works } } }
        },
        putLink: link => {
            const external = box.state.external || { links: {}, items: {} }
            box.state = { ...box.state, external: { ...external, links: { ...external.links, [provider.id]: link } } }
        },
        publish: async bulk => {
            published.push(bulk)
            onPublish && onPublish(box)
        },
    })
    return {
        sync, notes, published, box,
        works: () => box.state.contents.works || {},
        link: (): ProviderLink | undefined => box.state.external?.links[provider.id],
        device: () => dev,
        setWorks: (works: Record<string, Work>) => { box.state = { ...box.state, contents: { ...box.state.contents, works } } },
        edit: (id: string, change: Partial<Work>) => {
            const works = box.state.contents.works || {}
            box.state = { ...box.state, contents: { ...box.state.contents, works: { ...works, [id]: { ...works[id], ...change } as Work } } }
        },
    }
}

// Signs in, and links the library with what the review suggests (plus
// `links`, as merged by hand).
const linked = async (d: ReturnType<typeof device>, links: Record<string, string> = {}, separate: string[] = []) => {
    await d.sync.finishConnect("?code=x")
    const plan = await d.sync.prepareReview()
    await d.sync.completeReview(plan, { ...plan.suggested, ...links }, separate)
    return d
}

const extOf = (work?: Work): Ext => work!.ext!

describe("ProviderSync", () => {
    let provider: FakeProvider

    beforeEach(() => {
        stores.settings = {}
        stores.books = {}
        provider = new FakeProvider()
    })

    describe("linking", () => {
        it("waits for a review, then links the library: merged items take the provider's version, other books become items", async () => {
            provider.books = {
                b1: remote("b1", "Middlemarch", ["George Eliot"], "active", { rating: 5, notes: "Re-reading" }),
                b2: remote("b2", "Ulysses", ["James Joyce"]),
                b3: remote("b3", "Gödel, Escher, Bach", ["Douglas Hofstadter"]),
            }
            const d = device(provider)
            d.setWorks({
                w1: { data: "Middlemarch (Penguin Classics) | George Eliot", created: "2020-01-01T00:00:00Z" },
                w3: { data: "GEB | Hofstadter", created: "2020-01-01T00:00:00Z" },
                w4: { data: "Calculus | Ron Larson", created: "2020-01-01T00:00:00Z" },
            })
            await d.sync.finishConnect("?code=x")
            expect(d.device().pendingReview).toBe(true)
            expect(d.sync.isConnected()).toBe(false)

            const plan = await d.sync.prepareReview()
            expect(plan.suggested).toEqual({ b1: "w1" })
            await d.sync.completeReview(plan, { ...plan.suggested, b3: "w3" }, [])

            const works = d.works()
            expect(works.w1).toMatchObject({ data: "Middlemarch | George Eliot", rating: 5, notes: "Re-reading" })
            expect(extOf(works.w1)).toMatchObject({ source: "acme", id: "b1", origin: "native" })
            expect(works.w3.data).toBe("Gödel, Escher, Bach | Douglas Hofstadter")
            expect(works["acme-b2"]).toMatchObject({ data: "Ulysses | James Joyce", ext: { id: "b2", origin: "provider" } })
            expect(works.w4.ext).toBeUndefined()
            expect(d.link()).toMatchObject({ account: "reader" })
            expect(extOf(works.w1).link).toBe(d.link()!.linked)
            expect(d.sync.isConnected()).toBe(true)
            // Caught up with the cloud on signing in and finishing; then
            // published the linked library as one upload.
            expect(d.published).toEqual([false, false, true])
        })

        it("lets another device join a linked library, as the same account, without a review", async () => {
            provider.books = { b1: remote("b1", "Emma", ["Jane Austen"]) }
            const a = await linked(device(provider))
            const b = device(provider, a.box)
            await b.sync.finishConnect("?code=x")
            expect(b.device().pendingReview).toBeFalsy()
            expect(b.sync.isConnected()).toBe(true)

            provider.username = "someone-else"
            const c = device(provider, { state: a.box.state })
            await expect(c.sync.finishConnect("?code=x")).rejects.toThrow("This library is linked to Acme as @reader")
            expect(c.device().connection).toBeUndefined()
        })
    })

    describe("with another device linking at the same time", () => {
        it("joins a link the cloud brings on signing in, instead of starting a second one", async () => {
            provider.books = { b1: remote("b1", "Emma", ["Jane Austen"]) }
            const a = await linked(device(provider))
            // b hasn't synced with the cloud yet: it does so on signing in.
            const b = device(provider, undefined, box => { box.state = a.box.state })
            await b.sync.finishConnect("?code=x")
            expect(b.device().pendingReview).toBeFalsy()
            expect(b.sync.isConnected()).toBe(true)
        })

        it("joins a link made while its review was open", async () => {
            provider.books = { b1: remote("b1", "Emma", ["Jane Austen"]) }
            let a: ReturnType<typeof device> | undefined
            // b's cloud sync brings whatever a has.
            const b = device(provider, undefined, box => { a && (box.state = a.box.state) })
            b.setWorks({ w1: { data: "Emma | Jane Austen" } })
            await b.sync.finishConnect("?code=x")
            expect(b.device().pendingReview).toBe(true)
            const plan = await b.sync.prepareReview()
            // Meanwhile, a links the library.
            a = await linked(device(provider, { state: b.box.state }))
            const linkedHere = await b.sync.completeReview(plan, plan.suggested, [])
            expect(linkedHere).toBe(false)
            // b joined a's link rather than starting a second one.
            expect(b.link()!.linked).toBe(a.link()!.linked)
            expect(b.device().pendingReview).toBe(false)
            expect(b.sync.isConnected()).toBe(true)
        })

        it("leaves alone items of a newer link than it knows of (their link record is on its way)", async () => {
            provider.books = { b1: remote("b1", "Emma", ["Jane Austen"]) }
            const a = await linked(device(provider))
            const newer = new Date(Date.parse(a.link()!.linked!) + 60_000).toISOString()
            a.edit("w9", { data: "Piranesi | Susanna Clarke", ext: { source: "acme", id: "b9", origin: "provider", link: newer } })
            await a.sync.sync()
            expect(a.works().w9.ext).toBeDefined()
            expect(a.works().w9.deleted).toBeUndefined()
        })
    })

    describe("syncing", () => {
        const setup = async (books: Record<string, RemoteBook>, works: Record<string, Work> = {}) => {
            provider.books = books
            const d = device(provider)
            d.setWorks(works)
            await linked(d)
            provider.calls = []
            return d
        }

        it("takes changes made with the provider", async () => {
            const d = await setup({ b1: remote("b1", "Emma", ["Jane Austen"]) })
            Object.assign(provider.books.b1, { title: "Emma (Penguin)", state: "finished", rating: 4 })
            await d.sync.sync()
            expect(d.works()["acme-b1"]).toMatchObject({ data: "Emma (Penguin) | Jane Austen", archive: true, rating: 4 })
            expect(extOf(d.works()["acme-b1"]).base).toMatchObject({ title: "Emma (Penguin)", state: "finished", rating: 4 })
            expect(provider.calls).toEqual(["list"])
            expect(d.notes).toEqual(["Synchronizing with Acme...", "Synced with Acme!"])
        })

        it("sends changes made in the library (on any device)", async () => {
            const d = await setup({ b1: remote("b1", "Emma", ["Jane Austen"]) })
            d.edit("acme-b1", { data: "Emma: A Novel | Jane Austen", rating: 5, notes: "Lovely", archive: true })
            await d.sync.sync()
            expect(provider.calls).toEqual(["list", "edit b1 notes,rating,title", "finished b1"])
            expect(provider.books.b1).toMatchObject({ title: "Emma: A Novel", rating: 5, notes: "Lovely", state: "finished" })
            expect(extOf(d.works()["acme-b1"]).base).toMatchObject({ title: "Emma: A Novel", state: "finished" })
            // Nothing more to do next time.
            provider.calls = []
            await d.sync.sync()
            expect(provider.calls).toEqual(["list"])
        })

        it("lets the library's change win when both sides changed", async () => {
            const d = await setup({ b1: remote("b1", "Emma", ["Jane Austen"]) })
            provider.books.b1.title = "Emma (provider)"
            provider.books.b1.rating = 2
            d.edit("acme-b1", { data: "Emma (dinky) | Jane Austen" })
            await d.sync.sync()
            expect(provider.books.b1.title).toBe("Emma (dinky)")
            // What changed on one side only is taken.
            expect(d.works()["acme-b1"]).toMatchObject({ data: "Emma (dinky) | Jane Austen", rating: 2 })
        })

        it("adds new items, keeping the title the provider found", async () => {
            const d = await setup({})
            const link = d.link()!.linked!
            d.edit("new1", { data: "Middlemarch (Penguin) | George Eliot", created: "2026-01-01T00:00:00Z", today: new Date().toISOString(), ext: { source: "acme", origin: "dinky", link } })
            await d.sync.sync()
            expect(provider.calls).toEqual(["list", "add Middlemarch (Penguin)", "active n1"])
            expect(d.works().new1).toMatchObject({ data: "Middlemarch | George Eliot", ext: { id: "n1", origin: "dinky" } })
            expect(provider.books.n1.state).toBe("active")
        })

        it("links rather than adds a book another device just added", async () => {
            const d = await setup({})
            const link = d.link()!.linked!
            provider.books.n9 = remote("n9", "Piranesi", ["Susanna Clarke"])
            d.edit("new1", { data: "Piranesi | Susanna Clarke", created: "2026-01-01T00:00:00Z", ext: { source: "acme", origin: "dinky", link } })
            await d.sync.sync()
            expect(provider.calls.filter(c => c.startsWith("add"))).toEqual([])
            expect(extOf(d.works().new1).id).toBe("n9")
            expect(d.works()["acme-n9"]).toBeUndefined()
        })

        it("deletes from the provider what was deleted in the library; restored, it is a native item", async () => {
            const d = await setup({ b1: remote("b1", "Emma", ["Jane Austen"]), b2: remote("b2", "Ulysses", ["James Joyce"]) })
            d.edit("acme-b1", { deleted: "2026-01-01T00:00:00Z" })
            await d.sync.sync()
            expect(provider.calls).toContain("remove b1")
            expect(provider.books.b1).toBeUndefined()
            expect(d.works()["acme-b1"]).toMatchObject({ data: "Emma | Jane Austen", deleted: "2026-01-01T00:00:00Z" })
            expect(d.works()["acme-b1"].ext).toBeUndefined()
        })

        it("puts books removed with the provider in the trash, as native items, unless the whole library looks gone", async () => {
            const d = await setup({ b1: remote("b1", "Emma", ["Jane Austen"]), b2: remote("b2", "Ulysses", ["James Joyce"]) })
            delete provider.books.b1
            await d.sync.sync()
            expect(d.works()["acme-b1"].deleted).toBeDefined()
            expect(d.works()["acme-b1"].ext).toBeUndefined()

            provider.books = {}
            await d.sync.sync()
            expect(d.works()["acme-b2"].deleted).toBeUndefined()
        })

        it("brings in the provider's new books, linking look-alike native items unless kept separate", async () => {
            const d = await setup({}, {
                w1: { data: "Persuasion | Jane Austen", created: "2020-01-01T00:00:00Z" },
                w2: { data: "Emma | Jane Austen", created: "2020-01-01T00:00:00Z" },
            })
            d.box.state.external!.links.acme.separate = ["w2"]
            provider.books.b5 = remote("b5", "Persuasion", ["Jane Austen"])
            provider.books.b6 = remote("b6", "Emma", ["Jane Austen"])
            await d.sync.sync()
            expect(extOf(d.works().w1)).toMatchObject({ id: "b5", origin: "native" })
            expect(d.works().w2.ext).toBeUndefined()
            expect(extOf(d.works()["acme-b6"])).toMatchObject({ id: "b6", origin: "provider" })
        })

        it("keeps one item when two stand for the same book", async () => {
            const d = await setup({ b1: remote("b1", "Emma", ["Jane Austen"]) })
            const link = d.link()!.linked!
            d.edit("w9", { data: "Emma | Jane Austen", created: "2019-01-01T00:00:00Z", ext: { source: "acme", id: "b1", origin: "native", link } })
            await d.sync.sync()
            expect(d.works().w9.ext).toBeDefined()
            expect(d.works()["acme-b1"].deleted).toBeDefined()
        })

        it("undoes changes the provider refuses, and says so", async () => {
            const d = await setup({ b1: remote("b1", "Emma", ["Jane Austen"]) })
            d.edit("acme-b1", { archive: true })
            provider.failures["finished b1"] = new ProviderError(409, "Not allowed.", "conflict")
            await d.sync.sync()
            expect(d.works()["acme-b1"].archive).toBeUndefined()
            expect(d.notes).toContain("Acme didn't take a change to \"Emma\": Not allowed.")
        })

        it("keeps changes for later when the provider can't be reached", async () => {
            const d = await setup({ b1: remote("b1", "Emma", ["Jane Austen"]) })
            d.edit("acme-b1", { archive: true })
            provider.failures["finished b1"] = new ProviderError(0, "offline")
            await d.sync.sync()
            expect(d.works()["acme-b1"].archive).toBe(true)
            expect(d.notes[d.notes.length - 1]).toBe("Acme sync failed: offline")
            await d.sync.sync()
            expect(provider.books.b1.state).toBe("finished")
        })

        it("pushes only what changed, one book at a time, after each change (auto push)", async () => {
            const d = await setup({ b1: remote("b1", "Emma", ["Jane Austen"]), b2: remote("b2", "Ulysses", ["James Joyce"]) })
            await d.sync.autoPush()
            expect(provider.calls).toEqual([])
            d.edit("acme-b2", { archive: true })
            await d.sync.autoPush()
            expect(provider.calls).toEqual(["get b2", "finished b2"])
        })

        it("refreshes an expired access token", async () => {
            const d = await setup({ b1: remote("b1", "Emma", ["Jane Austen"]) })
            d.device().connection!.expiresAt = Date.now() - 1000
            await d.sync.sync()
            expect(provider.calls).toEqual(["refresh", "list"])
            expect(stores.settings["provider.acme"].refreshToken).toBe("rt2")
        })

        it("asks to sign in again when access has ended", async () => {
            const d = await setup({ b1: remote("b1", "Emma", ["Jane Austen"]) })
            provider.validTokens.clear()
            provider.failures.refresh = new ProviderError(400, "Refresh token was used", "invalid_grant")
            await d.sync.sync()
            expect(d.device().needsReconnect).toBe(true)
            expect(d.sync.isConnected()).toBe(false)
            expect(d.notes[d.notes.length - 1]).toBe("Acme is disconnected: connect to Acme or re-sync from a connected device.")
        })
    })

    describe("devices that aren't signed in", () => {
        it("say so, and leave syncing to a device that is", async () => {
            provider.books = { b1: remote("b1", "Emma", ["Jane Austen"]) }
            const a = await linked(device(provider))
            const b = device(provider, a.box)
            expect(b.sync.notice()).toBe("Acme is disconnected: connect to Acme or re-sync from a connected device.")
            expect(a.sync.notice()).toBeUndefined()

            // A change made on b reaches the provider when a syncs.
            b.edit("acme-b1", { archive: true })
            provider.calls = []
            await b.sync.sync()
            expect(provider.calls).toEqual([])
            await a.sync.sync()
            expect(provider.books.b1.state).toBe("finished")
        })
    })

    describe("unlinking", () => {
        const setup = async () => {
            provider.books = {
                b1: remote("b1", "Middlemarch", ["George Eliot"], "finished"),
                b2: remote("b2", "Ulysses", ["James Joyce"]),
            }
            const d = device(provider)
            d.setWorks({ w1: { data: "Middlemarch (Penguin) | George Eliot", created: "2020-01-01T00:00:00Z" } })
            await linked(d)
            const link = d.link()!.linked!
            d.edit("new1", { data: "Piranesi | Susanna Clarke", created: "2026-01-01T00:00:00Z", ext: { source: "acme", origin: "dinky", link } })
            await d.sync.sync()
            return d
        }

        it("leaves a tombstone, keeps native and added items (with the provider's version), and removes the provider's", async () => {
            const d = await setup()
            await d.sync.disconnect()
            expect(d.link()!.unlinked! >= d.link()!.linked!).toBe(true)
            const works = d.works()
            expect(works.w1).toMatchObject({ data: "Middlemarch | George Eliot", archive: true })
            expect(works.w1.ext).toBeUndefined()
            expect(works.new1.ext).toBeUndefined()
            expect(works.new1.deleted).toBeUndefined()
            expect(works["acme-b2"].deleted).toBeDefined()
            expect(provider.calls).toContain("revoke")
            expect(d.device().connection).toBeUndefined()
        })

        it("is picked up by a device that was offline, which tidies up and drops its connection", async () => {
            const a = await setup()
            const b = device(provider, { state: a.box.state })
            await b.sync.finishConnect("?code=x")
            const stale = b.box.state
            await a.sync.disconnect()

            // b comes back: its cloud sync brings the link's tombstone (but
            // an item it changed meanwhile still has its link).
            b.box.state = { ...stale, external: { links: a.box.state.external!.links, items: {} } }
            b.edit("acme-b2", { rating: 3 })
            provider.calls = []
            await b.sync.sync()
            expect(b.works()["acme-b2"].ext).toBeUndefined()
            expect(b.works()["acme-b2"].deleted).toBeDefined()
            expect(b.device().connection).toBeUndefined()
            expect(provider.calls).toEqual(["revoke"])
        })

        it("works from a device that isn't signed in", async () => {
            const a = await setup()
            const b = device(provider, a.box)
            await b.sync.disconnect()
            expect(b.link()!.unlinked).toBeDefined()
            expect(Object.values(b.works()).some(w => !!w.ext)).toBe(false)
        })
    })
})
