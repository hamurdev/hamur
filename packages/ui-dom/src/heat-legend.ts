type Levels = readonly { text: string }[]
const legends = new WeakMap<object, Levels>()

/** All legend items read one set of bounds and formatted labels per resolved model. */
export function heatLegendText<Model extends object>(
  model: Model,
  level: number | undefined,
  build: (model: Model) => Levels,
) {
  if (level === undefined) return ''
  let levels = legends.get(model)
  if (!levels) {
    levels = build(model)
    legends.set(model, levels)
  }
  return levels[level]?.text ?? ''
}
