import { NavLink, useNavigate } from "react-router-dom"
import { DisplaySettings, DisplayTheme } from "../models/DisplaySettings"
import { RetentionSettings } from "../models/RetentionSettings"
import { Settings } from "../models/Settings"
import { StorageSettings } from "../models/StorageSettings"
import { Card } from "../views/Card"
import { icons } from "../views/Icon"
import { InfoBox } from "../views/InfoBox"
import { LastSynced, LastSyncedDateTime } from "../views/LastSynced"
import { ActionLink, NumberSetting, OptionSetting, ProviderSetting, Setting, SettingList } from "../views/Settings"
import { Wrapper } from "../views/Wrapper"
import { Registry } from "../models/Registry"
// What the settings page shows about an external provider.
export interface ProviderStatus {
    id: string,
    name: string,
    icon: string,
    // The provider's site.
    url?: string,
    connected: boolean,
    needsReconnect?: boolean,
    // Connected without allowing everything dinky does with it.
    missingScopes?: boolean,
    // Connected, but what is to be merged hasn't been reviewed yet.
    pendingReview?: boolean,
    username?: string,
    displayName?: string,
    lastSynced?: string,
    books: number,
}

interface Props {
    settings: Settings,
    putRetentionSettings: (value: RetentionSettings) => void,
    putDisplaySettings: (value: DisplaySettings) => void,
    putStorageSettings: (value: StorageSettings) => void,
    registerExportHandler: (handler: (evt?: KeyboardEvent) => void) => void,
    registerImportHandler: (handler: (evt?: KeyboardEvent) => void) => void,
    exportData: () => void,
    importData: () => void,
    sync: (fullSync?: boolean) => void,
    providers?: ProviderStatus[],
    connectProvider?: (id: string) => void,
    disconnectProvider?: (id: string) => void,
}

const formatSynced = (val?: string) => val
    ? new Date(val).toISOString().slice(0, 16).replace('T', ' ')
    : "Never"


export function Profile(props: Props) {

    props.registerExportHandler((evt?: KeyboardEvent) => {
        evt?.preventDefault()
        props.exportData()
    })

    props.registerImportHandler((evt?: KeyboardEvent) => {
        evt?.preventDefault()
        props.importData()
    })

    const updateCloudSync = (s3Bucket: string,
        awsAccessKey: string,
        awsSecretKey: string,
        awsRegion: string,
        syncOnLoad: boolean,
        periodMinutes: number,
        autoPushItems: boolean,
        registry: Registry) => {
        props.putStorageSettings({
            s3Bucket,
            awsAccessKey,
            awsSecretKey,
            awsRegion,
            syncOnLoad,
            periodMinutes,
            autoPushItems,
            registry,
        })
    }

    const s3Bucket = props.settings.storage.s3Bucket || ""
    const awsAccessKey = props.settings.storage.awsAccessKey || ""
    const awsSecretKey = props.settings.storage.awsSecretKey || ""
    const awsRegion = props.settings.storage.awsRegion || ""
    const syncOnLoad = props.settings.storage.syncOnLoad || false
    const periodMinutes = props.settings.storage.periodMinutes || 0
    const autoPushItems = props.settings.storage.autoPushItems || false
    const registry = props.settings.storage.registry || { enabled: false, events: {} }

    const lastSynced = formatSynced(props.settings.storage.lastSynced)

    const navigate = useNavigate()
    const connect = (id: string) => () => props.connectProvider && props.connectProvider(id)
    const disconnect = (id: string) => () => props.disconnectProvider && props.disconnectProvider(id)

    // The provider's name, linking to its site.
    const named = (p: ProviderStatus) => p.url
        ? <a href={p.url} target="_blank" rel="noopener noreferrer">{p.name}</a>
        : <>{p.name}</>

    const providerRow = (p: ProviderStatus) => {
        const signIn = { label: "Sign in", onAction: connect(p.id) }
        const disconnectButton = { label: "Disconnect", onAction: disconnect(p.id) }
        if (!p.connected) {
            return <ProviderSetting key={p.id} icon={p.icon}
                label={<>Link your {named(p)} account</>} text={`Link your ${p.name} account`}
                actions={[signIn]} />
        }
        if (p.pendingReview && !p.needsReconnect) {
            return <ProviderSetting key={p.id} icon={p.icon}
                label={<>Finish linking your {named(p)} account</>} text={`Finish linking your ${p.name} account`}
                actions={[{ label: "Cancel", onAction: disconnect(p.id) }, { label: "Review", onAction: () => navigate(`/providers/${p.id}/review`) }]} />
        }
        if (p.needsReconnect || p.missingScopes) {
            // The connection ended (or needs more access): sign in again.
            return <ProviderSetting key={p.id} icon={p.icon}
                label={<>Link your {named(p)} account</>} text={`Link your ${p.name} account`}
                actions={[disconnectButton, signIn]} />
        }
        const who = p.username ? "@" + p.username : p.displayName
        return <ProviderSetting key={p.id} icon={p.icon}
            label={<>Connected to {named(p)}{who ? ` as ${who}` : ""}</>} text={`Connected to ${p.name}${who ? ` as ${who}` : ""}`}
            actions={[disconnectButton]} stack={true} />
    }


    return (
        <Wrapper layout="col">
            <Card title="Cloud Sync" id="cloud-sync" collapsible={true}>
                <SettingList>
                    <LastSynced>Last sync: <LastSyncedDateTime>{lastSynced}</LastSyncedDateTime></LastSynced>
                    <ActionLink
                        icon={icons.sync}
                        shortcuts={["s"]}
                        onClick={() => props.sync(false)}>
                        Sync
                    </ActionLink>
                    <ActionLink
                        icon={icons.sync}
                        shortcuts={["S"]}
                        onClick={() => props.sync(true)}>
                        Sync and compact data
                    </ActionLink>
                    <OptionSetting label="Sync on page load?" values={[
                        {
                            label: "Yes",
                            action: () => updateCloudSync(s3Bucket,
                                awsAccessKey,
                                awsSecretKey,
                                awsRegion,
                                true,
                                periodMinutes,
                                autoPushItems,
                                registry),
                            checked: syncOnLoad,
                        },
                        {
                            label: "No",
                            action: () => updateCloudSync(s3Bucket,
                                awsAccessKey,
                                awsSecretKey,
                                awsRegion,
                                false,
                                periodMinutes,
                                autoPushItems,
                                registry),
                            checked: !syncOnLoad,
                        },
                    ]}></OptionSetting>
                    <NumberSetting
                        name="periodMinutes"
                        label="Auto sync (minutes)"
                        value={periodMinutes}
                        onSave={value => updateCloudSync(s3Bucket,
                            awsAccessKey,
                            awsSecretKey,
                            awsRegion,
                            syncOnLoad,
                            value,
                            autoPushItems,
                            registry)}
                    />
                    <OptionSetting label="Auto push items?" values={[
                        {
                            label: "Yes",
                            action: () => updateCloudSync(s3Bucket,
                                awsAccessKey,
                                awsSecretKey,
                                awsRegion,
                                syncOnLoad,
                                periodMinutes,
                                true,
                                registry),
                            checked: autoPushItems,
                        },
                        {
                            label: "No",
                            action: () => updateCloudSync(s3Bucket,
                                awsAccessKey,
                                awsSecretKey,
                                awsRegion,
                                syncOnLoad,
                                periodMinutes,
                                false,
                                registry),
                            checked: !autoPushItems,
                        },
                    ]}></OptionSetting>
                    <InfoBox>Provide your AWS settings (<NavLink to="/help" aria-label="Help">help</NavLink>).</InfoBox>
                    <Setting
                        label="S3 Bucket"
                        name="s3Bucket"
                        type="text"
                        value={s3Bucket}
                        onChange={evt => updateCloudSync(evt.currentTarget.value, awsAccessKey, awsSecretKey, awsRegion, syncOnLoad, periodMinutes, autoPushItems, registry)}
                        onBlur={() => updateCloudSync(s3Bucket, awsAccessKey, awsSecretKey, awsRegion, syncOnLoad, periodMinutes, autoPushItems, registry)}
                        onKeyDownCapture={evt => evt.code === "Enter" && updateCloudSync(s3Bucket, awsAccessKey, awsSecretKey, awsRegion, syncOnLoad, periodMinutes, autoPushItems, registry)}
                    />
                    <Setting
                        label="Access Key"
                        name="awsAccessKey"
                        type="text"
                        value={awsAccessKey}
                        onChange={evt => updateCloudSync(s3Bucket, evt.currentTarget.value, awsSecretKey, awsRegion, syncOnLoad, periodMinutes, autoPushItems, registry)}
                        onBlur={() => updateCloudSync(s3Bucket, awsAccessKey, awsSecretKey, awsRegion, syncOnLoad, periodMinutes, autoPushItems, registry)
                        }
                        onKeyDownCapture={evt => evt.code === "Enter" && updateCloudSync(s3Bucket, awsAccessKey, awsSecretKey, awsRegion, syncOnLoad, periodMinutes, autoPushItems, registry)}
                    />
                    <Setting
                        label="Secret Key"
                        name="awsSecretKey"
                        type="password"
                        value={awsSecretKey}
                        onChange={evt => updateCloudSync(s3Bucket, awsAccessKey, evt.currentTarget.value, awsRegion, syncOnLoad, periodMinutes, autoPushItems, registry)}
                        onBlur={() => updateCloudSync(s3Bucket, awsAccessKey, awsSecretKey, awsRegion, syncOnLoad, periodMinutes, autoPushItems, registry)}
                        onKeyDownCapture={evt => evt.code === "Enter" && updateCloudSync(s3Bucket, awsAccessKey, awsSecretKey, awsRegion, syncOnLoad, periodMinutes, autoPushItems, registry)}
                    />
                    <Setting
                        label="Region"
                        name="awsRegion"
                        type="text"
                        placeholder="us-west-2"
                        value={awsRegion}
                        onChange={evt => updateCloudSync(s3Bucket, awsAccessKey, awsSecretKey, evt.currentTarget.value, syncOnLoad, periodMinutes, autoPushItems, registry)}
                        onBlur={() => updateCloudSync(s3Bucket, awsAccessKey, awsSecretKey, awsRegion, syncOnLoad, periodMinutes, autoPushItems, registry)}
                        onKeyDownCapture={evt => evt.code === "Enter" && updateCloudSync(s3Bucket, awsAccessKey, awsSecretKey, awsRegion, syncOnLoad, periodMinutes, autoPushItems, registry)}
                    />
                </SettingList>
            </Card>
            {
                props.providers && props.providers.length > 0 &&
                <Card title="External Providers" id="external-providers" collapsible={true}>
                    <SettingList>
                        {props.providers.map(providerRow)}
                    </SettingList>
                </Card>
            }
            <Card title="Display Preferences" id="theme-preferences" collapsible={true}>
                <SettingList>
                    <OptionSetting label="Theme" values={[
                        {
                            label: "Auto",
                            action: () => props.putDisplaySettings({
                                ...props.settings.display,
                                theme: DisplayTheme.Auto,
                            }),
                            checked: props.settings.display.theme === DisplayTheme.Auto,
                        },
                        {
                            label: "Light",
                            action: () => props.putDisplaySettings({
                                ...props.settings.display,
                                theme: DisplayTheme.Light,
                            }),
                            checked: props.settings.display.theme === DisplayTheme.Light,
                        },
                        {
                            label: "Dark",
                            action: () => props.putDisplaySettings({
                                ...props.settings.display,
                                theme: DisplayTheme.Dark,
                            }),
                            checked: props.settings.display.theme === DisplayTheme.Dark,
                        },
                    ]}></OptionSetting>
                </SettingList>
            </Card>
            <Card title="Manage Your Data" id="manage-your-data" collapsible={true}>
                <SettingList>
                    <NumberSetting
                        name="periodDays"
                        label="Retention period (days)"
                        value={props.settings.retention.periodDays || 0}
                        onSave={value => props.putRetentionSettings({
                            ...props.settings.retention,
                            periodDays: value,
                        })}
                    />
                    <ActionLink
                        icon={icons.download}
                        shortcuts={["d"]}
                        onClick={props.exportData}>
                        Export a copy of your data
                    </ActionLink>
                    <ActionLink
                        icon={icons.upload}
                        shortcuts={["u"]}
                        onClick={props.importData}>
                        Import data from a file
                    </ActionLink>
                </SettingList>
            </Card>
        </Wrapper >
    )
}
