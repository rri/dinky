// Note-owned metadata is kept inside the Markdown string itself, as a small
// YAML frontmatter block, so it survives export/import and older clients.
//
// Only a deliberately small subset of YAML is understood here. Unknown lines
// are preserved verbatim, so metadata we do not know about is never lost when
// a note is pinned/unpinned or edited.

export interface NoteMeta {
    pinned?: boolean,
    aliases?: string[],
    // Unknown frontmatter lines, kept as they were.
    extra?: string[],
}

export interface ParsedNote {
    meta: NoteMeta,
    body: string,
}

const FRONTMATTER_DELIMITER = /^---\s*$/
const KEY_VALUE = /^([A-Za-z][A-Za-z0-9_-]*)\s*:\s*(.*)$/

const unquote = (value: string): string => {
    const trimmed = value.trim()
    if (trimmed.length >= 2
        && ((trimmed.startsWith("\"") && trimmed.endsWith("\""))
            || (trimmed.startsWith("'") && trimmed.endsWith("'")))) {
        return trimmed.slice(1, -1)
    }
    return trimmed
}

const parseAliases = (value: string): string[] => {
    const inner = value.trim()
    const source = inner.startsWith("[") && inner.endsWith("]")
        ? inner.slice(1, -1)
        : inner
    return source
        .split(",")
        .map(unquote)
        .map(alias => alias.trim())
        .filter(alias => !!alias)
}

// Splits a note into its metadata and body. A leading "---" block is only
// treated as frontmatter when it has a closing delimiter and at least one
// key/value line, so ordinary notes starting with a horizontal rule are left
// alone.
export function parseNoteContent(markdown: string): ParsedNote {
    const normalized = (markdown || "").replace(/\r\n/g, "\n")
    const lines = normalized.split("\n")
    if (lines.length < 2 || !FRONTMATTER_DELIMITER.test(lines[0])) {
        return { meta: {}, body: normalized }
    }

    const end = lines.slice(1).findIndex(line => FRONTMATTER_DELIMITER.test(line))
    if (end < 0) {
        return { meta: {}, body: normalized }
    }

    const headerLines = lines.slice(1, end + 1)
    if (!headerLines.some(line => KEY_VALUE.test(line))) {
        return { meta: {}, body: normalized }
    }

    const meta: NoteMeta = {}
    const extra: string[] = []
    headerLines.forEach(line => {
        const match = KEY_VALUE.exec(line)
        if (!match) {
            if (line.trim()) {
                extra.push(line)
            }
            return
        }
        const [, key, raw] = match
        const value = raw.trim()
        switch (key.toLowerCase()) {
            case "pinned":
                meta.pinned = /^true$/i.test(value)
                break
            case "aliases":
                meta.aliases = parseAliases(value)
                break
            default:
                extra.push(line)
                break
        }
    })
    if (extra.length) {
        meta.extra = extra
    }

    return {
        meta,
        body: lines.slice(end + 2).join("\n").replace(/^\n+/, ""),
    }
}

// Serializes note-owned metadata back into the Markdown string.
export function composeNoteContent(meta: NoteMeta, body: string): string {
    const lines: string[] = []
    if (meta.pinned) {
        lines.push("pinned: true")
    }
    if (meta.aliases && meta.aliases.length) {
        lines.push(`aliases: [${meta.aliases.join(", ")}]`)
    }
    if (meta.extra && meta.extra.length) {
        lines.push(...meta.extra)
    }

    const text = (body || "").replace(/\r\n/g, "\n").replace(/^\n+/, "")
    if (!lines.length) {
        return text
    }
    return `---\n${lines.join("\n")}\n---\n\n${text}`
}

export function setNotePinned(markdown: string, pinned: boolean): string {
    const { meta, body } = parseNoteContent(markdown)
    return composeNoteContent({ ...meta, pinned }, body)
}

export function setNoteAliases(markdown: string, aliases: string[]): string {
    const { meta, body } = parseNoteContent(markdown)
    return composeNoteContent({ ...meta, aliases }, body)
}
