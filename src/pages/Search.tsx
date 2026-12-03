import React, { useMemo } from "react"
import { Action } from "../models/Action"
import { Contents } from "../models/Contents"
import { sortByUpdated } from "../models/Item"
import { Term } from "../models/Term"
import { fetchTopics } from "../models/Topic"
import { fetchTasks, Task } from "../models/Task"
import { Note } from "../models/Note"
import { buildNoteIndex, isNoteDraft } from "../models/NoteIndex"
import { parseNoteQuery, runNoteQuery } from "../models/NoteQuery"
import { fetchWorks, Work } from "../models/Work"
import { Card } from "../views/Card"
import { MsgBox } from "../views/MsgBox"
import { NoteSummary } from "../views/NoteSummary"
import { Wrapper } from "../views/Wrapper"
import { ViewTopic } from "../views/ViewTopic"
import { ViewTask } from "../views/ViewTask"
import { icons } from "../views/Icon"
import { ViewWork } from "../views/ViewWork"
import styles from "../styles/Search.module.css"

type Props = Contents & {
    term: Term,
    clear: Action,
    newNote: (template?: string) => string,
    putNote: (id: string, item: Note, tombstone?: boolean) => boolean,
    putTask: (id: string, item: Task, tombstone?: boolean) => boolean,
    putWork: (id: string, item: Work, tombstone?: boolean) => boolean,
}

export function Search(props: Props) {

    const x1 = fetchTopics({
        topics: props.topics ? props.topics : {},
        archive: false,
        sortBy: [sortByUpdated(true)],
        term: props.term,
    })
    const x2 = fetchTopics({
        topics: props.topics ? props.topics : {},
        archive: true,
        sortBy: [sortByUpdated(true)],
        term: props.term,
    })
    const y1 = fetchTasks({
        tasks: props.tasks ? props.tasks : {},
        archive: false,
        sortBy: [sortByUpdated(true)],
        term: props.term,
    })
    const y2 = fetchTasks({
        tasks: props.tasks ? props.tasks : {},
        archive: true,
        sortBy: [sortByUpdated(true)],
        term: props.term,
    })
    const w1 = fetchWorks({
        works: props.works ? props.works : {},
        archive: false,
        sortBy: [sortByUpdated(true)],
        term: props.term,
    })
    const w2 = fetchWorks({
        works: props.works ? props.works : {},
        archive: true,
        sortBy: [sortByUpdated(true)],
        term: props.term,
    })

    const noteIndex = useMemo(() => buildNoteIndex(props.notes ? props.notes : {}), [props.notes])
    const noteQuery = useMemo(() => parseNoteQuery(props.term.source()), [props.term])
    const noteResults = useMemo(
        () => runNoteQuery(noteIndex, noteQuery).filter(result => !isNoteDraft(result.doc)),
        [noteIndex, noteQuery],
    )
    const z1 = noteResults.filter(result => !result.doc.archived)
    const z2 = noteResults.filter(result => result.doc.archived)

    const results = x1.length + y1.length + w1.length + z1.length
        + x2.length + y2.length + w2.length + z2.length

    const getReturnURL = () => {
        return window.location.toString().replace(/([^#]*).*/, "$1#" + props.term.source())
    }

    const group = (title: string, count: number, items: React.ReactNode) =>
        count
            ? <div className={styles.group}>
                <div className={styles.groupTitle}>{title}<span>{count}</span></div>
                {items}
            </div>
            : null

    return (
        <Wrapper layout="col">
            <Card title="Search Results" actions={[props.clear]} count={results ? results : undefined} countLabel="result">
                {
                    results
                        ?
                        <div className={styles.groups}>
                            {group("Topics", x1.length + x2.length,
                                <React.Fragment>
                                    {x1.map(item => <ViewTopic
                                        key={item.id}
                                        item={item}
                                        name={item.name}
                                        readonly={true}
                                        highlight={props.term}
                                        clear={props.clear}
                                        newNote={props.newNote}
                                        returnURL={getReturnURL()}
                                    />)}
                                    {x2.map(item => <ViewTopic
                                        key={item.id}
                                        item={item}
                                        name={item.name}
                                        readonly={true}
                                        highlight={props.term}
                                        clear={props.clear}
                                        newNote={props.newNote}
                                        returnURL={getReturnURL()}
                                    />)}
                                </React.Fragment>
                            )}
                            {group("Tasks", y1.length + y2.length,
                                <React.Fragment>
                                    {y1.map(item => <ViewTask
                                        key={item.id}
                                        item={item}
                                        readonly={true}
                                        highlight={props.term}
                                        icon={icons.tasks}
                                        clear={props.clear}
                                        putTask={props.putTask}
                                        returnURL={getReturnURL()}
                                    />)}
                                    {y2.map(item => <ViewTask
                                        key={item.id}
                                        item={item}
                                        readonly={true}
                                        highlight={props.term}
                                        icon={icons.tasks}
                                        clear={props.clear}
                                        putTask={props.putTask}
                                        returnURL={getReturnURL()}
                                    />)}
                                </React.Fragment>
                            )}
                            {group("Library", w1.length + w2.length,
                                <React.Fragment>
                                    {w1.map(item => <ViewWork
                                        key={item.id}
                                        item={item}
                                        readonly={true}
                                        highlight={props.term}
                                        icon={icons.works}
                                        clear={props.clear}
                                        putWork={props.putWork}
                                        returnURL={getReturnURL()}
                                    />)}
                                    {w2.map(item => <ViewWork
                                        key={item.id}
                                        item={item}
                                        readonly={true}
                                        highlight={props.term}
                                        icon={icons.works}
                                        clear={props.clear}
                                        putWork={props.putWork}
                                        returnURL={getReturnURL()}
                                    />)}
                                </React.Fragment>
                            )}
                            {group("Notes", z1.length,
                                <React.Fragment>
                                    {z1.map(result => <NoteSummary
                                        key={result.doc.id}
                                        doc={result.doc}
                                        snippet={result.snippet}
                                        highlights={result.highlights}
                                        backlinkCount={(noteIndex.backlinks[result.doc.id] || []).length}
                                        putNote={props.putNote}
                                        returnURL={getReturnURL()}
                                        onOpen={() => props.clear.action.apply([])}
                                        showActions={false}
                                    />)}
                                </React.Fragment>
                            )}
                            {group("Archived notes", z2.length,
                                <React.Fragment>
                                    {z2.map(result => <NoteSummary
                                        key={result.doc.id}
                                        doc={result.doc}
                                        snippet={result.snippet}
                                        highlights={result.highlights}
                                        backlinkCount={(noteIndex.backlinks[result.doc.id] || []).length}
                                        putNote={props.putNote}
                                        returnURL={getReturnURL()}
                                        onOpen={() => props.clear.action.apply([])}
                                        showActions={false}
                                    />)}
                                </React.Fragment>
                            )}
                        </div>
                        : <MsgBox emoji="🔍">Nothing found that matches your search term!</MsgBox>
                }
            </Card>
        </Wrapper>
    )
}
