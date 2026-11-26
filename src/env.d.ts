/// <reference types="vite/client" />

declare const __SANPY_WEB_BUILD_INFO__: {
  version: string
  gitCommit: string | null
  gitBranch: string | null
  gitState: string | null
  builtEastern: string
}

declare module 'h5wasm'
