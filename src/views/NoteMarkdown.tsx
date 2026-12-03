import { Extension, Node, mergeAttributes } from "@tiptap/core"
import Image from "@tiptap/extension-image"
import Link from "@tiptap/extension-link"
import { BulletList } from "@tiptap/extension-list"
import TaskList from "@tiptap/extension-task-list"
import { Table } from "@tiptap/extension-table"
import { defaultMarkdownSerializer } from "prosemirror-markdown"

// Markdown the rich editor has no node for is kept as its source text, so a
// note round-trips through the editor without losing it. The editor shows that
// source in place; it can be changed in the Markdown view.
//
// tiptap-markdown parses with markdown-it and serializes with
// prosemirror-markdown; the extensions here hook into both. The editor checks
// every note with sameMarkdown before editing it richly, so anything these
// miss still falls back to the source view instead of being rewritten.

// tiptap-markdown and markdown-it are untyped here.
type MarkdownIt = any
type State = any

const RAW_INLINE = "data-raw-markdown"
const RAW_BLOCK = "data-raw-markdown-block"
const REFERENCE = "data-reference"
const TASK_CHECKBOX = "<input class=\"task-list-item-checkbox\""

const normalizeLabel = (label: string): string =>
    label.trim().replace(/\s+/g, " ").toLowerCase()

const ruleOf = (ruler: any, name: string) =>
    ruler.__rules__.find((rule: any) => rule.name === name)

const rawInline = (md: MarkdownIt, text: string) =>
    `<span ${RAW_INLINE}="${md.utils.escapeHtml(text)}"></span>`

const rawBlock = (md: MarkdownIt, text: string) =>
    `<div ${RAW_BLOCK}="${md.utils.escapeHtml(text.replace(/\n+$/, ""))}"></div>`

const pushRawBlock = (state: State, startLine: number, endLine: number) => {
    const token = state.push("raw_markdown_block", "", 0)
    token.content = state.getLines(startLine, endLine, state.blkIndent, false)
    token.map = [startLine, endLine]
    token.block = true
}

// Whether a line would end a paragraph (and so a lazy continuation).
const interrupts = (state: State, line: number, endLine: number): boolean => {
    if (state.sCount[line] < state.blkIndent) {
        return true
    }
    const old = state.parentType
    state.parentType = "paragraph"
    const stop = state.md.block.ruler.getRules("paragraph")
        .some((rule: any) => rule(state, line, endLine, true))
    state.parentType = old
    return stop
}

// GFM footnote definition: `[^label]: text`, continued by lines indented four
// spaces and by lazy paragraph lines. Kept whole as source.
const footnoteDefinition = (state: State, startLine: number, endLine: number, silent: boolean): boolean => {
    if (state.sCount[startLine] - state.blkIndent >= 4) {
        return false
    }
    const start = state.bMarks[startLine] + state.tShift[startLine]
    const match = /^\[\^([^\]\s]+)\]:/.exec(state.src.slice(start, state.eMarks[startLine]))
    if (!match) {
        return false
    }
    if (silent) {
        return true
    }
    let last = startLine
    let line = startLine + 1
    let blank = false
    while (line < endLine) {
        if (state.isEmpty(line)) {
            blank = true
        } else if (state.sCount[line] - state.blkIndent >= 4) {
            last = line
            blank = false
        } else if (!blank && !interrupts(state, line, endLine)
            && !/^\[\^[^\]\s]+\]:/.test(state.src.slice(state.bMarks[line] + state.tShift[line], state.eMarks[line]))) {
            // A lazy line, unless it starts the next footnote.
            last = line
        } else {
            break
        }
        line++
    }
    state.env.footnotes = state.env.footnotes || {}
    state.env.footnotes[normalizeLabel(match[1])] = true
    pushRawBlock(state, startLine, last + 1)
    state.line = last + 1
    return true
}

// `[^label]`, when the note defines that footnote.
const footnoteReference = (state: State, silent: boolean): boolean => {
    if (state.src.charCodeAt(state.pos) !== 0x5B || state.src.charCodeAt(state.pos + 1) !== 0x5E) {
        return false
    }
    const match = /^\[\^([^\]\s]+)\]/.exec(state.src.slice(state.pos, state.posMax))
    if (!match || !state.env.footnotes || !state.env.footnotes[normalizeLabel(match[1])]) {
        return false
    }
    if (!silent) {
        state.push("raw_markdown_inline", "", 0).content = match[0]
    }
    state.pos += match[0].length
    return true
}

// `~text~`: GFM strikethrough with one tilde, which markdown-it lacks. It
// pairs through markdown-it's own strikethrough post-processing.
const singleTilde = (state: State, silent: boolean): boolean => {
    if (silent || state.src.charCodeAt(state.pos) !== 0x7E) {
        return false
    }
    const scanned = state.scanDelims(state.pos, true)
    if (scanned.length !== 1) {
        return false
    }
    state.push("text", "", 0).content = "~"
    state.delimiters.push({
        marker: 0x7E,
        length: 0,
        token: state.tokens.length - 1,
        end: -1,
        open: scanned.can_open,
        close: scanned.can_close,
    })
    state.pos += 1
    return true
}

// Link reference definitions are kept as source (consecutive ones together),
// after markdown-it has recorded them for resolving references.
const keepDefinitions = (md: MarkdownIt) => {
    const original = ruleOf(md.block.ruler, "reference").fn
    md.block.ruler.at("reference", (state: State, startLine: number, endLine: number, silent: boolean) => {
        if (!original(state, startLine, endLine, silent)) {
            return false
        }
        if (silent) {
            return true
        }
        while (state.line < endLine && !state.isEmpty(state.line)
            && original(state, state.line, endLine, false)) {
            // Each call consumes one more definition.
        }
        pushRawBlock(state, startLine, state.line)
        return true
    })
}

// Notes on links and images written as references (`[text][label]`, `[text][]`
// or `[text]`), so they are written back the same way.
const markReferences = (md: MarkdownIt, name: "link" | "image") => {
    const original = ruleOf(md.inline.ruler, name).fn
    md.inline.ruler.at(name, (state: State, silent: boolean) => {
        const start = state.pos
        const count = state.tokens.length
        if (!original(state, silent)) {
            return false
        }
        if (silent) {
            return true
        }
        const end = state.pos
        const labelStart = name === "image" ? start + 1 : start
        const labelEnd = state.md.helpers.parseLinkLabel(state, labelStart, name === "link")
        state.pos = end
        const suffix = state.src.slice(labelEnd + 1, end)
        if (labelEnd < 0 || suffix.startsWith("(")) {
            return true
        }
        // Text before the link is flushed into a token of its own first.
        const opening = name === "image" ? "image" : "link_open"
        const token = state.tokens.slice(count).find((t: any) => t.type === opening)
        if (!token) {
            return true
        }
        token.attrSet(REFERENCE, JSON.stringify({
            suffix,
            text: state.src.slice(labelStart + 1, labelEnd),
            href: token.attrGet(name === "image" ? "src" : "href"),
            title: token.attrGet("title") || null,
        }))
        return true
    })
}

const setupParser = (md: MarkdownIt) => {
    // tiptap-markdown runs setup before every parse.
    if (md.__dinkyNoteMarkdown) {
        return
    }
    md.__dinkyNoteMarkdown = true
    // Raw HTML is tokenized so it can be kept, but never rendered as HTML.
    md.set({ html: true })
    md.renderer.rules.html_block = (tokens: any[], i: number) => rawBlock(md, tokens[i].content)
    md.renderer.rules.html_inline = (tokens: any[], i: number) =>
        // markdown-it-task-lists adds its checkboxes as inline HTML.
        tokens[i].content.startsWith(TASK_CHECKBOX)
            ? tokens[i].content
            : rawInline(md, tokens[i].content)
    md.renderer.rules.raw_markdown_block = (tokens: any[], i: number) => rawBlock(md, tokens[i].content)
    md.renderer.rules.raw_markdown_inline = (tokens: any[], i: number) => rawInline(md, tokens[i].content)
    md.block.ruler.before("reference", "footnote_definition", footnoteDefinition)
    md.inline.ruler.before("link", "footnote_reference", footnoteReference)
    md.inline.ruler.before("strikethrough", "single_tilde", singleTilde)
    keepDefinitions(md)
    markReferences(md, "link")
    markReferences(md, "image")
}

// markdown-it-task-lists marks a whole list as a task list when any item has a
// checkbox. The editor's task lists hold only task items, so split such a list
// into runs of plain and task items. Runs after the first are marked, so they
// are written back as the same list (see serializeBulletList).
const splitMixedTaskLists = (element: HTMLElement) => {
    element.querySelectorAll("ul[data-type=\"taskList\"]").forEach(list => {
        const items = Array.from(list.children)
        const isTask = (item: Element) => item.getAttribute("data-type") === "taskItem"
        if (items.every(isTask)) {
            return
        }
        let run: HTMLElement | null = null
        let runIsTask = false
        items.forEach(item => {
            if (!run || runIsTask !== isTask(item)) {
                run = list.ownerDocument.createElement("ul")
                runIsTask = isTask(item)
                if (runIsTask) {
                    run.setAttribute("data-type", "taskList")
                }
                if (item !== items[0]) {
                    run.setAttribute("data-continues", "true")
                }
                list.parentNode!.insertBefore(run, list)
            }
            run.appendChild(item)
        })
        list.remove()
    })
}

const isTightList = (element: HTMLElement) =>
    element.getAttribute("data-tight") === "true" || !element.querySelector("p")

const rawText = (element: HTMLElement, attribute: string) => ({
    text: element.getAttribute(attribute) || "",
})

export const RawMarkdownInline = Node.create({
    name: "rawMarkdownInline",
    group: "inline",
    inline: true,
    atom: true,
    selectable: true,
    addAttributes() {
        return { text: { default: "", rendered: false } }
    },
    parseHTML() {
        return [{ tag: `span[${RAW_INLINE}]`, priority: 100, getAttrs: el => rawText(el as HTMLElement, RAW_INLINE) }]
    },
    renderHTML({ node, HTMLAttributes }) {
        return ["code", mergeAttributes(HTMLAttributes, {
            [RAW_INLINE]: node.attrs.text,
            class: "raw-markdown",
            title: "Markdown kept as written. Edit it in the Markdown view.",
        }), node.attrs.text]
    },
    addStorage() {
        return {
            markdown: {
                serialize(state: State, node: any) {
                    state.text(node.attrs.text, false)
                },
                parse: { setup: setupParser, updateDOM: splitMixedTaskLists },
            },
        }
    },
})

export const RawMarkdownBlock = Node.create({
    name: "rawMarkdownBlock",
    group: "block",
    atom: true,
    selectable: true,
    addAttributes() {
        return { text: { default: "", rendered: false } }
    },
    parseHTML() {
        return [{ tag: `div[${RAW_BLOCK}]`, priority: 100, getAttrs: el => rawText(el as HTMLElement, RAW_BLOCK) }]
    },
    renderHTML({ node, HTMLAttributes }) {
        return ["pre", mergeAttributes(HTMLAttributes, {
            [RAW_BLOCK]: node.attrs.text,
            class: "raw-markdown",
            title: "Markdown kept as written. Edit it in the Markdown view.",
        }), node.attrs.text]
    },
    addStorage() {
        return {
            markdown: {
                serialize(state: State, node: any) {
                    state.text(node.attrs.text, false)
                    state.closeBlock(node)
                },
            },
        }
    },
})

interface Reference {
    suffix: string,
    text: string,
    href: string,
    title: string | null,
}

// Still valid only while the editor has not changed where it points.
const referenceOf = (attrs: any, href: string): Reference | null => {
    const ref: Reference | null = attrs.reference
    return ref && ref.href === href && (ref.title || null) === (attrs.title || null) ? ref : null
}

const isFullReference = (ref: Reference) => ref.suffix.length > 2

// Link and image attributes for references, and cell alignment for tables.
export const NoteMarkdownAttributes = Extension.create({
    name: "noteMarkdownAttributes",
    addGlobalAttributes() {
        return [
            {
                types: ["link", "image"],
                attributes: {
                    reference: {
                        default: null,
                        parseHTML: element => {
                            try {
                                return JSON.parse(element.getAttribute(REFERENCE) || "null")
                            } catch (e) {
                                return null
                            }
                        },
                        renderHTML: attributes => attributes.reference
                            ? { [REFERENCE]: JSON.stringify(attributes.reference) }
                            : {},
                    },
                },
            },
            {
                types: ["tableHeader", "tableCell"],
                attributes: {
                    align: {
                        default: null,
                        parseHTML: element => element.style.textAlign || element.getAttribute("align") || null,
                        renderHTML: attributes => attributes.align
                            ? { style: `text-align: ${attributes.align}` }
                            : {},
                    },
                },
            },
            {
                types: ["bulletList", "taskList"],
                attributes: {
                    continues: {
                        default: false,
                        parseHTML: element => element.getAttribute("data-continues") === "true",
                        renderHTML: attributes => attributes.continues ? { "data-continues": "true" } : {},
                    },
                },
            },
            {
                // tiptap-markdown tracks tightness for bullet and ordered
                // lists only, so task lists were always written loose.
                types: ["taskList"],
                attributes: {
                    tight: {
                        default: true,
                        parseHTML: element => isTightList(element),
                        renderHTML: attributes => attributes.tight ? { "data-tight": "true" } : {},
                    },
                },
            },
        ]
    },
})

const defaultLink = defaultMarkdownSerializer.marks.link as any

export const NoteLink = Link.extend({
    addStorage() {
        return {
            ...this.parent?.(),
            markdown: {
                serialize: {
                    open(state: State, mark: any, parent: any, index: number) {
                        if (referenceOf(mark.attrs, mark.attrs.href)) {
                            state.dinkyLinkStart = state.out.length
                            return "["
                        }
                        return defaultLink.open(state, mark, parent, index)
                    },
                    close(state: State, mark: any, parent: any, index: number) {
                        const ref = referenceOf(mark.attrs, mark.attrs.href)
                        if (!ref) {
                            return defaultLink.close(state, mark, parent, index)
                        }
                        const text = state.out.slice(state.out.indexOf("[", state.dinkyLinkStart) + 1)
                        return isFullReference(ref) || text === ref.text
                            ? "]" + ref.suffix
                            : "][" + ref.text + "]"
                    },
                    mixable: true,
                },
            },
        }
    },
})

const defaultImage = defaultMarkdownSerializer.nodes.image as any

export const NoteImage = Image.extend({
    addStorage() {
        return {
            ...this.parent?.(),
            markdown: {
                serialize(state: State, node: any, parent: any, index: number) {
                    const ref = referenceOf(node.attrs, node.attrs.src)
                    if (!ref) {
                        defaultImage(state, node, parent, index)
                        return
                    }
                    const alt = node.attrs.alt || ""
                    if (isFullReference(ref)) {
                        state.write("![" + state.esc(alt) + "]" + ref.suffix)
                    } else if (state.esc(alt) === ref.text) {
                        state.write("![" + ref.text + "]" + ref.suffix)
                    } else {
                        state.write("![" + state.esc(alt) + "][" + ref.text + "]")
                    }
                },
            },
        }
    },
})

const isBulletish = (node: any) =>
    !!node && (node.type.name === "bulletList" || node.type.name === "taskList")

// Bullet and task lists are both written with bullets. One that follows
// another is a separate list in Markdown only with a different marker, unless
// it continues the same list (split by splitMixedTaskLists).
function serializeBulletList(this: { editor: any }, state: State, node: any, parent: any, index: number) {
    const base = this.editor.storage.markdown.options.bulletListMarker || "-"
    const previous = index > 0 ? parent.child(index - 1) : null
    const last = state.dinkyLastList
    let marker = base
    if (isBulletish(previous) && last && last.node === previous) {
        if (node.attrs.continues && previous.type !== node.type) {
            marker = last.marker
            if (previous.attrs.tight && node.attrs.tight && state.closed === previous) {
                state.flushClose(1)
            }
        } else {
            marker = last.marker === "-" ? "*" : "-"
        }
    }
    state.renderList(node, "  ", () => marker + " ")
    state.dinkyLastList = { node, marker }
}

export const NoteBulletList = BulletList.extend({
    addStorage() {
        return {
            ...this.parent?.(),
            markdown: { serialize: serializeBulletList },
        }
    },
})

export const NoteTaskList = TaskList.extend({
    addStorage() {
        return {
            ...this.parent?.(),
            markdown: { serialize: serializeBulletList },
        }
    },
})

const ALIGN: Record<string, string> = {
    left: ":---",
    center: ":---:",
    right: "---:",
}

// A GFM table, keeping column alignment and escaping pipes in cells. Markdown
// cells hold one line, so a cell with several paragraphs is joined with spaces.
export const NoteTable = Table.extend({
    addStorage() {
        return {
            ...this.parent?.(),
            markdown: {
                serialize(state: State, node: any) {
                    const options = state.options
                    state.options = { ...options, escapeExtraCharacters: /\|/g }
                    state.inTable = true
                    node.forEach((row: any, _: number, i: number) => {
                        state.write("| ")
                        row.forEach((cell: any, __: number, j: number) => {
                            if (j) {
                                state.write(" | ")
                            }
                            cell.forEach((block: any, ___: number, k: number) => {
                                if (k && block.textContent.trim()) {
                                    state.write(" ")
                                }
                                if (block.textContent.trim()) {
                                    state.renderInline(block)
                                }
                            })
                        })
                        state.write(" |")
                        state.ensureNewLine()
                        if (!i) {
                            const delimiters: string[] = []
                            row.forEach((cell: any) => delimiters.push(ALIGN[cell.attrs.align] || "---"))
                            state.write(`| ${delimiters.join(" | ")} |`)
                            state.ensureNewLine()
                        }
                    })
                    state.closeBlock(node)
                    state.inTable = false
                    state.options = options
                },
            },
        }
    },
})
