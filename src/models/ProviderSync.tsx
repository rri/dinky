// Syncs the library with an external provider's (through its adapter, see
// Provider.tsx).
//
// The library holds the provider's books as ordinary items (see
// ExternalBook.tsx), synced through the cloud (S3) like everything else, so
// changes made on any device reach the others the usual way, and conflicts
// between devices are resolved the usual way. Syncing with the provider
// (after the cloud sync, from what it settled) reconciles each linked item
// with the provider's book: comparing both with the version they last
// agreed on (`base`) tells which side changed; when both did, dinky's change
// wins. Any device signed in to the provider can do this, and pick up where
// another left off.
//
// Whether the library is linked is synced too (see ProviderLink); signing in
// is per device. A device that isn't signed in still works with the linked
// items, and its changes reach the provider when a signed-in device syncs.
//
// Linking starts with a review (see prepareReview): nothing is merged until
// the reader has seen which books are the same in both libraries.

import { AppState } from "./AppState"
import { applyFields, BookFields, Ext, ExternalWork, fieldsOfRemote, fieldsOfWork, isExternal, parseWorkData, sameFields, sameValue, sameWork, sanitizeRemoteBook, unlinked } from "./ExternalBook"
import { findDuplicates, normalizeTitle, surname } from "./Match"
import { BookEdits, ProviderAdapter, ProviderConnection, ProviderError, ReadingState, RemoteBook } from "./Provider"
import { isLinked, isStaleLink, linkId, ProviderLink } from "./ProviderLink"
import { storage, STORE_BOOKS, STORE_SETTINGS } from "./Storage"
import { SyncPartner } from "./Store"
import { Work } from "./Work"

// Refresh access tokens a little before they expire.
const EXPIRY_MARGIN_MS = 60 * 1000
// Above this many changed items, the cloud gets them as one upload.
const BULK = 25

// This device's connection (signing in is per device).
export interface ProviderDevice {
    connection?: ProviderConnection,
    // The connection stopped working (expired or revoked): sign in again.
    needsReconnect?: boolean,
    // Signed in to link the library, but the reader hasn't reviewed what is
    // to be merged yet.
    pendingReview?: boolean,
}

// What linking would merge, for the reader to review.
export interface ReviewPlan {
    // The provider's books.
    books: RemoteBook[],
    // Suggested links, as book ID → native item ID.
    suggested: Record<string, string>,
}

export interface SyncHooks {
    // Shows this device's connection (a new object on every change).
    setDevice: (device: ProviderDevice) => void,
    notify: (note?: string) => void,
    // The latest app state.
    latest: () => Promise<AppState>,
    // This provider's link, as the app has it now.
    link: () => ProviderLink | undefined,
    // Settles once the app's own data has been loaded (from disk).
    ready?: () => Promise<void>,
    // Writes library items (synced like any change).
    putWorks: (works: Record<string, Work>) => void,
    // Writes this provider's link (synced).
    putLink: (link: ProviderLink) => void,
    // Sends changes to the cloud (S3 only), as one upload when `bulk`.
    publish: (bulk: boolean) => Promise<void>,
}

type Put = (id: string, work: Work) => void

const sanitizeConnection = (raw: any): ProviderConnection | undefined => {
    if (!raw || typeof raw.accessToken !== "string" || typeof raw.refreshToken !== "string") {
        return undefined
    }
    return {
        accessToken: raw.accessToken,
        refreshToken: raw.refreshToken,
        expiresAt: typeof raw.expiresAt === "number" ? raw.expiresAt : 0,
        scope: typeof raw.scope === "string" ? raw.scope : "",
        username: typeof raw.username === "string" ? raw.username : undefined,
        displayName: typeof raw.displayName === "string" ? raw.displayName : undefined,
    }
}

// Whether two books are probably the same one (same title and authors, give
// or take spelling): used to link rather than add twice.
const sameBook = (a: { title: string, authors: string[] }, b: { title: string, authors: string[] }) =>
    normalizeTitle(a.title) === normalizeTitle(b.title)
    && sameValue(a.authors.map(surname).sort(), b.authors.map(surname).sort())

export class ProviderSync implements SyncPartner {

    readonly adapter: ProviderAdapter
    private hooks: SyncHooks
    private device: ProviderDevice = {}
    private loading?: Promise<void>
    // This provider's own queue: one sync or push at a time; requests made
    // meanwhile become one follow-up.
    private running = false
    private followUp?: "push" | "sync"

    constructor(adapter: ProviderAdapter, hooks: SyncHooks) {
        this.adapter = adapter
        this.hooks = hooks
    }

    get current(): ProviderDevice {
        return this.device
    }

    get name(): string {
        return this.adapter.name
    }

    // What to say about a change made here while the library is linked but
    // this device can't sync with the provider.
    get disconnectedNotice(): string {
        return `${this.name} is disconnected: connect to ${this.name} or re-sync from a connected device.`
    }

    isConnected(): boolean {
        return !!this.device.connection && !this.device.needsReconnect && !this.device.pendingReview
    }

    // Whether the library is linked (on whatever device).
    isLinked(): boolean {
        return isLinked(this.hooks.link())
    }

    notice(): string | undefined {
        return this.isLinked() && !this.isConnected() ? this.disconnectedNotice : undefined
    }

    private get settingsKey() {
        return `provider.${this.adapter.id}`
    }

    private set(device: ProviderDevice) {
        this.device = device
        this.hooks.setDevice(device)
    }

    private async saveDevice(device: ProviderDevice) {
        if (!device.connection) {
            await storage.delete(STORE_SETTINGS, this.settingsKey)
            return
        }
        await storage.set(STORE_SETTINGS, this.settingsKey, {
            ...device.connection,
            needsReconnect: !!device.needsReconnect,
            pendingReview: !!device.pendingReview,
        })
    }

    private async setAndSave(device: ProviderDevice) {
        await this.saveDevice(device)
        this.set(device)
    }

    // Loads this device's connection from disk.
    load(): Promise<void> {
        this.loading = this.loadFromDisk()
        return this.loading
    }

    private async loadFromDisk() {
        // Earlier versions kept a device-local copy of the provider's books.
        await storage.clear(STORE_BOOKS)
        const raw = await storage.get(STORE_SETTINGS, this.settingsKey)
        const connection = sanitizeConnection(raw)
        if (connection) {
            this.set({ connection, needsReconnect: !!raw?.needsReconnect, pendingReview: !!raw?.pendingReview })
        }
    }

    // ---------------------------------------------------------------------
    // Signing in, linking, unlinking

    beginConnect() {
        return this.adapter.beginConnect()
    }

    isConnectCallback(search: string) {
        return this.adapter.isConnectCallback(search)
    }

    // Completes a sign-in. If the library is linked already, this device
    // just joins (as the same account); otherwise linking waits for the
    // reader's review (see prepareReview).
    async finishConnect(search: string) {
        const connection = await this.adapter.finishConnect(search)
        await this.loading
        this.hooks.ready && await this.hooks.ready()
        // Catch up with the cloud first, so that a link made on another
        // device is joined, rather than a second one started.
        await this.hooks.publish(false)
        const link = (await this.hooks.latest()).settings.providers?.[this.adapter.id]
        if (isLinked(link)) {
            if (link.account && connection.username && link.account !== connection.username) {
                await this.adapter.revoke(connection)
                throw new ProviderError(400, `This library is linked to ${this.name} as @${link.account}: sign in as @${link.account}.`)
            }
            await this.setAndSave({ connection })
        } else {
            await this.setAndSave({ connection, pendingReview: true })
        }
    }

    // What linking would merge: the provider's whole library, and which of
    // its books look like native items (by title and authors).
    async prepareReview(): Promise<ReviewPlan> {
        await this.loading
        this.hooks.ready && await this.hooks.ready()
        const books = await this.listRemote()
        const works = (await this.hooks.latest()).contents.works || {}
        const candidates: Record<string, RemoteBook> = {}
        books.forEach(book => candidates[book.id] = book)
        const separate = new Set(this.hooks.link()?.separate || [])
        return { books, suggested: findDuplicates(candidates, this.natives(works), separate) }
    }

    // Links the library with the links the reader settled on (book ID →
    // native item ID): linked items take the provider's version, the other
    // books become items, and syncing starts. Native items whose suggested
    // link the reader undid (`separate`) are never linked automatically. If
    // another device linked the library meanwhile, this device joins that
    // link instead (and the review is set aside): returns false then.
    async completeReview(plan: ReviewPlan, links: Record<string, string>, separate: string[]): Promise<boolean> {
        await this.hooks.publish(false)
        const latest = await this.hooks.latest()
        const works = latest.contents.works || {}
        const prev = latest.settings.providers?.[this.adapter.id]
        if (isLinked(prev)) {
            await this.setAndSave({ ...this.device, pendingReview: false })
            return false
        }
        const linked = new Date().toISOString()
        const updates: Record<string, Work> = {}
        plan.books.forEach(book => {
            const nativeId = links[book.id]
            const native = nativeId && works[nativeId] && !works[nativeId].deleted && !works[nativeId].ext ? works[nativeId] : undefined
            updates[native ? nativeId : this.itemId(book)] = this.linkedItem(book, linked, native ? "native" : "provider", native)
        })
        this.hooks.putLink({
            account: this.device.connection?.username,
            linked,
            unlinked: prev?.unlinked,
            separate: Array.from(new Set([...(prev?.separate || []), ...separate])),
            updated: linked,
        })
        this.hooks.putWorks(updates)
        await this.setAndSave({ ...this.device, pendingReview: false })
        await this.hooks.publish(true)
        return true
    }

    // Unlinks the library (on every device): leaves a tombstone on the link,
    // turns linked items back into native ones (items that came from the
    // provider go; see tidy), and ends this device's connection. Works on a
    // device that isn't signed in too.
    async disconnect() {
        const link = this.hooks.link()
        if (isLinked(link)) {
            const now = new Date().toISOString()
            this.hooks.putLink({ ...link, unlinked: now, updated: now })
        }
        const latest = await this.hooks.latest()
        const changed = this.tidy(latest, { unlinked: new Date().toISOString() })
        await this.endConnection()
        await this.hooks.publish(changed > BULK)
    }

    private async endConnection() {
        const conn = this.device.connection
        await this.setAndSave({})
        conn && await this.adapter.revoke(conn)
    }

    // ---------------------------------------------------------------------
    // Syncing

    // Runs a task in this provider's queue (see `running`).
    private async exclusive(kind: "push" | "sync", task: () => Promise<void>) {
        if (this.running) {
            this.followUp = this.followUp === "sync" || kind === "sync" ? "sync" : "push"
            return
        }
        this.running = true
        try {
            await task()
        } finally {
            this.running = false
            const next = this.followUp
            this.followUp = undefined
            if (next === "sync") {
                await this.sync()
            } else if (next === "push") {
                await this.autoPush()
            }
        }
    }

    // Syncs with the provider, after the cloud sync (see Store). A device
    // that isn't signed in only tidies up.
    sync(): Promise<void> {
        return this.exclusive("sync", async () => {
            const latest = await this.hooks.latest()
            const link = latest.settings.providers?.[this.adapter.id]
            let changed = this.tidy(latest, link)
            if (!isLinked(link)) {
                // Unlinked (on another device): this device's connection goes too.
                if (this.device.connection && !this.device.pendingReview) {
                    await this.endConnection()
                }
            } else if (this.isConnected()) {
                this.hooks.notify(`Synchronizing with ${this.name}...`)
                try {
                    changed += await this.reconcile(latest, link.linked, "full")
                    this.hooks.notify(`Synced with ${this.name}!`)
                } catch (e) {
                    this.reportFailure(e, `${this.name} sync failed: `)
                }
            }
            if (changed) {
                await this.hooks.publish(changed > BULK)
            }
        })
    }

    // Sends what changed in the library since it last agreed with the
    // provider (after the cloud's auto push, see Store).
    autoPush(): Promise<void> {
        return this.exclusive("push", async () => {
            const latest = await this.hooks.latest()
            const id = linkId(latest.settings.providers?.[this.adapter.id])
            if (!id || !this.isConnected()) {
                return
            }
            try {
                await this.reconcile(latest, id, "changed")
            } catch (e) {
                this.reportFailure(e, `Writing to ${this.name} failed (sync manually later): `)
            }
        })
    }

    // Native items (not linked to any provider's book).
    private natives(works: Record<string, Work>): Record<string, Work> {
        const res: Record<string, Work> = {}
        Object.entries(works).forEach(([id, work]) => !work.ext && (res[id] = work))
        return res
    }

    // The ID of a new item for a provider's book: the same on every device,
    // so two devices adding it make one item.
    private itemId(book: RemoteBook) {
        return `${this.adapter.id}-${book.id}`
    }

    // A library item for a provider's book: `native`, linked (taking the
    // book's version), or a new one.
    private linkedItem(book: RemoteBook, link: string, origin: Ext["origin"], native?: Work): Work {
        const base = fieldsOfRemote(book)
        const added = book.addedAt > 0 ? new Date(book.addedAt).toISOString() : new Date().toISOString()
        const item = applyFields(native || { data: "", created: added }, base)
        return { ...item, ext: { source: this.adapter.id, id: book.id, origin, link, base }, updated: new Date().toISOString() }
    }

    // Unlinks items of a link that is over (see isStaleLink): after
    // unlinking, or when a newer link was made elsewhere. Items that came
    // from the provider go (to the trash); the others stay, as native items.
    // Returns how many items changed.
    private tidy(latest: AppState, link: ProviderLink | undefined): number {
        const updates: Record<string, Work> = {}
        const now = new Date().toISOString()
        Object.entries(latest.contents.works || {}).forEach(([id, work]) => {
            if (work.ext?.source !== this.adapter.id || !isStaleLink(work.ext.link, link)) {
                return
            }
            updates[id] = work.ext.origin === "provider"
                ? { ...unlinked(work), deleted: work.deleted || now, updated: now }
                : { ...unlinked(work), updated: now }
        })
        this.hooks.putWorks(updates)
        return Object.keys(updates).length
    }

    // Reconciles the library's linked items with the provider's books, and
    // writes the items that changed. `full` also brings in the provider's
    // new books, and settles duplicate items; `changed` only sends what
    // changed here (the cheap kind, after each change). Returns how many
    // items changed.
    private async reconcile(latest: AppState, link: string, mode: "full" | "changed"): Promise<number> {
        const works = latest.contents.works || {}
        const mine = Object.entries(works).filter((entry): entry is [string, ExternalWork] =>
            isExternal(entry[1]) && entry[1].ext.source === this.adapter.id && entry[1].ext.link === link)
        const updates: Record<string, Work> = {}
        const put: Put = (id, work) => {
            const before = updates[id] || works[id]
            if (!before || !sameWork(before, work)) {
                updates[id] = { ...work, updated: new Date().toISOString() }
            }
        }
        const changedHere = (work: ExternalWork) =>
            !work.ext.id || !!work.deleted || !work.ext.base || !sameFields(fieldsOfWork(work), work.ext.base)
        const targets = mode === "full" ? mine : mine.filter(([, work]) => changedHere(work))
        if (!targets.length && mode === "changed") {
            return 0
        }

        try {
            // The provider's books: all of them (to sync fully, or to check
            // for one about to be added), or just those changed here.
            const listed = mode === "full" || targets.some(([, work]) => !work.ext.id && !work.deleted)
            const remote = new Map<string, RemoteBook>()
            if (listed) {
                (await this.listRemote()).forEach(book => remote.set(book.id, book))
            }
            const remoteBook = async (id: string): Promise<RemoteBook | undefined> => {
                if (listed) return remote.get(id)
                const book = await this.call(conn => this.adapter.getBook(conn, id))
                return book && sanitizeRemoteBook(book)
            }

            // Books the library's items stand for (so not new ones).
            const known = new Set(mine.map(([, w]) => w.ext.id).filter((id): id is string => !!id))

            for (const [id, work] of targets.filter(([, w]) => !!w.deleted)) {
                if (work.ext.id) {
                    // Deleted here: deleted from the provider (for good).
                    const bookId = work.ext.id
                    const removed = await this.attempt(work, async () => {
                        try {
                            await this.call(conn => this.adapter.removeBook(conn, bookId))
                        } catch (e: any) {
                            if (!(e instanceof ProviderError) || e.status !== 404) throw e
                        }
                        return true
                    }, () => { })
                    removed && put(id, unlinked(work))
                } else {
                    // Never added to the provider.
                    put(id, unlinked(work))
                }
            }

            // Two items for the same book (made on two devices at once): one
            // stays; the other goes (if it came from the provider) or stays
            // as a native item.
            const live = mode === "full"
                ? this.dedupe(mine, put)
                : targets.filter(([, w]) => !w.deleted)

            for (const [id, work] of live) {
                if (!work.ext.id) {
                    await this.add(id, work, remote, known, put)
                    continue
                }
                const book = await remoteBook(work.ext.id)
                if (!book) {
                    // Removed with the provider: to the trash, as a native item
                    // (unless the provider's whole library looks empty, which
                    // is more likely a fault).
                    if (!listed || remote.size > 0) {
                        put(id, { ...unlinked(work), deleted: new Date().toISOString() })
                    }
                    continue
                }
                await this.reconcileItem(id, work, book, put)
            }

            if (mode === "full") {
                this.bringIn(works, remote, known, link, put)
            }
        } finally {
            this.hooks.putWorks(updates)
        }
        return Object.keys(updates).length
    }

    private dedupe(mine: [string, ExternalWork][], put: Put): [string, ExternalWork][] {
        const byBook = new Map<string, [string, ExternalWork][]>()
        mine.filter(([, w]) => !w.deleted && w.ext.id).forEach(entry => {
            const bookId = entry[1].ext.id!
            byBook.set(bookId, [...(byBook.get(bookId) || []), entry])
        })
        const dropped = new Set<string>()
        byBook.forEach(entries => {
            if (entries.length < 2) return
            // Native or dinky items before the provider's, then the oldest.
            const rank = ([, w]: [string, ExternalWork]) => (w.ext.origin === "provider" ? "1" : "0") + (w.created || "")
            const [, ...others] = [...entries].sort((a, b) => rank(a).localeCompare(rank(b)))
            others.forEach(([id, work]) => {
                dropped.add(id)
                put(id, work.ext.origin === "provider"
                    ? { ...unlinked(work), deleted: new Date().toISOString() }
                    : unlinked(work))
            })
        })
        return mine.filter(([id, w]) => !w.deleted && !dropped.has(id))
    }

    // Reconciles one item with its book: what changed here since they last
    // agreed is sent; what changed with the provider is taken; when both
    // changed, the change made here wins.
    private async reconcileItem(id: string, work: ExternalWork, book: RemoteBook, put: Put) {
        const here = fieldsOfWork(work)
        const base: BookFields = work.ext.base ?? fieldsOfRemote(book)
        const theirs = fieldsOfRemote(book)
        const bookId = work.ext.id!
        let latest = book

        const edits: BookEdits = {}
        if (!sameValue(here.title, base.title) && !sameValue(here.title, theirs.title)) edits.title = here.title
        if (!sameValue(here.authors, base.authors) && !sameValue(here.authors, theirs.authors)) edits.authors = here.authors
        if (here.rating !== base.rating && here.rating !== theirs.rating) edits.rating = here.rating
        if (here.notes !== base.notes && here.notes !== theirs.notes) edits.notes = here.notes
        if (Object.keys(edits).length) {
            const res = await this.attempt(work, () => this.call(conn => this.adapter.editBook(conn, bookId, edits)), () => { })
            const clean = res && sanitizeRemoteBook(res)
            if (clean) latest = clean
        }
        if (here.state !== base.state && here.state !== theirs.state) {
            const state: ReadingState = here.state
            const res = await this.attempt(work, () => this.call(conn => this.adapter.setState(conn, bookId, state)), () => { })
            const clean = res && sanitizeRemoteBook(res)
            if (clean) latest = clean
        }

        // What the provider has now is what both agree on (and changes it
        // refused are undone here).
        const agreed = fieldsOfRemote(latest)
        put(id, { ...applyFields(work, agreed), ext: { ...work.ext, base: agreed } })
    }

    // Adds an item made in dinky to the provider: or links it to one of the
    // provider's books that no item stands for yet and looks the same
    // (another device may just have added it).
    private async add(id: string, work: ExternalWork, remote: Map<string, RemoteBook>, known: Set<string>, put: Put) {
        const here = fieldsOfWork(work)
        if (!this.adapter.accepts({ title: here.title, authors: here.authors })) {
            put(id, unlinked(work))
            return
        }
        let book = Array.from(remote.values()).find(b => !known.has(b.id) && sameBook(b, here))
        if (!book) {
            const res = await this.attempt(work,
                () => this.call(conn => this.adapter.addBook(conn, { title: here.title, authors: here.authors })),
                () => put(id, unlinked(work)))
            book = res && sanitizeRemoteBook(res)
            if (!book) return
        }
        known.add(book.id)
        // Agreed so far: the title and authors (the provider's are kept, as it
        // may have found the book in its catalog); the reading state, rating
        // and notes set here are then sent.
        const base: BookFields = { title: here.title, authors: here.authors, state: "inactive", rating: 0, notes: "" }
        const linked: ExternalWork = { ...work, ext: { ...work.ext, id: book.id, base } }
        await this.reconcileItem(id, linked, book, put)
    }

    // Brings in the provider's books the library doesn't have yet: linked to
    // a native item that looks the same (unless the reader kept it
    // separate), or as new items.
    private bringIn(works: Record<string, Work>, remote: Map<string, RemoteBook>, known: Set<string>, link: string, put: Put) {
        const fresh: Record<string, RemoteBook> = {}
        remote.forEach((book, id) => !known.has(id) && (fresh[id] = book))
        if (!Object.keys(fresh).length) {
            return
        }
        const natives: Record<string, Work> = {}
        Object.entries(this.natives(works)).forEach(([id, work]) => !work.deleted && (natives[id] = work))
        const separate = new Set(this.hooks.link()?.separate || [])
        const links = findDuplicates(fresh, natives, separate)
        Object.values(fresh).forEach(book => {
            const nativeId = links[book.id]
            if (nativeId) {
                put(nativeId, this.linkedItem(book, link, "native", natives[nativeId]))
            } else {
                put(this.itemId(book), this.linkedItem(book, link, "provider"))
            }
        })
    }

    // ---------------------------------------------------------------------
    // Talking to the provider

    private async listRemote(): Promise<RemoteBook[]> {
        const books = await this.call(conn => this.adapter.listBooks(conn))
        return books.map(sanitizeRemoteBook).filter((b): b is RemoteBook => !!b)
    }

    private async fresh(): Promise<ProviderConnection> {
        const conn = this.device.connection
        if (!conn) {
            throw new ProviderError(401, `not connected to ${this.name}`)
        }
        return conn.expiresAt - EXPIRY_MARGIN_MS > Date.now() ? conn : this.refreshConnection(conn)
    }

    // Gets a fresh access token. Refresh tokens may work only once (using an
    // old one may end dinky's access), so refreshes are serialized across
    // tabs, and a refresh made meanwhile by another tab is used instead.
    private async refreshConnection(conn: ProviderConnection): Promise<ProviderConnection> {
        const doRefresh = async (): Promise<ProviderConnection> => {
            const latest = sanitizeConnection(await storage.get(STORE_SETTINGS, this.settingsKey)) || conn
            if (latest.refreshToken !== conn.refreshToken && latest.expiresAt - EXPIRY_MARGIN_MS > Date.now()) {
                return latest
            }
            return { ...latest, ...(await this.adapter.refreshConnection(latest)) }
        }
        try {
            const locks = (navigator as any).locks
            const next: ProviderConnection = locks?.request
                ? await locks.request(`dinky.${this.adapter.id}.token`, doRefresh)
                : await doRefresh()
            await this.setAndSave({ ...this.device, connection: next })
            return next
        } catch (e: any) {
            if (e instanceof ProviderError && e.unauthorized) {
                await this.setAndSave({ ...this.device, needsReconnect: true })
            }
            throw e
        }
    }

    // Calls the provider with a fresh connection; if the access token was
    // ended early, it is refreshed once and the call made again.
    private async call<T>(run: (conn: ProviderConnection) => Promise<T>): Promise<T> {
        const conn = await this.fresh()
        try {
            return await run(conn)
        } catch (e: any) {
            if (!(e instanceof ProviderError) || e.status !== 401) {
                throw e
            }
            const next = await this.refreshConnection(conn)
            try {
                return await run(next)
            } catch (e2: any) {
                if (e2 instanceof ProviderError && e2.status === 401) {
                    await this.setAndSave({ ...this.device, needsReconnect: true })
                }
                throw e2
            }
        }
    }

    // Runs one write. If the provider refuses it (as opposed to not being
    // reachable, or not allowing dinky to), `refused` is called and it is
    // reported.
    private async attempt<T>(work: Work, run: () => Promise<T>, refused: () => void): Promise<T | undefined> {
        try {
            return await run()
        } catch (e: any) {
            if (!(e instanceof ProviderError) || e.transient || e.unauthorized || e.insufficientScope) {
                throw e
            }
            refused()
            const title = parseWorkData(work.data).title
            this.hooks.notify(`${this.name} didn't take a change to "${title}": ${e.message}`)
            return undefined
        }
    }

    private reportFailure(e: any, prefix: string) {
        if (e instanceof ProviderError && e.unauthorized) {
            this.hooks.notify(this.disconnectedNotice)
        } else if (e instanceof ProviderError && e.insufficientScope) {
            this.hooks.notify(`Sign in to ${this.name} again in Settings to allow dinky to make this change.`)
        } else {
            this.hooks.notify(prefix + (e?.message || "unexpected error"))
        }
    }
}
