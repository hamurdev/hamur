import { defineHandler } from "hamur/server"

export const serverTime = defineHandler({
  method: "GET",
  cache: { maxAge: 60 },
  handler: () => new Date(),
})

// A non-empty cacheVariant gives each variant its own entry and a private, 60-second answer.
export const greeting = defineHandler({
  method: "GET",
  cache: { maxAge: 60 },
  handler: (_: unknown, { event }) => (event.context.cacheVariant === "locale:fr" ? "Bonjour" : "Hello"),
})

export const getWeather = defineHandler({
  batch: true,
  handler: (cities: string[]) => cities.map((city) => ({ city, celsius: 10 + city.length })),
})
