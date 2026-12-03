import styles from "../styles/Highlight.module.css"

interface Props {
    text: string,
    terms?: string[],
}

const escape = (value: string): string =>
    value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")

// Highlights the literal query terms that matched a note. Terms are escaped,
// so a search for punctuation cannot turn into a pattern.
export function Highlight(props: Props) {
    const terms = (props.terms || [])
        .map(term => term.trim())
        .filter((term, index, all) => !!term && all.indexOf(term) === index)
        .sort((a, b) => b.length - a.length)
        .slice(0, 12)

    if (!terms.length || !props.text) {
        return <>{props.text}</>
    }

    const pattern = new RegExp(`(${terms.map(escape).join("|")})`, "gi")
    return (
        <>
            {props.text.split(pattern).map((part, index) =>
                index % 2 === 1
                    ? <mark key={index} className={styles.mark}>{part}</mark>
                    : <span key={index}>{part}</span>
            )}
        </>
    )
}
