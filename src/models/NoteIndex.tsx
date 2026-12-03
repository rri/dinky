import { remark } from "remark"
import remarkGfm from "remark-gfm"
import { Note } from "./Note"
import { NoteMeta, parseNoteContent } from "./NoteMeta"

export interface NoteLink {
    // The linked note, when the link points at /notes/<id> or a wiki link
    // resolved by title/alias.
    targetId?: string,
    // A [[wiki link]] before it has been resolved.
    wikiTitle?: string,
    text: string,
    context: string,
}

export interface Backlink {
    from: string,
    title: string,
    context: string,
}

export interface NoteDoc {
    id: string,
    note: Note,
    meta: NoteMeta,
    body: string,
    title: string,
    plain: string,
    excerpt: string,
    headings: string[],
    topics: string[],
    links: NoteLink[],
    words: number,
    pinned: boolean,
    archived: boolean,
    deleted: boolean,
    created?: string,
    updated?: string,
}

export interface NoteIndex {
    docs: NoteDoc[],
    byId: Record<string, NoteDoc>,
    backlinks: Record<string, Backlink[]>,
}

const TOPIC = /#([a-zA-Z][a-zA-Z0-9-]*\w)/g
const WIKI_LINK = /\[\[([^\]\n]+)\]\]/g
const NOTE_PATH = /^(?:\/|https?:\/\/dinky\.dev\/)notes\/([^/?#]+)/i

const timeOf = (value?: string): number => {
    if (!value) {
        return 0
    }
    const time = Date.parse(value)
    return Number.isNaN(time) ? 0 : time
}

const normalizeTitle = (value: string): string =>
    value.trim().toLowerCase().replace(/\s+/g, " ")

const stripHtml = (value: string): string => value.replace(/<[^>]*>/g, " ")

// Plain text of an mdast node, without Markdown punctuation.
const textOf = (node: any): string => {
    if (!node) {
        return ""
    }
    switch (node.type) {
        case "text":
        case "inlineCode":
        case "code":
            return node.value || ""
        case "html":
            return stripHtml(node.value || "")
        case "image":
            return node.alt || ""
        case "break":
            return "\n"
        default:
            return node.children ? node.children.map(textOf).join("") : ""
    }
}

// Text of each block, so paragraphs do not run into each other in the index.
const blocksOf = (node: any): string[] => {
    if (!node) {
        return []
    }
    switch (node.type) {
        case "root":
        case "blockquote":
        case "footnoteDefinition":
        case "definition":
            return (node.children || []).flatMap(blocksOf)
        case "list":
            return (node.children || []).flatMap(blocksOf)
        case "listItem":
            return (node.children || []).flatMap(blocksOf)
        case "table":
            return (node.children || []).flatMap(blocksOf)
        case "tableRow":
            return (node.children || []).flatMap(blocksOf)
        case "heading":
        case "paragraph":
        case "tableCell":
            return [textOf(node)]
        case "code":
            return [node.value || ""]
        case "html":
            return [stripHtml(node.value || "")]
        case "thematicBreak":
        case "image":
            return []
        default:
            return node.children ? node.children.flatMap(blocksOf) : []
    }
}

const contextOf = (text: string, max: number = 220): string => {
    const cleaned = text.replace(/\s+/g, " ").trim()
    if (cleaned.length <= max) {
        return cleaned
    }
    return cleaned.slice(0, max - 1).trimEnd() + "…"
}

const collectLinks = (node: any, links: NoteLink[], context?: string) => {
    if (!node) {
        return
    }
    const blockTypes = ["paragraph", "heading", "blockquote", "listItem", "tableCell"]
    const nextContext = blockTypes.includes(node.type) ? contextOf(textOf(node)) : context

    if (node.type === "link") {
        const text = textOf(node).trim()
        const url = node.url || ""
        const match = NOTE_PATH.exec(url)
        links.push({
            targetId: match ? match[1] : undefined,
            text: text || url,
            context: nextContext || text,
        })
    }

    if (node.type === "text") {
        const value = node.value || ""
        WIKI_LINK.lastIndex = 0
        let match: RegExpExecArray | null
        while ((match = WIKI_LINK.exec(value)) !== null) {
            links.push({
                wikiTitle: match[1].trim(),
                text: match[1].trim(),
                context: nextContext || contextOf(value),
            })
        }
    }

    if (node.children) {
        node.children.forEach((child: any) => collectLinks(child, links, nextContext))
    }
}

interface NoteContent {
    meta: NoteMeta,
    body: string,
    title: string,
    plain: string,
    excerpt: string,
    headings: string[],
    topics: string[],
    links: NoteLink[],
    words: number,
}

// Parsing Markdown is the expensive part of the index. The cache keeps the
// content derived from a note's data string, so autosaving one note does not
// reparse every other note. Links are copied out before resolution because
// the index fills in their targets.
const contentCache = new Map<string, NoteContent>()
const CACHE_LIMIT = 500
const CACHE_CHAR_LIMIT = 2_000_000
let cachedChars = 0

const remember = (data: string, content: NoteContent): NoteContent => {
    if (data.length > CACHE_CHAR_LIMIT) {
        return content
    }
    contentCache.set(data, content)
    cachedChars += data.length
    while (contentCache.size > CACHE_LIMIT || cachedChars > CACHE_CHAR_LIMIT) {
        const oldest = contentCache.keys().next().value
        if (oldest === undefined) {
            break
        }
        contentCache.delete(oldest)
        cachedChars -= oldest.length
    }
    return content
}

const contentOf = (data: string): NoteContent => {
    const cached = contentCache.get(data)
    if (cached) {
        contentCache.delete(data)
        contentCache.set(data, cached)
        return cached
    }

    const { meta, body } = parseNoteContent(data || "")
    const tree: any = remark().use(remarkGfm).parse(body)
    const blocks = blocksOf(tree).map(text => text.replace(/\s+/g, " ").trim()).filter(text => !!text)
    const plain = blocks.join("\n")

    const headings = (tree.children || [])
        .filter((node: any) => node.type === "heading")
        .map((node: any) => textOf(node).trim())
        .filter((text: string) => !!text)

    // The first H1 is the title. Older notes may not have one, so the first
    // non-empty block is used instead of rewriting their content.
    const firstHeading = (tree.children || []).find((node: any) => node.type === "heading" && node.depth === 1)
    const title = (firstHeading ? textOf(firstHeading) : blocks[0] || "").trim() || "Untitled note"

    const rest = plain.startsWith(title) ? plain.slice(title.length) : plain
    const excerpt = rest.replace(/\s+/g, " ").trim().slice(0, 200)
    const words = plain.split(/\s+/).filter(word => !!word).length

    const topics: string[] = []
    TOPIC.lastIndex = 0
    let topicMatch: RegExpExecArray | null
    while ((topicMatch = TOPIC.exec(plain)) !== null) {
        const topic = topicMatch[1]
        if (!topics.includes(topic)) {
            topics.push(topic)
        }
    }

    const links: NoteLink[] = []
    collectLinks(tree, links)

    return remember(data, { meta, body, title, plain, excerpt, headings, topics, links, words })
}

const buildDoc = (id: string, note: Note): NoteDoc => {
    const content = contentOf(note.data || "")
    return {
        id,
        note,
        ...content,
        links: content.links.map(link => ({ ...link })),
        pinned: !!content.meta.pinned,
        archived: !!note.archive,
        deleted: !!note.deleted,
        created: note.created,
        updated: note.updated,
    }
}

// Builds the in-memory index used by the note list, search, queries, and
// backlinks. It is derived state: never persist it, and never sync it.
export function buildNoteIndex(notes: Record<string, Note>): NoteIndex {
    const docs = Object.entries(notes || {})
        .filter(([, note]) => !!note)
        .map(([id, note]) => buildDoc(id, note))
        .sort((a, b) => timeOf(b.updated || b.created) - timeOf(a.updated || a.created))

    const byId: Record<string, NoteDoc> = {}
    docs.forEach(doc => byId[doc.id] = doc)
    const backlinks: Record<string, Backlink[]> = {}
    docs.forEach(doc => backlinks[doc.id] = [])

    const byTitle: Record<string, string> = {}
    docs.forEach(doc => {
        if (doc.deleted) {
            return
        }
        [doc.title, ...(doc.meta.aliases || [])].forEach(title => {
            const key = normalizeTitle(title)
            if (key && !byTitle[key]) {
                byTitle[key] = doc.id
            }
        })
    })

    docs.forEach(doc => {
        doc.links.forEach(link => {
            if (!link.targetId && link.wikiTitle) {
                link.targetId = byTitle[normalizeTitle(link.wikiTitle)]
            }
            if (!link.targetId || link.targetId === doc.id) {
                return
            }
            const target = byId[link.targetId]
            if (!target || doc.deleted || target.deleted) {
                return
            }
            const list = backlinks[link.targetId]
            if (!list.some(item => item.from === doc.id)) {
                list.push({
                    from: doc.id,
                    title: doc.title,
                    context: link.context || target.title,
                })
            }
        })
    })

    return { docs, byId, backlinks }
}

const isWordChar = (value: string): boolean => /[a-z0-9]/i.test(value)

// Finds a title or alias in plain text without matching inside another word,
// so "Note" does not match "Notebook".
export function findName(text: string, name: string): number {
    const haystack = text.toLowerCase()
    const needle = name.toLowerCase()
    if (!needle) {
        return -1
    }
    let at = haystack.indexOf(needle)
    while (at >= 0) {
        const before = at > 0 ? haystack[at - 1] : ""
        const after = haystack[at + needle.length] || ""
        if (!isWordChar(before) && !isWordChar(after)) {
            return at
        }
        at = haystack.indexOf(needle, at + 1)
    }
    return -1
}

const mentionContext = (text: string, index: number, length: number): string => {
    let start = Math.max(0, index - 70)
    let end = Math.min(text.length, index + length + 90)
    // Do not clip the context in the middle of a word.
    const word = (char: string) => /[\p{L}\p{N}]/u.test(char)
    while (start > 0 && start < index && word(text[start - 1]) && word(text[start])) {
        start++
    }
    while (end < text.length && end > index + length && word(text[end - 1]) && word(text[end])) {
        end--
    }
    return (start > 0 ? "…" : "")
        + text.slice(start, end).replace(/\s+/g, " ").trim()
        + (end < text.length ? "…" : "")
}

export interface Mention {
    doc: NoteDoc,
    context: string,
}

// Notes that mention this note's title/aliases but do not link to it.
export function findUnlinkedMentions(index: NoteIndex, id: string): Mention[] {
    const target = index.byId[id]
    if (!target) {
        return []
    }
    const names = [target.title, ...(target.meta.aliases || [])]
        .map(name => name.trim())
        .filter((name, i, all) => !!name && all.indexOf(name) === i)
    if (!names.length) {
        return []
    }

    const mentions: Mention[] = []
    index.docs.forEach(doc => {
        if (doc.id === id || doc.deleted || doc.links.some(link => link.targetId === id)) {
            return
        }
        for (const name of names) {
            const at = findName(doc.plain, name)
            if (at >= 0) {
                mentions.push({ doc, context: mentionContext(doc.plain, at, name.length) })
                return
            }
        }
    })
    return mentions
}

export function notePath(id: string): string {
    return `/notes/${id}`
}

// A note inserted into memory for an editor that has not been written to yet.
// It is not a real note until it has content or audit fields.
export function isNoteDraft(doc: NoteDoc): boolean {
    return !doc.note.created && !doc.body.trim()
}

export function noteTime(doc: NoteDoc): number {
    return timeOf(doc.updated || doc.created)
}

// A position-free representation of Markdown, for comparing what the editor
// read with what it would write back. Formatting may be normalized; content
// may not change.
const decodedUrl = (url: string): string => {
    try {
        return decodeURI(url)
    } catch (e) {
        return url
    }
}

const signatureOf = (node: any): any => {
    if (!node || typeof node !== "object") {
        return node
    }
    // Positions and list tightness are presentation, not content: the
    // serializer may add blank lines between task items without changing
    // what the note says.
    const rest = { ...node }
    delete rest.position
    delete rest.spread
    // Runs of spaces and soft line breaks in prose render as one space, and
    // the editor normalizes them, so they are not content. Code is exact.
    // Only ASCII whitespace: a no-break space is content.
    if (rest.type === "text" && typeof rest.value === "string") {
        rest.value = rest.value.replace(/[ \t\r\n]+/g, " ")
    }
    // The editor writes link destinations percent-encoded (`a%20b.md` for
    // `<a b.md>`); both point to the same place.
    if (typeof rest.url === "string") {
        rest.url = decodedUrl(rest.url)
    }
    if (rest.children) {
        rest.children = rest.children.map(signatureOf)
    }
    return rest
}

export function markdownSignature(markdown: string): string {
    try {
        const tree: any = remark().use(remarkGfm).parse(markdown || "")
        return JSON.stringify(signatureOf(tree))
    } catch (e) {
        return (markdown || "").trim()
    }
}

export function sameMarkdown(a: string, b: string): boolean {
    return markdownSignature(a) === markdownSignature(b)
}
