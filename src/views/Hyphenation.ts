// Whether the browser really hyphenates the page's language. CSS can only ask
// whether `hyphens: auto` parses (@supports), not whether there is a
// dictionary for the language, and without one justified text opens wide gaps.
// So hyphenate a long word in a box too narrow for it, and see if it breaks
// across lines; with hyphenation off, the same word stays on one line.

const WORD = "incomprehensibilities"

const probe = (doc: Document, hyphens: string): number => {
    const box = doc.createElement("div")
    box.textContent = WORD
    box.setAttribute("aria-hidden", "true")
    box.style.cssText = [
        "position: absolute",
        "top: 0",
        "left: -9999px",
        "visibility: hidden",
        "width: 4em",
        "font-size: 16px",
        "line-height: 20px",
        "overflow-wrap: normal",
        "word-break: normal",
        `hyphens: ${hyphens}`,
        `-webkit-hyphens: ${hyphens}`,
    ].join("; ")
    doc.body.appendChild(box)
    const height = box.offsetHeight
    box.remove()
    return height
}

export function canHyphenate(doc: Document = document): boolean {
    try {
        const plain = probe(doc, "manual")
        return plain > 0 && probe(doc, "auto") > plain
    } catch (e) {
        return false
    }
}

// Marks the page so styles can justify text only where it hyphenates
// (`html[data-hyphenate]`).
export function markHyphenation(doc: Document = document) {
    if (canHyphenate(doc)) {
        doc.documentElement.setAttribute("data-hyphenate", "")
    } else {
        doc.documentElement.removeAttribute("data-hyphenate")
    }
}
