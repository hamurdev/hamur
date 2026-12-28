import { getImage, getMeta, getSizes } from "@hamur/image/server"
import { defineHandler } from "hamur/server"

export const apiImage = defineHandler({
  route: "/api/image",
  method: "GET",
  raw: true,
  handler() {
    return {
      photo: getImage("/photos/a.jpg", { width: 600 }).url,
      otherFolder: getImage("/cdnb/x.jpg", { width: 640 }).url,
      cover: getImage("/cdn/cover.jpg", { width: 640 }).url,
      // Transformations keep the query and omit the fragment.
      remote: [320, 640].map((width) => getImage("https://IMAGES.example.com:443/photo.jpg?v=2#cover", { width }).url),
      invalidRemote: getImage("https://", {}, { provider: "none" }).url,
      avatar: getImage("/photos/a.jpg", {}, { preset: "avatar" }).url,
      original: getImage("/100%.jpg", { width: 640 }).url,
      transformed: getImage("/100%25.jpg", { width: 640 }).url,
      dimensions: getMeta("/photos/my%20photo.jpg"),
      sizes: getSizes("/photos/my photo.jpg", { sizes: "100vw md:50vw" }),
    }
  },
})
