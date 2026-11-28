// Library items linked to books in an external provider's library (see
// Provider.tsx and ProviderSync.tsx).
//
// Such items are ordinary library items (works), synced through the cloud
// (S3) like any other, so every device has the same library. What links one
// to its book is `ext`: the provider, the book's ID there (none yet for an
// item added in dinky that the provider doesn't have yet), where the item
// came from, the link it belongs to (see ProviderLink), and `base`, the
// version both sides last agreed on. A device that syncs with the provider
// compares the item, the provider's book and `base` to tell which side
// changed (see ProviderSync).
//
// `ext`, the rating and the notes are kept apart from the items themselves,
// as entries of the external state (by item ID; see ExternalState), which
// is stored and synced on its own: older versions of dinky, which don't
// know these fields, drop them from the items they read and write back,
// but never touch the external state. Items are joined with their entries
// to be shown and synced with providers (see joinExternal), and split again
// to be stored (see splitExternal).

import { Check, isDateString } from "./Schema"
import { READING_STATES, ReadingState, RemoteBook } from "./Provider"
import type { Work } from "./Work"

// Where a linked item came from, which decides what becomes of it when the
// library is unlinked: native and dinky items stay (as native items), items
// that came from the provider go.
export type ExtOrigin = "native" | "dinky" | "provider"

// What a book is, as dinky and a provider agree on it.
export interface BookFields {
    title: string,
    authors: string[],
    state: ReadingState,
    rating: number,
    notes: string,
}

export interface Ext {
    source: string,
    // The book's ID with the provider (none until it has been added there).
    id?: string,
    origin: ExtOrigin,
    // The link (see ProviderLink) the item belongs to.
    link: string,
    // The version both sides last agreed on.
    base?: BookFields,
}

// A library item linked to a provider's book.
export type ExternalWork = Work & { ext: Ext }

export const isExternal = (work?: Work): work is ExternalWork => !!work && !!work.ext

// ---------------------------------------------------------------------------
// Validation (of what comes from outside: S3, imports, providers).

const isObj = (val: any): val is Record<string, any> =>
    typeof val === "object" && val !== null && !Array.isArray(val)

const MAX_TEXT = 100_000
const MAX_ID = 128
const DATE = /^\d{4}-\d{2}-\d{2}$/

const str = (val: any, max = 1000): string | undefined =>
    typeof val === "string" && val.length <= max ? val : undefined

const num = (val: any): number | undefined =>
    typeof val === "number" && Number.isFinite(val) ? val : undefined

const date = (val: any): string | undefined =>
    typeof val === "string" && DATE.test(val) && !Number.isNaN(Date.parse(val)) ? val : undefined

const isNames = (val: any): val is string[] =>
    Array.isArray(val) && val.length <= 50 && val.every(a => typeof a === "string" && a.length <= 1000)

export const isRating: Check<number> = (val): val is number =>
    typeof val === "number" && Number.isInteger(val) && val >= 0 && val <= 5

export const isNotes: Check<string> = (val): val is string =>
    typeof val === "string" && val.length <= MAX_TEXT

export const isSafeBookId = (id: any): id is string =>
    typeof id === "string" && id.length > 0 && id.length <= MAX_ID && /^[A-Za-z0-9_-]+$/.test(id)

export const isProviderId = (id: any): id is string =>
    typeof id === "string" && /^[a-z][a-z0-9]{0,31}$/.test(id)

const ORIGINS: readonly ExtOrigin[] = ["native", "dinky", "provider"]

const only = (val: Record<string, any>, keys: string[]) => Object.keys(val).every(k => keys.includes(k))

const isBookFields = (val: any): val is BookFields =>
    isObj(val) && only(val, ["title", "authors", "state", "rating", "notes"])
    && typeof val.title === "string" && val.title.length <= 1000
    && isNames(val.authors)
    && READING_STATES.includes(val.state)
    && isRating(val.rating)
    && isNotes(val.notes)

// Exactly the fields of Ext, with the expected types.
export const isExt: Check<Ext> = (val): val is Ext =>
    isObj(val) && only(val, ["source", "id", "origin", "link", "base"])
    && isProviderId(val.source)
    && (val.id === undefined || isSafeBookId(val.id))
    && ORIGINS.includes(val.origin)
    && isDateString(val.link)
    && (val.base === undefined || isBookFields(val.base))

// Validates a book from a provider. Returns undefined if it is malformed.
// The title may be blank (when the authors are known).
export const sanitizeRemoteBook = (raw: unknown): RemoteBook | undefined => {
    if (!isObj(raw) || !isSafeBookId(raw.id)) {
        return undefined
    }
    const title = str(raw.title)
    const state = READING_STATES.find(s => s === raw.state)
    if (title === undefined || !state) {
        return undefined
    }
    const book: RemoteBook = {
        id: raw.id,
        title,
        authors: Array.isArray(raw.authors) ? raw.authors.map(a => str(a)).filter((a): a is string => !!a).slice(0, 50) : [],
        state,
        addedAt: num(raw.addedAt) ?? 0,
        rating: isRating(raw.rating) ? raw.rating : 0,
        notes: str(raw.notes, MAX_TEXT) ?? "",
    }
    if (isObj(raw.reading)) {
        book.reading = {
            startedOn: date(raw.reading.startedOn),
            finishedOn: date(raw.reading.finishedOn),
            position: num(raw.reading.position),
            total: num(raw.reading.total),
        }
    }
    return book
}

// ---------------------------------------------------------------------------
// Library items and books.

// A book as a library item's text: "Title | Author; Author" ("| Author"
// without a title).
export const bookData = (title: string, authors: string[]) =>
    authors.length ? `${title ? title + " " : ""}| ${authors.join("; ")}` : title

const stripLinks = (s: string) => s.replace(/\[([^\]]*)\]\([^)]*\)/g, "$1")

// A library item's title and authors (Markdown links keep their text).
export const parseWorkData = (data: string): { title: string, authors: string[] } => {
    const line = stripLinks(data || "")
    const bar = line.indexOf("|")
    const title = (bar >= 0 ? line.slice(0, bar) : line).trim()
    const authors = bar >= 0
        ? line.slice(bar + 1).split(";").map(a => a.trim()).filter(a => !!a)
        : []
    return { title, authors }
}

// A library item's reading state: done is finished; on today's reading is
// being read.
export const stateOfWork = (work: Work): ReadingState =>
    work.archive ? "finished" : (work.today && new Date(work.today).getTime() <= Date.now() ? "active" : "inactive")

export const fieldsOfWork = (work: Work): BookFields => {
    const { title, authors } = parseWorkData(work.data)
    return { title, authors, state: stateOfWork(work), rating: work.rating ?? 0, notes: work.notes ?? "" }
}

export const fieldsOfRemote = (book: RemoteBook): BookFields =>
    ({ title: book.title, authors: book.authors, state: book.state, rating: book.rating, notes: book.notes })

// Deep equality, whatever the order of object keys (undefined values are
// the same as missing ones).
const stable = (val: unknown): unknown => {
    if (Array.isArray(val)) return val.map(stable)
    if (isObj(val)) {
        const res: Record<string, unknown> = {}
        Object.keys(val).sort().forEach(k => val[k] !== undefined && (res[k] = stable(val[k])))
        return res
    }
    return val
}

export const sameValue = (a: unknown, b: unknown) => JSON.stringify(stable(a)) === JSON.stringify(stable(b))

export const sameFields = (a: BookFields, b: BookFields) => sameValue(a, b)

// A library item with the given fields. Its text is only rewritten when the
// title or authors differ (so Markdown and tags in it are kept otherwise).
export const applyFields = (work: Work, fields: BookFields): Work => {
    const current = parseWorkData(work.data)
    const res: Work = { ...work }
    if (current.title !== fields.title || !sameValue(current.authors, fields.authors)) {
        res.data = bookData(fields.title, fields.authors)
    }
    if (fields.state === "finished") {
        res.archive = true
        res.today = undefined
    } else if (fields.state === "active") {
        res.archive = undefined
        res.today = stateOfWork(work) === "active" ? work.today : new Date().toISOString()
    } else {
        res.archive = undefined
        res.today = undefined
    }
    res.rating = fields.rating || undefined
    res.notes = fields.notes || undefined
    return res
}

// A library item no longer linked: a native item (ratings and private notes
// stay with the provider).
export const unlinked = (work: Work): Work => {
    const { ext, rating, notes, ...rest } = work
    return rest
}

// Whether two items are the same as stored (ignoring bookkeeping fields).
export const sameWork = (a: Work, b: Work) => {
    const strip = ({ unsynced, updated, ...rest }: Work) => rest
    return sameValue(strip(a), strip(b))
}

// ---------------------------------------------------------------------------
// The external state: kept and synced apart from the items (see above).

// What an item has beyond a plain library item. An entry without `ext` is no
// longer linked (kept, with its time, so that it wins over older ones).
export interface ExternalEntry {
    ext?: Ext,
    rating?: number,
    notes?: string,
    updated: string,
}

export const EXTERNAL_KEYS = ["ext", "rating", "notes"] as const

export const isExternalEntry = (val: any): val is ExternalEntry =>
    isObj(val) && only(val, ["ext", "rating", "notes", "updated"])
    && (val.ext === undefined || isExt(val.ext))
    && (val.rating === undefined || isRating(val.rating))
    && (val.notes === undefined || isNotes(val.notes))
    && isDateString(val.updated)

// Items with their entries (as shown, and synced with providers).
export const joinExternal = (works: Record<string, Work>, entries?: Record<string, ExternalEntry>): Record<string, Work> => {
    if (!entries || !Object.keys(entries).length) {
        return works
    }
    const res: Record<string, Work> = {}
    Object.entries(works).forEach(([id, work]) => {
        const entry = entries[id]
        if (entry && (entry.ext || entry.rating || entry.notes)) {
            const joined: Work = { ...work }
            entry.ext && (joined.ext = entry.ext)
            entry.rating && (joined.rating = entry.rating)
            entry.notes && (joined.notes = entry.notes)
            res[id] = joined
        } else {
            res[id] = work
        }
    })
    return res
}

// An item as stored (without what its entry holds).
export const storedWork = (work: Work): Work => {
    const { ext, rating, notes, ...rest } = work
    return rest
}

// An item's entry (what it has beyond a plain item), at time `updated`.
export const entryOf = (work: Work, updated: string): ExternalEntry => {
    const entry: ExternalEntry = { updated }
    work.ext && (entry.ext = work.ext)
    work.rating && (entry.rating = work.rating)
    work.notes && (entry.notes = work.notes)
    return entry
}

// Whether two entries say the same (whenever they were made).
export const sameEntry = (a?: ExternalEntry, b?: ExternalEntry) =>
    sameValue({ ...a, updated: undefined }, { ...b, updated: undefined })
