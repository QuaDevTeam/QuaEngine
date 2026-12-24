declare module 'lzma-web/dist/lzma_worker.js' {
  interface LzmaCodec {
    /** Text comes back as a string, anything else as signed bytes. */
    decompress: (
      data: Uint8Array,
      onFinish: (output: string | ArrayLike<number>, error?: Error) => void,
    ) => void
  }

  const codec: LzmaCodec
  /** Missing when a bundler exposes only the default export. */
  export const decompress: LzmaCodec['decompress'] | undefined
  export default codec
}
