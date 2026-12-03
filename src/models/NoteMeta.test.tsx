import { composeNoteContent, parseNoteContent, setNoteAliases, setNotePinned } from "./NoteMeta"

describe("NoteMeta", () => {
    it("leaves a note without frontmatter alone", () => {
        const note = "# Title\n\nBody text"
        expect(parseNoteContent(note)).toEqual({ meta: {}, body: note })
    })

    it("does not treat a leading horizontal rule as frontmatter", () => {
        const note = "---\n\n# Title\n\nBody"
        expect(parseNoteContent(note)).toEqual({ meta: {}, body: note })
    })

    it("reads pinned and aliases metadata", () => {
        const note = "---\npinned: true\naliases: [One, \"Two\"]\n---\n\n# Title\n\nBody"
        expect(parseNoteContent(note)).toEqual({
            meta: { pinned: true, aliases: ["One", "Two"] },
            body: "# Title\n\nBody",
        })
    })

    it("keeps unknown frontmatter lines", () => {
        const note = "---\npinned: true\ncustom: value\n---\n\nBody"
        expect(parseNoteContent(note).meta).toEqual({
            pinned: true,
            extra: ["custom: value"],
        })
    })

    it("sets and unsets pinning without losing the body", () => {
        const pinned = setNotePinned("# Title\n\nBody", true)
        expect(pinned).toBe("---\npinned: true\n---\n\n# Title\n\nBody")
        expect(parseNoteContent(pinned).meta.pinned).toBe(true)

        const unpinned = setNotePinned(pinned, false)
        expect(unpinned).toBe("# Title\n\nBody")
        expect(parseNoteContent(unpinned).meta.pinned).toBeUndefined()
    })

    it("preserves unknown metadata when pinning", () => {
        const note = "---\ncustom: value\n---\n\nBody"
        const pinned = setNotePinned(note, true)
        expect(parseNoteContent(pinned).meta.extra).toEqual(["custom: value"])
        expect(parseNoteContent(pinned).body).toBe("Body")
    })

    it("writes aliases as a single-line list", () => {
        const aliases = setNoteAliases("# Title", ["One", "Two"])
        expect(aliases).toBe("---\naliases: [One, Two]\n---\n\n# Title")
        expect(parseNoteContent(aliases).meta.aliases).toEqual(["One", "Two"])
    })

    it("does not add frontmatter when there is nothing to write", () => {
        expect(composeNoteContent({}, "Body")).toBe("Body")
    })
})
