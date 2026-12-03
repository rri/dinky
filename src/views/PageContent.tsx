import { lazy, Suspense, useEffect, useState } from "react"
import { Route, Routes } from "react-router-dom"
import { Action } from "../models/Action"
import { Task } from "../models/Task"
import { Topic } from "../models/Topic"
import { Note } from "../models/Note"
import { Work } from "../models/Work"
import { Term } from "../models/Term"
import { Contents } from "../models/Contents"
import { Settings } from "../models/Settings"
import { Help } from "../pages/Help"
import { Notes } from "../pages/Notes"
import { ProviderStatus, Profile } from "../pages/Profile"
import { ProviderReview } from "../pages/ProviderReview"
import { ReviewPlan } from "../models/ProviderSync"
import { TaskDetails } from "../pages/TaskDetails"
import { Tasks } from "../pages/Tasks"
import { Today } from "../pages/Today"
import { Topics } from "../pages/Topics"
import { TopicDetails } from "../pages/TopicDetails"
import { Works } from "../pages/Works"
import { WorkDetails } from "../pages/WorkDetails"
import { Search } from "../pages/Search"
import { Wrapper } from "./Wrapper"
import { NotFound } from "../pages/NotFound"
import { DisplaySettings } from "../models/DisplaySettings"
import { RetentionSettings } from "../models/RetentionSettings"
import { StorageSettings } from "../models/StorageSettings"
import userguide from "../docs/UserGuide.md"
import styles from "../styles/PageContent.module.css"
import { icons } from "./Icon"

// The note editor (Tiptap) is large. Keep it out of the initial bundle and
// load it only when a note is opened.
const NoteDetails = lazy(() =>
    import("../pages/NoteDetails").then(module => ({ default: module.NoteDetails })))

interface Props {
    settings: Settings,
    contents: Contents,
    term: Term,
    back: Action,
    clear: Action,
    newTask: (template?: string) => string,
    newTopic: (template?: string) => string,
    newNote: (template?: string) => string,
    newWork: (template?: string) => string,
    putRetentionSettings: (value: RetentionSettings) => void,
    putDisplaySettings: (value: DisplaySettings) => void,
    putStorageSettings: (value: StorageSettings) => void,
    putTask: (id: string, item: Task, tombstone?: boolean) => boolean,
    putTopic: (id: string, item: Topic, tombstone?: boolean) => boolean,
    putNote: (id: string, item: Note, tombstone?: boolean) => boolean,
    putWork: (id: string, item: Work, tombstone?: boolean) => boolean,
    killTasks: (makeIdList: () => string[]) => void,
    exportData: () => void,
    importData: () => void,
    sync: (fullSync?: boolean) => void,
    registerNewHandler: (handler: (evt?: KeyboardEvent) => void) => void,
    registerExportHandler: (handler: (evt?: KeyboardEvent) => void) => void,
    registerImportHandler: (handler: (evt?: KeyboardEvent) => void) => void,
    providers?: ProviderStatus[],
    // Native works only (the library's, without providers' books).
    nativeWorks?: Record<string, Work>,
    prepareReview?: (source: string) => Promise<ReviewPlan>,
    completeReview?: (source: string, plan: ReviewPlan, links: Record<string, string>, separate: string[]) => void,
    cancelReview?: (source: string) => void,
    connectProvider?: (source: string) => void,
    disconnectProvider?: (source: string) => void,
    putBookRating?: (id: string, rating: number) => void,
    putBookNotes?: (id: string, notes: string) => void,
}

export function PageContent(props: Props) {

    const [userguideMarkdown, setUserguideMarkdown] = useState("")

    useEffect(() => {
        fetch(userguide)
            .then(res => res.text())
            .then(setUserguideMarkdown)
            .catch(() => setUserguideMarkdown("The user guide could not be loaded."))
    }, [])

    const tasks = props.contents.tasks || {}
    const notes = props.contents.notes || {}
    const topics = props.contents.topics || {}
    const works = props.contents.works || {}

    const search = (
        <Search
            tasks={tasks}
            notes={notes}
            topics={topics}
            works={works}
            term={props.term}
            clear={props.clear}
            newNote={props.newNote}
            putNote={props.putNote}
            putTask={props.putTask}
            putWork={props.putWork}
        />
    )

    const killAction = (action: () => void, undo?: boolean): Action => {
        return {
            icon: undo ? icons.restore : icons.trash,
            desc: undo ? "Restore this item" : "Delete this item",
            action,
        }
    }

    const routes = (
        <Routes>
            <Route
                path="/*"
                element={<Today
                    tasks={tasks}
                    works={works}
                    newTask={props.newTask}
                    newWork={props.newWork}
                    putTask={props.putTask}
                    putWork={props.putWork}
                    registerNewHandler={props.registerNewHandler}
                />}
            />
            <Route
                path="/tasks/*"
                element={<Tasks
                    tasks={tasks}
                    newTask={props.newTask}
                    putTask={props.putTask}
                    killTasks={props.killTasks}
                    registerNewHandler={props.registerNewHandler}
                />}
            />
            <Route
                path="/tasks/:id"
                element={<TaskDetails
                    tasks={tasks}
                    killAction={killAction}
                    backAction={props.back}
                    putTask={props.putTask}
                />}
            />
            <Route
                path="/notes/*"
                element={<Notes
                    notes={notes}
                    newNote={props.newNote}
                    putNote={props.putNote}
                    registerNewHandler={props.registerNewHandler}
                />}
            />
            <Route
                path="/notes/:id"
                element={<Suspense fallback={<Wrapper layout="col"><div className={styles.loading}>Loading note…</div></Wrapper>}>
                    <NoteDetails
                        notes={notes}
                        topics={topics}
                        killAction={killAction}
                        backAction={props.back}
                        putNote={props.putNote}
                        newNote={props.newNote}
                    />
                </Suspense>}
            />
            <Route
                path="/topics/*"
                element={<Topics
                    topics={topics}
                    newNote={props.newNote}
                    newTopic={props.newTopic}
                    putTopic={props.putTopic}
                    registerNewHandler={props.registerNewHandler}
                />}
            />
            <Route
                path="/topics/:id"
                element={<TopicDetails
                    tasks={tasks}
                    notes={notes}
                    works={works}
                    topics={topics}
                    killAction={killAction}
                    backAction={props.back}
                    clear={props.clear}
                    newNote={props.newNote}
                    putNote={props.putNote}
                    putTopic={props.putTopic}
                    putTask={props.putTask}
                    putWork={props.putWork}
                />}
            />
            <Route
                path="/works/*"
                element={<Works
                    works={works}
                    newWork={props.newWork}
                    putWork={props.putWork}
                    registerNewHandler={props.registerNewHandler}
                />}
            />
            <Route
                path="/works/:id"
                element={<WorkDetails
                    works={works}
                    killAction={killAction}
                    backAction={props.back}
                    putWork={props.putWork}
                    putBookRating={props.putBookRating}
                    putBookNotes={props.putBookNotes}
                />}
            />
            <Route
                path="/profile/*"
                element={<Profile
                    settings={props.settings}
                    putRetentionSettings={props.putRetentionSettings}
                    putDisplaySettings={props.putDisplaySettings}
                    putStorageSettings={props.putStorageSettings}
                    registerExportHandler={props.registerExportHandler}
                    registerImportHandler={props.registerImportHandler}
                    exportData={props.exportData}
                    importData={props.importData}
                    sync={props.sync}
                    providers={props.providers}
                    connectProvider={props.connectProvider}
                    disconnectProvider={props.disconnectProvider}
                />}
            />
            <Route
                path="/providers/:id/review"
                element={<ProviderReview
                    providers={props.providers}
                    nativeWorks={props.nativeWorks || {}}
                    prepareReview={props.prepareReview}
                    completeReview={props.completeReview}
                    cancelReview={props.cancelReview}
                />}
            />
            <Route
                path="/help/*"
                element={<Help userguide={userguideMarkdown} />}
            />
            <Route
                path="*"
                element={<NotFound />}
            />
        </Routes>
    )

    return (
        <Wrapper layout="col" className={styles.main} wrapClassName={styles.wrap} role="main">
            {props.term.source().length >= 3 ? search : routes}
        </Wrapper>
    )
}
