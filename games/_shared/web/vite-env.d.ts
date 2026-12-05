/// <reference types="vite/client" />

declare module '*.yaml' {
  const src: Record<string, unknown>
  export default src
}
