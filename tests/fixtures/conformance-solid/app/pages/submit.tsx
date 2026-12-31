import { Form, useAction } from "@hamur/adapter-solid"
import { createSignal } from "solid-js"
import { saveSubmit } from "#server"

export default function SubmitPage() {
  const save = useAction(saveSubmit)
  const [switched, setSwitched] = createSignal(false)
  return (
    <main>
      <h1>Submit</h1>
      <button type="button" onClick={() => void save.run({ title: "json" })}>
        Submit JSON
      </button>
      <p>{`Saved: ${save.state()?.saved ?? "none"}`}</p>
      <button onClick={() => setSwitched(true)}>Switch actions</button>
      <Form {...(switched() ? { action: "/about" } : { action: saveSubmit })}>
        <button>Follow action</button>
      </Form>
      <Form {...(switched() ? { action: saveSubmit } : { action: "/about" })}>
        <input type="hidden" name="title" value="form" />
        <button>Save action</button>
      </Form>
    </main>
  )
}
