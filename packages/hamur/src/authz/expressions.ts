import type { Expr } from "./parse.ts"

export function* subexpressions(expr: Expr): Generator<Expr> {
  yield expr
  switch (expr.kind) {
    case "if":
      yield* subexpressions(expr.test)
      yield* subexpressions(expr.then)
      yield* subexpressions(expr.else)
      return
    case "and":
    case "or":
    case "binary":
      yield* subexpressions(expr.left)
      yield* subexpressions(expr.right)
      return
    case "not":
    case "neg":
      yield* subexpressions(expr.operand)
      return
    case "has":
    case "get":
    case "like":
      yield* subexpressions(expr.target)
      return
    case "is":
      yield* subexpressions(expr.target)
      if (expr.in) yield* subexpressions(expr.in)
      return
    case "method":
      yield* subexpressions(expr.target)
      for (const arg of expr.args) yield* subexpressions(arg)
      return
    case "call":
      for (const arg of expr.args) yield* subexpressions(arg)
      return
    case "set":
      for (const element of expr.elements) yield* subexpressions(element)
      return
    case "record":
      for (const entry of expr.entries) yield* subexpressions(entry.value)
  }
}
