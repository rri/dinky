// Finds native library works that duplicate books in a provider's library,
// by a fuzzy match of the title and authors.
//
// Works are lines of the form "Title | Author; Author": Markdown links keep
// their text, the title ends at the first "|", and authors are separated by
// ";". Trailing notes in parentheses ("Dune Messiah (Dune Series, #2)") are
// ignored, as are case, accents, punctuation, leading articles and subtitles.

import { Work } from "./Work"

// A book to find duplicates of; one linked to a native work already
// (`native`) isn't linked again.
export interface Candidate {
    title: string,
    authors: string[],
    native?: { id: string },
}

export interface ParsedWork {
    title: string,
    authors: string[],
}

const stripLinks = (s: string) => s.replace(/\[([^\]]*)\]\([^)]*\)/g, "$1")

export const parseWorkData = (data: string): ParsedWork => {
    const line = stripLinks(data)
    const bar = line.indexOf("|")
    const title = (bar >= 0 ? line.slice(0, bar) : line).trim()
    const authors = bar >= 0
        ? line.slice(bar + 1).split(";").map(a => a.trim()).filter(a => !!a)
        : []
    return { title, authors }
}

// "Dune Messiah (Dune Series, #2)" → "Dune Messiah".
export const withoutNotes = (title: string): string => {
    let t = title.trimEnd()
    while (t.endsWith(")")) {
        let depth = 0
        let open = -1
        for (let i = t.length - 1; i >= 0; i--) {
            if (t[i] === ")") depth++
            else if (t[i] === "(") depth--
            if (depth === 0) {
                open = i
                break
            }
        }
        if (open <= 0 || !t.slice(0, open).trim()) {
            break
        }
        t = t.slice(0, open).trimEnd()
    }
    return t
}

const fold = (s: string) => s
    .normalize("NFKD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/&/g, " and ")
    .replace(/['’]/g, "")
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim()

export const normalizeTitle = (title: string): string =>
    fold(withoutNotes(title)).replace(/^(the|a|an) /, "")

// The title before a subtitle ("Dune: Deluxe Edition" → "dune").
const mainTitle = (title: string): string =>
    normalizeTitle(withoutNotes(title).split(/[:–—]| - /)[0])

// An author's surname: the last word, or the first part of "Surname, Given".
export const surname = (author: string): string => {
    const comma = author.indexOf(",")
    const name = comma > 0 ? author.slice(0, comma) : author
    const words = fold(name).split(" ").filter(w => !!w && !/^(jr|sr|ii|iii|iv)$/.test(w))
    return comma > 0 ? words.join(" ") : (words[words.length - 1] || "")
}

const bigrams = (s: string): Map<string, number> => {
    const res = new Map<string, number>()
    const t = s.replace(/ /g, "")
    for (let i = 0; i < t.length - 1; i++) {
        const bg = t.slice(i, i + 2)
        res.set(bg, (res.get(bg) || 0) + 1)
    }
    return res
}

// Sørensen–Dice similarity of two strings (0 to 1).
export const similarity = (a: string, b: string): number => {
    if (a === b) return 1
    if (a.length < 2 || b.length < 2) return 0
    const x = bigrams(a)
    const y = bigrams(b)
    let overlap = 0
    let total = 0
    x.forEach((n, bg) => {
        overlap += Math.min(n, y.get(bg) || 0)
        total += n
    })
    y.forEach(n => total += n)
    return (2 * overlap) / total
}

// How much two titles agree (0 to 1).
// The numbers in a title ("Volume 2", "1984", "Catch-22").
const numbers = (title: string): string =>
    (normalizeTitle(title).match(/\p{N}+/gu) || []).map(n => n.replace(/^0+(?=\d)/, "")).sort().join(" ")

const titleScore = (a: string, b: string): number => {
    const full = similarity(normalizeTitle(a), normalizeTitle(b))
    if (full === 1) return 1
    // Titles with different numbers are different books (sequels, volumes).
    if (numbers(a) !== numbers(b)) return 0
    const main = mainTitle(a) && mainTitle(a) === mainTitle(b) ? 0.95 : 0
    return Math.max(full, main)
}

const TITLE_WITH_AUTHORS = 0.85

// How well a native work matches a provider's book (0: not a duplicate).
export const matchScore = (work: ParsedWork, book: { title: string, authors: string[] }): number => {
    const score = titleScore(work.title, book.title)
    if (!work.authors.length || !book.authors.length) {
        // Without authors to compare, only the same title will do.
        return score === 1 ? 0.9 : 0
    }
    const theirs = new Set(book.authors.map(surname).filter(s => !!s))
    const shared = work.authors.map(surname).some(s => !!s && theirs.has(s))
    return shared && score >= TITLE_WITH_AUTHORS ? score : 0
}

// Links providers' books without a native work to the native works they duplicate.
// Each work and each book is used at most once; deleted works, and works
// already linked to a book (here, or in `linkedElsewhere`), are never linked. Returns the new links, as
// book ID → work ID.
export const findDuplicates = (books: Record<string, Candidate>, works: Record<string, Work>, linkedElsewhere: Set<string> = new Set()): Record<string, string> => {
    const linked = new Set<string>(linkedElsewhere)
    Object.values(books).forEach(book => book.native && linked.add(book.native.id))

    const candidates: [string, Work, ParsedWork][] = Object.entries(works)
        .filter(([id, work]) => !work.deleted && !!work.data && !linked.has(id))
        .map(([id, work]) => [id, work, parseWorkData(work.data)] as [string, Work, ParsedWork])
        .filter(([, , parsed]) => !!parsed.title)

    // Index works by author surname, and by title for works without authors,
    // so that each book is only compared with plausible duplicates.
    const bySurname = new Map<string, number[]>()
    const byTitle = new Map<string, number[]>()
    candidates.forEach(([, , parsed], idx) => {
        if (parsed.authors.length) {
            new Set(parsed.authors.map(surname)).forEach(s => {
                s && bySurname.set(s, [...(bySurname.get(s) || []), idx])
            })
        } else {
            const t = normalizeTitle(parsed.title)
            byTitle.set(t, [...(byTitle.get(t) || []), idx])
        }
    })

    const res: Record<string, string> = {}
    const used = new Set<number>()
    Object.entries(books)
        .filter(([, book]) => !book.native)
        .sort(([a], [b]) => a.localeCompare(b))
        .forEach(([bookId, book]) => {
            const pool = new Set<number>()
            book.authors.map(surname).forEach(s => (bySurname.get(s) || []).forEach(i => pool.add(i)))
            if (!book.authors.length) {
                // A book without authors may match any work with its title.
                candidates.forEach(([, , parsed], idx) => {
                    normalizeTitle(parsed.title) === normalizeTitle(book.title) && pool.add(idx)
                })
            }
            (byTitle.get(normalizeTitle(book.title)) || []).forEach(i => pool.add(i))

            let best: { idx: number, score: number, created: string } | undefined
            pool.forEach(idx => {
                if (used.has(idx)) return
                const [, work, parsed] = candidates[idx]
                const score = matchScore(parsed, book)
                const created = work.created || ""
                if (score > 0 && (!best || score > best.score || (score === best.score && created < best.created))) {
                    best = { idx, score, created }
                }
            })
            if (best) {
                used.add(best.idx)
                res[bookId] = candidates[best.idx][0]
            }
        })
    return res
}
