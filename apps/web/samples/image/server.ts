import { getImage, getSizes } from "@hamur/image/server"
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
      // Netlify uses the same source URL for https://IMAGES.example.com:443/photo.jpg.
      remote: [320, 640].map((width) => getImage("https://images.example.com/photo.jpg", { width }).url),
      avatar: getImage("/photos/a.jpg", {}, { preset: "avatar" }).url,
      sizes: getSizes("/photos/my photo.jpg", { sizes: "100vw md:50vw" }),
    }
  },
})
