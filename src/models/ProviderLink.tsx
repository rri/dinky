// That the library is linked to an account with an external provider: a
// setting synced (through the cloud) to every device, so the library is
// linked or not as a whole. Signing in stays per device (see ProviderSync).
//
// Unlinking leaves a tombstone (`unlinked`), so that a device that was
// offline meanwhile learns of it rather than bringing the link back; linking
// again later starts a new link (`linked`, which also identifies it). The
// newer change wins (by `updated`), as with other settings.

import { isDateString, isString } from "./Schema"
import { isProviderId } from "./ExternalBook"

export interface ProviderLink {
    // The provider's account the library is linked to (its username).
    account?: string,
    // When the current link was made (it identifies the link).
    linked?: string,
    // When the library was last unlinked.
    unlinked?: string,
    // Native works the reader chose to keep separate from the provider's
    // books (never linked to one automatically).
    separate?: string[],
    updated?: string,
}

// The links, by provider.
export type ProviderLinks = Record<string, ProviderLink>

// Whether the link is live (linked, and not unlinked since).
export const isLinked = (link?: ProviderLink): link is ProviderLink & { linked: string } =>
    !!link?.linked && (!link.unlinked || link.unlinked < link.linked)

// The current link's ID, if any.
export const linkId = (link?: ProviderLink): string | undefined =>
    isLinked(link) ? link.linked : undefined

const isObj = (val: any): val is Record<string, any> =>
    typeof val === "object" && val !== null && !Array.isArray(val)

export const sanitizeLink = (val: unknown): ProviderLink | undefined => {
    if (!isObj(val)) {
        return undefined
    }
    const res: ProviderLink = {}
    if (isString(val.account) && val.account.length <= 200) res.account = val.account
    if (isDateString(val.linked)) res.linked = val.linked
    if (isDateString(val.unlinked)) res.unlinked = val.unlinked
    if (isDateString(val.updated)) res.updated = val.updated
    if (Array.isArray(val.separate)) {
        res.separate = val.separate.filter((id: any) => isString(id) && id.length <= 128).slice(0, 100_000)
    }
    return res
}

export const sanitizeLinks = (val: unknown): ProviderLinks | undefined => {
    if (!isObj(val)) {
        return undefined
    }
    const res: ProviderLinks = {}
    Object.entries(val).forEach(([id, link]) => {
        const clean = isProviderId(id) ? sanitizeLink(link) : undefined
        clean && (res[id] = clean)
    })
    return res
}

// The newer of each provider's links.
export const mergeLinks = (curr?: ProviderLinks, next?: ProviderLinks): ProviderLinks => {
    const res: ProviderLinks = { ...curr }
    Object.entries(next || {}).forEach(([id, link]) => {
        const mine = res[id]
        if (!mine || !mine.updated || (link.updated && mine.updated < link.updated)) {
            res[id] = link
        }
    })
    return res
}
