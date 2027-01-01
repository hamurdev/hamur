import { afterEach, beforeEach, expect, test } from "bun:test"
import { AsyncLocalStorage } from "node:async_hooks"
import { parsePolicies } from "../../authz/parse.ts"
import { parseSchema } from "../../authz/schema.ts"
import { resolveSchema } from "../../authz/validate.ts"
import type { EntityRef } from "../../shared/authz.ts"
import { DiagnosticError } from "../../shared/diagnostic-link.ts"
import { defineCachedFunction } from "../cache.ts"
import { sharedRequestContext, type RequestStore } from "../context.ts"
import { createEvent } from "../event.ts"
import { sqlFragment } from "../sql-fragment.ts"
import { memoryDriver } from "../storage/drivers/memory.ts"
import { mountStorage, unmountStorage } from "../storage/index.ts"
import { authorizedWhere } from "./authorized-where.ts"
import { can, canEach, explain } from "./authorize.ts"
import { defineEntities, linkSource, setAuthz, type LinkSource, type TemplateLink } from "./define.ts"
import { exposeDecisions } from "./expose.ts"
import { linksByResource, linkTemplates } from "./links.ts"
import { createTableSource } from "./table.ts"

const { schema } = resolveSchema([
  parseSchema(
    `entity Role enum ["staff", "admin"];
entity User in [Role];
entity Folder;
entity Document in [Folder] { public: Bool };
entity Report;
action view, edit, share appliesTo { principal: [User], resource: [Document, Report] };`,
    "schema.cedarschema",
  ),
])

const policiesOf = (text: string) =>
  parsePolicies(text, "docs.cedar").map((policy) => ({
    id: policy.annotations[0]!.value,
    source: `docs.cedar:${policy.loc.line}`,
    policy,
  }))
const POLICIES = policiesOf(
  `@id("doc-public")
permit (principal, action == Action::"view", resource) when { resource.public };
@id("share")
permit (principal == ?principal, action == Action::"view", resource == ?resource);
@id("folder-share")
permit (principal in ?principal, action, resource is Document in ?resource) unless { resource.public };
@id("ban")
forbid (principal == ?principal, action, resource);
@id("lock")
forbid (principal, action, resource == ?resource) when { resource.public };`,
)

const ref = (type: string) => (id: string) => ({ type, id })
const [user, role, folder, doc] = [ref("User"), ref("Role"), ref("Folder"), ref("Document")]
const ada = user("ada")
/** `d1` and `d2` are in the folder `f`; `open` is public. */
const DOCS: Record<string, { public: boolean; parents: EntityRef[] }> = {
  d1: { public: false, parents: [folder("f")] },
  d2: { public: false, parents: [folder("f")] },
  d3: { public: false, parents: [] },
  open: { public: true, parents: [folder("f")] },
}
const IDS = Object.keys(DOCS)

let policies: typeof POLICIES
let links: LinkSource | undefined
let calls: Array<Omit<Parameters<LinkSource>[0], "event">>
let principal: EntityRef | null
let listed: boolean

const context = sharedRequestContext(() => new AsyncLocalStorage<RequestStore>())!
const request = () => createEvent(new Request("http://localhost/"))

beforeEach(() => {
  policies = POLICIES
  links = undefined
  calls = []
  principal = ada
  listed = false
  const record = schema.actions.get('Action::"view"')!.appliesTo!.context
  const applying = (action: string) =>
    policies.flatMap(({ policy }, at) =>
      !policy.template && (policy.action.kind !== "eq" || policy.action.entity.id === action) ? [at] : [],
    )
  setAuthz({
    engine: () => import("./check.ts"),
    where: () => import("./where.ts"),
    policies: async () => ({
      default: {
        policies,
        entityTypes: schema.entityTypes,
        contexts: { view: record, edit: record, share: record },
        actions: {
          view: { type: "Action", id: "view", groups: [] },
          edit: { type: "Action", id: "edit", groups: [] },
          share: { type: "Action", id: "share", groups: [] },
        },
        index: Object.fromEntries(
          ["view", "edit", "share"].flatMap((action) => [
            [`${action}|User|Document`, applying(action)],
            [`${action}|User|Report`, []],
          ]),
        ),
      },
    }),
    entities: async () => ({
      default: defineEntities({
        principal: () => principal,
        sources: {
          User: (ids) => ids.map((id) => ({ id, attrs: {}, parents: [role("staff")] })),
          Document: listed
            ? createTableSource(
                {
                  table: "docs",
                  attributes: { public: { column: "public", boolean: true } },
                  parents: { folder: "Folder" },
                },
                () => ({
                  dialect: "sqlite",
                  sql: () => {
                    throw new Error("the condition is made without a query")
                  },
                }),
              )
            : (ids) =>
                ids.flatMap((id) =>
                  DOCS[id] ? [{ id, attrs: { public: DOCS[id].public }, parents: DOCS[id].parents }] : [],
                ),
        },
        links:
          links &&
          (async (asked) => {
            const { principal, resourceType, resources } = asked
            calls.push({ principal, resourceType, ...("resources" in asked ? { resources } : {}) })
            return links!(asked)
          }),
      }),
    }),
  })
})
afterEach(() => setAuthz(undefined))

const given = (...list: TemplateLink[]) => {
  links = async () => list
}
const allowed = async (action: string) => {
  const answers = await canEach(request(), action, IDS.map(doc))
  return IDS.filter((_, at) => answers[at])
}
const failure = (run: Promise<unknown>) =>
  run.then(
    () => "",
    (error: Error) => (error instanceof DiagnosticError ? error.text : error.message),
  )
const condition = async (action: string) => {
  listed = true
  return (await authorizedWhere(request(), action, "Document"))[sqlFragment]("sqlite", 1)
}

test("a template without a link decides nothing; a link decides for its principal, its resource and the template's action", async () => {
  expect(await allowed("view")).toEqual(["open"])
  expect(await allowed("edit")).toEqual([])
  given({ template: "share", principal: ada, resource: doc("d3") })
  expect(await allowed("view")).toEqual(["d3", "open"])
  expect(await allowed("edit")).toEqual([])
  given({ template: "share", principal: user("eve"), resource: doc("d3") })
  expect(await allowed("view")).toEqual(["open"])
})

test("a link to a group and a folder reaches what is in them, under the template's conditions; a linked forbid denies", async () => {
  given({ template: "folder-share", principal: role("staff"), resource: folder("f") })
  expect(await allowed("edit")).toEqual(["d1", "d2"])
  given({ template: "folder-share", principal: role("admin"), resource: folder("f") })
  expect(await allowed("edit")).toEqual([])
  given({ template: "ban", principal: ada }, { template: "share", principal: ada, resource: doc("d1") })
  expect(await allowed("view")).toEqual([])
})

test("links written as a method keeps its definition", async () => {
  const definition = defineEntities({
    principal: () => null,
    sources: {},
    async links() {
      return [{ template: "ban", principal: (await this.principal(request())) ?? ada }]
    },
  })
  setAuthz({ policies: async () => ({ default: null }), entities: async () => ({ default: definition }) } as never)
  const source = (await linkSource())!
  expect(await source({ principal: ada, resourceType: "Document", event: request() })).toEqual([
    { template: "ban", principal: ada },
  ])
})

test("a linked policy is named by its template, once for several links", async () => {
  given(
    { template: "folder-share", principal: ada, resource: folder("f") },
    { template: "folder-share", principal: role("staff"), resource: folder("f") },
  )
  expect((await explain(request(), "view", doc("d1"))).determining).toEqual([
    { id: "folder-share", effect: "permit", file: "docs.cedar", line: 5 },
  ])
})

test("links is called with the resources a check still has to decide, without them for a list and not at all without a principal", async () => {
  given()
  const event = request()
  expect(await can(event, "view", doc("d1"))).toBe(false)
  expect(await can(event, "view", doc("d1"))).toBe(false)
  expect(calls).toEqual([{ principal: ada, resources: [doc("d1")], resourceType: "Document" }])
  const each = ["d1", "d2", "d3"].map(doc)
  await canEach(event, "view", each)
  await canEach(event, "view", each)
  await exposeDecisions(event, ["view", "edit"], [doc("d3")])
  expect(calls.slice(1).map(({ resources }) => resources?.map(({ id }) => id))).toEqual([["d2", "d3"], ["d3"]])
  calls = []
  expect(await canEach(event, "view", [])).toEqual([])
  expect(calls).toEqual([])
  await condition("view")
  expect(calls).toEqual([{ principal: ada, resourceType: "Document" }])
  calls = []
  principal = null
  expect(await can(request(), "view", doc("d1"))).toBe(false)
  expect(await canEach(request(), "view", each)).toEqual([false, false, false])
  expect(calls).toEqual([])
})

test("one canEach or exposeDecisions calls links once per resource type, whatever the resources and the actions", async () => {
  given()
  const hundred = Array.from({ length: 100 }, (_, at) => doc(`d${at}`))
  await canEach(request(), "view", hundred)
  expect(calls).toEqual([{ principal: ada, resources: hundred, resourceType: "Document" }])
  calls = []
  await exposeDecisions(request(), ["view", "edit", "share"], hundred)
  expect(calls).toEqual([{ principal: ada, resources: hundred, resourceType: "Document" }])
  calls = []
  await exposeDecisions(request(), ["view", "edit"], [doc("d1"), ref("Report")("r1"), doc("d2")])
  expect(calls.map(({ resourceType, resources }) => [resourceType, resources?.length])).toEqual([
    ["Document", 2],
    ["Report", 1],
  ])
})

test("two calls share no links, in a row or at once, and a link added between them counts", async () => {
  const shares: TemplateLink[] = [{ template: "share", principal: ada, resource: doc("d1") }]
  links = async () => [...shares]
  const event = request()
  expect(await canEach(event, "view", [doc("d1"), doc("d2")])).toEqual([true, false])
  shares.push({ template: "share", principal: ada, resource: doc("d3") })
  expect(await can(event, "view", doc("d3"))).toBe(true)
  expect(calls).toHaveLength(2)
  calls = []
  const other = request()
  expect(await Promise.all([canEach(other, "view", [doc("d1")]), canEach(other, "view", [doc("d3")])])).toEqual([
    [true],
    [true],
  ])
  expect(calls.map(({ resources }) => resources)).toEqual([[doc("d1")], [doc("d3")]])
})

test("a link reaches the resource it names and no other one of the call", async () => {
  given({ template: "share", principal: ada, resource: doc("d2") }, { template: "lock", resource: doc("open") })
  const [d1, d2, open] = ["d1", "d2", "open"].map(doc) as [EntityRef, EntityRef, EntityRef]
  expect(await canEach(request(), "view", [d1, d2, open, d2])).toEqual([false, true, false, true])
  expect(calls[0]!.resources).toEqual([d1, d2, open])
  expect(await canEach(request(), "view", [d1])).toEqual([false])
})

test("a link that fails one call does not fail a later check without its resource", async () => {
  links = async ({ principal, resources }) =>
    resources!.map((resource) => ({ template: resource.id === "d2" ? "gone" : "share", principal, resource }))
  const event = request()
  expect(await failure(canEach(event, "view", [doc("d1"), doc("d2")]))).toBe(
    'template link names "gone", which is not a template',
  )
  expect(await can(event, "view", doc("d1"))).toBe(true)
  expect(await failure(can(event, "view", doc("d2")))).toBe('template link names "gone", which is not a template')
})

test("a link of an in template to a checked resource is a candidate for that resource alone, one to a folder for each", () => {
  const entries = linkTemplates(
    { policies: POLICIES, entityTypes: schema.entityTypes },
    [doc("d1"), folder("f"), doc("d2")].map((resource) => ({ template: "folder-share", principal: ada, resource })),
    "links",
  )
  const of = linksByResource(entries, schema.entityTypes.get("Document")!.ancestors)
  expect(["d1", "d2", "d3"].map((id) => of(doc(id)))).toEqual([
    [entries[1]!, entries[0]!],
    [entries[1]!, entries[2]!],
    [entries[1]!],
  ])
})

test("a source that changes its request changes no decision", async () => {
  links = async ({ principal, resources }) => {
    for (const resource of resources!) Object.assign(resource, doc("open"))
    return [{ template: "share", principal, resource: doc("d1") }]
  }
  expect(await canEach(request(), "view", [doc("d1"), doc("d2")])).toEqual([true, false])
})

test("links never runs for a call with a resource or an action the check refuses", async () => {
  given()
  expect(await failure(canEach(request(), "view", [doc("d1"), folder("f")]))).toBe(
    'canEach got a Folder; action "view" applies to Document, Report',
  )
  expect(await failure(exposeDecisions(request(), ["view", "drop"], [doc("d1")]))).toBe(
    '"drop" is not an action of the authorization schema',
  )
  expect(calls).toEqual([])
})

test("a source that reads, destructures or spreads resource fails every check, also in a generator and when it catches the error", async () => {
  type Old = Parameters<LinkSource>[0] & { resource?: EntityRef }
  const forms: Array<(asked: Old) => unknown> = [
    (asked) => asked.resource,
    ({ resource }) => resource,
    (asked) => ({ ...asked }),
    (asked) => {
      try {
        return asked.resource
      } catch {
        return undefined
      }
    },
  ]
  const sources = forms.flatMap((read): LinkSource[] => [
    async (asked) => {
      read(asked)
      return []
    },
    async (asked) =>
      (function* () {
        read(asked)
        yield* []
      })(),
  ])
  for (const source of sources) {
    links = source
    listed = false
    const runs = [
      () => can(request(), "view", doc("open")),
      () => canEach(request(), "view", [doc("open")]),
      () => exposeDecisions(request(), ["view"], [doc("open")]),
      () => condition("view"),
    ]
    for (const run of runs)
      await expect(run()).rejects.toMatchObject({
        code: "HAMUR_E2495",
        text: 'links of defineEntities read "resource", which is now "resources", the list of the resources this call checks',
      })
  }
})

test("a call decides each resource as a check in a request of its own, whether links filters by resources or not", async () => {
  let state = 7
  const next = (limit: number) => {
    state = (Math.imul(state, 1103515245) + 12345) >>> 0
    return (state >>> 8) % limit
  }
  const pick = <T>(list: readonly T[]) => list[next(list.length)]!
  const outcomes = new Set<string>()
  for (let round = 0; round < 150; round++) {
    const templates: Array<{ id: string; principal: boolean; resource: boolean }> = []
    const texts = Array.from({ length: 6 }, (_, at) => {
      const who = pick([
        "principal",
        "principal == ?principal",
        "principal in ?principal",
        "principal is User in ?principal",
      ])
      const what = pick([
        ...["resource", 'resource == Document::"d1"', "resource == ?resource", "resource == ?resource"],
        ...["resource in ?resource", "resource is Document in ?resource"],
      ])
      const [principal, resource] = [who.includes("?"), what.includes("?")]
      if (principal || resource) templates.push({ id: `p${at}`, principal, resource })
      const effect = pick(["permit", "permit", "forbid"])
      const action = pick(["action", 'action == Action::"view"'])
      return `@id("p${at}") ${effect} (${who}, ${action}, ${what}) ${pick(["", "when { resource.public }", "unless { resource.public }"])};`
    })
    policies = policiesOf(texts.join("\n"))
    const all = Array.from({ length: templates.length ? 8 : 0 }, () => {
      const { id, principal, resource } = pick(templates)
      return {
        template: id,
        ...(principal ? { principal: pick([ada, user("eve"), role("staff"), role("admin")]) } : {}),
        ...(resource ? { resource: pick([...IDS.map(doc), folder("f")]) } : {}),
      }
    })
    const ignores: LinkSource = async () => all
    const filters: LinkSource = async ({ resources }) =>
      all.filter(
        ({ resource }) => resource?.type !== "Document" || !resources || resources.some(({ id }) => id === resource.id),
      )
    const told = async (event: ReturnType<typeof request>, id: string) => {
      const { decision, determining, errors } = await explain(event, "view", doc(id))
      return { decision, determining, errors }
    }
    links = ignores
    const alone = await Promise.all(IDS.map((id) => told(request(), id)))
    for (const source of [ignores, filters]) {
      links = source
      const event = request()
      const answers = await canEach(event, "view", IDS.map(doc))
      calls = []
      expect({ texts, all, told: await Promise.all(IDS.map((id) => told(event, id))) }).toEqual({
        texts,
        all,
        told: alone,
      })
      expect(calls).toEqual([])
      expect(answers).toEqual(alone.map(({ decision }) => decision === "allow"))
    }
    for (const { decision, determining } of alone) outcomes.add(`${decision} ${determining.length > 0}`)
  }
  expect([...outcomes].sort()).toEqual(["allow true", "deny false", "deny true"])
})

test("a link that names no template, or does not give exactly the template's slots, fails the check and the list", async () => {
  const cases: Array<[unknown, string]> = [
    [{ template: "doc-public" }, 'template link names "doc-public", which is not a template'],
    [{ template: "shared" }, 'template link names "shared", which is not a template'],
    [{ principal: ada }, "template link names undefined, which is not a template"],
    [{ template: "share", principal: ada }, 'template link of "share" has no resource, and the template has ?resource'],
    [
      { template: "share", resource: doc("d1") },
      'template link of "share" has no principal, and the template has ?principal',
    ],
    [
      { template: "ban", principal: ada, resource: doc("d1") },
      'template link of "ban" has a resource, and the template has no ?resource',
    ],
    [
      { template: "ban", principal: ada, action: "edit" },
      'template link of "ban" has "action"; a link has template, principal, resource',
    ],
    [
      { template: "ban", principal: "ada" },
      'template link of "ban" has a principal that is not { type, id }, both strings',
    ],
    [
      { template: "ban", principal: null },
      'template link of "ban" has a principal that is not { type, id }, both strings',
    ],
    [
      { template: "ban", principal: { type: "user", id: "ada" } },
      'template link of "ban" has principal user::"ada"; the schema declares no such entity',
    ],
    [
      { template: "ban", principal: role("boss") },
      'template link of "ban" has principal Role::"boss"; the schema declares no such entity',
    ],
    ["share", "a template link is a plain object with template, principal and resource"],
  ]
  for (const [link, message] of cases) {
    given(link as never)
    listed = false
    expect(await failure(can(request(), "view", doc("open")))).toBe(message)
    expect(await failure(condition("view"))).toBe(message)
  }
  links = async () => undefined as never
  listed = false
  expect(await failure(can(request(), "view", doc("open")))).toBe(
    "links of defineEntities returned undefined, which is not a list of template links",
  )
})

test("links that throws, or checks on its own request, fails the check", async () => {
  links = async () => {
    throw new Error("no database")
  }
  expect(await failure(can(request(), "view", doc("open")))).toBe("no database")
  expect(await failure(condition("view"))).toBe("no database")
  listed = false
  links = async ({ event, resources }) => {
    await can(event, "edit", resources![0]!)
    return []
  }
  expect(await failure(can(request(), "view", doc("open")))).toBe(
    "links of defineEntities ran an authorization check, which waits for it; read the data without a check",
  )
})

test("authorizedWhere adds the resource of each link", async () => {
  given(
    { template: "share", principal: ada, resource: doc("d1") },
    { template: "share", principal: user("eve"), resource: doc("d2") },
    { template: "folder-share", principal: role("staff"), resource: folder("f") },
  )
  expect((await condition("view")).values).toEqual(["d1", "f"])
  expect((await condition("edit")).values).toEqual(["f", "f"])
  given({ template: "share", principal: ada, resource: doc("d1") })
  expect((await condition("edit")).text).toBe("(1 = 0)")
  given({ template: "ban", principal: ada })
  expect((await condition("view")).text).toBe("(1 = 0)")
})

test("the links of one template bind one value on SQLite and D1, which takes 100", async () => {
  const each = (link: (at: number) => TemplateLink) => Array.from({ length: 150 }, (_, at) => link(at))
  given(
    ...each((at) => ({ template: "share", principal: ada, resource: doc(`d${at}`) })),
    ...each((at) => ({ template: "folder-share", principal: ada, resource: folder(`f${at}`) })),
    ...each((at) => ({ template: "lock", resource: doc(`d${at}`) })),
    ...each(() => ({ template: "ban", principal: user("eve") })),
  )
  const { text, values } = await condition("view")
  expect(values).toHaveLength(3)
  const { Database } = await import("bun:sqlite")
  const db = new Database(":memory:")
  db.run("create table docs (id text primary key, public integer not null, folder text)")
  db.run(`insert into docs values ('d149', 0, null), ('d150', 0, null), ('d1', 1, null), ('open', 1, null),
    ('in', 0, 'f149'), ('out', 0, 'f150')`)
  expect(db.query(`select id from docs where ${text} order by id`).all(...(values as string[]))).toEqual([
    { id: "d149" },
    { id: "in" },
    { id: "open" },
  ])
  db.close()
})

test("a list of promises fails the check, and each promise that rejects is handled", async () => {
  const unhandled: unknown[] = []
  const note = (reason: unknown) => unhandled.push(reason)
  process.on("unhandledRejection", note)
  try {
    links = async () =>
      ["first", "second"].map(async (name) => {
        await Bun.sleep(1)
        throw new Error(name)
      }) as never
    expect(await failure(can(request(), "view", doc("open")))).toBe(
      "links of defineEntities returned a list of promises; await them with Promise.all",
    )
    await Bun.sleep(20)
    expect(unhandled).toEqual([])
  } finally {
    process.off("unhandledRejection", note)
  }
})

test("no cache stores an answer made with links", async () => {
  given({ template: "share", principal: ada, resource: doc("d1") })
  const base = "authz-links-test"
  mountStorage(base, memoryDriver())
  const checks = { can: () => can(request(), "view", doc("d1")), where: () => condition("view") }
  try {
    for (const [name, check] of Object.entries(checks)) {
      let runs = 0
      const list = defineCachedFunction(
        async () => {
          await check()
          return ++runs
        },
        { maxAge: 60, base, getKey: () => name },
      )
      const call = () => context.run({ event: request() }, () => list())
      expect([await call(), await call()]).toEqual([1, 2])
    }
  } finally {
    await unmountStorage(base)
  }
})

test("a links list that is not a list is HAMUR_E2306 and a link that fits no template HAMUR_E2307", async () => {
  const codeOf = (run: Promise<unknown>) =>
    run.then(
      () => "",
      (error: { code?: string }) => error.code ?? "",
    )
  links = async () => undefined as never
  listed = false
  expect(await codeOf(can(request(), "view", doc("open")))).toBe("HAMUR_E2306")
  given({ template: "shared" })
  listed = false
  expect(await codeOf(can(request(), "view", doc("open")))).toBe("HAMUR_E2307")
})
