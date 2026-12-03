import { useNavigate } from "react-router-dom"
import { Note } from "../models/Note"
import { NoteDoc, notePath } from "../models/NoteIndex"
import { setNotePinned } from "../models/NoteMeta"
import { Icon, icons } from "./Icon"
import { Highlight } from "./Highlight"
import styles from "../styles/NoteSummary.module.css"

interface Props {
    doc: NoteDoc,
    putNote: (id: string, item: Note, tombstone?: boolean) => boolean,
    snippet?: string,
    highlights?: string[],
    returnURL?: string,
    onOpen?: () => void,
    showActions?: boolean,
    backlinkCount?: number,
}

const DAY = 24 * 60 * 60 * 1000

const startOfDay = (date: Date): number =>
    new Date(date.getFullYear(), date.getMonth(), date.getDate()).getTime()

// "9:14 AM", "Yesterday", "Mon", "Mar 3", or a year for older notes.
export function noteWhen(value?: string): string {
    if (!value) {
        return ""
    }
    const date = new Date(value)
    if (Number.isNaN(date.getTime())) {
        return ""
    }
    const now = new Date()
    const days = Math.round((startOfDay(now) - startOfDay(date)) / DAY)
    if (days === 0) {
        return date.toLocaleTimeString([], { hour: "numeric", minute: "2-digit" })
    }
    if (days === 1) {
        return "Yesterday"
    }
    if (days > 1 && days < 7) {
        return date.toLocaleDateString([], { weekday: "short" })
    }
    if (date.getFullYear() === now.getFullYear()) {
        return date.toLocaleDateString([], { month: "short", day: "numeric" })
    }
    return date.toLocaleDateString([], { month: "short", day: "numeric", year: "numeric" })
}

export function NoteSummary(props: Props) {
    const navigate = useNavigate()
    const doc = props.doc
    const highlights = props.highlights || []

    const open = () => {
        props.onOpen && props.onOpen()
        if (props.returnURL) {
            navigate(props.returnURL)
        }
        navigate(notePath(doc.id))
    }

    const togglePin = () => {
        props.putNote(doc.id, {
            ...doc.note,
            data: setNotePinned(doc.note.data, !doc.pinned),
        })
    }

    const toggleArchive = () => {
        props.putNote(doc.id, { ...doc.note, archive: !doc.archived })
    }

    return (
        <div
            className={[styles.main, props.showActions !== false ? styles.withActions : ""].join(" ")}
            role="link"
            tabIndex={0}
            aria-label={`Open note: ${doc.title}`}
            onClick={open}
            onKeyDown={evt => {
                if (evt.target !== evt.currentTarget) {
                    return
                }
                if (evt.key === "Enter" || evt.key === " ") {
                    evt.preventDefault()
                    open()
                }
            }}
        >
            <div className={styles.titleRow}>
                {doc.pinned && <Icon icon={icons.pin} desc="Pinned" />}
                <div className={styles.title}>
                    <Highlight text={doc.title} terms={highlights} />
                </div>
                {props.showActions !== false &&
                    <div className={styles.actions} onClick={evt => evt.stopPropagation()}>
                        <button
                            type="button"
                            className={styles.action}
                            title={doc.pinned ? "Unpin this note" : "Pin this note"}
                            aria-label={doc.pinned ? "Unpin this note" : "Pin this note"}
                            onClick={togglePin}
                        >
                            <Icon icon={icons.pin} />
                        </button>
                        <button
                            type="button"
                            className={styles.action}
                            title={doc.archived ? "Make this note active again" : "Archive this note"}
                            aria-label={doc.archived ? "Make this note active again" : "Archive this note"}
                            onClick={toggleArchive}
                        >
                            <Icon icon={doc.archived ? icons.unarchive : icons.archive} />
                        </button>
                    </div>
                }
            </div>
            {props.snippet !== undefined
                ? !!props.snippet &&
                <div className={styles.snippet}>
                    <Highlight text={props.snippet} terms={highlights} />
                </div>
                : doc.excerpt &&
                <div className={styles.snippet}>
                    <Highlight text={doc.excerpt} terms={highlights} />
                </div>
            }
            <div className={styles.meta}>
                <span>{noteWhen(doc.updated || doc.created)}</span>
                {doc.topics.slice(0, 2).map(topic =>
                    <span key={topic} className={styles.topic}>#{topic}</span>
                )}
                {doc.topics.length > 2 && <span>+{doc.topics.length - 2}</span>}
                {!!props.backlinkCount &&
                    <span className={styles.backlinks} title={`${props.backlinkCount} backlinks`}>
                        <Icon icon={icons.link} />
                        {props.backlinkCount}
                    </span>
                }
                {doc.words > 0 && <span>{doc.words} {doc.words === 1 ? "word" : "words"}</span>}
            </div>
        </div>
    )
}
