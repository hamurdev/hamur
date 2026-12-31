import { formatTagListLabel } from './tag-list'

export type PositionLabelValues = { name: string; position: number; count: number }

// Read the declared fields even on proxies and prototype getters, keeping other tokens literal.
export function formatPositionLabel(
  template: string,
  { name, position, count }: PositionLabelValues,
) {
  return formatTagListLabel(template, { name, position, count })
}
