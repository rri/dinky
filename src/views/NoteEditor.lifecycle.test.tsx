import React, { lazy, Suspense } from "react"
import { render, screen } from "@testing-library/react"
import { MemoryRouter } from "react-router-dom"
import { buildNoteIndex } from "../models/NoteIndex"
import { Note } from "../models/Note"
import { NoteEditor } from "./NoteEditor"

describe("NoteEditor lifecycle", () => {
    // As when a note page is reloaded: part of the page is still loading, so
    // React renders the editor, suspends, and commits that render later.
    // Meanwhile useEditor destroys the editor it made for it (it destroys an
    // editor whose component has not mounted within a tick) and makes another.
    it("opens when its first render is held back by a suspended sibling", async () => {
        const note = { data: "# Title\n\nSome text.", created: new Date().toISOString() } as unknown as Note
        let resolve = () => { }
        const loaded = new Promise<{ default: React.ComponentType }>(done => {
            resolve = () => done({ default: () => <p>Loaded</p> })
        })
        const Later = lazy(() => loaded)
        render(
            <MemoryRouter>
                <Suspense fallback={<p>Loading</p>}>
                    <NoteEditor id="n1" item={note} index={buildNoteIndex({ n1: note })} putNote={() => true} />
                    <Later />
                </Suspense>
            </MemoryRouter>
        )
        await new Promise(done => setTimeout(done, 20))
        resolve()
        expect(await screen.findByText("Loaded")).toBeTruthy()
        expect(await screen.findByLabelText("Note content")).toBeTruthy()
        expect(await screen.findByText("Some text.")).toBeTruthy()
    })
})
