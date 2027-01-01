/** Fractional places, including numbers written in scientific notation. */
export function getDecimalPrecision(num: number) {
  if (num === 0) return 0
  const [coefficient, exponent] = num.toString().split('e')
  const digits = coefficient.split('.')[1]?.length ?? 0
  return Math.max(0, digits - Number(exponent ?? 0))
}

export function roundDecimal(value: number, precision: number) {
  // toFixed only supports up to 100 places. Capping precision would erase smaller steps.
  const result = precision > 100 ? value : Number(value.toFixed(precision))
  return result === 0 ? 0 : result
}
