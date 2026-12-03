import React from "react"
import ReactDOM from "react-dom/client"
import { BrowserRouter } from "react-router-dom"
import { App } from "./views/App"
import { markHyphenation } from "./views/Hyphenation"
import * as serviceWorkerRegistration from './serviceWorkerRegistration';
import "./index.css"

markHyphenation()

const root = ReactDOM.createRoot(
    document.getElementById('root') as HTMLElement
)

root.render(
    <React.StrictMode>
        <BrowserRouter>
            <App />
        </BrowserRouter>
    </React.StrictMode>
)

serviceWorkerRegistration.register();
