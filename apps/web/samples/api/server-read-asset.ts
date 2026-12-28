import { defineHandler, readAsset } from "hamur/server"

export const license = defineHandler({
  route: "/license",
  method: "GET",
  raw: true,
  handler: () => readAsset("/fonts/license.txt"),
})
