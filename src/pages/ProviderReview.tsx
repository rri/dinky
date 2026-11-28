import { useEffect, useMemo, useRef, useState } from "react"
import { useParams } from "react-router-dom"
import { RemoteBook } from "../models/Provider"
import { normalizeTitle, parseWorkData } from "../models/Match"
import { ReviewPlan } from "../models/ProviderSync"
import { Work } from "../models/Work"
import { Card } from "../views/Card"
import { InfoBox } from "../views/InfoBox"
import { MsgBox } from "../views/MsgBox"
import { NOT_AVAILABLE } from "../views/ViewItem"
import { Wrapper } from "../views/Wrapper"
import { ProviderStatus } from "./Profile"
import styles from "../styles/ProviderReview.module.css"

interface Props {
    providers?: ProviderStatus[],
    nativeWorks: Record<string, Work>,
    prepareReview?: (source: string) => Promise<ReviewPlan>,
    completeReview?: (source: string, plan: ReviewPlan, links: Record<string, string>, separate: string[]) => void,
    cancelReview?: (source: string) => void,
}

const PAGE = 50
// Above this many, the (long, mostly fine) list of books in both starts closed.
const OPEN_BOTH_UP_TO = 10

type Side = "here" | "there"

interface Entry {
    id: string,
    title: string,
    authors: string,
    sortKey: string,
}

const nativeEntry = (id: string, work: Work): Entry => {
    const { title, authors } = parseWorkData(work.data)
    return { id, title, authors: authors.join(", "), sortKey: normalizeTitle(title) }
}

const bookEntry = (book: RemoteBook): Entry =>
    ({ id: book.id, title: book.title, authors: book.authors.join(", "), sortKey: normalizeTitle(book.title) })

const byTitle = (a: Entry, b: Entry) => a.sortKey.localeCompare(b.sortKey)

const matches = (entry: Entry, filter: string) => {
    const f = filter.trim().toLowerCase()
    return !f || entry.title.toLowerCase().includes(f) || entry.authors.toLowerCase().includes(f)
}

function Line(props: { entry: Entry }) {
    return (
        <span className={styles.line}>
            <span className={styles.title}>{props.entry.title || NOT_AVAILABLE}</span>
            <span className={styles.authors}>{props.entry.authors || NOT_AVAILABLE}</span>
        </span>
    )
}

interface ListProps {
    label: string,
    entries: Entry[],
    selected?: string,
    onSelect: (id?: string) => void,
}

// A searchable list of books, shown a page at a time, from which one can be
// picked.
function PickList(props: ListProps) {
    const [filter, setFilter] = useState("")
    const [shown, setShown] = useState(PAGE)
    const visible = props.entries.filter(e => matches(e, filter))
    return (
        <Wrapper layout="col" className={styles.list}>
            <input
                className={styles.filter}
                type="search"
                aria-label={`Search ${props.label}`}
                placeholder="Search by title or author"
                value={filter}
                onChange={evt => {
                    setFilter(evt.currentTarget.value)
                    setShown(PAGE)
                }}
            />
            {
                visible.length
                    ? <ul className={styles.rows} role="listbox" aria-label={props.label}>
                        {visible.slice(0, shown).map(entry => (
                            <li key={entry.id}>
                                <button
                                    type="button"
                                    role="option"
                                    aria-selected={props.selected === entry.id}
                                    className={[styles.row, styles.pick, props.selected === entry.id ? styles.selected : ""].join(" ")}
                                    onClick={() => props.onSelect(props.selected === entry.id ? undefined : entry.id)}>
                                    <Line entry={entry} />
                                </button>
                            </li>
                        ))}
                    </ul>
                    : <p className={styles.empty}>{filter ? "Nothing matches." : "None."}</p>
            }
            {
                visible.length > shown &&
                <button type="button" className={styles.more} onClick={() => setShown(shown + PAGE)}>
                    Show {Math.min(PAGE, visible.length - shown)} more of {visible.length - shown}
                </button>
            }
        </Wrapper>
    )
}

// Before connecting a provider's library: what will be merged (the same book
// in both libraries, the provider's copy kept), and what is only in one of
// them. The reader can merge books by hand, and keep suggested pairs apart.
export function ProviderReview(props: Props) {

    const { id = "" } = useParams()
    const provider = props.providers?.find(p => p.id === id)
    const name = provider?.name || id

    const [plan, setPlan] = useState<ReviewPlan>()
    const [error, setError] = useState<string>()
    const [links, setLinks] = useState<Record<string, string>>({})
    const [separate, setSeparate] = useState<Set<string>>(new Set())
    const [pickedNative, setPickedNative] = useState<string>()
    const [pickedBook, setPickedBook] = useState<string>()
    // Which list shows on narrow screens, where they don't fit side by side.
    const [side, setSide] = useState<Side>("here")
    const [mergedShown, setMergedShown] = useState(PAGE)
    const [mergedFilter, setMergedFilter] = useState("")
    const [done, setDone] = useState(false)

    // The library is read once per review (not again when the page renders
    // again, which would undo the reader's choices), and only once the
    // connection (loaded from disk) is waiting for this review.
    const prepareRef = useRef(props.prepareReview)
    prepareRef.current = props.prepareReview
    const ready = !!provider?.connected && !!provider?.pendingReview
    useEffect(() => {
        const prepare = prepareRef.current
        if (!prepare || !id || !ready) {
            return
        }
        let live = true
        prepare(id)
            .then(res => {
                if (live) {
                    setPlan(res)
                    setLinks(res.suggested)
                }
            })
            .catch(e => live && setError(e?.message || "unexpected error"))
        return () => { live = false }
    }, [id, ready])

    const natives = useMemo(() => Object.entries(props.nativeWorks)
        .filter(([, work]) => !work.deleted && !!work.data?.trim()), [props.nativeWorks])

    const books = useMemo(() => {
        const res: Record<string, RemoteBook> = {}
        plan?.books.forEach(book => res[book.id] = book)
        return res
    }, [plan])

    if (!provider || !provider.connected) {
        return <MsgBox emoji="🔌">There's nothing to review: connect a library in Settings first.</MsgBox>
    }
    if (!provider.pendingReview || done) {
        return <MsgBox emoji="✅">Your {name} library is connected.</MsgBox>
    }

    const title = <>
        Finish connecting to {provider.url
            ? <a href={provider.url} target="_blank" rel="noopener noreferrer" onClick={evt => evt.stopPropagation()}>{name}</a>
            : name}...
    </>

    const cancel = <button type="button" className={styles.button} onClick={() => props.cancelReview && props.cancelReview(id)}>Cancel</button>

    if (error) {
        return (
            <Wrapper layout="col">
                <Card title={title}>
                    <InfoBox>Your {name} library could not be read: {error}</InfoBox>
                    <div className={styles.actions}>
                        {cancel}
                        <button type="button" className={styles.button} onClick={() => window.location.reload()}>Try again</button>
                    </div>
                </Card>
            </Wrapper>
        )
    }
    if (!plan) {
        return <MsgBox emoji="📚">Reading your {name} library...</MsgBox>
    }

    const linkedNatives = new Set(Object.values(links))
    const merged = Object.entries(links)
        .filter(([bookId, workId]) => books[bookId] && props.nativeWorks[workId])
        .map(([bookId, workId]) => ({ book: bookEntry(books[bookId]), native: nativeEntry(workId, props.nativeWorks[workId]) }))
        .filter(pair => matches(pair.book, mergedFilter) || matches(pair.native, mergedFilter))
        .sort((a, b) => byTitle(a.book, b.book))
    const nativeOnly = natives.filter(([workId]) => !linkedNatives.has(workId)).map(([workId, work]) => nativeEntry(workId, work)).sort(byTitle)
    const bookOnly = plan.books.filter(book => !links[book.id]).map(bookEntry).sort(byTitle)
    const mergedCount = Object.keys(links).length

    const keepSeparate = (bookId: string) => {
        const workId = links[bookId]
        const next = { ...links }
        delete next[bookId]
        setLinks(next)
        if (plan.suggested[bookId] === workId) {
            setSeparate(new Set([...Array.from(separate), workId]))
        }
    }

    // Picking a book on one side moves on to the other (where they are one
    // after the other), until both are picked.
    const pickNative = (workId?: string) => {
        setPickedNative(workId)
        workId && !pickedBook && setSide("there")
    }

    const pickBook = (bookId?: string) => {
        setPickedBook(bookId)
        bookId && !pickedNative && setSide("here")
    }

    const merge = () => {
        if (!pickedNative || !pickedBook) {
            return
        }
        setLinks({ ...links, [pickedBook]: pickedNative })
        const next = new Set(separate)
        next.delete(pickedNative)
        setSeparate(next)
        setPickedNative(undefined)
        setPickedBook(undefined)
        setSide("here")
    }

    const finish = () => {
        setDone(true)
        props.completeReview && props.completeReview(id, plan, links, Array.from(separate))
    }

    const native = pickedNative ? nativeEntry(pickedNative, props.nativeWorks[pickedNative]) : undefined
    const book = pickedBook ? bookEntry(books[pickedBook]) : undefined

    const pickLine = (where: Side, entry?: Entry) => (
        <button type="button" className={styles.pickLine} onClick={() => setSide(where)}>
            <span className={styles.where}>{where === "here" ? "Here" : "There"}</span>
            {entry ? <span className={styles.title}>{entry.title || NOT_AVAILABLE}</span> : <span className={styles.placeholder}>Pick a book</span>}
        </button>
    )

    return (
        <Wrapper layout="col">
            <Card title={title}>
                <ul className={styles.counts}>
                    <li><strong>{mergedCount}</strong> in both (to be merged)</li>
                    <li><strong>{nativeOnly.length}</strong> local (to be retained)</li>
                    <li><strong>{bookOnly.length}</strong> only in {name} (to be added)</li>
                </ul>
                <div className={styles.actions}>
                    {cancel}
                    <button type="button" className={[styles.button, styles.primary].join(" ")} onClick={finish}>Merge &amp; Finish</button>
                </div>
            </Card>
            <Card title="Merge by hand" collapsible={true}>
                <p className={styles.help}>
                    These look like they are unique to one or the other library. If they must be merged,
                    pick one item from each side and merge them.
                </p>
                <div className={styles.mergeBar} aria-live="polite">
                    <span className={styles.picks}>
                        {pickLine("here", native)}
                        {pickLine("there", book)}
                    </span>
                    <button type="button" className={[styles.button, styles.primary].join(" ")} disabled={!native || !book} onClick={merge}>Merge</button>
                </div>
                <div className={styles.tabs} role="tablist" aria-label="Lists">
                    <button type="button" role="tab" aria-selected={side === "here"}
                        className={[styles.tab, side === "here" ? styles.activeTab : ""].join(" ")}
                        onClick={() => setSide("here")}>Only here <span className={styles.count}>{nativeOnly.length}</span></button>
                    <button type="button" role="tab" aria-selected={side === "there"}
                        className={[styles.tab, side === "there" ? styles.activeTab : ""].join(" ")}
                        onClick={() => setSide("there")}>Only there <span className={styles.count}>{bookOnly.length}</span></button>
                </div>
                <div className={styles.columns}>
                    <Wrapper layout="col" className={[styles.column, side === "here" ? "" : styles.hiddenNarrow].join(" ")}>
                        <h3 className={styles.heading}>Only here <span className={styles.count}>{nativeOnly.length}</span></h3>
                        <PickList label="books only here" entries={nativeOnly} selected={pickedNative} onSelect={pickNative} />
                    </Wrapper>
                    <Wrapper layout="col" className={[styles.column, side === "there" ? "" : styles.hiddenNarrow].join(" ")}>
                        <h3 className={styles.heading}>Only there <span className={styles.count}>{bookOnly.length}</span></h3>
                        <PickList label="books only there" entries={bookOnly} selected={pickedBook} onSelect={pickBook} />
                    </Wrapper>
                </div>
            </Card>
            <Card title="In both libraries" count={mergedCount || undefined} collapsible={true} defaultCollapsed={mergedCount > OPEN_BOTH_UP_TO}>
                <p className={styles.help}>These look like the same book in both, and will be merged. Keep separate any that aren't the same.</p>
                <input
                    className={styles.filter}
                    type="search"
                    aria-label="Search books in both libraries"
                    placeholder="Search by title or author"
                    value={mergedFilter}
                    onChange={evt => {
                        setMergedFilter(evt.currentTarget.value)
                        setMergedShown(PAGE)
                    }}
                />
                {
                    merged.length
                        ? <ul className={styles.rows}>
                            {merged.slice(0, mergedShown).map(pair => (
                                <li key={pair.book.id} className={[styles.row, styles.pair].join(" ")}>
                                    <span className={styles.pairBooks}>
                                        <span className={styles.side}><span className={styles.where}>Here</span><Line entry={pair.native} /></span>
                                        <span className={styles.side}><span className={styles.where}>There</span><Line entry={pair.book} /></span>
                                    </span>
                                    <button type="button" className={styles.button} onClick={() => keepSeparate(pair.book.id)}>Keep separate</button>
                                </li>
                            ))}
                        </ul>
                        : <p className={styles.empty}>{mergedFilter ? "Nothing matches." : "None."}</p>
                }
                {
                    merged.length > mergedShown &&
                    <button type="button" className={styles.more} onClick={() => setMergedShown(mergedShown + PAGE)}>
                        Show {Math.min(PAGE, merged.length - mergedShown)} more of {merged.length - mergedShown}
                    </button>
                }
            </Card>
        </Wrapper>
    )
}
