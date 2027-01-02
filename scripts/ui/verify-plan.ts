/**
 * The test jobs of `ui-verify.yml` for a change: every suite runs in Chromium, but `test-all.ts --manifests` leaves out
 * the files whose inputs did not change, so the suites share as few machines as their remaining work needs.
 *
 *   bun scripts/ui/test-all.ts --manifests-plan > plan.json
 *   bun scripts/ui/verify-plan.ts plan.json [--nightly]   (prints the matrix)
 *
 * The seconds are those of a full run on 8x16. A wrong estimate makes a job longer, never leaves a test out.
 */
import { readFileSync } from 'node:fs'

export interface Unit {
  /** `test-all.ts --only`, one or more suites. */
  only: string
  env: 'jsdom' | 'chromium'
  seconds: number
  /** Chromium runs the same tests on every change, so this one runs with `--nightly` only. */
  nightly?: boolean
  /** The Chromium processes at a time, where four are too many. */
  jobs?: number
}

export const UNITS: Unit[] = [
  { only: 'react-next-upstream', env: 'chromium', seconds: 227 },
  { only: 'neutral-solid', env: 'chromium', seconds: 258 },
  { only: 'neutral-angular', env: 'chromium', seconds: 335 },
  { only: 'neutral-svelte', env: 'chromium', seconds: 245 },
  { only: 'neutral-vue', env: 'chromium', seconds: 183 },
  { only: 'neutral-web', env: 'chromium', seconds: 135 },
  { only: 'svelte', env: 'chromium', seconds: 60 },
  { only: 'vue,dom', env: 'chromium', seconds: 78 },
  { only: 'angular', env: 'chromium', seconds: 52 },
  { only: 'solid,web', env: 'chromium', seconds: 40 },
  { only: 'neutral-angular', env: 'jsdom', seconds: 154, nightly: true },
  { only: 'neutral-svelte', env: 'jsdom', seconds: 206, nightly: true },
  { only: 'neutral-solid', env: 'jsdom', seconds: 135, nightly: true },
  { only: 'neutral-vue', env: 'jsdom', seconds: 109, nightly: true },
  { only: 'react-next-upstream', env: 'jsdom', seconds: 101, nightly: true },
  { only: 'neutral-web', env: 'jsdom', seconds: 73, nightly: true },
  { only: 'vue,svelte,solid,angular,core,dom', env: 'jsdom', seconds: 198 },
  { only: 'ui-tests', env: 'jsdom', seconds: 200 },
]

/** What a pull request and a push run. */
export const CHANGE_UNITS = UNITS.filter((unit) => !unit.nightly)

/** What a suite costs with no file left: its start, and the files that always run (13 to 93 s measured). */
const LEAST_SECONDS = 60
/** A job's share of a change: about what the showcase jobs take, so that fewer machines make no run longer. */
export const JOB_SECONDS = 450

export interface PlanJob {
  name: string
  jsdom: string
  chromium: string
  jobs: number
}

/** `left`: the share of each `suite/env`'s files that run; a suite it does not name runs whole. */
export function planJobs(left: Record<string, number>, units = UNITS): PlanJob[] {
  const costs = units
    .map((unit) => {
      const suites = unit.only.split(',')
      const share =
        suites.reduce((sum, suite) => sum + (left[`${suite}/${unit.env}`] ?? 1), 0) / suites.length
      return {
        unit,
        seconds: Math.min(unit.seconds, Math.max(LEAST_SECONDS, unit.seconds * share)),
      }
    })
    .toSorted((a, b) => b.seconds - a.seconds)
  const bins: { units: Unit[]; seconds: number }[] = []
  for (const { unit, seconds } of costs) {
    const bin = bins.find((one) => one.seconds + seconds <= JOB_SECONDS)
    if (bin) {
      bin.units.push(unit)
      bin.seconds += seconds
    } else bins.push({ units: [unit], seconds })
  }
  return bins.map((bin) => {
    const of = (env: Unit['env']) =>
      bin.units.filter((unit) => unit.env === env).map((unit) => unit.only)
    return {
      name: [
        ...of('jsdom').map((only) => `jsdom ${only}`),
        ...of('chromium').map((only) => `chromium ${only}`),
      ].join(' + '),
      jsdom: of('jsdom').join(' '),
      chromium: of('chromium').join(' '),
      jobs: Math.min(4, ...bin.units.map((unit) => unit.jobs ?? 4)),
    }
  })
}

if (import.meta.main) {
  const text = process.argv[2] ? readFileSync(process.argv[2], 'utf8') : ''
  const units = process.argv.includes('--nightly') ? UNITS : CHANGE_UNITS
  const line = text.split('\n').find((one) => one.startsWith('MANIFEST PLAN '))
  console.log(
    JSON.stringify(planJobs(line ? JSON.parse(line.slice('MANIFEST PLAN '.length)) : {}, units)),
  )
}
