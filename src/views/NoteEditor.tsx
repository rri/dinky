import { useCallback, useEffect, useMemo, useRef, useState } from "react"
import { Editor, EditorContent, useEditor } from "@tiptap/react"
import StarterKit from "@tiptap/starter-kit"
import Placeholder from "@tiptap/extension-placeholder"
import TaskItem from "@tiptap/extension-task-item"
import { TableCell, TableHeader, TableRow } from "@tiptap/extension-table"
import { Markdown } from "tiptap-markdown"
import { useNavigate } from "react-router-dom"
import { Note } from "../models/Note"
import { NoteDoc, NoteIndex, notePath, sameMarkdown } from "../models/NoteIndex"
import { composeNoteContent, parseNoteContent } from "../models/NoteMeta"
import { Topic } from "../models/Topic"
import { Icon, icons } from "./Icon"
import {
    NoteBulletList,
    NoteImage,
    NoteLink,
    NoteMarkdownAttributes,
    NoteTable,
    NoteTaskList,
    RawMarkdownBlock,
    RawMarkdownInline,
} from "./NoteMarkdown"
import styles from "../styles/NoteEditor.module.css"

interface Props {
    id: string,
    item: Note,
    index: NoteIndex,
    topics?: Record<string, Topic>,
    putNote: (id: string, item: Note, tombstone?: boolean) => boolean,
    newNote?: (template?: string) => string,
    // Tells the page about the latest saved content, so its actions do not
    // overwrite edits that are still inside the editor.
    onSave?: (item: Note) => void,
}

type MenuKind = "slash" | "link" | "topic"

interface Menu {
    kind: MenuKind,
    query: string,
    from: number,
    to: number,
    top: number,
    left: number,
    active: number,
}

interface Format {
    top: number,
    left: number,
    below: boolean,
}

type Pending =
    | { kind: "body", value: string }
    | { kind: "raw", value: string }

type SlashEntry = { kind: "slash", key: string, label: string, hint: string, run: (editor: Editor) => void }

type MenuEntry =
    | SlashEntry
    | { kind: "note", key: string, label: string, hint?: string, id: string, title: string }
    | { kind: "createNote", key: string, label: string, hint: string }
    | { kind: "topic", key: string, label: string, hint: string, name: string }
    | { kind: "createTopic", key: string, label: string, hint: string, name: string }

export const noteEditorExtensions = () => [
    StarterKit.configure({
        heading: { levels: [1, 2, 3, 4, 5, 6] },
        link: false,
        bulletList: false,
    }),
    NoteBulletList,
    NoteLink.configure({
        openOnClick: false,
        autolink: true,
        defaultProtocol: "https",
        linkOnPaste: true,
        HTMLAttributes: { rel: "noopener noreferrer" },
    }),
    NoteTaskList,
    TaskItem.configure({ nested: true }),
    NoteTable.configure({ resizable: false }),
    TableRow,
    TableHeader,
    TableCell,
    NoteImage.configure({ inline: true, allowBase64: true }),
    // After the task list extensions: their parse fix-ups run in this order.
    RawMarkdownInline,
    RawMarkdownBlock,
    NoteMarkdownAttributes,
    Placeholder.configure({
        placeholder: ({ node }) =>
            node.type.name === "heading" && node.attrs.level === 1
                ? "Title"
                : node.type.name === "heading"
                    ? "Heading"
                    : "Start writing…",
    }),
    Markdown.configure({
        html: false,
        tightLists: true,
        bulletListMarker: "-",
        linkify: false,
        breaks: false,
        transformPastedText: true,
        transformCopiedText: true,
    }),
]

const SLASH_ITEMS: SlashEntry[] = [
    {
        kind: "slash", key: "h1", label: "Heading 1", hint: "Section title",
        run: editor => editor.chain().focus().setHeading({ level: 1 }).run(),
    },
    {
        kind: "slash", key: "h2", label: "Heading 2", hint: "Subsection",
        run: editor => editor.chain().focus().setHeading({ level: 2 }).run(),
    },
    {
        kind: "slash", key: "h3", label: "Heading 3", hint: "Detail heading",
        run: editor => editor.chain().focus().setHeading({ level: 3 }).run(),
    },
    {
        kind: "slash", key: "bullet", label: "Bullet list", hint: "Unordered list",
        run: editor => editor.chain().focus().toggleBulletList().run(),
    },
    {
        kind: "slash", key: "ordered", label: "Numbered list", hint: "Ordered list",
        run: editor => editor.chain().focus().toggleOrderedList().run(),
    },
    {
        kind: "slash", key: "task", label: "Checklist", hint: "Tasks inside the note",
        run: editor => editor.chain().focus().toggleTaskList().run(),
    },
    {
        kind: "slash", key: "quote", label: "Quote", hint: "Set text apart",
        run: editor => editor.chain().focus().toggleBlockquote().run(),
    },
    {
        kind: "slash", key: "code", label: "Code block", hint: "Monospaced block",
        run: editor => editor.chain().focus().toggleCodeBlock().run(),
    },
    {
        kind: "slash", key: "table", label: "Table", hint: "Three columns",
        run: editor => editor.chain().focus().insertTable({ rows: 3, cols: 3, withHeaderRow: true }).run(),
    },
    {
        kind: "slash", key: "divider", label: "Divider", hint: "Horizontal rule",
        run: editor => editor.chain().focus().setHorizontalRule().run(),
    },
]

const normalizeBody = (value: string): string => {
    const text = (value || "").replace(/\r\n/g, "\n")
    if (!text.trim() || /^#\s*$/.test(text.trim())) {
        return ""
    }
    return text.replace(/\s+$/, "")
}

const emptyDocument = () => ({
    type: "doc",
    content: [
        { type: "heading", attrs: { level: 1 } },
        { type: "paragraph" },
    ],
})

const editorContent = (body: string): any => body ? body : emptyDocument()

const plainWords = (body: string): number =>
    body
        .replace(/```[\s\S]*?```/g, " ")
        .replace(/[#>*_`~[\]()!]/g, " ")
        .split(/\s+/)
        .filter(word => !!word)
        .length

const unique = <T,>(values: T[]): T[] => values.filter((value, index) => values.indexOf(value) === index)

// tiptap-markdown adds its storage at runtime; its types do not augment
// Tiptap's Storage interface.
const markdownOf = (editor: Editor): string =>
    (editor.storage as any).markdown.getMarkdown()

// Whether the editor is still usable. useEditor destroys an editor whose
// component has not run its effects within a tick of rendering (and makes a
// new one), so an effect can be handed an editor that is already destroyed:
// its storage and commands are gone. (`isDestroyed` cannot tell: it is also
// true while the editor is merely unmounted, as in the Markdown view.)
const isLive = (editor: Editor | null): editor is Editor =>
    !!editor && !!(editor.storage as any).markdown

// A quiet WYSIWYG surface over the note's Markdown. The Markdown string stays
// canonical; the editor only reads and writes it.
export function NoteEditor(props: Props) {
    const navigate = useNavigate()
    const initialBody = props.item.data ? normalizeBody(parseNoteContent(props.item.data).body) : ""
    const initialBodyRef = useRef(initialBody)
    const bodyRef = useRef(initialBody)
    const itemRef = useRef(props.item)
    const idRef = useRef(props.id)
    const putNoteRef = useRef(props.putNote)
    const newNoteRef = useRef(props.newNote)
    const onSaveRef = useRef(props.onSave)
    const sourceRef = useRef(false)
    const sourceValueRef = useRef(props.item.data || "")
    const lastSavedDataRef = useRef(props.item.data || "")
    const pendingRef = useRef<Pending | null>(null)
    const debounceRef = useRef<ReturnType<typeof setTimeout>>()
    const maxWaitRef = useRef<ReturnType<typeof setTimeout>>()
    const aliveRef = useRef(true)
    const mountedRef = useRef(true)
    const editorRef = useRef<Editor | null>(null)
    const menuRef = useRef<Menu | null>(null)
    const menuEntriesRef = useRef<MenuEntry[]>([])
    const applyEntryRef = useRef<(menu: Menu, entry: MenuEntry) => boolean>(() => false)

    const [body, setBody] = useState(initialBody)
    const [sourceValue, setSourceValue] = useState(sourceValueRef.current)
    const [source, setSource] = useState(false)
    const [unsupported, setUnsupported] = useState(false)
    const [status, setStatus] = useState(props.item.created ? "Saved" : "New note")
    const [menu, setMenu] = useState<Menu | null>(null)
    const [format, setFormat] = useState<Format | null>(null)

    itemRef.current = props.item
    idRef.current = props.id
    putNoteRef.current = props.putNote
    newNoteRef.current = props.newNote
    onSaveRef.current = props.onSave
    sourceRef.current = source
    menuRef.current = menu

    const extensions = useMemo(() => noteEditorExtensions(), [])

    // The rich editor saves a body and keeps its metadata; source mode saves
    // the whole Markdown string, frontmatter included.
    const save = useCallback((pending: Pending) => {
        const current = itemRef.current
        if (!current) {
            return
        }
        const data = pending.kind === "raw"
            ? (pending.value || "").replace(/\r\n/g, "\n")
            : composeNoteContent(
                parseNoteContent(current.data || "").meta,
                normalizeBody(pending.value),
            )
        if (!data.trim()) {
            lastSavedDataRef.current = ""
            const empty = { ...current, data: "" }
            itemRef.current = empty
            // putNote keeps an unsaved draft in memory (see App.putNote), so
            // clearing the editor does not tear the note out from under it.
            putNoteRef.current(idRef.current, empty)
            onSaveRef.current && onSaveRef.current(empty)
            aliveRef.current && setStatus(current.created ? "Saved" : "New note")
            return
        }
        if (data === lastSavedDataRef.current) {
            aliveRef.current && setStatus("Saved")
            return
        }
        lastSavedDataRef.current = data
        const saved = { ...current, data }
        itemRef.current = saved
        putNoteRef.current(idRef.current, saved)
        onSaveRef.current && onSaveRef.current(saved)
        aliveRef.current && setStatus("Saved")
    }, [])

    const flush = useCallback(() => {
        if (debounceRef.current) {
            clearTimeout(debounceRef.current)
            debounceRef.current = undefined
        }
        if (maxWaitRef.current) {
            clearTimeout(maxWaitRef.current)
            maxWaitRef.current = undefined
        }
        const pending = pendingRef.current
        pendingRef.current = null
        if (pending !== null) {
            save(pending)
        }
    }, [save])

    const scheduleSave = useCallback((kind: Pending["kind"], value: string) => {
        pendingRef.current = { kind, value }
        aliveRef.current && setStatus("Unsaved changes")
        if (debounceRef.current) {
            clearTimeout(debounceRef.current)
        }
        debounceRef.current = setTimeout(flush, 750)
        if (!maxWaitRef.current) {
            maxWaitRef.current = setTimeout(flush, 4000)
        }
    }, [flush])

    const flushRef = useRef(flush)
    flushRef.current = flush

    const slashEntries = (query: string): MenuEntry[] => {
        const q = query.trim().toLowerCase()
        return SLASH_ITEMS.filter(entry => !q || entry.label.toLowerCase().includes(q) || entry.hint.toLowerCase().includes(q))
    }

    const noteMatches = (query: string): NoteDoc[] => {
        const q = query.trim().toLowerCase()
        return props.index.docs
            .filter(doc => !doc.deleted && doc.id !== props.id)
            .filter(doc => !q
                || doc.title.toLowerCase().includes(q)
                || (doc.meta.aliases || []).some(alias => alias.toLowerCase().includes(q)))
            .sort((a, b) => {
                const aStart = q && a.title.toLowerCase().startsWith(q) ? 0 : 1
                const bStart = q && b.title.toLowerCase().startsWith(q) ? 0 : 1
                return aStart - bStart || a.title.localeCompare(b.title)
            })
            .slice(0, 6)
    }

    const topicNames = (query: string): string[] => {
        const q = query.trim().toLowerCase()
        const names = Object.values(props.topics || {})
            .filter(topic => !!topic && !topic.deleted && !!topic.data)
            .map(topic => topic.data.replace(/^#/, "").trim())
            .filter(name => !!name)
        return unique(names)
            .filter(name => !q || name.toLowerCase().includes(q))
            .sort((a, b) => a.localeCompare(b))
            .slice(0, 6)
    }

    const entriesFor = (current: Menu): MenuEntry[] => {
        if (current.kind === "slash") {
            return slashEntries(current.query)
        }
        if (current.kind === "link") {
            const entries: MenuEntry[] = noteMatches(current.query).map(doc => ({
                kind: "note",
                key: doc.id,
                label: doc.title,
                hint: doc.excerpt ? doc.excerpt.slice(0, 70) : undefined,
                id: doc.id,
                title: doc.title,
            }))
            const title = current.query.trim()
            if (title && newNoteRef.current) {
                entries.push({
                    kind: "createNote",
                    key: "create-note",
                    label: `Create note “${title}”`,
                    hint: "Link to a new note",
                })
            }
            return entries
        }
        const entries: MenuEntry[] = topicNames(current.query).map(name => ({
            kind: "topic",
            key: name,
            label: `#${name}`,
            hint: "Topic",
            name,
        }))
        const name = current.query.trim().replace(/^#/, "")
        if (name) {
            entries.push({
                kind: "createTopic",
                key: "create-topic",
                label: `Create #${name}`,
                hint: "Add this topic when the note is saved",
                name,
            })
        }
        return entries
    }

    const menuEntries = menu ? entriesFor(menu) : []
    menuEntriesRef.current = menuEntries

    const insertNoteLink = (current: Menu, targetId: string, title: string) => {
        const editor = editorRef.current
        if (!editor) {
            return
        }
        editor.chain()
            .focus()
            .deleteRange({ from: current.from, to: current.to })
            .insertContent({
                type: "text",
                text: title,
                marks: [{ type: "link", attrs: { href: notePath(targetId) } }],
            })
            .unsetMark("link")
            .insertContent(" ")
            .run()
        setMenu(null)
    }

    const insertTopic = (current: Menu, name: string) => {
        const editor = editorRef.current
        if (!editor) {
            return
        }
        editor.chain()
            .focus()
            .deleteRange({ from: current.from, to: current.to })
            .insertContent(`#${name} `)
            .run()
        setMenu(null)
    }

    const applyEntry = (current: Menu, entry: MenuEntry): boolean => {
        const editor = editorRef.current
        if (!editor) {
            return false
        }
        switch (entry.kind) {
            case "slash":
                editor.chain().focus().deleteRange({ from: current.from, to: current.to }).run()
                entry.run(editor)
                setMenu(null)
                return true
            case "note":
                insertNoteLink(current, entry.id, entry.title)
                return true
            case "createNote": {
                const title = current.query.trim()
                const newId = newNoteRef.current ? newNoteRef.current(`# ${title}\n`) : ""
                if (!newId) {
                    return false
                }
                putNoteRef.current(newId, { data: `# ${title}\n` })
                insertNoteLink(current, newId, title)
                return true
            }
            case "topic":
            case "createTopic":
                insertTopic(current, entry.name)
                return true
        }
        return false
    }
    applyEntryRef.current = applyEntry

    const positionFor = (editor: Editor, position: number): { top: number, left: number } => {
        try {
            const coords = editor.view.coordsAtPos(position)
            return {
                top: Math.min(coords.bottom + 6, (window.innerHeight || 800) - 280),
                left: Math.min(Math.max(coords.left, 10), (window.innerWidth || 800) - 300),
            }
        } catch (e) {
            return { top: 80, left: 20 }
        }
    }

    const detectMenu = (editor: Editor) => {
        const { from, $from } = editor.state.selection
        const before = $from.parent.textBetween(0, $from.parentOffset, undefined, "\ufffc")

        const link = /\[\[([^\]\n]*)$/.exec(before)
        if (link) {
            const position = positionFor(editor, from)
            setMenu(prev => ({
                kind: "link",
                query: link[1],
                from: from - link[0].length,
                to: from,
                top: position.top,
                left: position.left,
                active: prev && prev.kind === "link" && prev.query === link[1] ? prev.active : 0,
            }))
            return
        }

        const slash = /^\/([a-zA-Z]*)$/.exec(before)
        if (slash && $from.parent.type.name === "paragraph") {
            const position = positionFor(editor, from)
            setMenu(prev => ({
                kind: "slash",
                query: slash[1],
                from: $from.start(),
                to: from,
                top: position.top,
                left: position.left,
                active: prev && prev.kind === "slash" && prev.query === slash[1] ? prev.active : 0,
            }))
            return
        }

        const topic = /(?:^|\s)#([a-zA-Z][a-zA-Z0-9-]*)$/.exec(before)
        if (topic) {
            const position = positionFor(editor, from)
            setMenu(prev => ({
                kind: "topic",
                query: topic[1],
                from: from - topic[0].length + (topic[0].startsWith("#") ? 0 : 1),
                to: from,
                top: position.top,
                left: position.left,
                active: prev && prev.kind === "topic" && prev.query === topic[1] ? prev.active : 0,
            }))
            return
        }

        setMenu(prev => prev ? null : prev)
    }

    const updateFormat = (editor: Editor) => {
        if (editor.state.selection.empty) {
            setFormat(prev => prev ? null : prev)
            return
        }
        const selection = window.getSelection()
        if (!selection || selection.rangeCount === 0 || selection.isCollapsed) {
            setFormat(prev => prev ? null : prev)
            return
        }
        const rect = selection.getRangeAt(0).getBoundingClientRect()
        if (!rect || (!rect.width && !rect.height)) {
            setFormat(prev => prev ? null : prev)
            return
        }
        const below = rect.top < 60
        setFormat({
            top: below ? rect.bottom + 8 : rect.top - 8,
            left: Math.min(Math.max(rect.left + rect.width / 2, 100), (window.innerWidth || 800) - 100),
            below,
        })
    }

    const handleUpdate = (editor: Editor) => {
        const markdown = normalizeBody(markdownOf(editor))
        bodyRef.current = markdown
        setBody(markdown)
        scheduleSave("body", markdown)
        detectMenu(editor)
    }

    const handleSelectionUpdate = (editor: Editor) => {
        updateFormat(editor)
        detectMenu(editor)
    }

    const editor = useEditor({
        extensions,
        content: editorContent(initialBodyRef.current),
        editorProps: {
            attributes: {
                class: styles.prose,
                spellcheck: "false",
                "aria-label": "Note content",
            },
            handleKeyDown: (_view, event) => {
                const current = menuRef.current
                if (!current) {
                    return false
                }
                const entries = menuEntriesRef.current
                if (event.key === "Escape") {
                    event.preventDefault()
                    setMenu(null)
                    return true
                }
                if (entries.length && (event.key === "ArrowDown" || event.key === "ArrowUp")) {
                    event.preventDefault()
                    const delta = event.key === "ArrowDown" ? 1 : -1
                    setMenu(prev => prev ? {
                        ...prev,
                        active: (Math.min(prev.active, entries.length - 1) + delta + entries.length) % entries.length,
                    } : prev)
                    return true
                }
                if (event.key === "Enter") {
                    const entry = entries[Math.min(current.active, entries.length - 1)]
                    if (entry) {
                        event.preventDefault()
                        applyEntryRef.current(current, entry)
                        return true
                    }
                    setMenu(null)
                }
                return false
            },
            handleDOMEvents: {
                click: (_view, event) => {
                    const target = event.target as HTMLElement | null
                    const anchor = target?.closest("a")
                    const mouse = event as MouseEvent
                    if (!anchor || (!mouse.metaKey && !mouse.ctrlKey && !mouse.altKey)) {
                        return false
                    }
                    const href = anchor.getAttribute("href")
                    if (!href) {
                        return false
                    }
                    event.preventDefault()
                    if (href.startsWith("/") && !href.startsWith("//")) {
                        navigate(href)
                    } else {
                        window.open(href, "_blank", "noopener,noreferrer")
                    }
                    return true
                },
            },
        },
        onUpdate: ({ editor }) => handleUpdate(editor),
        onSelectionUpdate: ({ editor }) => handleSelectionUpdate(editor),
        onBlur: () => {
            flushRef.current()
            setMenu(null)
            setFormat(null)
        },
    }, []) // eslint-disable-line react-hooks/exhaustive-deps

    editorRef.current = editor

    useEffect(() => {
        if (!isLive(editor)) {
            return
        }
        const generated = normalizeBody(markdownOf(editor))
        if (!sameMarkdown(initialBodyRef.current, generated)) {
            setUnsupported(true)
            setSource(true)
            sourceRef.current = true
        }
    }, [editor])

    useEffect(() => {
        itemRef.current = props.item
        const external = normalizeBody(parseNoteContent(props.item.data || "").body)
        if (external === bodyRef.current) {
            lastSavedDataRef.current = props.item.data || ""
            onSaveRef.current && onSaveRef.current(props.item)
            return
        }
        if (sourceRef.current || pendingRef.current !== null || editor?.isFocused) {
            return
        }
        bodyRef.current = external
        setBody(external)
        setStatus("Saved")
        if (isLive(editor)) {
            editor.commands.setContent(editorContent(external), { emitUpdate: false })
        }
        lastSavedDataRef.current = props.item.data || ""
        onSaveRef.current && onSaveRef.current(props.item)
    }, [props.item, editor])

    useEffect(() => {
        aliveRef.current = true
        mountedRef.current = true
        const pagehide = () => flushRef.current()
        const visibility = () => {
            if (document.visibilityState === "hidden") {
                flushRef.current()
            }
        }
        window.addEventListener("pagehide", pagehide)
        document.addEventListener("visibilitychange", visibility)
        return () => {
            aliveRef.current = false
            mountedRef.current = false
            window.removeEventListener("pagehide", pagehide)
            document.removeEventListener("visibilitychange", visibility)
            flushRef.current()

            // An empty note has nothing left to keep: discard it when the
            // editor closes. In development React briefly remounts effects;
            // the check keeps StrictMode from deleting the note the editor is
            // still using. putNote settles a saved note into the trash and
            // removes a never-saved draft.
            const current = itemRef.current
            const id = idRef.current
            if (current && !current.data?.trim()) {
                setTimeout(() => {
                    if (!mountedRef.current) {
                        putNoteRef.current(id, { ...current, data: "" }, true)
                    }
                }, 0)
            }
        }
    }, [])

    const changeSource = (value: string) => {
        sourceValueRef.current = value
        setSourceValue(value)
        scheduleSave("raw", value)
        setMenu(null)
        setFormat(null)
    }

    const toggleSource = () => {
        if (!isLive(editor)) {
            return
        }
        if (!source) {
            flushRef.current()
            const data = itemRef.current.data || ""
            sourceValueRef.current = data
            setSourceValue(data)
            setMenu(null)
            setFormat(null)
            setSource(true)
            sourceRef.current = true
            return
        }
        const raw = sourceValueRef.current
        const normalized = normalizeBody(parseNoteContent(raw).body)
        editor.commands.setContent(editorContent(normalized), { emitUpdate: false })
        const generated = normalizeBody(markdownOf(editor))
        if (!sameMarkdown(normalized, generated)) {
            setUnsupported(true)
            return
        }
        // Keep any frontmatter the source view changed before switching back.
        save({ kind: "raw", value: raw })
        setUnsupported(false)
        setSource(false)
        sourceRef.current = false
        bodyRef.current = normalized
        setBody(normalized)
    }

    const runFormat = (action: () => void) => {
        action()
        setFormat(prev => prev ? { ...prev } : prev)
    }

    const editLink = () => {
        if (!editor) {
            return
        }
        const previous = editor.getAttributes("link").href || ""
        const input = window.prompt("Link URL", previous)
        if (input === null) {
            return
        }
        if (!input.trim()) {
            editor.chain().focus().extendMarkRange("link").unsetLink().run()
            return
        }
        const href = /^(?:[a-z][a-z0-9+.-]*:|\/|#)/i.test(input.trim())
            ? input.trim()
            : `https://${input.trim()}`
        editor.chain().focus().extendMarkRange("link").setLink({ href }).run()
    }

    const formatButton = (label: string, active: boolean, action: () => void, title: string) =>
        <button
            type="button"
            className={[styles.formatButton, active ? styles.formatActive : ""].join(" ")}
            title={title}
            aria-label={title}
            aria-pressed={active}
            onMouseDown={evt => evt.preventDefault()}
            onClick={() => runFormat(action)}
        >{label}</button>

    const menuElement = menu && !source
        ? <div
            className={styles.menu}
            style={{ top: menu.top, left: menu.left }}
            role="listbox"
            aria-label={menu.kind === "slash" ? "Insert block" : menu.kind === "link" ? "Link a note" : "Choose a topic"}
        >
            <div className={styles.menuLabel}>
                {menu.kind === "slash" ? "Insert block" : menu.kind === "link" ? "Link a note" : "Topic"}
            </div>
            {menuEntries.length
                ? menuEntries.map((entry, index) =>
                    <button
                        key={entry.key}
                        type="button"
                        role="option"
                        aria-selected={index === Math.min(menu.active, menuEntries.length - 1)}
                        className={[styles.menuItem, index === Math.min(menu.active, menuEntries.length - 1) ? styles.menuItemActive : ""].join(" ")}
                        onMouseDown={evt => evt.preventDefault()}
                        onClick={() => applyEntry(menu, entry)}
                    >
                        <span className={styles.menuTitle}>{entry.label}</span>
                        <span className={styles.menuHint}>{entry.hint}</span>
                    </button>
                )
                : <div className={styles.menuEmpty}>No matches</div>
            }
        </div>
        : null

    const formatElement = format && !source
        ? <div
            className={[styles.format, format.below ? styles.formatBelow : ""].join(" ")}
            style={{ top: format.top, left: format.left }}
        >
            {formatButton("B", !!editor?.isActive("bold"), () => editor?.chain().focus().toggleBold().run(), "Bold")}
            {formatButton("I", !!editor?.isActive("italic"), () => editor?.chain().focus().toggleItalic().run(), "Italic")}
            {formatButton("S", !!editor?.isActive("strike"), () => editor?.chain().focus().toggleStrike().run(), "Strikethrough")}
            {formatButton("<>", !!editor?.isActive("code"), () => editor?.chain().focus().toggleCode().run(), "Inline code")}
            <button
                type="button"
                className={[styles.formatButton, editor?.isActive("link") ? styles.formatActive : ""].join(" ")}
                title="Link"
                aria-label="Link"
                onMouseDown={evt => evt.preventDefault()}
                onClick={() => runFormat(editLink)}
            ><Icon icon={icons.link} /></button>
        </div>
        : null

    const words = source ? plainWords(parseNoteContent(sourceValue).body) : plainWords(body)

    return (
        <div className={styles.main}>
            <div className={styles.surface}>
                {
                    source
                        ? <textarea
                            className={styles.source}
                            value={sourceValue}
                            spellCheck={false}
                            placeholder="Write Markdown…"
                            aria-label="Note Markdown source"
                            onChange={evt => changeSource(evt.currentTarget.value)}
                            onBlur={() => flushRef.current()}
                        />
                        : <EditorContent editor={editor} />
                }
            </div>
            {
                unsupported &&
                <div className={styles.notice}>
                    This note uses Markdown the rich editor cannot preserve, so it is shown as source.
                </div>
            }
            <div className={styles.footer}>
                <span className={styles.status}>{status}</span>
                <span>{words} {words === 1 ? "word" : "words"}</span>
                <button type="button" className={styles.toggle} onClick={toggleSource}>
                    <Icon icon={icons.source} />
                    {source ? "Rich text" : "Markdown"}
                </button>
            </div>
            {formatElement}
            {menuElement}
        </div>
    )
}
