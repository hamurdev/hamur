/**
 * The test jobs of `ui-verify.yml` for a change: every suite runs, but `test-all.ts --manifests` leaves out
 * the files whose inputs did not change, so the suites share as few machines as their remaining work needs.
 *
 *   bun scripts/ui/test-all.ts --manifests-plan > plan.json
 *   bun scripts/ui/verify-plan.ts plan.json   (prints the matrix)
 *
 * The seconds are those of a full run on 8 vCPU; the runners of `ui-verify.yml` have 4 and take about twice as long.
 * A wrong estimate makes a job longer, never leaves a test out.
 */
import { readFileSync } from 'node:fs'

export interface Unit {
  /** `test-all.ts --only`, one or more suites. */
  only: string
  env: 'jsdom' | 'chromium'
  seconds: number
  /** The Chromium processes at a time, where two are too many. */
  jobs?: number
}

export const UNITS: Unit[] = [
  { only: 'react-next-upstream', env: 'chromium', seconds: 266 },
  { only: 'neutral-solid', env: 'chromium', seconds: 199 },
  { only: 'neutral-angular', env: 'chromium', seconds: 185 },
  { only: 'neutral-svelte', env: 'chromium', seconds: 173 },
  { only: 'neutral-vue', env: 'chromium', seconds: 113 },
  { only: 'neutral-web', env: 'chromium', seconds: 96 },
  { only: 'svelte', env: 'chromium', seconds: 75 },
  { only: 'vue,dom', env: 'chromium', seconds: 154 },
  { only: 'angular', env: 'chromium', seconds: 52 },
  { only: 'solid,web', env: 'chromium', seconds: 50 },
  { only: 'neutral-angular', env: 'jsdom', seconds: 140 },
  { only: 'neutral-svelte', env: 'jsdom', seconds: 150 },
  { only: 'neutral-solid', env: 'jsdom', seconds: 130 },
  { only: 'neutral-vue', env: 'jsdom', seconds: 95 },
  { only: 'react-next-upstream', env: 'jsdom', seconds: 97 },
  { only: 'neutral-web', env: 'jsdom', seconds: 61 },
  { only: 'vue,svelte,solid,angular,core,dom', env: 'jsdom', seconds: 245 },
]

/** What a suite costs with no file left: listing its files, and the ones that always run. */
const LEAST_SECONDS = 15
/** A job's share of a change, in the seconds of `UNITS`: a full run takes five jobs. */
export const JOB_SECONDS = 480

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
      return { unit, seconds: Math.max(LEAST_SECONDS, unit.seconds * share) }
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
      jobs: Math.min(2, ...bin.units.map((unit) => unit.jobs ?? 2)),
    }
  })
}

if (import.meta.main) {
  const text = process.argv[2] ? readFileSync(process.argv[2], 'utf8') : ''
  const line = text.split('\n').find((one) => one.startsWith('MANIFEST PLAN '))
  console.log(JSON.stringify(planJobs(line ? JSON.parse(line.slice('MANIFEST PLAN '.length)) : {})))
}
