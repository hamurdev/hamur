export const logoHref = new URL("./logo.svg", import.meta.url).href

export const iconHref = (name: string) => new URL(`./${name}.png`, import.meta.url).href

// public/logo.svg can link to ../shared/images/logo.svg. A link to ../server/logo.svg is refused.
// For a link to ../shared/images/, keep .server files out of every subfolder.
export const publicLogo = "/logo.svg"
