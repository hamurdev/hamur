<script lang="ts">
  import { useAsyncData } from "../index.ts"

  let { calls }: { calls: string[] } = $props()
  const entry = useAsyncData("k", async () => {
    const run = calls.push("k")
    await Bun.sleep(run === 1 ? 30 : 10)
    return `v${run}`
  })
  if (calls.length === 1) void entry.refresh()
</script>

<p>{entry.status} {entry.data}</p>
