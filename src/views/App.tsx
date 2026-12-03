import React, { useMemo, useRef } from "react"
import { useEffect, useState } from "react"
import { useLocation } from "react-router-dom"
import { GlobalHotKeys } from "react-hotkeys"
import { Action } from "../models/Action"
import { AppState, empty, mergeNote, mergeTask, mergeTasks, mergeTopic, mergeWork, putContentItem, removeContentItem, toExport } from "../models/AppState"
import { Creatable, DataObj, Deletable, Syncable, Updatable } from "../models/Item"
import { Task } from "../models/Task"
import { Note } from "../models/Note"
import { Work } from "../models/Work"
import { Topic } from "../models/Topic"
import { Store } from "../models/Store"
import { DisplaySettings, DisplayTheme } from "../models/DisplaySettings"
import { RetentionSettings } from "../models/RetentionSettings"
import { StorageSettings } from "../models/StorageSettings"
import { Term } from "../models/Term"
import { sanitizeImport } from "../models/Sanitize"
import { ProviderDevice, ProviderSync, ReviewPlan } from "../models/ProviderSync"
import { entryOf, Ext, ExternalEntry, isExternal, joinExternal, parseWorkData, sameEntry, sameWork, storedWork } from "../models/ExternalBook"
import { isLinked, linkId } from "../models/ProviderLink"
import { mergeWorks } from "../models/AppState"
import { PROVIDERS } from "../models/providers"
import { ProviderStatus } from "../pages/Profile"
import { NotifyBox } from "./NotifyBox"
import { Footer } from "./Footer"
import { Header } from "./Header"
import { PageContent } from "./PageContent"
import { PageNav } from "./PageNav"
import { SearchBox } from "./SearchBox"
import { Wrapper } from "./Wrapper"
import { useNavigate } from "react-router-dom"
import { icons } from "./Icon"
import { v4 } from "uuid"
import { remark } from "remark"
import remarkTextr from "remark-textr"
import styles from "../styles/App.module.css"

// The app state with items joined with their entries (see ExternalState).
const joined = (state: AppState): AppState => ({
    ...state,
    contents: { ...state.contents, works: joinExternal(state.contents.works || {}, state.external?.items) },
})

export function App() {

    const navigate = useNavigate()

    const { hash } = useLocation()

    const [term, setTerm] = useState<Term>(new Term(""))
    const [data, setData] = useState<AppState>(empty())
    const [note, setNotify] = useState<string>("")

    const notifyTimer = useRef<ReturnType<typeof setTimeout>>()

    const notify = (note?: string) => {
        setNotify(note || "")
        // Restart the timer, so that a newer notification is not cleared early.
        notifyTimer.current && clearTimeout(notifyTimer.current)
        notifyTimer.current = setTimeout(() => setNotify(""), 10000)
    }

    const store = useMemo(() => new Store(setData, notify), [setData]) // eslint-disable-line react-hooks/exhaustive-deps

    useEffect(() => store.start(), [store])

    // External providers (see ProviderSync): whether the library is linked is
    // synced (in the external state, with linked items' entries; see
    // ExternalState); this device's connection is its own.
    const [devices, setDevices] = useState<Record<string, ProviderDevice>>({})
    const dataRef = useRef(data)
    dataRef.current = data

    // Writes items joined with their entries (from providers): each part
    // where it is kept, if it changed.
    const putJoinedWorks = (works: Record<string, Work>) => {
        const current = dataRef.current
        const stored: Record<string, Work> = {}
        const entries: Record<string, ExternalEntry> = {}
        const updated = new Date().toISOString()
        Object.entries(works).forEach(([id, work]) => {
            const base = storedWork(work)
            const before = current.contents.works?.[id]
            if (!before) {
                // New here (such as a book brought in from the provider): not
                // in the cloud yet, so it must not be taken for one deleted
                // there (as with items created by hand).
                stored[id] = { ...base, updated, unsynced: true }
            } else if (!sameWork(before, base)) {
                stored[id] = { ...base, updated }
            }
            const entry = entryOf(work, updated)
            if (!sameEntry(current.external?.items[id], entry)) {
                entries[id] = entry
            }
        })
        store.putItems(stored, mergeWorks, "contents.works")
        Object.keys(entries).length && store.putExternal({ links: {}, items: entries })
    }
    const syncs = useMemo(() => PROVIDERS.map(adapter => new ProviderSync(adapter, {
        setDevice: device => setDevices(prev => ({ ...prev, [adapter.id]: device })),
        notify,
        // Providers work with items joined with their entries.
        latest: () => store.latest().then(joined),
        link: () => dataRef.current.external?.links[adapter.id],
        ready: () => store.loaded,
        putWorks: works => putJoinedWorks(works),
        putLink: link => store.putExternal({ links: { [adapter.id]: link }, items: {} }),
        publish: bulk => store.publish(bulk),
    })), [store]) // eslint-disable-line react-hooks/exhaustive-deps

    const syncFor = (source: string) => syncs.find(sync => sync.adapter.id === source)

    useEffect(() => {
        store.setPartners(syncs)
        syncs.forEach(sync => sync.load())
        return () => store.setPartners([])
    }, [store, syncs])

    // Coming back from signing in to a provider.
    useEffect(() => {
        const search = window.location.search
        const sync = syncs.find(s => s.isConnectCallback(search))
        if (!sync) {
            return
        }
        // The answer is read once: take it out of the address at once.
        navigate("/profile", { replace: true })
        sync.finishConnect(search)
            .then(() => {
                if (sync.current.pendingReview) {
                    navigate(`/providers/${sync.adapter.id}/review`, { replace: true })
                } else {
                    notify(`Connected to ${sync.name}!`)
                    store.latest().then(latest => store.cloudSyncData(latest))
                }
            })
            .catch(e => notify(`Connecting to ${sync.name} failed: ` + (e?.message || "unexpected error")))
    }, [syncs]) // eslint-disable-line react-hooks/exhaustive-deps

    // The library as shown: items joined with their entries.
    const contents = useMemo(() => ({
        ...data.contents,
        works: joinExternal(data.contents.works || {}, data.external?.items),
    }), [data.contents, data.external])

    // Clear a pending notification timer on unmount.
    useEffect(() => () => {
        notifyTimer.current && clearTimeout(notifyTimer.current)
    }, [])

    const refs: Record<string, React.RefObject<HTMLInputElement>> = {
        search: React.createRef(),
    }

    const back: Action = {
        icon: icons.back,
        desc: "Go back to the previous page",
        action: () => navigate(-1)
    }

    const clear: Action = {
        icon: icons.clear,
        desc: "Clear search results",
        action: () => setTerm(new Term(""))
    }

    const sync: Action = {
        icon: icons.sync,
        desc: "Sync",
        label: "Sync",
        action: () => cloudSyncData(false)
    }

    const newTask = (template?: string): string => {
        const id = v4()
        const item = { data: template || "" }
        setData(prev => putContentItem(prev, "tasks", id, item))
        return id
    }

    const newTopic = (template?: string): string => {
        const id = v4()
        const item = { data: template || "" }
        setData(prev => putContentItem(prev, "topics", id, item))
        return id
    }

    const newNote = (template?: string): string => {
        const id = v4()
        const item = { data: template || "" }
        setData(prev => putContentItem(prev, "notes", id, item))
        return id
    }

    const newWork = (template?: string): string => {
        const id = v4()
        const item = { data: template || "" }
        setData(prev => putContentItem(prev, "works", id, item))
        return id
    }

    const updateAuditFields = <T extends DataObj & Creatable & Deletable & Updatable & Syncable,>(item: T, tombstone?: boolean): T => {
        const updated = {
            ...item,
            created: item.created ? item.created : new Date().toISOString(),
            updated: new Date().toISOString(),
            deleted: tombstone || !item.data ? new Date().toISOString() : undefined,
        }

        if (!item.created) {
            updated.unsynced = true
        }

        return updated
    }

    const createTopics = async (text: string) => {
        const createTopicsNow = (text: string) => {
            const exp = /#([a-zA-Z][a-zA-Z0-9-]*\w)/g
            while (true) {
                const match = exp.exec(text)
                if (match != null) {
                    const newTopic = match[0]
                    const topics = data.contents.topics!
                    if (Object
                        .values(topics)
                        .filter(topic => topic.data === newTopic)
                        .length === 0) {
                        putTopic(v4(), { data: newTopic })
                    }
                } else {
                    break
                }
            }
        }
        await remark()
            .use(remarkTextr, { plugins: [createTopicsNow] })
            .process(text)
    }

    const putRetentionSettings = (value: RetentionSettings) => {
        store.putRetentionSettings({
            ...value,
            updated: new Date().toISOString(),
        })
    }

    const putDisplaySettings = (value: DisplaySettings) => {
        store.putDisplaySettings({
            ...value,
            updated: new Date().toISOString(),
        })
    }

    const putStorageSettings = (value: StorageSettings) => {
        store.putStorageSettings(value)
    }

    const putTask = (id: string, item: Task, tombstone?: boolean): boolean => {
        const itemData = item.data?.trim()
        if (!itemData && !item.created) {
            setData(prev => removeContentItem(prev, "tasks", id))
        } else {
            itemData && createTopics(itemData)
            store.putItem(id, updateAuditFields(item, tombstone), mergeTask, "contents.tasks")
        }
        return !!itemData
    }

    const putTopic = (id: string, item: Topic, tombstone?: boolean): boolean => {
        const regx = /^([a-zA-Z][a-zA-Z0-9-]*)/g
        const cand = item.data?.trim()
            .replaceAll(/^[# ]+/g, "")
            .replaceAll(/[^a-zA-Z0-9-]+/g, "-")
        const itemData = regx.exec(cand) ? cand : ""
        if (!itemData && !item.created) {
            setData(prev => removeContentItem(prev, "topics", id))
        } else {
            store.putItem(id, { name: item.name, ...updateAuditFields(item, tombstone), data: itemData ? `#${itemData}` : "" }, mergeTopic, "contents.topics")
        }
        return !!itemData
    }

    const putNote = (id: string, item: Note, tombstone?: boolean): boolean => {
        const itemData = item.data?.trim()
        if (!itemData && !tombstone) {
            // Keep an empty note that is being edited. Removing it (or marking
            // it deleted) would make its page say it cannot be found while the
            // editor is still open. It stays in memory only: content, a trash
            // click, or closing the editor settle what happens to it.
            setData(prev => putContentItem(prev, "notes", id, { ...item, data: "" }))
        } else if (!itemData && !item.created) {
            setData(prev => removeContentItem(prev, "notes", id))
        } else {
            itemData && createTopics(itemData)
            store.putItem(id, updateAuditFields(item, tombstone), mergeNote, "contents.notes")
        }
        return !!itemData
    }

    const putWork = (id: string, item: Work, tombstone?: boolean): boolean => {
        const itemData = item.data?.trim()
        if (!itemData && !item.created) {
            setData(prev => removeContentItem(prev, "works", id))
        } else {
            itemData && createTopics(itemData)
            // Stored without what its entry holds (see ExternalState).
            store.putItem(id, storedWork(updateAuditFields(item, tombstone)), mergeWork, "contents.works")
        }
        return !!itemData
    }

    // While the library is linked to a provider but this device can't sync
    // with it, each change to its books says so.
    const noticeFor = (source: string) => {
        const notice = syncFor(source)?.notice()
        notice && notify(notice)
    }

    // Changes to library items. Items linked to a provider's book change like
    // any other (and reach the provider when a device signed in to it syncs);
    // while the library is linked, new items are added to the provider too.
    const putLibraryWork = (id: string, item: Work, tombstone?: boolean): boolean => {
        const ext = contents.works?.[id]?.ext
        if (ext) {
            const itemData = item.data?.trim() || ""
            if (ext.id && (tombstone || !itemData)
                && !window.confirm("Permanently delete this item from your collection (including any ratings and notes)?")) {
                return true
            }
            // Its link stays in the external state.
            const res = putWork(id, item, tombstone)
            noticeFor(ext.source)
            return res
        }
        if (!item.created && !tombstone) {
            const parsed = parseWorkData(item.data?.trim() || "")
            const link = data.external?.links
            const target = (parsed.title || parsed.authors.length)
                ? syncs.find(sync => isLinked(link?.[sync.adapter.id]) && sync.adapter.accepts(parsed))
                : undefined
            if (target) {
                // A new item, for the provider too.
                const res = putWork(id, item)
                const ext: Ext = { source: target.adapter.id, origin: "dinky", link: linkId(link?.[target.adapter.id])! }
                store.putExternal({ links: {}, items: { [id]: { ext, updated: new Date().toISOString() } } })
                noticeFor(target.adapter.id)
                return res
            }
        }
        return putWork(id, item, tombstone)
    }

    // A linked book's rating or private notes.
    const putBookField = (id: string, field: "rating" | "notes", value: number | string) => {
        const work = contents.works?.[id]
        if (!isExternal(work)) {
            return
        }
        const updated = new Date().toISOString()
        store.putExternal({ links: {}, items: { [id]: entryOf({ ...work, [field]: value || undefined }, updated) } })
        noticeFor(work.ext.source)
    }

    const connectProvider = (source: string) => {
        const sync = syncFor(source)
        sync?.beginConnect().catch(() => notify(`Signing in to ${sync.name} could not be started!`))
    }

    const disconnectProvider = (source: string) => {
        const sync = syncFor(source)
        if (!sync || !window.confirm(`Disconnect from ${sync.name}? Books from ${sync.name} will no longer show in your library (they stay with ${sync.name}), on all your devices. `
            + "Items that were in your library before, and books you added here, stay, with the changes you made to them.")) {
            return
        }
        sync.disconnect().then(() => notify(`Disconnected from ${sync.name}.`))
    }

    const prepareReview = (source: string): Promise<ReviewPlan> =>
        syncFor(source)?.prepareReview() ?? Promise.reject(new Error("no such provider"))

    const completeReview = (source: string, plan: ReviewPlan, links: Record<string, string>, separate: string[]) => {
        const sync = syncFor(source)
        sync?.completeReview(plan, links, separate)
            .then(linkedHere => {
                notify(linkedHere
                    ? `Connected to ${sync.name}!`
                    : `Connected to ${sync.name}: your library was linked on another device meanwhile, so nothing was merged here.`)
                navigate("/works")
            })
            .catch(e => notify(`Connecting to ${sync.name} failed: ` + (e?.message || "unexpected error")))
    }

    const cancelReview = (source: string) => {
        const sync = syncFor(source)
        sync && sync.disconnect().then(() => {
            notify(`Not connected to ${sync.name}.`)
            navigate("/profile")
        })
    }

    const providerStatus: ProviderStatus[] = syncs.map(sync => {
        const device = devices[sync.adapter.id] || {}
        const link = data.external?.links[sync.adapter.id]
        const linked = isLinked(link)
        const connection = device.connection
        return {
            id: sync.adapter.id,
            name: sync.adapter.name,
            icon: sync.adapter.icon,
            url: sync.adapter.url,
            connected: linked || !!connection,
            needsReconnect: linked && (!connection || device.needsReconnect),
            pendingReview: device.pendingReview,
            missingScopes: !!connection && !sync.adapter.hasAllScopes(connection),
            username: link?.account || connection?.username,
            displayName: connection?.displayName,
            books: Object.values(data.contents.works || {}).filter(w => w.ext?.source === sync.adapter.id && !w.deleted).length,
        }
    })

    const killTasks = (makeIdList: () => string[]) => {
        store.tombstoneItems(makeIdList, (prev: AppState) => prev.contents.tasks!, mergeTasks, "contents.tasks")
    }

    const exportData = () => {
        const bytes = new Blob(
            [new TextEncoder().encode(JSON.stringify({ ...toExport(data), external: data.external }))],
            { type: 'application/octet-stream' })
        const href = window.URL.createObjectURL(bytes)
        const anchor = document.createElement("a")
        anchor.download = "dinky.dev.data." + new Date().toISOString() + ".json"
        anchor.href = href

        if (window.confirm("Your data file is ready to be downloaded. Proceed?")) {
            anchor.click()
        }
    }

    const importData = () => {
        const input = document.createElement("input")
        input.type = "file"
        input.onclick = () => input.value = ""
        input.onchange = () => {
            if (input.files && input.files.length > 0) {
                if (input.files[0]) {
                    const reader = new FileReader()
                    reader.onload = (evt) => {
                        if (evt.target && evt.target.result) {
                            try {
                                const toImport = sanitizeImport(JSON.parse(evt.target.result.toString()), dataRef.current)
                                store.loadFromData(toImport)
                            } catch (e) {
                                notify("File contents could not be read!")
                            }
                        }
                    }
                    reader.onerror = () => {
                        notify("File could not be read!")
                    }
                    reader.readAsText(input.files[0], "UTF-8")
                }
            }
        }
        input.click()
    }

    const cloudSyncData = (fullSync?: boolean) => store.cloudSyncData(data, fullSync)

    useEffect(() => { store.loadFromDisk() }, [store])

    useEffect(() => {
        const setDisplayTheme = () => {
            let mode = DisplayTheme.Light
            if (data.settings.display.theme === DisplayTheme.Auto) {
                if (window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches) {
                    mode = DisplayTheme.Dark
                } else {
                    mode = DisplayTheme.Light
                }
            } else {
                if (data.settings.display.theme === DisplayTheme.Light) {
                    mode = DisplayTheme.Light
                }
                if (data.settings.display.theme === DisplayTheme.Dark) {
                    mode = DisplayTheme.Dark
                }
            }
            if (mode === DisplayTheme.Dark) {
                window.document.documentElement.setAttribute("data-theme", "Dark")
            } else {
                window.document.documentElement.setAttribute("data-theme", "Light")
            }
        }
        setDisplayTheme()
        if (!window.matchMedia) {
            return
        }
        const query = window.matchMedia('(prefers-color-scheme: dark)')
        query.addEventListener('change', setDisplayTheme)
        return () => query.removeEventListener('change', setDisplayTheme)
    }, [data.settings.display.theme])

    useEffect(() => {
        const search = decodeURI(hash.replace(/^#/, ''))
        if (search) {
            setTerm(new Term(search))
        }
    }, [hash])

    const keyMap = {
        SEARCH: "/",
        ESCAPE: "escape",
        LINK_0: ["`"],
        LINK_1: "1",
        LINK_2: "2",
        LINK_3: "3",
        LINK_4: "4",
        LINK_L: "l",
        COMMA: ",",
        QUESTION: "shift+?",
        NEW: "n",
        EXPORT: "d",
        IMPORT: "u",
        SYNC: "s",
        FULL_SYNC: "shift+s",
    }

    const handlers = {
        SEARCH: (evt?: KeyboardEvent) => {
            evt?.preventDefault()
            if (refs.search.current) {
                refs.search.current.focus()
            }
        },
        ESCAPE: (evt?: KeyboardEvent) => {
            evt?.preventDefault()
            setTerm(new Term(""))
        },
        LINK_0: (evt?: KeyboardEvent) => {
            evt?.preventDefault()
            navigate("/")
        },
        LINK_1: (evt?: KeyboardEvent) => {
            evt?.preventDefault()
            navigate("/topics")
        },
        LINK_2: (evt?: KeyboardEvent) => {
            evt?.preventDefault()
            navigate("/tasks")
        },
        LINK_3: (evt?: KeyboardEvent) => {
            evt?.preventDefault()
            navigate("/notes")
        },
        LINK_4: (evt?: KeyboardEvent) => {
            evt?.preventDefault()
            navigate("/works")
        },
        LINK_L: (evt?: KeyboardEvent) => {
            evt?.preventDefault()
            navigate("/works")
        },
        COMMA: (evt?: KeyboardEvent) => {
            evt?.preventDefault()
            navigate("/profile")
        },
        QUESTION: (evt?: KeyboardEvent) => {
            evt?.preventDefault()
            navigate("/help")
        },
        NEW: (evt?: KeyboardEvent) => {
            evt?.preventDefault()
        },
        EXPORT: (evt?: KeyboardEvent) => {
            evt?.preventDefault()
        },
        IMPORT: (evt?: KeyboardEvent) => {
            evt?.preventDefault()
        },
        SYNC: (evt?: KeyboardEvent) => {
            evt?.preventDefault()
            cloudSyncData()
        },
        FULL_SYNC: (evt?: KeyboardEvent) => {
            evt?.preventDefault()
            cloudSyncData(true)
        },
    }

    const registerNewHandler = (h: (evt?: KeyboardEvent) => void) => { handlers.NEW = h }
    const registerExportHandler = (h: (evt?: KeyboardEvent) => void) => { handlers.EXPORT = h }
    const registerImportHandler = (h: (evt?: KeyboardEvent) => void) => { handlers.IMPORT = h }

    return (
        <Wrapper layout="col" className={styles.main} wrapClassName={styles.wrapper}>
            <GlobalHotKeys keyMap={keyMap} handlers={handlers} allowChanges={true} />
            <Header clear={clear} />
            <SearchBox value={term.source()} action={val => setTerm(new Term(val))} refs={refs} />
            <NotifyBox note={note} />
            <PageNav clear={clear} sync={sync} />
            <PageContent
                settings={data.settings}
                contents={contents}
                term={term}
                clear={clear}
                back={back}
                newTask={newTask}
                newTopic={newTopic}
                newNote={newNote}
                newWork={newWork}
                putRetentionSettings={putRetentionSettings}
                putDisplaySettings={putDisplaySettings}
                putStorageSettings={putStorageSettings}
                putTask={putTask}
                putTopic={putTopic}
                putNote={putNote}
                putWork={putLibraryWork}
                killTasks={killTasks}
                exportData={exportData}
                importData={importData}
                sync={cloudSyncData}
                registerNewHandler={registerNewHandler}
                registerExportHandler={registerExportHandler}
                registerImportHandler={registerImportHandler}
                providers={providerStatus}
                nativeWorks={Object.fromEntries(Object.entries(contents.works || {}).filter(([, w]) => !w.ext))}
                prepareReview={prepareReview}
                completeReview={completeReview}
                cancelReview={cancelReview}
                connectProvider={connectProvider}
                disconnectProvider={disconnectProvider}
                putBookRating={(id, rating) => putBookField(id, "rating", rating)}
                putBookNotes={(id, notes) => putBookField(id, "notes", notes)}
            />
            <Footer />
        </Wrapper>
    )
}
