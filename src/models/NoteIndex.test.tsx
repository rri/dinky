import { Note } from "./Note"
import { buildNoteIndex, findName, findUnlinkedMentions, sameMarkdown } from "./NoteIndex"

const note = (data: string, more?: Partial<Note>): Note => ({
    data,
    created: "2024-01-01T00:00:00Z",
    updated: "2024-01-01T00:00:00Z",
    ...more,
})

describe("NoteIndex", () => {
    it("uses the first H1 as the title", () => {
        const index = buildNoteIndex({
            a: note("# Evergreen notes\n\nParagraph"),
        })
        expect(index.byId.a.title).toBe("Evergreen notes")
        expect(index.byId.a.excerpt).toBe("Paragraph")
        expect(index.byId.a.plain).toBe("Evergreen notes\nParagraph")
    })

    it("falls back to the first non-empty block", () => {
        const index = buildNoteIndex({
            a: note("- first item\n- second item"),
        })
        expect(index.byId.a.title).toBe("first item")
    })

    it("strips Markdown syntax from plain text and excerpts", () => {
        const index = buildNoteIndex({
            a: note("# Title\n\nSome **bold** and `code` and a [link](/topics/x)."),
        })
        expect(index.byId.a.plain).toBe("Title\nSome bold and code and a link.")
        expect(index.byId.a.excerpt).toContain("Some bold and code")
    })

    it("does not include frontmatter in the index", () => {
        const index = buildNoteIndex({
            a: note("---\npinned: true\n---\n\n# Title\n\nBody"),
        })
        expect(index.byId.a.pinned).toBe(true)
        expect(index.byId.a.plain).toBe("Title\nBody")
        expect(index.byId.a.plain).not.toContain("pinned")
    })

    it("extracts topics", () => {
        const index = buildNoteIndex({
            a: note("# Notes\n\nA #zettelkasten note about #writing."),
        })
        expect(index.byId.a.topics).toEqual(["zettelkasten", "writing"])
    })

    it("resolves links by note ID", () => {
        const index = buildNoteIndex({
            a: note("# Source\n\nSee [Target](/notes/b)."),
            b: note("# Target\n\nBody"),
        })
        expect(index.byId.a.links[0].targetId).toBe("b")
        expect(index.backlinks.b).toEqual([{
            from: "a",
            title: "Source",
            context: "See Target.",
        }])
    })

    it("resolves wiki links by title and alias", () => {
        const index = buildNoteIndex({
            a: note("# Source\n\nSee [[Other name]]."),
            b: note("---\naliases: [Other name]\n---\n\n# Target"),
        })
        expect(index.byId.a.links[0].targetId).toBe("b")
        expect(index.backlinks.b[0].from).toBe("a")
    })

    it("does not count deleted notes in backlinks", () => {
        const index = buildNoteIndex({
            a: note("# Source\n\nSee [Target](/notes/b).", { deleted: "2024-02-01T00:00:00Z" }),
            b: note("# Target"),
        })
        expect(index.backlinks.b).toEqual([])
    })

    it("finds unlinked mentions of a title", () => {
        const index = buildNoteIndex({
            a: note("# Evergreen notes\n\nBody"),
            b: note("# Other\n\nThis mentions evergreen notes without a link."),
        })
        const mentions = findUnlinkedMentions(index, "a")
        expect(mentions.map(mention => mention.doc.id)).toEqual(["b"])
        expect(mentions[0].context).toContain("evergreen notes")
    })

    it("does not clip mention context in the middle of a word", () => {
        const prefix = "padding ".repeat(9) + "abcdefghij"
        const index = buildNoteIndex({
            a: note("# Evergreen notes\n\nBody"),
            b: note(`# Other\n\n${prefix} Evergreen notes appear here.`),
        })
        const [mention] = findUnlinkedMentions(index, "a")
        expect(mention.context.startsWith("…padding")).toBe(true)
    })

    it("does not report a linked note as an unlinked mention", () => {
        const index = buildNoteIndex({
            a: note("# Evergreen notes"),
            b: note("# Other\n\nSee [Evergreen notes](/notes/a)."),
        })
        expect(findUnlinkedMentions(index, "a")).toEqual([])
    })

    it("does not match a title inside another word", () => {
        expect(findName("My notebook is here", "note")).toBe(-1)
        expect(findName("A note about this", "note")).toBe(2)
    })

    it("resolves wiki links again when a target is renamed", () => {
        const source = note("# Source\n\nSee [[Target]].")
        const first = buildNoteIndex({ a: source, b: note("# Target") })
        expect(first.byId.a.links[0].targetId).toBe("b")

        const second = buildNoteIndex({ a: source, b: note("# Renamed") })
        expect(second.byId.a.links[0].targetId).toBeUndefined()
        expect(second.backlinks.b).toEqual([])
    })

    it("compares Markdown semantically", () => {
        expect(sameMarkdown("- one\n- two", "* one\n* two")).toBe(true)
        expect(sameMarkdown("# Title\n\nBody", "# Title\n\nDifferent")).toBe(false)
        expect(sameMarkdown("a  b\nc", "a b c")).toBe(true)
        expect(sameMarkdown("`a  b`", "`a b`")).toBe(false)
    })
})
