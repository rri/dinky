import React from "react"
import { fireEvent, render, screen, act } from "@testing-library/react"
import { BrowserRouter, MemoryRouter } from "react-router-dom"
import { App } from "./App"
import { Store } from "../models/Store"

// Mock Store
jest.mock("../models/Store")

// Mock the device storage (used by the mau library cache)
jest.mock("../models/Storage", () => ({
    STORE_BOOKS: "books",
    STORE_SETTINGS: "settings",
    storage: {
        get: async () => null,
        getAll: async () => ({}),
        set: async () => undefined,
        setMany: async () => undefined,
        delete: async () => undefined,
        clear: async () => undefined,
    },
}))

// Mock uuid
jest.mock("uuid", () => ({
    v4: jest.fn(() => "mock-uuid"),
}))

// Mock matchMedia for theme detection
window.matchMedia = window.matchMedia || function() {
    return {
        matches: false,
        addListener: function() {},
        removeListener: function() {},
        addEventListener: function() {},
        removeEventListener: function() {},
    };
};

describe("App", () => {
    let mockStoreInstance: any

    beforeEach(() => {
        mockStoreInstance = {
            loadFromDisk: jest.fn(),
            start: jest.fn(() => () => {}),
            cloudSyncData: jest.fn(),
            putRetentionSettings: jest.fn(),
            putDisplaySettings: jest.fn(),
            putStorageSettings: jest.fn(),
            putItem: jest.fn(),
            tombstoneItems: jest.fn(),
            loadFromData: jest.fn(),
            setPartners: jest.fn(),
            latest: jest.fn(),
            exclusive: jest.fn(),
        }
        ;(Store as jest.Mock).mockImplementation(() => mockStoreInstance)
    })

    it("renders the main components", () => {
        render(
            <MemoryRouter>
                <App />
            </MemoryRouter>
        )
        
        // Header/Nav elements
        expect(screen.getByText("Today")).toBeInTheDocument()
        expect(screen.getByText("Topics")).toBeInTheDocument()
        expect(screen.getByText("Tasks")).toBeInTheDocument()
        expect(screen.getByText("Notes")).toBeInTheDocument()
        expect(screen.getByText("Library")).toBeInTheDocument()
        
        // Search box
        expect(screen.getByPlaceholderText("Enter text to search...")).toBeInTheDocument()
    })

    it("loads data from disk on mount", () => {
        render(
            <MemoryRouter>
                <App />
            </MemoryRouter>
        )
        
        expect(mockStoreInstance.loadFromDisk).toHaveBeenCalled()
    })

    it("keeps a new note open when its content is cleared", async () => {
        window.history.pushState({}, "", "/notes")
        render(
            <BrowserRouter>
                <App />
            </BrowserRouter>
        )
        await act(async () => {
            fireEvent.click(screen.getByTitle("Add a new note"))
        })
        expect(await screen.findByText("Note Details")).toBeInTheDocument()
        fireEvent.click(screen.getByText("Markdown"))
        const source = screen.getByLabelText("Note Markdown source")
        fireEvent.change(source, { target: { value: "Something" } })
        fireEvent.change(source, { target: { value: "" } })
        fireEvent.blur(source)
        expect(screen.getByText("Note Details")).toBeInTheDocument()
        expect(screen.queryByText("The note you're looking for cannot be found!")).not.toBeInTheDocument()
    })
})
