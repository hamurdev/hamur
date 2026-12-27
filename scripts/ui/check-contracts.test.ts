import assert from 'node:assert/strict'
import { test } from 'node:test'
import {
  cases,
  checkCases,
  checkContracts,
  enrollment,
  missingSurfaces,
  selectedContracts,
  type Surface,
} from './check-contracts'

const names = (...values: string[]) => values.map((name) => ({ name }))
const fresh: Surface = {
  component: 'Fresh',
  parts: [
    {
      name: 'Column',
      props: names(
        'items',
        'defaultValue',
        'form',
        'value',
        'onValueChange',
        'valueChangeAction',
        'disabled',
      ),
      dataAttributes: names('data-dragging'),
    },
    { name: 'Item', props: [], dataAttributes: [] },
    { name: 'Input', props: [], dataAttributes: [] },
    { name: 'Popup', props: names('modal', 'onOpenChangeComplete'), dataAttributes: [] },
  ],
}
const surfaces = new Map([['fresh', fresh]])

test('new parts, options and state enroll even before there is a test directory', () => {
  const { members, problems } = enrollment(surfaces, {})
  assert.deepEqual(problems, [])
  assert.equal(members.size, 10)
  for (const [kind, group] of members) {
    assert.equal(group.get('fresh'), 'Fresh')
    assert.match(checkCases(kind, group, '')[0], /fresh.*Add the fixture.*--write/)
    const source = cases(kind, group)
    assert.deepEqual(checkCases(kind, group, source), [])
    assert.ok(checkCases(kind, group, source.replace('Fresh)', 'Wrong)')).length)
  }
})

test('a primitive is caught before the first adapter or surface exists', () => {
  assert.match(missingSurfaces([], ['freshPicker'])[0], /freshPickerPrimitive: add.*surface/)
  assert.deepEqual(missingSurfaces(['fresh-picker'], ['freshPicker']), [])
})

test('exceptions must explain a current match', () => {
  const result = enrollment(surfaces, { drag: { fresh: ' ' }, items: { gone: 'Removed' } })
  assert.equal(result.problems.length, 2)
  assert.match(result.problems.join(' '), /reason/)
  assert.match(result.problems.join(' '), /stale/)
})

test('registrations match the component surfaces and narrowed runs', () => {
  assert.deepEqual(checkContracts(), [])
  const wheel = new Set(['wheel-picker'])
  assert.deepEqual(selectedContracts('chromium', wheel), ['items', 'drag'])
  assert.deepEqual(selectedContracts('jsdom', wheel), ['limits', 'controlled', 'cancel', 'reset'])
  assert.deepEqual(selectedContracts('jsdom', new Set(['separator'])), [])
})
