// External providers: services that keep a reader's library elsewhere, which
// dinky can connect to and sync with (see ProviderSync). Each provider is an
// adapter (src/models/providers/) that implements ProviderAdapter; nothing
// outside the adapters knows about any particular provider.

// Where a book is in its reading.
export type ReadingState = "active" | "inactive" | "finished"

export const READING_STATES: readonly ReadingState[] = ["active", "inactive", "finished"]

// A connection to a reader's account with a provider, kept (like the AWS
// keys) only in this browser's IndexedDB.
export interface ProviderConnection {
    accessToken: string,
    refreshToken: string,
    // When the access token expires (ms since the epoch).
    expiresAt: number,
    scope: string,
    username?: string,
    displayName?: string,
    lastSynced?: string,
}

export interface RemoteReading {
    startedOn?: string,
    finishedOn?: string,
    position?: number,
    total?: number,
}

// A book as a provider has it.
export interface RemoteBook {
    id: string,
    title: string,
    authors: string[],
    state: ReadingState,
    // When it was added (ms since the epoch).
    addedAt: number,
    // 0 (none) to 5.
    rating: number,
    notes: string,
    reading?: RemoteReading,
}

export interface NewBook {
    title: string,
    authors: string[],
}

export interface BookEdits {
    title?: string,
    authors?: string[],
    rating?: number,
    notes?: string,
}

export interface ProviderAdapter {
    // A short, lowercase name ([a-z][a-z0-9]*), used in IDs and storage keys.
    id: string,
    // The provider's name, as people know it.
    name: string,
    // The provider's icon (a URL).
    icon: string,
    // The provider's site.
    url: string,

    // Signing in: sends the browser to the provider...
    beginConnect(): Promise<void>,
    // ...which sends it back with an answer (in the query string)...
    isConnectCallback(search: string): boolean,
    // ...that is turned into a connection.
    finishConnect(search: string): Promise<ProviderConnection>,
    // A fresh access token (the connection's refresh token may only work once).
    refreshConnection(conn: ProviderConnection): Promise<ProviderConnection>,
    // Ends dinky's access (best effort).
    revoke(conn: ProviderConnection): Promise<void>,
    // Whether the connection allows everything dinky does with it.
    hasAllScopes(conn: ProviderConnection): boolean,

    // The book's page with the provider.
    bookUrl(id: string): string,
    // Whether the provider can take this book (e.g. it may need an author).
    accepts(book: NewBook): boolean,
    // Every book in the library.
    listBooks(conn: ProviderConnection): Promise<RemoteBook[]>,
    // One book (undefined if the library doesn't have it).
    getBook(conn: ProviderConnection, id: string): Promise<RemoteBook | undefined>,
    addBook(conn: ProviderConnection, book: NewBook): Promise<RemoteBook>,
    editBook(conn: ProviderConnection, id: string, edits: BookEdits): Promise<RemoteBook>,
    setState(conn: ProviderConnection, id: string, state: ReadingState): Promise<RemoteBook>,
    removeBook(conn: ProviderConnection, id: string): Promise<void>,
}

// A failed call to a provider.
export class ProviderError extends Error {
    // HTTP status, or 0 for network errors.
    status: number
    code?: string

    constructor(status: number, message: string, code?: string) {
        super(message)
        this.status = status
        this.code = code
    }

    // Worth retrying later (as opposed to a request the provider refuses).
    get transient(): boolean {
        return this.status === 0 || this.status === 429 || this.status >= 500
    }

    // dinky wasn't allowed to do this: connecting again asks for it.
    get insufficientScope(): boolean {
        return this.status === 403 && this.code === "insufficient_scope"
    }

    // The connection no longer works and has to be made again.
    get unauthorized(): boolean {
        return this.status === 401 || this.code === "invalid_grant"
    }
}

const readError = async (res: Response): Promise<ProviderError> => {
    let code: string | undefined
    let message = `the server answered ${res.status}`
    try {
        const body = await res.json()
        code = typeof body?.error === "string" ? body.error : undefined
        const desc = body?.message ?? body?.error_description
        if (typeof desc === "string" && desc) {
            message = desc.slice(0, 300)
        }
    } catch (e) {
        // not JSON: keep the generic message
    }
    return new ProviderError(res.status, message, code)
}

// Fetches JSON (without cookies or caching). Throws a ProviderError if the
// request fails.
export const fetchJson = async (url: string, init: RequestInit = {}): Promise<any> => {
    let res: Response
    try {
        res = await fetch(url, { ...init, credentials: "omit", cache: "no-store" })
    } catch (e) {
        throw new ProviderError(0, `${new URL(url).host} could not be reached`)
    }
    if (!res.ok) {
        throw await readError(res)
    }
    if (res.status === 204) {
        return undefined
    }
    try {
        return await res.json()
    } catch (e) {
        throw new ProviderError(res.status, "the answer could not be read")
    }
}
