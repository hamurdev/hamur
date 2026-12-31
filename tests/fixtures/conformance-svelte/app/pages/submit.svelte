<script lang="ts">
  import { Form, useAction } from "@hamur/adapter-svelte"
  import { saveSubmit } from "#server"

  const save = useAction(saveSubmit)
  let switched = $state(false)
</script>

<main>
  <h1>Submit</h1>
  <button type="button" onclick={() => save.run({ title: "json" })}>Submit JSON</button>
  <p>Saved: {save.state?.saved ?? "none"}</p>
  <button onclick={() => (switched = true)}>Switch actions</button>
  <Form action={switched ? "/about" : saveSubmit}>
    <button>Follow action</button>
  </Form>
  <Form action={switched ? saveSubmit : "/about"}>
    <input type="hidden" name="title" value="form" />
    <button>Save action</button>
  </Form>
</main>
