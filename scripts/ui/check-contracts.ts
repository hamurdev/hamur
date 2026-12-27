import { mkdirSync, existsSync, readFileSync, readdirSync, writeFileSync } from 'node:fs'
import { resolve } from 'node:path'
import ts from 'typescript'
import { children } from '../../packages/ui-core/src/agent/manifest'
import { discoverPrimitives, helpers, hasReason } from './check-agent'
import { primitiveComponents } from './lib/primitive-components'
import { neutralEnv } from './lib/neutral-components'
import { ROOT } from './lib/sources'

type Named = { name: string }
export interface Surface {
  component: string
  parts: (Named & {
    export?: string
    props: (Named & { type?: string; description?: string })[]
    dataAttributes: Named[]
  })[]
}

export function contractsFor({ component, parts }: Surface) {
  const part = new Set(parts.map((p) => p.name))
  const prop = new Set(parts.flatMap((p) => p.props.map((a) => a.name)))
  const state = new Set(parts.flatMap((p) => p.dataAttributes.map((a) => a.name)))
  const has = (...names: string[]) => names.some((name) => part.has(name))
  const options = parts.flatMap((p) => p.props)
  const paired = [...prop].some((key) => {
    const suffix = key[0].toUpperCase() + key.slice(1)
    return prop.has('default' + suffix) && prop.has('on' + suffix + 'Change')
  })
  return {
    late: options.some(
      ({ name, type, description }) =>
        (name.endsWith('Action') && name !== 'onAction') ||
        /Promise/.test(type ?? '') ||
        /promise/i.test(description ?? ''),
    ),
    limits: parts.some(
      (p) =>
        ['Root', 'Column', 'Input', component].includes(p.name) &&
        (p.props.some((a) => a.name === 'disabled') ||
          (p.props.some((a) => ['min', 'max'].includes(a.name)) &&
            p.props.some((a) => a.name.startsWith('default')))),
    ),
    controlled: paired,
    exit: has('Popup') && prop.has('onOpenChangeComplete'),
    cancel: paired || options.some(({ type }) => type?.includes('cancel:')),
    items:
      ((prop.has('items') || prop.has('rows')) &&
        prop.has('defaultValue') &&
        has('Item', 'Row', 'Slide')) ||
      has('FilterProvider'),
    drag:
      ['data-dragging', 'data-swiping', 'data-scrubbing'].some((key) => state.has(key)) ||
      has('Scrollbar', 'ResizeHandle') ||
      prop.has('minTime'),
    scope:
      (has('Popup') && (prop.has('modal') || has('Backdrop'))) ||
      has(
        'FocusTrap',
        'Validity',
        'Form',
        'ActiveCell',
        'Strokes',
        'Waveform',
        'EditTrigger',
        'LiveAnnouncer',
      ) ||
      prop.has('linear') ||
      prop.has('autoSubmit'),
    reset:
      prop.has('form') ||
      (prop.has('defaultValue') &&
        (prop.has('name') || has('Input', 'TextareaAutosize', 'CheckboxGroup'))) ||
      prop.has('defaultQuery'),
    ime: has('Input', 'Search', 'Filter', 'TextareaAutosize', 'Cvc', 'ItemHandle', 'RowCheckbox'),
  }
}

export type Contract = keyof ReturnType<typeof contractsFor>
export const environments = {
  late: 'jsdom',
  limits: 'jsdom',
  controlled: 'jsdom',
  exit: 'jsdom',
  cancel: 'jsdom',
  items: 'chromium',
  drag: 'chromium',
  scope: 'chromium',
  reset: 'jsdom',
  ime: 'jsdom',
} satisfies Record<Contract, string>

const exceptions: Partial<Record<Contract, Record<string, string>>> = {
  drag: {
    'file-upload': 'The drag comes from the operating system and has no captured pointer.',
    'tag-group': 'Tags use native drag and drop.',
    'tags-input': 'Tags use native drag and drop.',
    'grid-list': 'Rows use native drag and drop.',
  },
  scope: {
    'navigation-menu': 'The backdrop handles outside presses in a non-modal navigation region.',
    'preview-card': 'A hover preview does not isolate the page.',
    'context-menu': 'The backdrop receives long presses and does not create a modal scope.',
  },
  ime: {
    clipboard: 'The input displays read-only text.',
  },
  reset: {
    menu: 'The filter state belongs to a provider without form submission.',
    field: 'Field holds validity and delegates its value to the enclosed control.',
    'emoji-picker': 'The name submits the last choice. The search editor has a separate query.',
    spotlight: 'The value is a command query, not a submitted control.',
  },
}

const dir = resolve(ROOT, 'tests/ui/src/contracts')
const read = (file: string) => readFileSync(file, 'utf8')
const kinds = Object.keys(environments) as Contract[]
export function enrollment(surfaces: Map<string, Surface>, reasons = exceptions) {
  const problems: string[] = []
  const members = new Map(kinds.map((kind) => [kind, new Map<string, string>()]))
  for (const [id, surface] of surfaces) {
    const applies = contractsFor(surface)
    for (const kind of kinds) if (applies[kind]) members.get(kind)!.set(id, surface.component)
  }
  for (const kind of kinds)
    for (const [id, reason] of Object.entries(reasons[kind] ?? {})) {
      if (!hasReason(reason)) problems.push(`${id}: add a reason for the ${kind} exception`)
      if (!members.get(kind)!.delete(id)) problems.push(`${id}: remove stale ${kind} exception`)
    }
  return { members, problems }
}

export function cases(kind: Contract, members: Map<string, string>) {
  return [
    ...Array.from(members, ([id, name]) => `import { ${name} } from '@base-ui/react/${id}'`),
    `import { ${kind}Contract } from '../${kind}'`,
    '',
    ...Array.from(members, ([id, name]) => `${kind}Contract('${id}', ${name})`),
    '',
  ].join('\n')
}

export function checkCases(kind: Contract, members: Map<string, string>, actual: string) {
  const expected = cases(kind, members)
  if (actual === expected) return []
  const missing = [...members.keys()].filter((id) => !actual.includes(`${kind}Contract('${id}',`))
  return [
    `${kind}: ${missing.join(', ') || 'stale registrations'}. Add the fixture in tests/ui/src/contracts/${kind}.tsx and run bun scripts/ui/check-contracts.ts --write`,
  ]
}

export function readSurfaces() {
  const folder = resolve(ROOT, 'scripts/ui/reports/docs')
  const ids = JSON.parse(read(resolve(folder, 'index.json'))).components as { id: string }[]
  return new Map(
    ids.map(({ id }) => [id, JSON.parse(read(resolve(folder, id + '.json'))) as Surface]),
  )
}

export function selectedContracts(env: string, ids?: Set<string>) {
  return kinds.filter(
    (kind) =>
      environments[kind] === env && (!ids || [...ids].some((id) => groups().get(kind)!.has(id))),
  )
}

let cached: ReturnType<typeof enrollment>['members'] | undefined
const groups = () => (cached ??= enrollment(readSurfaces()).members)

export function missingSurfaces(ids: Iterable<string>, primitives: Iterable<string>) {
  const known = new Set(
    [...ids, ...Object.keys(children)].map((id) =>
      id.replace(/-(\w)/g, (_, c: string) => c.toUpperCase()),
    ),
  )
  return [...primitives]
    .filter((name) => !known.has(name))
    .map((name) => `${name}Primitive: add its component surface with bun scripts/ui/docs/gen.ts`)
}

function cancellationReasons(surfaces: Map<string, Surface>, ids: Map<string, string>) {
  const config = ts.getParsedCommandLineOfConfigFile(
    resolve(ROOT, 'packages/ui-react/tsconfig.json'),
    {},
    { ...ts.sys, onUnRecoverableConfigFileDiagnostic: () => {} },
  )!
  const entry = (id: string) => resolve(ROOT, 'packages/ui-react/src', id, 'index.ts')
  const program = ts.createProgram([...ids.keys()].map(entry), config.options)
  const checker = program.getTypeChecker()
  const result: Record<string, Record<string, string[]>> = {}
  for (const id of ids.keys()) {
    const source = program.getSourceFile(entry(id))!
    const symbols = checker.getExportsOfModule(checker.getSymbolAtLocation(source)!)
    const changes: Record<string, string[]> = {}
    for (const part of surfaces.get(id)!.parts) {
      const symbol = symbols.find((s) => s.name === part.export + 'Props')
      if (!symbol) continue
      const props = checker.getDeclaredTypeOfSymbol(symbol)
      for (const { name } of part.props) {
        if (!/^on.+Change$/.test(name)) continue
        const prop = props.getProperty(name)
        const details =
          prop &&
          checker.getTypeOfSymbol(prop).getNonNullableType().getCallSignatures()[0]?.parameters[1]
        if (!details) continue
        const type = checker.getTypeOfSymbol(details)
        const reason = type.getProperty('reason')
        if (!type.getProperty('cancel') || !reason) continue
        const reasons = checker.getTypeOfSymbol(reason)
        const names = (reasons.isUnion() ? reasons.types : [reasons]).flatMap((t) =>
          t.isStringLiteral() ? [t.value] : [],
        )
        if (names.length) changes[part.name + '.' + name] = names.sort()
      }
    }
    if (Object.keys(changes).length) result[id] = changes
  }
  return JSON.stringify(result, null, 2) + '\n'
}

export function checkContracts(write = false) {
  const surfaces = readSurfaces()
  const { members, problems } = enrollment(surfaces)
  const path = resolve(ROOT, 'scripts/ui/reports/contract-reasons.json')
  const reasons = cancellationReasons(surfaces, members.get('cancel')!)
  if (write) writeFileSync(path, reasons)
  if (!existsSync(path) || read(path) !== reasons)
    problems.push('Update cancellation reasons with bun scripts/ui/check-contracts.ts --write')
  problems.push(...missingSurfaces(surfaces.keys(), discoverPrimitives()))
  const primitives = primitiveComponents()
  for (const id of primitives)
    if (!surfaces.has(id))
      problems.push(`${id}: add the component surface with bun scripts/ui/docs/gen.ts`)
  for (const id of readdirSync(resolve(ROOT, 'packages/ui-react/src'))) {
    if (
      !helpers.has(id) &&
      !surfaces.has(id) &&
      existsSync(resolve(ROOT, `packages/ui-react/src/${id}/index.ts`))
    )
      problems.push(`${id}: add the component surface with bun scripts/ui/docs/gen.ts`)
  }
  const projects = (['vue', 'solid', 'svelte', 'angular', 'web'] as const).map(
    (adapter) => new Set(neutralEnv(adapter).NEUTRAL_COMPONENTS.split(',')),
  )
  for (const [kind, group] of members) {
    if (!existsSync(resolve(dir, kind + '.tsx')))
      problems.push(`${kind}: add tests/ui/src/contracts/${kind}.tsx`)
    const path = resolve(dir, environments[kind], kind + '.test.tsx')
    if (write) mkdirSync(resolve(dir, environments[kind]), { recursive: true })
    for (const id of group.keys()) {
      if (!primitives.has(id) || projects.some((project) => !project.has(id)))
        problems.push(`${id}: add the public entry to the six renderer projects`)
    }
    if (write) writeFileSync(path, cases(kind, group))
    problems.push(...checkCases(kind, group, existsSync(path) ? read(path) : ''))
    console.log(kind, group.size, [...group.keys()].join(' '))
  }
  return problems
}

if (import.meta.main) {
  const problems = checkContracts(process.argv.includes('--write'))
  if (problems.length) throw new Error(problems.join('\n'))
}
