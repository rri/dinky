import { ReactNode, useMemo, useRef, useState } from "react"
import { useParams } from "react-router-dom"
import { Action } from "../models/Action"
import { Note } from "../models/Note"
import { NoteIndex, buildNoteIndex, findName, findUnlinkedMentions, notePath } from "../models/NoteIndex"
import { setNotePinned, parseNoteContent, composeNoteContent } from "../models/NoteMeta"
import { Topic } from "../models/Topic"
import { Card } from "../views/Card"
import { InfoBox } from "../views/InfoBox"
import { Link } from "../views/Link"
import { MsgBox } from "../views/MsgBox"
import { NoteEditor } from "../views/NoteEditor"
import { noteWhen } from "../views/NoteSummary"
import { Wrapper } from "../views/Wrapper"
import { icons } from "../views/Icon"
import styles from "../styles/NoteDetails.module.css"

interface Props {
    notes: Record<string, Note>,
    killAction: (action: () => void, undo?: boolean) => Action,
    backAction: Action,
    putNote: (id: string, item: Note, tombstone?: boolean) => boolean,
    topics?: Record<string, Topic>,
    newNote?: (template?: string) => string,
}

function Disclosure(props: { label: string, count: number, children: ReactNode }) {
    const [open, setOpen] = useState(props.count > 0)
    return (
        <details
            className={styles.links}
            open={open}
            onToggle={evt => setOpen(evt.currentTarget.open)}
        >
            <summary>{props.label} {props.count}</summary>
            <div className={styles.linkList}>{props.children}</div>
        </details>
    )
}

// Links a mention in another note to this one, once. The body is changed,
// never the note's metadata block.
const linkMention = (source: Note, target: string, names: string[]): Note | undefined => {
    const { meta, body } = parseNoteContent(source.data || "")
    for (const name of names) {
        const at = findName(body, name)
        if (at >= 0) {
            const linked = body.slice(0, at)
                + `[${body.slice(at, at + name.length)}](${notePath(target)})`
                + body.slice(at + name.length)
            return { ...source, data: composeNoteContent(meta, linked) }
        }
    }
    return undefined
}

export function NoteDetails(props: Props) {

    const { id } = useParams()
    const index: NoteIndex = useMemo(() => buildNoteIndex(props.notes), [props.notes])
    const found: boolean = id ? !!props.notes[id] : false
    const item = id ? { ...props.notes[id], id } : undefined
    const doc = id ? index.byId[id] : undefined

    const killAction = props.killAction(() => id && item && found && props.putNote(id, item, !item?.deleted), !!item?.deleted)

    // The editor flushes on blur, but the click that caused the blur still
    // sees the note from before that save. Remember the latest saved copy so
    // pinning or archiving cannot replace newer text with older text.
    const latestRef = useRef<{ id: string, item: Note } | null>(null)
    const latest = () => id && latestRef.current?.id === id ? latestRef.current.item : item

    const pinAction: Action | undefined = id && item && doc
        ? {
            icon: icons.pin,
            desc: doc.pinned ? "Unpin this note" : "Pin this note",
            gray: !doc.pinned,
            action: () => {
                const current = latest()
                if (!current) {
                    return
                }
                const next = { ...current, data: setNotePinned(current.data, !parseNoteContent(current.data).meta.pinned) }
                latestRef.current = { id, item: next }
                props.putNote(id, next)
            },
        }
        : undefined

    const archiveAction: Action | undefined = id && item
        ? {
            icon: item.archive ? icons.unarchive : icons.archive,
            desc: item.archive ? "Make this note active again" : "Archive this note",
            gray: !item.archive,
            action: () => {
                const current = latest()
                if (!current) {
                    return
                }
                const next = { ...current, archive: !current.archive }
                latestRef.current = { id, item: next }
                props.putNote(id, next)
            },
        }
        : undefined

    const backlinks = id ? (index.backlinks[id] || []).filter(link => !index.byId[link.from]?.deleted) : []
    const mentions = id ? findUnlinkedMentions(index, id).filter(mention => !mention.doc.deleted) : []

    const mentionNames = doc
        ? [doc.title, ...(doc.meta.aliases || [])]
            .map(name => name.trim())
            .filter((name, at, all) => !!name && name !== "Untitled note" && all.indexOf(name) === at)
        : []

    const actions: Action[] = [pinAction, archiveAction, killAction, props.backAction]
        .filter((action): action is Action => !!action)

    return (
        <Wrapper layout="col">
            <Card title="Note Details" actions={actions}>
                {
                    item && found && item.deleted
                        ? <InfoBox> Careful! This item is currently in your trash.</InfoBox>
                        : undefined
                }
                {
                    item && found
                        ? <div className={styles.note}>
                            {doc &&
                                <div className={styles.meta}>
                                    <span>{doc.updated ? `Edited ${noteWhen(doc.updated)}` : "Not saved yet"}</span>
                                    {doc.topics.slice(0, 3).map(topic =>
                                        <span key={topic} className={styles.topic}>#{topic}</span>
                                    )}
                                    {!!backlinks.length &&
                                        <span className={styles.count}>{backlinks.length} {backlinks.length === 1 ? "backlink" : "backlinks"}</span>
                                    }
                                </div>
                            }
                            <NoteEditor
                                key={id}
                                id={id!}
                                item={item}
                                index={index}
                                topics={props.topics}
                                putNote={props.putNote}
                                newNote={props.newNote}
                                onSave={saved => latestRef.current = { id: id!, item: saved }}
                            />
                            {
                                !!backlinks.length &&
                                <Disclosure label="Linked from" count={backlinks.length}>
                                    {backlinks.map(link =>
                                        <Link key={link.from} href={notePath(link.from)}>
                                            <div className={styles.linkTitle}>{link.title}</div>
                                            {link.context && <div className={styles.linkContext}>{link.context}</div>}
                                        </Link>
                                    )}
                                </Disclosure>
                            }
                            {
                                !!mentions.length &&
                                <Disclosure label="Mentioned in" count={mentions.length}>
                                    {mentions.map(mention =>
                                        <div key={mention.doc.id} className={styles.mention}>
                                            <Link href={notePath(mention.doc.id)}>
                                                <div className={styles.linkTitle}>{mention.doc.title}</div>
                                                {mention.context && <div className={styles.linkContext}>{mention.context}</div>}
                                            </Link>
                                            <button
                                                type="button"
                                                className={styles.linkAction}
                                                onClick={() => {
                                                    const linked = linkMention(mention.doc.note, id!, mentionNames)
                                                    linked && props.putNote(mention.doc.id, linked)
                                                }}
                                            >Link</button>
                                        </div>
                                    )}
                                </Disclosure>
                            }
                        </div>
                        : <MsgBox emoji="🚫">The note you're looking for cannot be found!</MsgBox>
                }
            </Card>
        </Wrapper >
    )
}
