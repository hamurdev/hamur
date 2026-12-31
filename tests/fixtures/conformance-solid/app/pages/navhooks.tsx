import { createMemo, Loading } from "solid-js"
import { Link, Outlet, onAfterNavigate, onBeforeNavigate, onNavigate, useRoute, useRouter } from "@hamur/adapter-solid"
import type { Navigation } from "@hamur/adapter-solid"

const log = (kind: string) => (navigation: Navigation) => {
  const target = window as { __navLog?: string[]; __navCancel?: boolean }
  ;(target.__navLog ??= []).push(`${kind}:${navigation.type}`)
  if (kind === "before" && target.__navCancel) navigation.cancel()
  if (kind === "before" && navigation.to?.query.wait)
    void navigation.complete.then(() => target.__navLog?.push("complete"))
}

const hold = () => (window as Window & { hold?: () => Promise<string> }).hold?.()

function Held() {
  const value = createMemo(async () => await hold())
  return <p>{value()}</p>
}

export default function NavHooks() {
  const route = useRoute()
  const router = useRouter()
  onBeforeNavigate(log("before"))
  onNavigate(log("navigate"))
  onAfterNavigate(log("after"))
  return (
    <section>
      <h1>Hooks</h1>
      <button onClick={() => void router.navigate("/navhooks?wait=1", { shallow: true })}>Suspend</button>
      <Loading fallback={<p>Loading</p>}>{route().query.wait === "1" && <Held />}</Loading>
      {route().query.wait === "2" && <p>Resumed</p>}
      <p>
        <Link to="/navhooks">Hooks home</Link>
      </p>
      <p>
        <Link to="/navhooks/b">Hooks B</Link>
      </p>
      <Outlet />
    </section>
  )
}
