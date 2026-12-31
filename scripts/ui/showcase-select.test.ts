import assert from 'node:assert/strict'
import { test } from 'node:test'
import { kebab } from './affected'
import { exampleImports, selectExamples } from './showcase-select'

const components = ['Dialog', 'Select', 'NumberField']
const frameworks = ['react', 'vue', 'svelte']
const own = (_framework: string, name: string) => [kebab(name)]
const names = (picked: ReturnType<typeof selectExamples>, framework: string) => [
  ...(picked?.get(framework) ?? []),
]

test('an adapter file selects the components it reaches in its own framework only', () => {
  const picked = selectExamples(
    ['packages/ui-vue/src/select/index.ts'],
    () => ({ components: [{ pkg: 'vue', id: 'select' }] }),
    components,
    frameworks,
    own,
  )
  assert.deepEqual(names(picked, 'vue'), ['Select'])
  assert.deepEqual(names(picked, 'react'), [])
})

test('a kernel file selects the components every adapter reaches, by kebab-case id', () => {
  const picked = selectExamples(
    ['packages/ui-dom/src/number-field.ts'],
    () => ({
      components: [
        { pkg: 'react-next', id: 'number-field' },
        { pkg: 'svelte', id: 'number-field' },
        { pkg: 'svelte', id: 'no-example' },
      ],
    }),
    components,
    frameworks,
    own,
  )
  assert.deepEqual(names(picked, 'react'), ['NumberField'])
  assert.deepEqual(names(picked, 'svelte'), ['NumberField'])
  assert.deepEqual(names(picked, 'vue'), [])
})

test('an example file selects its component, a variant too', () => {
  const picked = selectExamples(
    ['apps/ui-examples/app/islands/vue/SelectGroups.vue'],
    () => undefined,
    components,
    frameworks,
    own,
  )
  assert.deepEqual(names(picked, 'vue'), ['Select'])
  assert.deepEqual(names(picked, 'react'), [])
})

test('the site, the check and a package file the graph does not read select every example', () => {
  for (const file of [
    'apps/ui-examples/app/examples.css',
    'apps/ui-examples/app/islands/vue/_play.ts',
    'scripts/ui/showcase-check.ts',
    'packages/ui-vue/package.json',
    'bun.lock',
  ]) {
    assert.equal(
      selectExamples([file], () => undefined, components, frameworks, own),
      undefined,
      file,
    )
  }
})

test('a test file, a doc and a file that reaches nothing select nothing', () => {
  const picked = selectExamples(
    ['packages/ui-vue/test/select.test.ts', 'docs/design/README.md', 'packages/ui-vue/src/x/y.ts'],
    () => ({ components: [] }),
    components,
    frameworks,
    own,
  )
  assert.deepEqual(
    [...picked!.values()].map((set) => set.size),
    [0, 0, 0],
  )
})

test('a component selects every example that imports it, the html ones too', () => {
  const picked = selectExamples(
    ['packages/ui-dom/src/menu.ts'],
    () => ({
      components: [
        { pkg: 'react-next', id: 'menu' },
        { pkg: 'web', id: 'menu' },
      ],
    }),
    ['Menu', 'MenuSubmenu', 'DialogOpenFromMenu', 'Dialog'],
    ['react', 'html'],
    exampleImports,
  )
  assert.deepEqual(names(picked, 'react'), ['Menu', 'MenuSubmenu', 'DialogOpenFromMenu'])
  assert.ok(names(picked, 'html').includes('Menu'))
  assert.ok(!names(picked, 'html').includes('Dialog'))
})

test("a component's example styles select its examples in every framework", () => {
  const picked = selectExamples(
    ['apps/ui-examples/app/styles/Select.css'],
    () => undefined,
    components,
    frameworks,
    own,
  )
  for (const framework of frameworks) assert.deepEqual(names(picked, framework), ['Select'])
})
