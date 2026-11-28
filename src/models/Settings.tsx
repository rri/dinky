import { DisplaySettings } from "./DisplaySettings"
import { RetentionSettings } from "./RetentionSettings"
import { StorageSettings } from "./StorageSettings"
import { ProviderLinks } from "./ProviderLink"

export interface Settings {
    storage: StorageSettings,
    retention: RetentionSettings,
    display: DisplaySettings,
    // Links to external providers' accounts (synced).
    providers?: ProviderLinks,
}
