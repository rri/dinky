import { filterByArchive, filterByDeleted, reduceByTerm, Sorter, DataObjFields, CreatableFields, DeletableFields, UpdatableFields, SyncableFields, SchedulableFields, CompletableFields } from "./Item"
import { InferFields, optional } from "./Schema"
import { isExt, isNotes, isRating } from "./ExternalBook"
import { Term } from "./Term"

// A library item linked to a provider's book (see ExternalBook.tsx) also has
// `ext`, and the book's rating and private notes.
export const ExternalFields = {
    ext: optional(isExt),
    rating: optional(isRating),
    notes: optional(isNotes),
}

export const WorkFields = { ...DataObjFields, ...CreatableFields, ...DeletableFields, ...UpdatableFields, ...SyncableFields, ...SchedulableFields, ...CompletableFields, ...ExternalFields }
export type Work = InferFields<typeof WorkFields>

interface Props {
    works: Record<string, Work>,
    archive: boolean,
    sortBy: Sorter[],
    term?: Term,
    filterMore?: (item: any) => boolean,
}

export function fetchWorks(props: Props) {
    const res = Object
        .entries(props.works)
        .map(([id, item]) => ({ id, ...item }))
        .filter(filterByDeleted(false))
        .reduce(reduceByTerm(props.term), [])
        .filter(filterByArchive(props.archive))
        .filter(props.filterMore ? props.filterMore : () => true)
    props.sortBy.forEach(s => res.sort(s))
    return res
}
