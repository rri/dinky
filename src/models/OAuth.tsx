// A public OAuth 2.1 client with PKCE (no client secret), for providers that
// let people sign in and allow dinky access. dinky is known to the provider by
// its address (its client_id), and is sent back to its profile page.

import { fetchJson, ProviderError } from "./Provider"

export interface OAuthConfig {
    // The provider's address, as it identifies itself (`iss`).
    issuer: string,
    authorizeUrl: string,
    tokenUrl: string,
    revokeUrl: string,
    // Space-separated.
    scopes: string,
    // Where the sign-in in progress is kept (sessionStorage).
    key: string,
}

export interface Tokens {
    accessToken: string,
    refreshToken: string,
    expiresAt: number,
    scope: string,
}

const b64url = (bytes: Uint8Array) => btoa(String.fromCharCode(...Array.from(bytes)))
    .replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "")

const randomString = (len: number) => b64url(crypto.getRandomValues(new Uint8Array(len)))

const challengeOf = async (verifier: string) =>
    b64url(new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(verifier))))

export class OAuthClient {

    private config: OAuthConfig

    constructor(config: OAuthConfig) {
        this.config = config
    }

    clientId() {
        return window.location.origin + "/"
    }

    redirectUri() {
        return window.location.origin + "/profile"
    }

    // Whether all the scopes dinky asks for were allowed.
    hasAllScopes(granted: string): boolean {
        const set = new Set(granted.split(/\s+/))
        return this.config.scopes.split(" ").every(s => set.has(s))
    }

    // Sends the browser to the provider to sign in and allow dinky access.
    async begin(assign: (url: string) => void = url => window.location.assign(url)) {
        const verifier = randomString(32)
        const state = randomString(16)
        sessionStorage.setItem(this.config.key, JSON.stringify({ verifier, state }))
        const query = new URLSearchParams({
            response_type: "code",
            client_id: this.clientId(),
            redirect_uri: this.redirectUri(),
            scope: this.config.scopes,
            state,
            code_challenge: await challengeOf(verifier),
            code_challenge_method: "S256",
        })
        assign(`${this.config.authorizeUrl}?${query}`)
    }

    // Whether the query string is the provider sending the browser back after
    // a sign-in started here.
    isCallback(search: string): boolean {
        const p = new URLSearchParams(search)
        return p.has("state") && (p.has("code") || p.has("error")) && !!sessionStorage.getItem(this.config.key)
    }

    // Completes the sign-in: checks that the answer is the provider's to the
    // request this browser made, and gets the tokens.
    async finish(search: string): Promise<Tokens> {
        const p = new URLSearchParams(search)
        const saved = (() => {
            try {
                return JSON.parse(sessionStorage.getItem(this.config.key) || "null")
            } catch (e) {
                return null
            }
        })()
        sessionStorage.removeItem(this.config.key)
        if (!saved || p.get("state") !== saved.state || p.get("iss") !== this.config.issuer) {
            throw new ProviderError(400, "The answer didn't come from the provider, or from this sign-in.")
        }
        const error = p.get("error")
        if (error) {
            throw new ProviderError(400, error === "access_denied"
                ? "Access wasn't allowed."
                : `The provider couldn't connect (${error}).`, error)
        }
        return this.tokenRequest({
            grant_type: "authorization_code",
            code: p.get("code") || "",
            redirect_uri: this.redirectUri(),
            code_verifier: saved.verifier,
        })
    }

    refresh(refreshToken: string): Promise<Tokens> {
        return this.tokenRequest({ grant_type: "refresh_token", refresh_token: refreshToken })
    }

    // Ends the access a token gives (best effort).
    async revoke(token: string) {
        try {
            await fetchJson(this.config.revokeUrl, {
                method: "POST",
                body: new URLSearchParams({ token, client_id: this.clientId() }),
            })
        } catch (e) {
            // ignore: the reader can also end the access with the provider
        }
    }

    private async tokenRequest(params: Record<string, string>): Promise<Tokens> {
        const body = await fetchJson(this.config.tokenUrl, {
            method: "POST",
            body: new URLSearchParams({ ...params, client_id: this.clientId() }),
        })
        if (typeof body?.access_token !== "string" || typeof body?.refresh_token !== "string") {
            throw new ProviderError(200, "The provider's answer could not be read.")
        }
        const expiresIn = typeof body.expires_in === "number" ? body.expires_in : 3600
        return {
            accessToken: body.access_token,
            refreshToken: body.refresh_token,
            expiresAt: Date.now() + expiresIn * 1000,
            scope: typeof body.scope === "string" ? body.scope : this.config.scopes,
        }
    }
}
