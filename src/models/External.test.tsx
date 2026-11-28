import { Cloud, REMOTE_EXTERNAL_PATH } from "./Cloud"
import { empty, mergeData, toExport } from "./AppState"
import { ExternalState } from "./ProviderLink"
import { sanitizeState } from "./Sanitize"

// A fake S3: an in-memory bucket honouring conditional writes (plain classes,
// as the Jest config resets jest.fn mocks between tests).
const bucket = new Map<string, { body: string, etag: string }>()
const calls: string[] = []

jest.mock("@aws-sdk/client-s3", () => {
    class Command { input: any; constructor(input: any) { this.input = input } }
    class GetObjectCommand extends Command { }
    class PutObjectCommand extends Command { }
    class ListObjectsV2Command extends Command { }
    class DeleteObjectCommand extends Command { }
    const fail = (status: number) => Object.assign(new Error("s3 " + status), { $metadata: { httpStatusCode: status } })
    class S3Client {
        async send(cmd: any) {
            const { Key, IfMatch, IfNoneMatch, Body } = cmd.input
            const store = (global as any).__bucket as Map<string, { body: string, etag: string }>
            if (cmd instanceof GetObjectCommand) {
                (global as any).__calls.push(`GET ${Key}`)
                const obj = store.get(Key)
                if (!obj) throw fail(404)
                return { ETag: obj.etag, Body: { transformToString: async () => obj.body } }
            }
            if (cmd instanceof PutObjectCommand) {
                (global as any).__calls.push(`PUT ${Key}`)
                const hook = (global as any).__interfere
                if (hook) { (global as any).__interfere = undefined; hook() }
                const obj = store.get(Key)
                if (IfNoneMatch === "*" && obj) throw fail(412)
                if (IfMatch && obj?.etag !== IfMatch) throw fail(412)
                const etag = `"e${++(global as any).__etags}"`
                store.set(Key, { body: Body, etag })
                return { ETag: etag }
            }
            throw fail(400)
        }
    }
    return { S3Client, GetObjectCommand, PutObjectCommand, ListObjectsV2Command, DeleteObjectCommand }
})

const cfg = { s3Bucket: "b", awsAccessKey: "a", awsSecretKey: "s", awsRegion: "r" }

const link = { linked: "2026-01-01T00:00:00.000Z", account: "reader", updated: "2026-01-01T00:00:00.000Z" }
const ext = { source: "acme", id: "b1", origin: "native" as const, link: link.linked }
const state = (items: ExternalState["items"]): ExternalState => ({ links: { acme: link }, items })

describe("the external state in the cloud", () => {
    beforeEach(() => {
        bucket.clear()
        calls.length = 0
        Object.assign(global as any, { __bucket: bucket, __calls: calls, __etags: 0, __interfere: undefined })
    })

    it("is written when new, then only when something changed", async () => {
        const cloud = new Cloud(() => { })
        const local = state({ w1: { ext, rating: 4, updated: "2026-01-02T00:00:00.000Z" } })
        await cloud.syncExternal(cfg, local)
        expect(calls).toEqual([`GET ${REMOTE_EXTERNAL_PATH}`, `PUT ${REMOTE_EXTERNAL_PATH}`])
        expect(JSON.parse(bucket.get(REMOTE_EXTERNAL_PATH)!.body).items.w1.rating).toBe(4)

        calls.length = 0
        await cloud.syncExternal(cfg, local)
        expect(calls).toEqual([`GET ${REMOTE_EXTERNAL_PATH}`])
    })

    it("merges with what another device wrote (the newer of each entry wins)", async () => {
        const cloud = new Cloud(() => { })
        await cloud.syncExternal(cfg, state({
            w1: { ext, rating: 5, updated: "2026-01-03T00:00:00.000Z" },
            w2: { ext: { ...ext, id: "b2" }, updated: "2026-01-01T00:00:00.000Z" },
        }))
        const merged = await cloud.syncExternal(cfg, state({
            w1: { ext, rating: 1, updated: "2026-01-02T00:00:00.000Z" },
            w3: { ext: { ...ext, id: "b3" }, updated: "2026-01-02T00:00:00.000Z" },
        }))
        expect(merged.items.w1.rating).toBe(5)
        expect(Object.keys(merged.items).sort()).toEqual(["w1", "w2", "w3"])
        expect(JSON.parse(bucket.get(REMOTE_EXTERNAL_PATH)!.body).items.w3).toBeDefined()
    })

    it("never overwrites a write made meanwhile: it reads again and merges", async () => {
        const cloud = new Cloud(() => { })
        await cloud.syncExternal(cfg, state({ w1: { ext, updated: "2026-01-01T00:00:00.000Z" } }))
        ;(global as any).__interfere = () => {
            bucket.set(REMOTE_EXTERNAL_PATH, {
                body: JSON.stringify(state({ w1: { ext, updated: "2026-01-01T00:00:00.000Z" }, w9: { ext: { ...ext, id: "b9" }, updated: "2026-01-05T00:00:00.000Z" } })),
                etag: '"other"',
            })
        }
        await cloud.syncExternal(cfg, state({ w1: { ext, rating: 3, updated: "2026-01-02T00:00:00.000Z" } }))
        const stored = JSON.parse(bucket.get(REMOTE_EXTERNAL_PATH)!.body)
        expect(stored.items.w9).toBeDefined()
        expect(stored.items.w1.rating).toBe(3)
    })
})

describe("older versions of dinky", () => {
    it("can't drop links: they live apart from the data an older version rewrites", () => {
        // This device's state: a linked item.
        const mine = empty()
        mine.contents.works = { w1: { data: "Emma | Jane Austen", updated: "2026-01-01T00:00:00.000Z" } }
        mine.external = state({ w1: { ext, rating: 4, updated: "2026-01-01T00:00:00.000Z" } })

        // What goes into the cloud's data object never holds the links...
        const uploaded = JSON.parse(JSON.stringify(toExport(mine)))
        expect(uploaded.external).toBeUndefined()

        // ...so an older version reading it, editing the item, and writing
        // it back (as it knows it) changes nothing about the links here.
        const older = sanitizeState(uploaded)
        older.contents.works!.w1 = { data: "Emma: A Novel | Jane Austen", updated: "2026-01-02T00:00:00.000Z" }
        const back = sanitizeState(JSON.parse(JSON.stringify(older)))
        const merged = mergeData(mine, back, true)
        expect(merged.contents.works!.w1.data).toBe("Emma: A Novel | Jane Austen")
        expect(merged.external!.items.w1).toEqual({ ext, rating: 4, updated: "2026-01-01T00:00:00.000Z" })
        expect(merged.external!.links.acme).toEqual(link)
    })
})
