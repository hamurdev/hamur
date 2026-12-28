/// <reference path="../env.d.ts" />
import { singleUse } from "#hamur/auth/single-use"
import { DiagnosticError, storageMountDriver } from "hamur/server/internal"
import { singleUseProblem, type SingleUseName } from "../single-use.ts"

const checked = new Set<SingleUseName>()

/** Each caller checks its mount on first use. Both passkey handlers share the challenge store. */
export async function checkSingleUse(name: SingleUseName): Promise<void> {
  const key = name === "webAuthnAuthenticate" ? "webAuthnRegister" : name
  if (checked.has(key)) return
  const problem = singleUseProblem(DiagnosticError, await storageMountDriver("session"), {
    name,
    preset: singleUse.preset,
    dev: Boolean(import.meta.dev),
  })
  if (problem) throw problem
  checked.add(key)
}
