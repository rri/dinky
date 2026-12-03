import { NoteDoc, NoteIndex, noteTime } from "./NoteIndex"

// A deliberately small query language for notes. Bare words are ANDed and
// searched literally; operators are optional and only apply to notes.
//
//   #topic  is:pinned  is:orphan  is:untagged  has:backlinks
//   title:"evergreen notes"  link:"atomic notes"
//   updated:<7d  sort:title  -is:archived
//
// A token wrapped in slashes is treated as a regular expression.

export type NoteSort = "updated" | "created" | "title" | "words"

type Check = (doc: NoteDoc, index: NoteIndex) => boolean

export interface NoteQuery {
    source: string,
    checks: Check[],
    needles: string[],
    regex: RegExp[],
    sort: NoteSort,
    sortReverse: boolean,
}

export interface NoteSearchResult {
    doc: NoteDoc,
    score: number,
    snippet: string,
    highlights: string[],
}

const tokenize = (source: string): string[] => {
    const tokens: string[] = []
    let current = ""
    let quoted = false
    for (const char of source || "") {
        if (char === "\"") {
            quoted = !quoted
            current += char
            continue
        }
        if (!quoted && /\s/.test(char)) {
            if (current) {
                tokens.push(current)
                current = ""
            }
            continue
        }
        current += char
    }
    if (current) {
        tokens.push(current)
    }
    return tokens
}

const unquote = (value: string): string => {
    const trimmed = value.trim()
    if (trimmed.length >= 2 && trimmed.startsWith("\"") && trimmed.endsWith("\"")) {
        return trimmed.slice(1, -1)
    }
    return trimmed
}

const contains = (haystack: string, needle: string): boolean =>
    haystack.toLowerCase().includes(needle.toLowerCase())

const regexOf = (token: string): RegExp | null => {
    if (token.length <= 2 || !token.startsWith("/") || !token.endsWith("/")) {
        return null
    }
    try {
        return new RegExp(token.slice(1, -1), "i")
    } catch (e) {
        return null
    }
}

const TIME_UNITS: Record<string, number> = {
    h: 60 * 60 * 1000,
    d: 24 * 60 * 60 * 1000,
    w: 7 * 24 * 60 * 60 * 1000,
    m: 30 * 24 * 60 * 60 * 1000,
    y: 365 * 24 * 60 * 60 * 1000,
}

const updatedCheck = (value: string): Check | undefined => {
    const relative = /^([<>]=?)?(\d+)([hdwmy])$/i.exec(value)
    if (relative) {
        const [, operator, amount, unit] = relative
        const cutoff = Date.now() - Number(amount) * TIME_UNITS[unit.toLowerCase()]
        switch (operator) {
            case "<": return doc => noteTime(doc) > cutoff
            case "<=": return doc => noteTime(doc) >= cutoff
            case ">": return doc => noteTime(doc) < cutoff
            case ">=": return doc => noteTime(doc) <= cutoff
            default: return doc => noteTime(doc) >= cutoff
        }
    }

    const day = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value)
    if (day) {
        const start = new Date(Number(day[1]), Number(day[2]) - 1, Number(day[3])).getTime()
        const end = start + 24 * 60 * 60 * 1000
        return doc => noteTime(doc) >= start && noteTime(doc) < end
    }

    return undefined
}

const sortOf = (value: string): { sort: NoteSort, reverse: boolean } | undefined => {
    const raw = value.toLowerCase()
    const reverse = raw.startsWith("-")
    const name = (reverse ? raw.slice(1) : raw) as NoteSort
    switch (name) {
        case "title":
            return { sort: name, reverse }
        case "words":
            return { sort: name, reverse: !reverse }
        case "created":
        case "updated":
            return { sort: name, reverse: !reverse }
        default:
            return undefined
    }
}

// Reads a query without applying it. Parsing is pure apart from relative
// dates, which are resolved against the time the query is written.
export function parseNoteQuery(source: string): NoteQuery {
    const checks: Check[] = []
    const needles: string[] = []
    const regex: RegExp[] = []
    let sort: NoteSort = "updated"
    let sortReverse = true

    const addText = (value: string, negated: boolean) => {
        const text = unquote(value)
        if (!text) {
            return
        }
        const literal = regexOf(text)
        if (literal) {
            const check: Check = doc => literal.test(doc.title) || literal.test(doc.plain)
            checks.push(negated ? (doc, index) => !check(doc, index) : check)
            if (!negated) {
                regex.push(literal)
            }
            return
        }
        const check: Check = doc => {
            const haystack = [
                doc.title,
                doc.plain,
                doc.headings.join(" "),
                doc.topics.map(topic => `#${topic}`).join(" "),
                (doc.meta.aliases || []).join(" "),
            ].join("\n")
            return contains(haystack, text)
        }
        checks.push(negated ? (doc, index) => !check(doc, index) : check)
        if (!negated) {
            needles.push(text)
        }
    }

    tokenize(source).forEach(rawToken => {
        const negated = rawToken.startsWith("-") && rawToken.length > 1
        const token = negated ? rawToken.slice(1) : rawToken
        if (!token) {
            return
        }

        const operator = /^(#|is:|has:|title:|link:|updated:|sort:)(.*)$/i.exec(token)
        if (!operator) {
            addText(token, negated)
            return
        }

        const [, name, rawValue] = operator
        const value = unquote(rawValue)
        switch (name.toLowerCase()) {
            case "#": {
                const topic = value.replace(/^#/, "").replace(/[^\w-].*$/, "")
                if (!topic) {
                    return
                }
                const check: Check = doc => doc.topics.some(item => item.toLowerCase() === topic.toLowerCase())
                checks.push(negated ? (doc, index) => !check(doc, index) : check)
                if (!negated) {
                    needles.push(`#${topic}`)
                }
                return
            }
            case "is:": {
                let check: Check | undefined
                switch (value.toLowerCase()) {
                    case "pinned":
                        check = doc => doc.pinned
                        break
                    case "archived":
                        check = doc => doc.archived
                        break
                    case "orphan":
                        check = (doc, index) => doc.links.length === 0 && (index.backlinks[doc.id] || []).length === 0
                        break
                    case "untagged":
                        check = doc => doc.topics.length === 0
                        break
                    default:
                        return
                }
                checks.push(negated ? (doc, index) => !check!(doc, index) : check!)
                return
            }
            case "has:": {
                if (value.toLowerCase() !== "backlinks") {
                    return
                }
                const check: Check = (doc, index) => (index.backlinks[doc.id] || []).length > 0
                checks.push(negated ? (doc, index) => !check(doc, index) : check)
                return
            }
            case "title:": {
                if (!value) {
                    return
                }
                const check: Check = doc => contains(doc.title, value)
                checks.push(negated ? (doc, index) => !check(doc, index) : check)
                if (!negated) {
                    needles.push(value)
                }
                return
            }
            case "link:": {
                if (!value) {
                    return
                }
                const check: Check = (doc, index) => doc.links.some(link => {
                    if (contains(link.text, value) || (link.wikiTitle && contains(link.wikiTitle, value))) {
                        return true
                    }
                    const target = link.targetId ? index.byId[link.targetId] : undefined
                    return !!target && contains(target.title, value)
                })
                checks.push(negated ? (doc, index) => !check(doc, index) : check)
                if (!negated) {
                    needles.push(value)
                }
                return
            }
            case "updated:": {
                const check = updatedCheck(value)
                if (check) {
                    checks.push(negated ? (doc, index) => !check(doc, index) : check)
                }
                return
            }
            case "sort:": {
                const parsed = sortOf(value)
                if (parsed) {
                    sort = parsed.sort
                    sortReverse = parsed.reverse
                }
                return
            }
        }
    })

    return {
        source,
        checks,
        needles: unique(needles),
        regex,
        sort,
        sortReverse,
    }
}

const unique = <T,>(values: T[]): T[] => values.filter((value, index) => values.indexOf(value) === index)

const regexHighlights = (expression: RegExp, text: string): string[] => {
    const flags = expression.flags.includes("g") ? expression.flags : expression.flags + "g"
    const global = new RegExp(expression.source, flags)
    const matches: string[] = []
    let match: RegExpExecArray | null
    while ((match = global.exec(text)) !== null && matches.length < 5) {
        if (match[0]) {
            matches.push(match[0])
        }
        if (match.index === global.lastIndex) {
            global.lastIndex += 1
        }
    }
    return matches
}

const scoreOf = (doc: NoteDoc, needles: string[]): number => {
    let score = 0
    needles.forEach(needle => {
        const lower = needle.toLowerCase()
        if (doc.title.toLowerCase().includes(lower)) {
            score += 100
        }
        if (doc.headings.some(heading => heading.toLowerCase().includes(lower))) {
            score += 30
        }
        if (doc.topics.some(topic => (`#${topic}`).toLowerCase().includes(lower))) {
            score += 20
        }
        if (doc.plain.toLowerCase().includes(lower)) {
            score += 10
        }
    })
    return score
}

const snippetOf = (doc: NoteDoc, needles: string[], regex: RegExp[]): string => {
    // The title is shown above the snippet, so do not repeat it in the
    // excerpt. Searching the body also keeps a title match from hiding the
    // context the match was found in.
    const text = doc.plain.startsWith(doc.title) ? doc.plain.slice(doc.title.length) : doc.plain
    let at = -1
    let length = 0
    needles.forEach(needle => {
        const found = text.toLowerCase().indexOf(needle.toLowerCase())
        if (found >= 0 && (at < 0 || found < at)) {
            at = found
            length = needle.length
        }
    })
    regex.forEach(expression => {
        const flags = expression.flags.includes("g") ? expression.flags : expression.flags + "g"
        const match = new RegExp(expression.source, flags).exec(text)
        if (match && match[0] && (at < 0 || match.index < at)) {
            at = match.index
            length = match[0].length
        }
    })
    if (at < 0) {
        return doc.excerpt
    }
    let start = Math.max(0, at - 70)
    let end = Math.min(text.length, at + length + 110)
    // Do not start or end in the middle of a word. Punctuation may stay.
    const word = (char: string) => /[\p{L}\p{N}]/u.test(char)
    while (start > 0 && start < at && word(text[start - 1]) && word(text[start])) {
        start++
    }
    while (end < text.length && end > at + length && word(text[end - 1]) && word(text[end])) {
        end--
    }
    return (start > 0 ? "…" : "")
        + text.slice(start, end).replace(/\s+/g, " ").trim()
        + (end < text.length ? "…" : "")
}

const resultOf = (doc: NoteDoc, needles: string[], regex: RegExp[]): NoteSearchResult => {
    const highlights = [...needles]
    regex.forEach(expression => regexHighlights(expression, doc.plain).forEach(match => {
        if (!highlights.includes(match)) {
            highlights.push(match)
        }
    }))
    return {
        doc,
        score: scoreOf(doc, needles),
        snippet: snippetOf(doc, needles, regex),
        highlights: unique(highlights),
    }
}

const compareBySort = (query: NoteQuery) => (a: NoteSearchResult, b: NoteSearchResult): number => {
    const first = a.doc
    const second = b.doc
    let result = 0
    switch (query.sort) {
        case "title":
            result = first.title.localeCompare(second.title)
            break
        case "words":
            result = first.words - second.words
            break
        case "created":
            result = noteTime({ ...first, updated: first.created }) - noteTime({ ...second, updated: second.created })
            break
        default:
            result = noteTime(first) - noteTime(second)
            break
    }
    result = query.sortReverse ? -result : result
    return result || first.title.localeCompare(second.title)
}

// Applies a parsed query to the index. Deleted notes are never results; the
// caller decides whether to show active notes, archived notes, or both.
export function runNoteQuery(index: NoteIndex, query: NoteQuery): NoteSearchResult[] {
    return index.docs
        .filter(doc => !doc.deleted)
        .filter(doc => query.checks.every(check => check(doc, index)))
        .map(doc => resultOf(doc, query.needles, query.regex))
        .sort(compareBySort(query))
}
