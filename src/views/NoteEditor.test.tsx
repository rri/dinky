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

    it("keeps HTML as source text instead of rendering it", () => {
        const markdown = "# Title\n\n<div>raw</div>\n\n<img src=x onerror=\"alert(1)\">\n\nInline <kbd>K</kbd>."
        const element = document.createElement("div")
        const editor = new Editor({ element, extensions: noteEditorExtensions(), content: markdown, injectCSS: false })
        expect(element.querySelector("img")).toBeNull()
        expect(element.querySelector("kbd")).toBeNull()
        expect(element.textContent).toContain("<div>raw</div>")
        expect((editor.storage as any).markdown.getMarkdown()).toBe(markdown)
        editor.destroy()
    })

    // Markdown the rich editor used to rewrite, which sent notes to the
    // source view ("cannot preserve").
    it.each([
        ["repeated spaces", "# Title\n\nsoftware  that is critical", "# Title\n\nsoftware that is critical"],
        ["hard-wrapped paragraphs", "# Title\n\nline one\nline two", "# Title\n\nline one line two"],
        ["deep headings", "# T\n\n#### Four\n\n##### Five\n\n###### Six", null],
        ["HTML blocks", "# T\n\n<details>\n<summary>S</summary>\n\nBody\n\n</details>", null],
        ["HTML comments", "# T\n\n<!-- hidden -->\n\ntext", null],
        ["reference links", "# T\n\n[a][1] and [b][] and [c]\n\n[1]: http://x.com\n[b]: http://b.com \"T\"\n[c]: <http://c.com>", null],
        ["unused definitions", "# T\n\ntext\n\n[z]: http://z.com", null],
        ["reference images", "# T\n\n![alt][i]\n\n[i]: http://x/y.png", null],
        ["footnotes", "# T\n\nfoo[^1] bar[^note]\n\n[^1]: note\n\n[^note]: Longer\n    second para line\n\nafter", null],
        ["lazy footnote lines", "# T\n\nx[^a]\n\n[^a]: first\nlazy line\n\ny", null],
        ["aligned tables", "# T\n\n| a | b | c |\n| :--- | ---: | :---: |\n| 1 | 2 | 3 |\n", null],
        ["pipes in table cells", "# T\n\n| a |\n| --- |\n| x \\| y |\n", null],
        ["mixed task lists", "# T\n\n- a\n- [ ] b\n- c", null],
        ["tasks before bullets", "# T\n\n- [ ] a\n- b", null],
        ["loose mixed lists", "# T\n\n- a\n\n- [ ] b\n\n- c", null],
        ["tight task lists", "# T\n\n- [ ] a\n- [x] b", null],
        ["separate adjacent lists", "# T\n\n- a\n\n* [ ] b", null],
        ["separate adjacent bullet lists", "# T\n\n- a\n\n* b", "# T\n\n- a\n\n\n* b"],
        ["single-tilde strikethrough", "# T\n\n~one~ and ~~two~~", "# T\n\n~~one~~ and ~~two~~"],
        ["link destinations with spaces", "# T\n\n[a](<a b.md>)", "# T\n\n[a](a%20b.md)"],
    ])("round-trips %s", (_name, markdown, expected) => {
        const output = roundtrip(markdown)
        expect(sameMarkdown(markdown, output)).toBe(true)
        expect(output).toBe(expected ?? markdown)
        expect(roundtrip(output)).toBe(output)
    })

    it("still sends ordered task lists to the source view", () => {
        const markdown = "# T\n\n1. [ ] a\n2. [x] b"
        expect(sameMarkdown(markdown, roundtrip(markdown))).toBe(false)
    })

    const edit = (markdown: string, change: (editor: Editor) => void): string => {
        const element = document.createElement("div")
        const editor = new Editor({ element, extensions: noteEditorExtensions(), content: markdown, injectCSS: false })
        change(editor)
        const output = (editor.storage as any).markdown.getMarkdown()
        editor.destroy()
        return output
    }

    const textRange = (editor: Editor, text: string) => {
        let range = { from: 0, to: 0 }
        editor.state.doc.descendants((node, pos) => {
            const at = node.isText ? node.text!.indexOf(text) : -1
            if (at >= 0 && !range.to) {
                range = { from: pos + at, to: pos + at + text.length }
            }
        })
        return range
    }

    it("keeps a shortcut reference valid when its text changes", () => {
        const output = edit("[c] here\n\n[c]: http://c.com", editor => {
            editor.chain().insertContentAt(textRange(editor, "c"), "see").run()
        })
        // A link mark is kept when its text is replaced in place.
        expect(output).toBe("[see][c] here\n\n[c]: http://c.com")
    })

    it("writes a reference link inline once it points elsewhere", () => {
        const output = edit("[a][1]\n\n[1]: http://x.com", editor => {
            editor.chain().setTextSelection(textRange(editor, "a")).extendMarkRange("link")
                .updateAttributes("link", { href: "http://y.com" }).run()
        })
        expect(output).toBe("[a](http://y.com)\n\n[1]: http://x.com")
    })

    it("keeps every paragraph of a table cell", () => {
        const output = edit("| a |\n| --- |\n| x |", editor => {
            const { to } = textRange(editor, "x")
            editor.chain().setTextSelection(to).splitBlock().insertContent("y").run()
        })
        expect(output).toBe("| a |\n| --- |\n| x y |\n")
    })
})
