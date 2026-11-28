// The external providers dinky can connect to (see Provider.tsx). Adding a
// provider means writing its adapter and listing it here.

import { ProviderAdapter } from "../Provider"
import { mau } from "./Mau"

export const PROVIDERS: ProviderAdapter[] = [mau]

export const providerById = (id: string): ProviderAdapter | undefined =>
    PROVIDERS.find(p => p.id === id)
