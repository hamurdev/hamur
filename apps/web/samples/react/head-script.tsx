import { useHead } from "@hamur/adapter-react"

export default function Support() {
  useHead({
    script: [{ src: "/chat.js", defer: "", tagPosition: "bodyClose", "data-Channel": "support" }],
    link: [{ rel: "stylesheet", href: "/chat.css" }],
  })
  return <h1>Support</h1>
}
