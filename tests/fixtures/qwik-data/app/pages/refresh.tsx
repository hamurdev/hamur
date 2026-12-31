import { $, component$ } from "@qwik.dev/core"
import { useApp, useAsyncData } from "@hamur/adapter-qwik"

export default component$(() => {
  const { asyncData } = useApp()
  if (!asyncData.has("k")) {
    asyncData.fetch("k", async () => {
      await new Promise((done) => setTimeout(done, 30))
      return "first-run"
    })
    queueMicrotask(() => void asyncData.refresh("k"))
  }
  const entry = useAsyncData(
    "k",
    $(async () => {
      await new Promise((done) => setTimeout(done, 10))
      return "second-run"
    }),
  )
  return (
    <p id="value">
      {entry.status} {entry.data}
    </p>
  )
})
