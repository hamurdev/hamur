import Highlight from "../components/Highlight.server"

export default function Snippet() {
  // The wrapper checks and sends one snapshot of code and lang.
  return <Highlight code="const answer = 42;" lang="ts" />
}
