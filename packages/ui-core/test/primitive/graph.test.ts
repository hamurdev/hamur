import { describe, expect, it } from 'vitest'
import { createGraph } from '../../src/primitive/graph'

describe('createGraph', () => {
  it('runs a pending watch once when an earlier watch also updates its dependency', () => {
    const graph = createGraph()
    const value = graph.cell(1)
    const doubled = graph.cell(2)
    const seen: number[][] = []
    graph.watch((tracker) => doubled.set(tracker!.read(value) * 2))
    graph.watch((tracker) => {
      seen.push([tracker!.read(value), tracker!.read(doubled)])
    })
    expect(seen).toEqual([[1, 2]])
    graph.batch(() => {
      value.set(2)
      value.set(3)
    })
    expect(seen).toEqual([
      [1, 2],
      [3, 6],
    ])
  })

  it('requeues a watch when its dependency changes after it ran', () => {
    const graph = createGraph()
    const trigger = graph.cell(false)
    const value = graph.cell(0)
    const seen: number[] = []
    graph.watch((tracker) => {
      seen.push(tracker!.read(value))
    })
    graph.watch((tracker) => {
      if (tracker!.read(trigger)) value.set(2)
    })
    graph.batch(() => {
      value.set(1)
      trigger.set(true)
    })
    expect(seen).toEqual([0, 1, 2])
  })
})
