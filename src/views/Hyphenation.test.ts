import { canHyphenate, markHyphenation } from "./Hyphenation"

// jsdom does no layout, so fake the probe's height: one 20px line, or three
// when the browser breaks the word with hyphens.
const layout = (hyphenates: boolean) =>
    jest.spyOn(HTMLElement.prototype, "offsetHeight", "get").mockImplementation(function (this: HTMLElement) {
        return hyphenates && this.style.hyphens === "auto" ? 60 : 20
    })

describe("Hyphenation", () => {
    afterEach(() => {
        jest.restoreAllMocks()
        document.documentElement.removeAttribute("data-hyphenate")
    })

    it("marks the page when the browser breaks words with hyphens", () => {
        layout(true)
        expect(canHyphenate()).toBe(true)
        markHyphenation()
        expect(document.documentElement.hasAttribute("data-hyphenate")).toBe(true)
    })

    it("leaves the page unmarked when hyphens: auto does nothing", () => {
        layout(false)
        expect(canHyphenate()).toBe(false)
        markHyphenation()
        expect(document.documentElement.hasAttribute("data-hyphenate")).toBe(false)
    })

    it("leaves the page unmarked without layout", () => {
        expect(canHyphenate()).toBe(false)
    })

    it("removes its probe", () => {
        layout(true)
        canHyphenate()
        expect(document.body.children).toHaveLength(0)
    })
})
