import { render, screen, fireEvent, within } from "@testing-library/react"
import { BrowserRouter, MemoryRouter, Route, Routes } from "react-router-dom"
import { WorkDetails } from "./WorkDetails"
import { Works } from "./Works"
import { Profile } from "./Profile"
import { Work } from "../models/Work"
import { DisplayTheme } from "../models/DisplaySettings"
import { icons } from "../views/Icon"

const routerFuture = { v7_startTransition: true, v7_relativeSplatPath: true }

const killAction = (action: () => void) => ({ icon: icons.trash, desc: "Delete this item", action })
const backAction = { icon: icons.back, desc: "Go back", action: () => { } }

const link = "2026-01-01T00:00:00.000Z"

// The library: an item linked to a book in mau's library, and a native one.
const works: Record<string, Work> = {
    w1: {
        data: "Emma | Jane Austen", created: "2020-01-01T00:00:00Z", today: "2026-01-01T00:00:00Z",
        rating: 3, notes: "A *fine* book",
        ext: { source: "mau", id: "b1", origin: "native", link },
    },
    w2: { data: "Ulysses | James Joyce", created: "2020-01-01T00:00:00Z" },
    w3: { data: "Piranesi | Susanna Clarke", created: "2020-01-01T00:00:00Z", ext: { source: "mau", origin: "dinky", link } },
}

const renderDetails = (path: string, more: any = {}) => render(
    <MemoryRouter future={routerFuture} initialEntries={[path]}>
        <Routes>
            <Route path="/works/:id" element={
                <WorkDetails
                    works={works}
                    killAction={killAction}
                    backAction={backAction}
                    putWork={() => true}
                    {...more}
                />
            } />
        </Routes>
    </MemoryRouter>
)

describe("a linked book's details", () => {
    it("shows rating and private notes instead of reminders", () => {
        renderDetails("/works/w1")
        expect(screen.getByText("Emma")).toBeInTheDocument()
        expect(screen.queryByText("Remind Me")).not.toBeInTheDocument()
        expect(screen.getByText("Rating")).toBeInTheDocument()
        expect(screen.getByText("Private Notes")).toBeInTheDocument()
        expect(screen.getByText("fine")).toBeInTheDocument()
        expect((screen.getByLabelText("★★★") as HTMLInputElement).checked).toBe(true)
    })

    it("can be deleted, like other items", () => {
        const putWork = jest.fn(() => true)
        renderDetails("/works/w1", { putWork })
        fireEvent.click(screen.getByTitle("Delete this item"))
        expect(putWork).toHaveBeenCalledWith("w1", expect.objectContaining({ data: "Emma | Jane Austen" }), true)
    })

    it("saves ratings and notes", () => {
        const putBookRating = jest.fn()
        const putBookNotes = jest.fn()
        renderDetails("/works/w1", { putBookRating, putBookNotes })
        fireEvent.click(screen.getByLabelText("★★★★★"))
        expect(putBookRating).toHaveBeenCalledWith("w1", 5)

        fireEvent.click(screen.getByRole("button", { name: "Edit private notes" }))
        const editor = screen.getByLabelText("Private notes")
        fireEvent.change(editor, { target: { value: "Changed" } })
        fireEvent.blur(editor)
        expect(putBookNotes).toHaveBeenCalledWith("w1", "Changed")
    })

    it("opens the book on mau, from the book's row (not the heading)", () => {
        const open = jest.spyOn(window, "open").mockImplementation(() => null)
        renderDetails("/works/w1")
        expect(screen.getAllByTitle("View on https://maubooks.org")).toHaveLength(1)
        fireEvent.click(screen.getByTitle("View on https://maubooks.org"))
        expect(open).toHaveBeenCalledWith("https://maubooks.org/catalog/b1", "_blank", "noopener,noreferrer")
        open.mockRestore()
    })

    it("has no link until mau has the book", () => {
        renderDetails("/works/w3")
        expect(screen.getByText("Private Notes")).toBeInTheDocument()
        expect(screen.queryByTitle("View on https://maubooks.org")).not.toBeInTheDocument()
    })

    it("is edited in place, like other items", () => {
        const putWork = jest.fn(() => true)
        renderDetails("/works/w1", { putWork })
        fireEvent.click(screen.getByText("Emma"))
        const editor = screen.getByDisplayValue("Emma | Jane Austen")
        fireEvent.keyDown(editor, { key: "a" })
        fireEvent.change(editor, { target: { value: "Emma: A Novel | Jane Austen" } })
        fireEvent.blur(editor)
        expect(putWork).toHaveBeenCalledWith("w1", expect.objectContaining({ data: "Emma: A Novel | Jane Austen" }))
    })

    it("still shows reminders for native items", () => {
        renderDetails("/works/w2")
        expect(screen.getByText("Remind Me")).toBeInTheDocument()
        expect(screen.queryByText("Private Notes")).not.toBeInTheDocument()
    })
})

describe("the library", () => {
    it("lists linked books with native items, linked ones with a link to mau", () => {
        render(
            <BrowserRouter future={routerFuture}>
                <Works works={works} newWork={() => "id"} putWork={() => true} registerNewHandler={() => { }} />
            </BrowserRouter>
        )
        expect(screen.getByText("Emma")).toBeInTheDocument()
        expect(screen.getByText("Ulysses")).toBeInTheDocument()
        expect(screen.getAllByTitle("View on https://maubooks.org")).toHaveLength(1)
    })

    it("shows N/A for items without a title", () => {
        const noTitle = { w9: { data: "| Jane Austen", created: "2020-01-01T00:00:00Z" } }
        render(
            <BrowserRouter future={routerFuture}>
                <Works works={noTitle} newWork={() => "id"} putWork={() => true} registerNewHandler={() => { }} />
            </BrowserRouter>
        )
        expect(screen.getByText("N/A")).toBeInTheDocument()
        expect(screen.getByText("Jane Austen")).toBeInTheDocument()
    })

    it("shows N/A for items without authors", () => {
        const noAuthors = { w9: { data: "A blog post", created: "2020-01-01T00:00:00Z" } }
        render(
            <BrowserRouter future={routerFuture}>
                <Works works={noAuthors} newWork={() => "id"} putWork={() => true} registerNewHandler={() => { }} />
            </BrowserRouter>
        )
        expect(screen.getByText("A blog post")).toBeInTheDocument()
        expect(screen.getByText("N/A")).toBeInTheDocument()
    })
})

describe("the external providers settings", () => {
    const settings = {
        storage: { registry: { enabled: false, events: {} } },
        retention: { periodDays: 30 },
        display: { theme: DisplayTheme.Auto },
    }

    const provider = { id: "acme", name: "Acme", icon: "acme.svg", books: 0 }

    const renderProfile = (more: any) => render(
        <BrowserRouter future={routerFuture}>
            <Profile
                settings={settings as any}
                putRetentionSettings={() => { }}
                putDisplaySettings={() => { }}
                putStorageSettings={() => { }}
                registerExportHandler={() => { }}
                registerImportHandler={() => { }}
                exportData={() => { }}
                importData={() => { }}
                sync={() => { }}
                {...more}
            />
        </BrowserRouter>
    )

    it("offers to link the account, naming the provider with a link to its site", () => {
        const connectProvider = jest.fn()
        renderProfile({ providers: [{ ...provider, url: "https://acme.example", connected: false }], connectProvider })
        expect(screen.getByText("External Providers")).toBeInTheDocument()
        const line = screen.getByTitle("Link your Acme account")
        expect(line).toHaveTextContent("Link your Acme account")
        expect(within(line).getByRole("link", { name: "Acme" })).toHaveAttribute("href", "https://acme.example")
        fireEvent.click(screen.getByRole("button", { name: "Sign in" }))
        expect(connectProvider).toHaveBeenCalledWith("acme")
    })

    it("shows the connection (and nothing more), and disconnects", () => {
        const disconnectProvider = jest.fn()
        renderProfile({ providers: [{ ...provider, url: "https://acme.example", connected: true, username: "reader", books: 12 }], disconnectProvider })
        const line = screen.getByTitle("Connected to Acme as @reader")
        expect(within(line).getByRole("link", { name: "Acme" })).toBeInTheDocument()
        expect(screen.queryByText(/12 books/)).not.toBeInTheDocument()
        fireEvent.click(screen.getByRole("button", { name: "Disconnect" }))
        expect(disconnectProvider).toHaveBeenCalledWith("acme")
    })

    it("offers to sign in again or disconnect when the connection has ended", () => {
        const connectProvider = jest.fn()
        const disconnectProvider = jest.fn()
        renderProfile({ providers: [{ ...provider, connected: true, needsReconnect: true, books: 1 }], connectProvider, disconnectProvider })
        expect(screen.getByTitle("Link your Acme account")).toBeInTheDocument()
        fireEvent.click(screen.getByRole("button", { name: "Sign in" }))
        fireEvent.click(screen.getByRole("button", { name: "Disconnect" }))
        expect(connectProvider).toHaveBeenCalledWith("acme")
        expect(disconnectProvider).toHaveBeenCalledWith("acme")
    })

    it("offers the same when more access is needed", () => {
        renderProfile({ providers: [{ ...provider, connected: true, missingScopes: true, books: 1 }] })
        expect(screen.getByTitle("Link your Acme account")).toBeInTheDocument()
        expect(screen.getByRole("button", { name: "Sign in" })).toBeInTheDocument()
        expect(screen.getByRole("button", { name: "Disconnect" })).toBeInTheDocument()
    })

    it("asks to finish linking with a review", () => {
        const disconnectProvider = jest.fn()
        renderProfile({ providers: [{ ...provider, connected: true, pendingReview: true, books: 0 }], disconnectProvider })
        expect(screen.getByTitle("Finish linking your Acme account")).toBeInTheDocument()
        expect(screen.getByRole("button", { name: "Review" })).toBeInTheDocument()
        fireEvent.click(screen.getByRole("button", { name: "Cancel" }))
        expect(disconnectProvider).toHaveBeenCalledWith("acme")
    })

    it("has no section without providers", () => {
        renderProfile({ providers: [] })
        expect(screen.queryByText("External Providers")).not.toBeInTheDocument()
    })
})
