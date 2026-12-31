<script setup lang="ts">
import { defineComponent } from "vue"
import { Link, Outlet, onAfterNavigate, onBeforeNavigate, onNavigate, useRoute, useRouter } from "@hamur/adapter-vue"
import type { Navigation } from "@hamur/adapter-vue"

const log = (kind: string) => (navigation: Navigation) => {
  const target = window as { __navLog?: string[]; __navCancel?: boolean }
  ;(target.__navLog ??= []).push(`${kind}:${navigation.type}`)
  if (kind === "before" && target.__navCancel) navigation.cancel()
  if (kind === "before" && navigation.to?.query.wait)
    void navigation.complete.then(() => target.__navLog?.push("complete"))
}

const hold = () => (window as Window & { hold?: () => Promise<string> }).hold?.()

const route = useRoute()
const router = useRouter()
const Held = defineComponent({
  async setup() {
    await hold()
    return () => null
  },
})
onBeforeNavigate(log("before"))
onNavigate(log("navigate"))
onAfterNavigate(log("after"))
</script>

<template>
  <section>
    <h1>Hooks</h1>
    <button @click="router.navigate('/navhooks?wait=1', { shallow: true })">Suspend</button>
    <Held v-if="route.query.wait === '1'" />
    <p v-if="route.query.wait === '2'">Resumed</p>
    <p><Link to="/navhooks">Hooks home</Link></p>
    <p><Link to="/navhooks/b">Hooks B</Link></p>
    <Outlet />
  </section>
</template>
