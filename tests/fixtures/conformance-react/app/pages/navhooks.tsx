import { use } from "react"
import { Link, Outlet, onAfterNavigate, onBeforeNavigate, onNavigate, useRoute, useRouter } from "@hamur/adapter-react"
import type { Navigation } from "@hamur/adapter-react"

const log = (kind: string) => (navigation: Navigation) => {
  const target = window as { __navLog?: string[]; __navCancel?: boolean }
  ;(target.__navLog ??= []).push(`${kind}:${navigation.type}`)
  if (kind === "before" && target.__navCancel) navigation.cancel()
  if (kind === "before" && navigation.to?.query.wait)
    void navigation.complete.then(() => target.__navLog?.push("complete"))
}

const hold = () => (window as Window & { hold?: () => Promise<string> }).hold?.()

function Held() {
  const pending = hold()
  return pending ? use(pending) : null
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
      {route.query.wait === "1" && <Held />}
      {route.query.wait === "2" && <p>Resumed</p>}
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
