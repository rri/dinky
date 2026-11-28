// mau (https://maubooks.org), a reading tracker: "Sign in with mau" and its
// public API (/api/v1), as a provider adapter. See mau's docs/API.md.

import { matchScore } from "../Match"
import { OAuthClient } from "../OAuth"
import { BookEdits, fetchJson, NewBook, ProviderAdapter, ProviderConnection, ProviderError, ReadingState, RemoteBook } from "../Provider"
import icon from "./mau.svg"

export const MAU_URL = (process.env.REACT_APP_MAU_URL || "https://maubooks.org").replace(/\/+$/, "")

// What dinky may do with a reader's mau library: everything it does with its
// own library (add, edit, remove, reading state), plus ratings and private
// notes, and searching the catalog (to add books from it). A :write scope
// includes its :read.
const SCOPES = "profile:read books:write books:delete reading:write ratings:write notes:write catalog:search"

// mau needs a title and at least one author: a book without either is
// recorded with this instead, which is never shown as such (see toMauTitle,
// fromMauTitle, toMauAuthors and fromMauAuthors).
export const NOT_AVAILABLE = "N/A"
export const NO_AUTHOR = NOT_AVAILABLE

const isNotAvailable = (val: unknown) =>
    typeof val === "string" && val.trim().toUpperCase() === NOT_AVAILABLE

const isNoAuthor = isNotAvailable

// dinky's title as mau's: none becomes "N/A".
export const toMauTitle = (title: string): string =>
    title.trim() && !isNotAvailable(title) ? title.trim() : NOT_AVAILABLE

// mau's title as dinky's: "N/A" (in any case or spacing) is no title.
export const fromMauTitle = (title: unknown): string =>
    typeof title === "string" && !isNotAvailable(title) ? title : ""

// dinky's authors as mau's: none becomes "N/A".
export const toMauAuthors = (authors: string[]): string[] => {
    const named = authors.map(a => a.trim()).filter(a => a && !isNoAuthor(a))
    return named.length ? named : [NO_AUTHOR]
}

// mau's authors as dinky's: "N/A" (in any case or spacing) is no author.
export const fromMauAuthors = (authors: unknown): string[] =>
    Array.isArray(authors) ? authors.filter(a => typeof a === "string" && a.trim() && !isNoAuthor(a)) : []

const PAGE_SIZE = 200

const ACTIONS: Record<ReadingState, string> = {
    active: "start",
    inactive: "pause",
    finished: "finish",
}

export const mauOAuth = new OAuthClient({
    issuer: MAU_URL,
    authorizeUrl: `${MAU_URL}/oauth/authorize`,
    tokenUrl: `${MAU_URL}/oauth/token`,
    revokeUrl: `${MAU_URL}/oauth/revoke`,
    scopes: SCOPES,
    key: "dinky.mau.oauth",
})

const api = (conn: ProviderConnection, method: string, path: string, body?: any): Promise<any> =>
    fetchJson(`${MAU_URL}/api/v1${path}`, {
        method,
        headers: {
            "Authorization": `Bearer ${conn.accessToken}`,
            ...(body !== undefined ? { "Content-Type": "application/json" } : {}),
        },
        body: body !== undefined ? JSON.stringify(body) : undefined,
    })

// A Book from mau's API (validated again by the caller).
const toRemote = (raw: any): RemoteBook => ({
    id: raw?.id,
    title: fromMauTitle(raw?.title),
    authors: fromMauAuthors(raw?.authors),
    state: raw?.state,
    addedAt: raw?.added_at,
    rating: raw?.rating ?? 0,
    notes: raw?.notes ?? "",
    reading: raw?.reading ? {
        startedOn: raw.reading.started_on ?? undefined,
        finishedOn: raw.reading.finished_on ?? undefined,
        position: raw.reading.position,
        total: raw.reading.total,
    } : undefined,
})

const book = (id: string) => `/books/${encodeURIComponent(id)}`

// The catalog's work for a book, if a search finds one that is clearly the
// same book (by title and an author's surname). Without authors, there is
// too little to go on: the book is entered by hand.
const findInCatalog = async (conn: ProviderConnection, b: NewBook): Promise<any | undefined> => {
    if (!b.authors.length || !b.title.trim()) {
        return undefined
    }
    const q = `${b.title} ${b.authors[0]}`.slice(0, 200)
    const res = await api(conn, "GET", `/catalog/search?${new URLSearchParams({ q })}`)
    const results: any[] = Array.isArray(res?.results) ? res.results : []
    if (!results.length && Array.isArray(res?.errors) && res.errors.length) {
        // The sources didn't answer: try again later, rather than enter the
        // book by hand when the catalog may well know it.
        throw new ProviderError(503, "mau's catalog sources didn't answer")
    }
    let best: { result: any, score: number } | undefined
    results.forEach(result => {
        if (typeof result?.title !== "string") return
        const score = matchScore(b, { title: result.title, authors: fromMauAuthors(result.authors) })
        if (score > 0 && (!best || score > best.score)) best = { result, score }
    })
    return best?.result
}

export const mau: ProviderAdapter = {
    id: "mau",
    name: "mau",
    icon,
    url: MAU_URL,

    beginConnect: () => mauOAuth.begin(),

    isConnectCallback: search => mauOAuth.isCallback(search),

    finishConnect: async search => {
        const conn: ProviderConnection = await mauOAuth.finish(search)
        try {
            const profile = await api(conn, "GET", "/profile")
            return {
                ...conn,
                username: typeof profile?.username === "string" ? profile.username : undefined,
                displayName: typeof profile?.display_name === "string" ? profile.display_name : undefined,
            }
        } catch (e) {
            return conn
        }
    },

    refreshConnection: async conn => ({ ...conn, ...(await mauOAuth.refresh(conn.refreshToken)) }),

    // A refresh token ends the connection (an access token only itself).
    revoke: conn => mauOAuth.revoke(conn.refreshToken),

    hasAllScopes: conn => mauOAuth.hasAllScopes(conn.scope),

    bookUrl: id => `${MAU_URL}/catalog/${encodeURIComponent(id)}`,

    // A title, or authors (or both).
    accepts: (b: NewBook) => (!!b.title.trim() || b.authors.length > 0) && b.title.length <= 300,

    listBooks: async conn => {
        const books: RemoteBook[] = []
        let after: string | null = null
        for (let page = 0; page < 1000; page++) {
            const query = new URLSearchParams({ limit: String(PAGE_SIZE) })
            after && query.set("after", after)
            const res = await api(conn, "GET", `/books?${query}`)
            if (!Array.isArray(res?.books)) {
                throw new ProviderError(200, "mau's list of books could not be read")
            }
            books.push(...res.books.map(toRemote))
            after = typeof res.next === "string" && res.next ? res.next : null
            if (!after) {
                return books
            }
        }
        throw new ProviderError(200, "mau's list of books is too long")
    },

    getBook: async (conn, id) => {
        try {
            return toRemote(await api(conn, "GET", book(id)))
        } catch (e: any) {
            if (e instanceof ProviderError && e.status === 404) return undefined
            throw e
        }
    },

    // From the catalog when it has the book (the reader's own book, if they
    // have it already), otherwise entered by hand (private to the reader).
    addBook: async (conn, b) => {
        const found = await findInCatalog(conn, b)
        if (found && typeof found.book_id === "string" && found.book_id) {
            return toRemote(await api(conn, "GET", book(found.book_id)))
        }
        if (found && typeof found.provider === "string" && typeof found.source_id === "string") {
            try {
                return toRemote(await api(conn, "POST", "/books", { catalog: { provider: found.provider, source_id: found.source_id } }))
            } catch (e: any) {
                // An expired search result: enter it by hand instead.
                if (!(e instanceof ProviderError) || e.status !== 404) throw e
            }
        }
        return toRemote(await api(conn, "POST", "/books", { manual: { title: toMauTitle(b.title), authors: toMauAuthors(b.authors) } }))
    },

    // A blank title or no authors are sent as "N/A" (an empty one would mean
    // "go back to the catalog's" to mau).
    editBook: async (conn, id, edits: BookEdits) => toRemote(await api(conn, "PATCH", book(id), {
        ...edits,
        ...(edits.title !== undefined ? { title: toMauTitle(edits.title) } : {}),
        ...(edits.authors !== undefined ? { authors: toMauAuthors(edits.authors) } : {}),
    })),

    setState: async (conn, id, state) => {
        const action = ACTIONS[state]
        return toRemote(await api(conn, "POST", `${book(id)}/${action}`, action === "pause" ? undefined : {}))
    },

    removeBook: async (conn, id) => {
        await api(conn, "DELETE", book(id))
    },
}
