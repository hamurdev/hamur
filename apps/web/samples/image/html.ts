import { Img, Picture } from "@hamur/image/html"

export default function Home(): string {
  return [
    Img({ src: "/photos/a.jpg", width: 1200, sizes: "100vw md:50vw", alt: "A lake at dawn", preload: true }),
    Img({ provider: "imgproxy", src: "/logo@2x.png", width: 128, alt: "Hamur" }),
    Picture({ src: "/photos/b.png", width: 600, format: ["avif", "webp"], alt: "" }),
  ].join("")
}
