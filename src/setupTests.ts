import '@testing-library/jest-dom'
import { TextDecoder, TextEncoder } from 'util'

// React Router 7 needs TextEncoder/TextDecoder, which jsdom doesn't provide:
// use Node's.
Object.assign(globalThis, { TextEncoder, TextDecoder })

// No test reaches the network. The fetch polyfill would send a real request
// (e.g. App loading the user guide), and jsdom reports the refused connection
// as a console error whenever it happens to land, failing tests at random.
// Unless a test mocks fetch, requests never settle, so nothing updates after
// the test either.
beforeEach(() => {
    global.fetch = jest.fn(() => new Promise<Response>(() => { }))
})

// Fail tests on any console.warn or console.error output.
// This ensures warnings and errors are addressed, not ignored.
const failOnConsole = (method: 'warn' | 'error') => {
    const original = console[method]
    beforeEach(() => {
        console[method] = (...args: any[]) => {
            original.apply(console, args)
            throw new Error(
                `console.${method} was called during test:\n${args.map(a => (typeof a === 'string' ? a : JSON.stringify(a))).join(' ')}`
            )
        }
    })
    afterEach(() => {
        console[method] = original
    })
}

failOnConsole('warn')
failOnConsole('error')
