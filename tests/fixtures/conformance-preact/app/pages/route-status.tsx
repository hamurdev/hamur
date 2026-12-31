import { useRoute, useRouter } from "@hamur/adapter-preact"
import { createError, showError } from "hamur/app"

export default function RouteStatus() {
  const route = useRoute()
  const router = useRouter()
  if (route.query.tab === "missing") showError(createError({ status: 404, message: "Missing tab" }))
  return (
    <main>
      <h1>Route status</h1>
      <p>{`Route status: ${route.status} mode: ${route.renderMode} error: ${route.error?.status ?? "none"}`}</p>
      <button onClick={() => void router.navigate("/boom")}>Go boom</button>
      <button onClick={() => void router.navigate("/route-status?tab=missing", { shallow: true })}>Missing tab</button>
      <button onClick={() => void router.navigate("/route-status-loader")}>Go teapot</button>
    </main>
  )
}
