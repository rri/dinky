import ReactMarkdown from "react-markdown"
import remarkGfm from "remark-gfm"
import { useState } from "react"
import { Enriched } from "./Enriched"
import { Link } from "./Link"
import { Wrapper } from "./Wrapper"
import styles from "../styles/ViewItem.module.css"

interface Props {
    notes: string,
    placeholder: string,
    onSave: (notes: string) => void,
}

// Private notes on a book from a provider, edited the way notes are: click (or Enter) to
// edit, and the change is saved when the editor loses focus or on Escape.
// Unlike a note, the notes may be empty.
export function ViewPrivateNotes(props: Props) {

    const [edit, setEdit] = useState(false)

    const save = (value: string) => {
        setEdit(false)
        if (value !== props.notes) {
            props.onSave(value)
        }
    }

    return (
        <Wrapper layout="col" className={styles.main}>
            <Wrapper layout="row">
                {
                    edit
                        ? <textarea
                            autoFocus
                            name="notes"
                            aria-label="Private notes"
                            className={[styles.data, styles.edit].join(" ")}
                            rows={10}
                            spellCheck={false}
                            defaultValue={props.notes}
                            placeholder={props.placeholder}
                            onBlur={evt => save(evt.currentTarget.value)}
                            onKeyDownCapture={evt => {
                                if (evt.key === "Escape") {
                                    evt.preventDefault()
                                    save(evt.currentTarget.value)
                                }
                            }}
                        />
                        : <div
                            className={[styles.data, styles.link, props.notes ? "" : styles.readonly].join(" ")}
                            tabIndex={0}
                            role="button"
                            aria-label="Edit private notes"
                            onClick={() => setEdit(true)}
                            onKeyDown={evt => {
                                if (evt.target === evt.currentTarget && evt.key === "Enter") {
                                    evt.preventDefault()
                                    setEdit(true)
                                }
                            }}>
                            {
                                props.notes
                                    ? <ReactMarkdown
                                        children={props.notes}
                                        remarkPlugins={[remarkGfm]}
                                        components={{ a: Link, p: Enriched }}
                                    />
                                    : props.placeholder
                            }
                        </div>
                }
            </Wrapper>
        </Wrapper>
    )
}
