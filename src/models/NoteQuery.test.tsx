import { Note } from "./Note"
import { buildNoteIndex } from "./NoteIndex"
import { parseNoteQuery, runNoteQuery } from "./NoteQuery"

const DAY = 24 * 60 * 60 * 1000

const note = (data: string, more?: Partial<Note>): Note => ({
    data,
    created: "2024-01-01T00:00:00Z",
    updated: "2024-01-01T00:00:00Z",
    ...more,
})

const index = () => buildNoteIndex({
    a: note("---\npinned: true\n---\n\n# Evergreen notes\n\nA #zettelkasten note about #writing."),
    b: note("# Reading notes\n\nSee [Evergreen notes](/notes/a).", {
        updated: new Date(Date.now() - 2 * DAY).toISOString(),
    }),
    c: note("# Loose idea\n\nNo links and no topics.", {
        updated: new Date(Date.now() - 20 * DAY).toISOString(),
    }),
    d: note("# Archived thought\n\nOld and archived.", {
        archive: true,
    }),
})

const run = (source: string) => {
    const notes = index()
    return runNoteQuery(notes, parseNoteQuery(source)).map(result => result.doc.id)
}

describe("NoteQuery", () => {
    it("matches bare words in titles and bodies", () => {
        expect(run("evergreen")).toEqual(["b", "a"])
        expect(run("loose idea")).toEqual(["c"])
    })

    it("requires all bare words", () => {
        expect(run("evergreen archive")).toEqual([])
    })

    it("matches topics", () => {
        expect(run("#zettelkasten")).toEqual(["a"])
        expect(run("#writing")).toEqual(["a"])
    })

    it("matches pinned and archived state", () => {
        expect(run("is:pinned")).toEqual(["a"])
        expect(run("is:archived")).toEqual(["d"])
        expect(run("-is:archived")).toEqual(["b", "c", "a"])
    })

    it("matches orphans and untagged notes", () => {
        expect(run("is:orphan")).toEqual(["c", "d"])
        expect(run("is:untagged")).toEqual(["b", "c", "d"])
        expect(run("has:backlinks")).toEqual(["a"])
    })

    it("matches titles and outgoing links", () => {
        expect(run("title:reading")).toEqual(["b"])
        expect(run("link:evergreen")).toEqual(["b"])
    })

    it("matches relative update dates", () => {
        expect(run("updated:<7d")).toEqual(["b"])
        expect(run("updated:>7d")).toEqual(["c", "d", "a"])
    })

    it("supports excluded filters", () => {
        expect(run("-is:pinned")).toEqual(["b", "c", "d"])
        expect(run("-#writing")).toEqual(["b", "c", "d"])
    })

    it("supports regular expressions", () => {
        expect(run("/evergreen|reading/")).toEqual(["b", "a"])
    })

    it("sorts by title", () => {
        expect(run("sort:title")).toEqual(["d", "a", "c", "b"])
    })

    it("returns snippets and highlights", () => {
        const notes = index()
        const results = runNoteQuery(notes, parseNoteQuery("zettelkasten"))
        expect(results[0].doc.id).toBe("a")
        expect(results[0].snippet).toContain("zettelkasten")
        expect(results[0].highlights).toContain("zettelkasten")
    })

    it("does not repeat the title in a snippet", () => {
        const notes = index()
        const results = runNoteQuery(notes, parseNoteQuery("evergreen"))
        const result = results.find(item => item.doc.id === "a")!
        expect(result.snippet).not.toMatch(/^Evergreen notes\b/)
        expect(result.snippet).toBe("A #zettelkasten note about #writing.")
    })

    it("ignores unknown operators rather than failing the query", () => {
        expect(run("is:unknown")).toEqual(run(""))
    })
})
