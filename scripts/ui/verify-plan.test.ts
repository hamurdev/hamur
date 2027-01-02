import assert from 'node:assert/strict'
import { test } from 'node:test'
import { CHANGE_UNITS, JOB_SECONDS, planJobs, UNITS } from './verify-plan'

const ids = UNITS.flatMap(({ only, env }) => only.split(',').map((suite) => `${suite}/${env}`))
const planned = (left: Record<string, number>) =>
  planJobs(left)
    .flatMap((job) => [
      ...job.jsdom.split(' ').map((only) => [only, 'jsdom']),
      ...job.chromium.split(' ').map((only) => [only, 'chromium']),
    ])
    .filter(([only]) => only)
    .flatMap(([only, env]) => only.split(',').map((suite) => `${suite}/${env}`))
    .toSorted()

test('every suite is in exactly one job, whatever is left of it', () => {
  for (const share of [0, 0.05, 1])
    assert.deepEqual(planned(Object.fromEntries(ids.map((id) => [id, share]))), ids.toSorted())
  assert.deepEqual(planned({}), ids.toSorted())
})

test('a small change needs fewer jobs than a full run', () => {
  const small = planJobs(Object.fromEntries(ids.map((id) => [id, 0.05])), CHANGE_UNITS)
  assert.ok(small.length <= 2, `${small.length} jobs`)
  assert.equal(planJobs({}).length, 7)
})

test('a change leaves to the night only what Chromium runs on every change', () => {
  const browser = new Set(
    CHANGE_UNITS.filter((unit) => unit.env === 'chromium').flatMap((unit) => unit.only.split(',')),
  )
  const left = UNITS.filter((unit) => !CHANGE_UNITS.includes(unit))
  assert.equal(left.length, 6)
  for (const unit of left) {
    assert.equal(unit.env, 'jsdom')
    assert.ok(browser.has(unit.only), unit.only)
  }
  assert.equal(planJobs({}, CHANGE_UNITS).length, 5)
})

test('only a suite longer than a job is over its time', () => {
  for (const job of planJobs({})) {
    const only = [...job.jsdom.split(' '), ...job.chromium.split(' ')].filter(Boolean)
    const seconds = UNITS.filter((unit) =>
      (unit.env === 'jsdom' ? job.jsdom : job.chromium).split(' ').includes(unit.only),
    ).reduce((sum, unit) => sum + unit.seconds, 0)
    assert.ok(seconds <= JOB_SECONDS || only.length === 1, `${job.name}: ${seconds}s`)
  }
})
