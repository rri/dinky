import { render, screen, fireEvent, waitFor, within } from "@testing-library/react"
import { MemoryRouter, Route, Routes } from "react-router-dom"
import { ProviderReview } from "./ProviderReview"
import { RemoteBook } from "../models/Provider"
import { ReviewPlan } from "../models/ProviderSync"
import { Work } from "../models/Work"

const routerFuture = { v7_startTransition: true, v7_relativeSplatPath: true }

const book = (id: string, title: string, authors: string[]): RemoteBook => ({
    id, title, authors, state: "inactive", addedAt: 0, rating: 0, notes: "",
})

const works: Record<string, Work> = {
    w1: { data: "Middlemarch | George Eliot" },
    w2: { data: "Emma | Jane Austen" },
    w3: { data: "The Odyssey (Fagles) | Homer" },
    w4: { data: "Gone | Anon", deleted: "2026-01-01T00:00:00Z" },
}

const plan: ReviewPlan = {
    books: [
        book("b1", "Middlemarch", ["George Eliot"]),
        book("b2", "Emma", ["Jane Austen"]),
        book("b3", "Odyssey", ["Homer"]),
        book("b4", "Ulysses", ["James Joyce"]),
    ],
    suggested: { b1: "w1", b2: "w2" },
}

const provider = { id: "acme", name: "Acme", icon: "acme.svg", url: "https://acme.example", connected: true, pendingReview: true, books: 0 }

const renderReview = (more: any = {}) => render(
    <MemoryRouter future={routerFuture} initialEntries={["/providers/acme/review"]}>
        <Routes>
            <Route path="/providers/:id/review" element={
                <ProviderReview providers={[provider]} nativeWorks={works} prepareReview={async () => plan} {...more} />
            } />
        </Routes>
    </MemoryRouter>
)

describe("reviewing a provider's library before connecting", () => {
    it("says what will be merged, and what is in only one library", async () => {
        renderReview()
        await screen.findByText("Merge & Finish")
        const counts = screen.getAllByRole("listitem").map(li => li.textContent).filter(t => /\(to be /.test(t || ""))
        expect(counts.slice(0, 3)).toEqual(["2 in both (to be merged)", "1 local (to be retained)", "2 only in Acme (to be added)"])
        // The title links to the provider's site.
        expect(screen.getByRole("link", { name: "Acme" })).toHaveAttribute("href", "https://acme.example")
        expect(screen.getByText(/Finish connecting to/)).toBeInTheDocument()
        // A merged pair shows both sides.
        const pair = screen.getAllByText("Middlemarch")[0].closest("li")!
        expect(within(pair).getAllByText("Middlemarch")).toHaveLength(2)
        expect(within(pair).getByText("Here")).toBeInTheDocument()
        expect(within(pair).getByText("There")).toBeInTheDocument()
        // Deleted items aren't offered.
        expect(screen.queryByText("Gone")).not.toBeInTheDocument()
    })

    it("keeps suggested pairs separate, and merges others by hand", async () => {
        const completeReview = jest.fn()
        renderReview({ completeReview })
        await screen.findByText("Merge & Finish")

        // Emma isn't the same book after all.
        const emmaPair = screen.getAllByText("Emma")[0].closest("li")!
        fireEvent.click(within(emmaPair).getByRole("button", { name: "Keep separate" }))

        // The Odyssey is, though the titles differ.
        const merge = screen.getByRole("button", { name: "Merge" })
        expect(merge).toBeDisabled()
        fireEvent.click(within(screen.getByRole("listbox", { name: "books only here" })).getByText("The Odyssey (Fagles)"))
        // Picking on one side moves on to the other (the tabs, on small screens).
        expect(screen.getByRole("tab", { name: /Only there/ })).toHaveAttribute("aria-selected", "true")
        fireEvent.click(within(screen.getByRole("listbox", { name: "books only there" })).getByText("Odyssey"))
        const bar = screen.getByRole("button", { name: "Merge" }).parentElement!
        expect(bar).toHaveTextContent("HereThe Odyssey (Fagles)")
        expect(bar).toHaveTextContent("ThereOdyssey")
        fireEvent.click(merge)

        fireEvent.click(screen.getByRole("button", { name: "Merge & Finish" }))
        expect(completeReview).toHaveBeenCalledWith("acme", plan, { b1: "w1", b3: "w3" }, ["w2"])
    })

    it("finds books in long lists", async () => {
        renderReview()
        await screen.findByText("Merge & Finish")
        const onlyThere = screen.getByRole("listbox", { name: "books only there" })
        expect(within(onlyThere).getByText("Ulysses")).toBeInTheDocument()
        fireEvent.change(screen.getByRole("searchbox", { name: "Search books only there" }), { target: { value: "joyce" } })
        expect(within(screen.getByRole("listbox", { name: "books only there" })).queryByText("Odyssey")).not.toBeInTheDocument()
        expect(within(screen.getByRole("listbox", { name: "books only there" })).getByText("Ulysses")).toBeInTheDocument()
    })

    it("reads the library once, keeping the reader's choices when the page renders again", async () => {
        const prepareReview = jest.fn(async () => plan)
        const page = (fn: any) => (
            <MemoryRouter future={routerFuture} initialEntries={["/providers/acme/review"]}>
                <Routes>
                    <Route path="/providers/:id/review" element={
                        <ProviderReview providers={[provider]} nativeWorks={works} prepareReview={fn} />
                    } />
                </Routes>
            </MemoryRouter>
        )
        const { rerender } = render(page(prepareReview))
        await screen.findByText("Merge & Finish")
        fireEvent.click(within(screen.getAllByText("Emma")[0].closest("li")!).getByRole("button", { name: "Keep separate" }))
        // A new function, as the app passes on every render.
        rerender(page(() => prepareReview()))
        await new Promise(r => setTimeout(r, 0))
        expect(prepareReview).toHaveBeenCalledTimes(1)
        expect(screen.getAllByRole("listitem").map(li => li.textContent)[0]).toBe("1 in both (to be merged)")
    })

    it("can be cancelled", async () => {
        const cancelReview = jest.fn()
        renderReview({ cancelReview })
        await screen.findByText("Merge & Finish")
        fireEvent.click(screen.getByRole("button", { name: "Cancel" }))
        expect(cancelReview).toHaveBeenCalledWith("acme")
    })

    it("shows N/A for books without authors", async () => {
        const withAnonymous = { ...plan, books: [...plan.books, book("b5", "A zine", [])] }
        renderReview({ prepareReview: async () => withAnonymous })
        await screen.findByText("Merge & Finish")
        const zine = within(screen.getByRole("listbox", { name: "books only there" })).getByText("A zine").closest("button")!
        expect(zine).toHaveTextContent("A zineN/A")
    })

    it("says when the library can't be read", async () => {
        renderReview({ prepareReview: async () => { throw new Error("offline") } })
        await waitFor(() => expect(screen.getByText(/could not be read: offline/)).toBeInTheDocument())
    })
})
