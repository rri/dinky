import { useEffect, useMemo, useRef, useState } from "react"
import { useNavigate, useSearchParams } from "react-router-dom"
import { Note } from "../models/Note"
import { NoteDoc, NoteIndex, buildNoteIndex, isNoteDraft, notePath } from "../models/NoteIndex"
import { parseNoteQuery, runNoteQuery, NoteSearchResult } from "../models/NoteQuery"
import { Card } from "../views/Card"
import { MsgBox } from "../views/MsgBox"
import { NoteSummary } from "../views/NoteSummary"
import { Wrapper } from "../views/Wrapper"
import { icons } from "../views/Icon"
import styles from "../styles/Notes.module.css"

interface Props {
    notes: Record<string, Note>,
    newNote: (template?: string) => string,
    putNote: (id: string, item: Note, tombstone?: boolean) => boolean,
    registerNewHandler: (handler: (evt?: KeyboardEvent) => void) => void,
}

const DAY = 24 * 60 * 60 * 1000

const startOfDay = (date: Date): number =>
    new Date(date.getFullYear(), date.getMonth(), date.getDate()).getTime()

const dayGroup = (doc: NoteDoc): string => {
    const time = Date.parse(doc.updated || doc.created || "")
    if (Number.isNaN(time)) {
        return "Earlier"
    }
    const days = Math.round((startOfDay(new Date()) - startOfDay(new Date(time))) / DAY)
    if (days <= 0) {
        return "Today"
    }
    if (days === 1) {
        return "Yesterday"
    }
    if (days < 7) {
        return "Previous 7 days"
    }
    return "Earlier"
}

const GROUPS = ["Today", "Yesterday", "Previous 7 days", "Earlier"]

export function Notes(props: Props) {

    const navigate = useNavigate()
    const [params, setParams] = useSearchParams()
    const urlFilter = params.get("q") || ""
    const queryString = params.toString()
    const [filter, setFilter] = useState(urlFilter)
    const [helpOpen, setHelpOpen] = useState(false)
    const helpRef = useRef<HTMLDivElement>(null)

    useEffect(() => setFilter(urlFilter), [urlFilter])

    // The syntax help is a small popover, so settle it like one: a click
    // elsewhere or Escape dismisses it without moving the filter.
    useEffect(() => {
        if (!helpOpen) {
            return
        }
        const dismiss = (evt: MouseEvent) => {
            if (helpRef.current && !helpRef.current.contains(evt.target as Node)) {
                setHelpOpen(false)
            }
        }
        const escape = (evt: KeyboardEvent) => {
            if (evt.key === "Escape") {
                setHelpOpen(false)
            }
        }
        document.addEventListener("mousedown", dismiss)
        document.addEventListener("keydown", escape)
        return () => {
            document.removeEventListener("mousedown", dismiss)
            document.removeEventListener("keydown", escape)
        }
    }, [helpOpen])

    // Keep the query in the URL so opening a note and coming back restores the
    // list, without writing a history entry for every keystroke.
    useEffect(() => {
        const handle = setTimeout(() => {
            const next = new URLSearchParams(queryString)
            filter.trim() ? next.set("q", filter) : next.delete("q")
            if (next.toString() !== queryString) {
                setParams(next, { replace: true })
            }
        }, 300)
        return () => clearTimeout(handle)
    }, [filter, queryString, setParams])

    const newNote = () => {
        const id = props.newNote()
        navigate(notePath(id))
    }

    props.registerNewHandler((evt?: KeyboardEvent) => {
        evt?.preventDefault()
        newNote()
    })

    const index: NoteIndex = useMemo(() => buildNoteIndex(props.notes), [props.notes])
    const query = useMemo(() => parseNoteQuery(filter), [filter])
    const results = useMemo(() => runNoteQuery(index, query).filter(result => !isNoteDraft(result.doc)), [index, query])

    const active = results.filter(result => !result.doc.archived)
    const archived = results.filter(result => result.doc.archived)
    const pinned = active.filter(result => result.doc.pinned)
    const unpinned = active.filter(result => !result.doc.pinned)

    const groups = GROUPS.map(label => ({
        label,
        results: unpinned.filter(result => dayGroup(result.doc) === label),
    })).filter(group => group.results.length > 0)

    const archivedOnly = /(?:^|\s)is:archived(?:\s|$)/i.test(filter)
    const filterActive = !!filter.trim()
    const hasNeedles = query.needles.length > 0 || query.regex.length > 0

    const writeFilter = (value: string) => {
        const next = new URLSearchParams(queryString)
        value.trim() ? next.set("q", value) : next.delete("q")
        if (next.toString() !== queryString) {
            setParams(next, { replace: true })
        }
    }

    const clear = () => {
        setFilter("")
        writeFilter("")
    }

    const action = {
        icon: icons.plus,
        desc: "Add a new note",
        action: newNote,
    }

    const row = (result: NoteSearchResult) =>
        <NoteSummary
            key={result.doc.id}
            doc={result.doc}
            snippet={hasNeedles ? result.snippet : undefined}
            highlights={hasNeedles ? result.highlights : undefined}
            backlinkCount={(index.backlinks[result.doc.id] || []).length}
            putNote={props.putNote}
        />

    return (
        <Wrapper layout="col">
            <Card title="Notes" actions={[action]} count={active.length || undefined} countLabel="note">
                <div className={styles.filterBar}>
                    <input
                        className={styles.filter}
                        name="note-filter"
                        type="text"
                        value={filter}
                        placeholder="Filter notes…"
                        aria-label="Filter notes"
                        onChange={evt => setFilter(evt.currentTarget.value)}
                        onBlur={() => writeFilter(filter)}
                        onKeyDown={evt => {
                            if (evt.key === "Escape") {
                                evt.preventDefault()
                                clear()
                            }
                        }}
                    />
                    {!!filter &&
                        <button type="button" className={styles.clear} onClick={clear}>Clear</button>
                    }
                    <div className={styles.help} ref={helpRef}>
                        <button
                            type="button"
                            className={styles.helpLink}
                            title="Filter syntax"
                            aria-label="Filter syntax"
                            aria-haspopup="dialog"
                            aria-expanded={helpOpen}
                            aria-controls="note-filter-help"
                            onClick={() => setHelpOpen(open => !open)}
                        >
                            Filter syntax
                        </button>
                        {helpOpen &&
                            <div
                                className={styles.helpPanel}
                                id="note-filter-help"
                                role="dialog"
                                aria-label="Filter syntax"
                            >
                                <div className={styles.helpTitle}>Filter syntax</div>
                                <div className={styles.helpList}>
                                    <code>#topic</code><span>has a topic</span>
                                    <code>is:pinned</code><span>is pinned</span>
                                    <code>is:archived</code><span>is archived</span>
                                    <code>is:orphan</code><span>has no links</span>
                                    <code>is:untagged</code><span>has no topics</span>
                                    <code>has:backlinks</code><span>is linked from another note</span>
                                    <code>title:"text"</code><span>matches the title</span>
                                    <code>link:"text"</code><span>links to a note</span>
                                    <code>updated:&lt;7d</code><span>was edited recently</span>
                                    <code>sort:title</code><span>sorts the list</span>
                                </div>
                                <div className={styles.helpNote}>
                                    Put <code>-</code> before a filter to exclude it.
                                </div>
                            </div>
                        }
                    </div>
                </div>
                {
                    active.length
                        ?
                        <div className={styles.list}>
                            {!!pinned.length &&
                                <div className={styles.group}>
                                    <div className={styles.groupTitle}>Pinned</div>
                                    {pinned.map(row)}
                                </div>
                            }
                            {groups.map(group =>
                                <div key={group.label} className={styles.group}>
                                    <div className={styles.groupTitle}>{group.label}</div>
                                    {group.results.map(row)}
                                </div>
                            )}
                        </div>
                        : archived.length
                            ? <div className={styles.hint}>Archived notes are listed below.</div>
                            : filter.trim()
                                ? <MsgBox emoji="🔍">No notes match this filter.</MsgBox>
                                : <MsgBox emoji="📓">You don't have any active notes!</MsgBox>
                }
            </Card>
            {
                // With a filter on, an Archived section that cannot match
                // anything is just noise (and the empty text would be a lie).
                (!filterActive || !!archived.length || archivedOnly) &&
                <Card
                    key={archivedOnly ? "archived-open" : "archived"}
                    title="Archived"
                    collapsible={!archivedOnly}
                    defaultCollapsed={!archivedOnly}
                    count={archived.length || undefined}
                    countLabel="note"
                >
                    {
                        archived.length
                            ? <div className={styles.list}>{archived.map(row)}</div>
                            : filterActive
                                ? <MsgBox emoji="🗃️">No archived notes match this filter.</MsgBox>
                                : <MsgBox emoji="🗃️">You don't have any archived notes!</MsgBox>
                    }
                </Card>
            }
        </Wrapper>
    )
}
