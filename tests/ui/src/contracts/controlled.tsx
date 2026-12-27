import { changeContract } from './change'

export function controlledContract(id: string, P: any) {
  changeContract(id, P, false)
}
