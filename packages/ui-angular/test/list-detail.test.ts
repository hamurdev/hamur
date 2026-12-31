import { expect, it } from 'vitest'
import { ListDetail } from '../src/list-detail'
import { ListDetail as parts } from '../src/list-detail/parts'

it('exports the generated ListDetail directives for application imports', () => {
  expect(ListDetail).toBe(parts)
})
