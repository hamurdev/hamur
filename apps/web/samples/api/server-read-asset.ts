import { defineHandler, readAsset } from "hamur/server"

export const license = defineHandler({
  route: "/license",
  method: "GET",
  raw: true,
  async handler() {
    const file = await readAsset("/fonts/license.txt")
    return file.status === 404 ? new Response("No license file", { status: 404 }) : file
  },
})
