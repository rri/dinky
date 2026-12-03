import { Editor } from "@tiptap/core"
import { sameMarkdown } from "../models/NoteIndex"
import { noteEditorExtensions } from "./NoteEditor"

const roundtrip = (markdown: string): string => {
    const element = document.createElement("div")
    const editor = new Editor({
        element,
        extensions: noteEditorExtensions(),
        content: markdown,
        injectCSS: false,
    })
    const output = (editor.storage as any).markdown.getMarkdown()
    editor.destroy()
    return output
}

describe("NoteEditor Markdown", () => {
    it.each([
        ["headings", "# Title\n\n## Section\n\nText"],
        ["inline formatting", "# Title\n\nSome **bold**, *italic*, `code`, and a [link](/notes/x)."],
        ["lists", "# List\n\n- one\n- two\n\n1. first\n2. second"],
        ["quotes and dividers", "# Title\n\n> A quote\n\n---\n\nAfter."],
        ["code blocks", "# Title\n\n```js\nconst x = 1\n```\n"],
        ["task lists", "# Tasks\n\n- [ ] todo\n- [x] done"],
        ["tables", "# Table\n\n| A | B |\n| --- | --- |\n| 1 | 2 |"],
        ["images", "# Image\n\n![Alt](https://example.com/a.png)"],
        ["autolinks", "# Title\n\n<https://example.com>"],
        ["wiki links", "# Source\n\nSee [[Other note]]."],
    ])("preserves %s", (_name, markdown) => {
        expect(sameMarkdown(markdown, roundtrip(markdown))).toBe(true)
    })

    it.each([
        ["https://example.com", "https://example.com", "<https://example.com>"],
        ["example.com", "https://example.com", "[example.com](https://example.com)"],
    ])("turns a typed %s into a link", (typed, href, markdown) => {
        const element = document.createElement("div")
        const editor = new Editor({
            element,
            extensions: noteEditorExtensions(),
            content: "Visit ",
            injectCSS: false,
        })
        editor.commands.insertContent(`${typed} `)
        expect(editor.getHTML()).toContain(`href="${href}"`)
        expect((editor.storage as any).markdown.getMarkdown()).toContain(markdown)
        editor.destroy()
    })

    it("keeps HTML out of the rich editor", () => {
        const markdown = "# Title\n\n<div>raw</div>"
        const output = roundtrip(markdown)
        expect(sameMarkdown(markdown, output)).toBe(false)
    })
})
