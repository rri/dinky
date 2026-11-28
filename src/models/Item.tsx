import { Term } from "./Term"
import { InferFields, isBoolean, isDateString, isOneOf, isString, local, optional, required } from "./Schema"

export interface Identifiable {
    id: string,
}

export interface Event {
    evt: string,
}

export const CreatableFields = { created: optional(isDateString) }
export type Creatable = InferFields<typeof CreatableFields>

// "unsynced" is device-local sync bookkeeping, never accepted from outside.
export const SyncableFields = { unsynced: local(optional(isBoolean)) }
export type Syncable = InferFields<typeof SyncableFields>

export const DeletableFields = { deleted: optional(isDateString) }
export type Deletable = InferFields<typeof DeletableFields>

export const UpdatableFields = { updated: optional(isDateString) }
export type Updatable = InferFields<typeof UpdatableFields>

export const DataObjFields = { data: required(isString) }
export type DataObj = InferFields<typeof DataObjFields>

export const SchedulableFields = { today: optional(isDateString) }
export type Schedulable = InferFields<typeof SchedulableFields>

export const PROGRESS_VALUES = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9] as const
export type Progress = typeof PROGRESS_VALUES[number]

export const CompletableFields = {
    archive: optional(isBoolean),
    progress: optional(isOneOf(PROGRESS_VALUES)),
}
export type Completable = InferFields<typeof CompletableFields>

export const NamedFields = { name: optional(isString) }
export type Named = InferFields<typeof NamedFields>

export interface Typed {
    path: ItemPath,
}

export type ItemPath = "settings.storage" | "settings.retention" | "settings.today" | "settings.display" | "settings.providers" | "contents.tasks" | "contents.topics" | "contents.notes" | "contents.works"

export type Writable = Event & Typed & Syncable & Updatable

export type Sorter = (x: any, y: any) => 1 | -1 | 0

function filterByStatus(extractor: (obj: any) => any, status: boolean) {
    return (obj: any) => extractor(obj) ? status : !status
}

function sortByChronology<T extends Creatable | Deletable | Updatable | Schedulable>(extractor: (item: T) => Date, reverse?: boolean) {
    return (x: T, y: T) => {
        const a = extractor(x)
        const b = extractor(y)
        if (reverse) {
            return a > b ? -1 : a < b ? 1 : 0
        } else {
            return a > b ? 1 : a < b ? -1 : 0
        }
    }
}

function withDefaultDate(obj: any, date: Date) {
    return obj ? new Date(obj) : date
}

export function reduceByTerm<T extends { data: string },>(term?: Term) {
    return (result: T[], value: T) => {
        if (term?.source()) {
            let count = 0
            const updated = value.data.replaceAll(term.value(), (match) => {
                count += 1
                return match
            })
            if (count > 0) {
                result.push({ ...value, data: updated })
            }
        } else {
            result.push(value)
        }
        return result
    }
}

export function filterByCreated(created: boolean) {
    return filterByStatus(item => item.created, created)
}

export function filterByUpdated(updated: boolean) {
    return filterByStatus(item => item.updated, updated)
}

export function filterByDeleted(deleted: boolean) {
    return filterByStatus(item => item.deleted, deleted)
}

export function filterByArchive(archive: boolean) {
    return filterByStatus(item => item.archive, archive)
}

export function filterByToday<T extends Schedulable>() {
    return (item: T) => {
        if (!item.today) return false
        return new Date(item.today).getTime() <= new Date().getTime()
    }
}

export function sortByData<T extends { data: string }>(reverse?: boolean) {
    return (x: T, y: T) => {
        const a = x.data
        const b = y.data
        if (!a && b) {
            return -1
        }
        if (a && !b) {
            return 1
        }
        if (!a && !b) {
            return 0
        }
        const cmp = a.localeCompare(b)
        if (cmp === 0) {
            return 0
        }
        if (reverse) {
            return cmp > 0 ? -1 : 1
        } else {
            return cmp > 0 ? 1 : -1
        }
    }
}

export function sortByCreated(reverse?: boolean) {
    return sortByChronology((item: Creatable) => withDefaultDate(item.created, new Date()), reverse)
}

export function sortByUpdated(reverse?: boolean) {
    return sortByChronology((item: Updatable) => withDefaultDate(item.updated, new Date()), reverse)
}

export function sortByDeleted(reverse?: boolean) {
    return sortByChronology((item: Deletable) => withDefaultDate(item.deleted, new Date()), reverse)
}

export function sortByToday(reverse?: boolean) {
    return sortByChronology((item: Schedulable) => withDefaultDate(item.today, new Date()), reverse)
}

export function belongsToToday<T extends Schedulable>(item: T) {
    return filterByToday()(item)
}

// Formats a date as "YYYY-MM-DD" in the user's local time zone, as expected
// by <input type="date">.
export function toLocalDateInput(date: Date): string {
    const pad = (n: number) => String(n).padStart(2, "0")
    return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`
}

// Parses a "YYYY-MM-DD" value from <input type="date"> as local midnight
// (the Date constructor would otherwise parse it as UTC midnight).
export function fromLocalDateInput(val: string): Date {
    const [y, m, d] = val.split("-").map(Number)
    return new Date(y, m - 1, d)
}
