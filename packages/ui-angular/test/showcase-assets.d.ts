// The showcase build resolves media imports to URLs.
declare module '*.gif' {
  const url: string
  export default url
}

declare module '*.jpg' {
  const url: string
  export default url
}

declare module '*.vtt' {
  const url: string
  export default url
}

declare module '*.webm' {
  const url: string
  export default url
}
