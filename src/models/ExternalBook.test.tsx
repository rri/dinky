import { findDuplicates, matchScore, normalizeTitle, parseWorkData, surname, withoutNotes } from "./Match"
import { applyFields, bookData, entryOf, Ext, fieldsOfWork, isExt, joinExternal, sameWork, sanitizeRemoteBook, stateOfWork, storedWork, unlinked } from "./ExternalBook"
import { sanitizeContentItem, sanitizeImport } from "./Sanitize"
import { isLinked, isStaleLink, mergeExternal, sanitizeExternal } from "./ProviderLink"
import { empty } from "./AppState"
import { Work } from "./Work"

const book = (title: string, authors: string[], more: { native?: { id: string } } = {}) => ({ title, authors, ...more })

const ext: Ext = { source: "acme", id: "b1", origin: "native", link: "2026-01-01T00:00:00.000Z" }

describe("parsing library items", () => {
    it("splits title and authors", () => {
        expect(parseWorkData("Middlemarch | George Eliot")).toEqual({ title: "Middlemarch", authors: ["George Eliot"] })
        expect(parseWorkData("Good Omens | Terry Pratchett; Neil Gaiman ")).toEqual({ title: "Good Omens", authors: ["Terry Pratchett", "Neil Gaiman"] })
        expect(parseWorkData("Untitled")).toEqual({ title: "Untitled", authors: [] })
    })

    it("keeps the text of Markdown links", () => {
        expect(parseWorkData("[Dune](https://example.com/dune) | Frank Herbert").title).toBe("Dune")
    })

    it("ignores trailing notes, case, accents, punctuation and articles", () => {
        expect(withoutNotes("Dune Messiah (Dune Series, #2)")).toBe("Dune Messiah")
        expect(withoutNotes("(Untitled)")).toBe("(Untitled)")
        expect(normalizeTitle("The Brothers Karamázov!")).toBe("brothers karamazov")
        expect(normalizeTitle("Pride & Prejudice")).toBe("pride and prejudice")
    })

    it("finds surnames", () => {
        expect(surname("George Eliot")).toBe("eliot")
        expect(surname("Eliot, George")).toBe("eliot")
        expect(surname("Martin Luther King Jr.")).toBe("king")
        expect(surname("Gabriel García Márquez")).toBe("marquez")
    })
})

describe("matching duplicates", () => {
    it("matches the same book written differently", () => {
        expect(matchScore(parseWorkData("Dune Messiah (Dune #2) | Frank Herbert"), { title: "Dune Messiah", authors: ["Frank Herbert"] })).toBeGreaterThan(0)
        expect(matchScore(parseWorkData("the brothers karamazov | dostoevsky"), { title: "The Brothers Karamazov", authors: ["Fyodor Dostoevsky"] })).toBeGreaterThan(0)
        expect(matchScore(parseWorkData("Sapiens | Yuval Noah Harari"), { title: "Sapiens: A Brief History of Humankind", authors: ["Yuval Noah Harari"] })).toBeGreaterThan(0)
        expect(matchScore(parseWorkData("Harry Potter and the Philosophers Stone | J.K. Rowling"), { title: "Harry Potter and the Philosopher's Stone", authors: ["J. K. Rowling"] })).toBeGreaterThan(0)
    })

    it("doesn't match sequels or numbered volumes", () => {
        expect(matchScore(parseWorkData("Family Recipes 2 | Grandma"), { title: "Family Recipes", authors: ["Grandma"] })).toBe(0)
        expect(matchScore(parseWorkData("The Art of Computer Programming, Volume 1 | Donald Knuth"), { title: "The Art of Computer Programming, Volume 2", authors: ["Donald Knuth"] })).toBe(0)
        expect(matchScore(parseWorkData("Catch-22 | Joseph Heller"), { title: "Catch 22", authors: ["Joseph Heller"] })).toBeGreaterThan(0)
        expect(matchScore(parseWorkData("Dune Messiah (Dune #2) | Frank Herbert"), { title: "Dune Messiah", authors: ["Frank Herbert"] })).toBeGreaterThan(0)
    })

    it("doesn't match different books or authors", () => {
        expect(matchScore(parseWorkData("Dune | Frank Herbert"), { title: "Dune Messiah", authors: ["Frank Herbert"] })).toBe(0)
        expect(matchScore(parseWorkData("Emma | Jane Austen"), { title: "Emma", authors: ["Someone Else"] })).toBe(0)
    })

    it("needs the same title when authors are missing", () => {
        expect(matchScore(parseWorkData("Beowulf"), { title: "Beowulf", authors: ["Unknown"] })).toBeGreaterThan(0)
        expect(matchScore(parseWorkData("Beowulf 2"), { title: "Beowulf", authors: [] })).toBe(0)
    })

    it("links each book and each work at most once, skipping deleted and linked works", () => {
        const works: Record<string, Work> = {
            w1: { data: "Middlemarch | George Eliot", created: "2020-01-01T00:00:00Z" },
            w2: { data: "Middlemarch | George Eliot", created: "2021-01-01T00:00:00Z" },
            w3: { data: "Emma | Jane Austen", deleted: "2022-01-01T00:00:00Z" },
            w4: { data: "Persuasion | Jane Austen" },
            w5: { data: "Ulysses | James Joyce" },
        }
        const books = {
            b1: book("Middlemarch", ["George Eliot"]),
            b2: book("Emma", ["Jane Austen"]),
            b3: book("Persuasion", ["Jane Austen"], { native: { id: "w4" } }),
            b4: book("Ulysses", ["James Joyce"]),
        }
        // The oldest of two equal works is linked; the deleted one never is.
        expect(findDuplicates(books, works)).toEqual({ b1: "w1", b4: "w5" })
        // Nor are works linked to another provider's books.
        expect(findDuplicates(books, works, new Set(["w1", "w2"]))).toEqual({ b4: "w5" })
    })
})

describe("linked library items", () => {
    it("validates books from providers, refusing malformed ones", () => {
        const raw = {
            id: "bk1", title: "Middlemarch", authors: ["George Eliot", 3], state: "active",
            addedAt: 1763500000000, rating: 9, notes: "good", extra: true,
            reading: { startedOn: "2025-02-01", finishedOn: null, position: 140, total: 300 },
        }
        expect(sanitizeRemoteBook(raw)).toEqual({
            id: "bk1", title: "Middlemarch", authors: ["George Eliot"], state: "active", addedAt: 1763500000000, rating: 0, notes: "good",
            reading: { startedOn: "2025-02-01", finishedOn: undefined, position: 140, total: 300 },
        })
        expect(sanitizeRemoteBook({ ...raw, id: "../x" })).toBeUndefined()
        expect(sanitizeRemoteBook({ ...raw, state: "lost" })).toBeUndefined()
        expect(sanitizeRemoteBook({ ...raw, title: 5 })).toBeUndefined()
        expect(sanitizeRemoteBook({ ...raw, title: "" })).toMatchObject({ title: "" })
    })

    it("accept only a well-formed link (from S3 or an import)", () => {
        expect(isExt(ext)).toBe(true)
        expect(isExt({ ...ext, id: undefined })).toBe(true)
        expect(isExt({ ...ext, base: { title: "Emma", authors: ["Jane Austen"], state: "active", rating: 3, notes: "" } })).toBe(true)
        expect(isExt({ ...ext, source: "Not One" })).toBe(false)
        expect(isExt({ ...ext, origin: "elsewhere" })).toBe(false)
        expect(isExt({ ...ext, link: "soon" })).toBe(false)
        expect(isExt({ ...ext, extra: 1 })).toBe(false)
        expect(isExt({ ...ext, base: { title: "Emma" } })).toBe(false)
        const state = sanitizeExternal({
            links: { acme: { linked: "2026-01-01T00:00:00Z", updated: "2026-01-01T00:00:00Z" }, "Bad Id": {} },
            items: {
                w1: { ext, rating: 4, notes: "Lovely", updated: "2026-01-01T00:00:00Z" },
                w2: { ext: { ...ext, link: 5 }, updated: "2026-01-01T00:00:00Z" },
                __proto__: { updated: "2026-01-01T00:00:00Z" },
                w3: { rating: 9, updated: "2026-01-01T00:00:00Z" },
            },
        })
        expect(Object.keys(state.links)).toEqual(["acme"])
        expect(state.items).toEqual({ w1: { ext, rating: 4, notes: "Lovely", updated: "2026-01-01T00:00:00Z" } })
    })

    it("are stored as plain items, with what links them kept apart", () => {
        // What every version of dinky stores and syncs for an item.
        expect(sanitizeContentItem("works", { data: "Emma", ext, rating: 4, notes: "x" })).toEqual({ data: "Emma" })
        const work: Work = { data: "Emma", created: "2020-01-01T00:00:00Z", ext, rating: 4, notes: "x" }
        expect(storedWork(work)).toEqual({ data: "Emma", created: "2020-01-01T00:00:00Z" })
        const entry = entryOf(work, "2026-01-01T00:00:00Z")
        expect(entry).toEqual({ ext, rating: 4, notes: "x", updated: "2026-01-01T00:00:00Z" })
        // Joined again, as shown.
        expect(joinExternal({ w1: storedWork(work), w2: { data: "Ulysses" } }, { w1: entry })).toEqual({ w1: work, w2: { data: "Ulysses" } })
        // An entry without a link (unlinked) adds nothing.
        expect(joinExternal({ w1: { data: "Emma" } }, { w1: { updated: "2026-01-02T00:00:00Z" } })).toEqual({ w1: { data: "Emma" } })
    })

    it("merge with the newer of each entry and link", () => {
        const older = { links: {}, items: { w1: { ext, rating: 1, updated: "2026-01-01T00:00:00Z" } } }
        const newer = { links: {}, items: { w1: { ext, rating: 5, updated: "2026-01-02T00:00:00Z" }, w2: { updated: "2026-01-01T00:00:00Z" } } }
        expect(mergeExternal(older, newer).items.w1.rating).toBe(5)
        expect(mergeExternal(newer, older).items.w1.rating).toBe(5)
        expect(Object.keys(mergeExternal(older, newer).items)).toEqual(["w1", "w2"])
    })

    it("have a reading state: done is finished, on today's reading is being read", () => {
        expect(stateOfWork({ data: "x" })).toBe("inactive")
        expect(stateOfWork({ data: "x", archive: true })).toBe("finished")
        expect(stateOfWork({ data: "x", today: new Date(Date.now() - 1000).toISOString() })).toBe("active")
        expect(stateOfWork({ data: "x", today: new Date(Date.now() + 864e5).toISOString() })).toBe("inactive")
        expect(fieldsOfWork({ data: "| Grandma", rating: 2 })).toEqual({ title: "", authors: ["Grandma"], state: "inactive", rating: 2, notes: "" })
    })

    it("take a book's version, keeping their text when the title and authors are the same", () => {
        const work: Work = { data: "[Emma](https://example.com) #classics | Jane Austen", created: "2020-01-01T00:00:00Z" }
        const fields = { title: "Emma #classics", authors: ["Jane Austen"], state: "finished" as const, rating: 4, notes: "Lovely" }
        expect(applyFields(work, fields)).toEqual({ ...work, archive: true, today: undefined, rating: 4, notes: "Lovely" })
        expect(applyFields(work, { ...fields, title: "Emma: A Novel" }).data).toBe("Emma: A Novel | Jane Austen")
        const active = applyFields(work, { ...fields, state: "active" })
        expect(active.archive).toBeUndefined()
        expect(stateOfWork(active)).toBe("active")
        expect(bookData("", ["Grandma"])).toBe("| Grandma")
    })

    it("become native items when unlinked (ratings and notes stay with the provider)", () => {
        expect(unlinked({ data: "Emma", ext, rating: 4, notes: "x", archive: true })).toEqual({ data: "Emma", archive: true })
    })

    it("compare the same whatever the order of their fields", () => {
        expect(sameWork({ data: "a", ext, rating: 1 }, { rating: 1, ext: { ...ext }, data: "a", updated: "later" })).toBe(true)
        expect(sameWork({ data: "a" }, { data: "a", rating: undefined })).toBe(true)
        expect(sameWork({ data: "a" }, { data: "b" })).toBe(false)
    })
})

describe("links", () => {
    it("compare their times as times, whatever the date format", () => {
        expect(isLinked({ linked: "2026-01-02T00:00:00.000Z", unlinked: "2026-01-01T00:00:00Z" })).toBe(true)
        // As text, "Thu, 01 Jan" < "2026-..." would say otherwise.
        expect(isLinked({ linked: "2026-01-02T00:00:00.000Z", unlinked: "Thu, 01 Jan 2027 00:00:00 GMT" })).toBe(false)
    })

    it("tell items of a link that is over from those of a newer one", () => {
        const link = { linked: "2026-02-01T00:00:00.000Z" }
        expect(isStaleLink("2026-01-01T00:00:00.000Z", link)).toBe(true)
        expect(isStaleLink("2026-02-01T00:00:00.000Z", link)).toBe(false)
        expect(isStaleLink("2026-03-01T00:00:00.000Z", link)).toBe(false)
        const unlinkedLib = { linked: "2026-02-01T00:00:00.000Z", unlinked: "2026-02-10T00:00:00.000Z" }
        expect(isStaleLink("2026-02-01T00:00:00.000Z", unlinkedLib)).toBe(true)
        expect(isStaleLink("2026-03-01T00:00:00.000Z", unlinkedLib)).toBe(false)
        expect(isStaleLink("2026-02-01T00:00:00.000Z", undefined)).toBe(false)
    })
})

describe("imports", () => {
    const current = empty()
    current.external = { links: { acme: { linked: "2026-02-01T00:00:00.000Z", updated: "2026-02-01T00:00:00.000Z" } }, items: {} }

    it("never bring in links to providers, and keep only entries of this library's current link", () => {
        const file = {
            contents: { works: { mine: { data: "Emma" }, crafted: { data: "Ulysses", deleted: "2026-01-01T00:00:00Z" } } },
            external: {
                links: { acme: { linked: "2099-01-01T00:00:00.000Z", updated: "2099-01-01T00:00:00.000Z" } },
                items: {
                    mine: { ext: { source: "acme", id: "b1", origin: "native", link: "2026-02-01T00:00:00.000Z" }, rating: 4, updated: "2026-02-02T00:00:00.000Z" },
                    crafted: { ext: { source: "acme", id: "b2", origin: "provider", link: "2099-01-01T00:00:00.000Z" }, updated: "2099-01-01T00:00:00.000Z" },
                },
            },
        }
        const res = sanitizeImport(file, current)
        expect(res.external!.links).toEqual({})
        // Restoring this library's own backup keeps its links.
        expect(Object.keys(res.external!.items)).toEqual(["mine"])
        expect(res.contents.works!.crafted).toEqual({ data: "Ulysses", deleted: "2026-01-01T00:00:00Z" })
    })
})
