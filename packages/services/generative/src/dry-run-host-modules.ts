/** Host modules only exist in the real game, so the dry run stands in for them. */
export interface HostModuleStubs {
  modules: Record<string, Record<string, unknown>>
  /** Whether draft code relied on a value returned by a host module since the last call. */
  takeValueUsage: () => boolean
}

export function createHostModuleStubs(declared: Record<string, string[]> = {}): HostModuleStubs {
  let valueUsed = false

  // Awaiting or ignoring a result is fine. Reading from it means the outcome depends on the real host.
  const createValue = (): unknown => new Proxy(() => {}, {
    get(_target, key) {
      if (key === 'then')
        return undefined
      valueUsed = true
      if (key === Symbol.toPrimitive)
        return () => ''
      if (key === Symbol.iterator)
        return () => [][Symbol.iterator]()
      return createValue()
    },
    apply() {
      valueUsed = true
      return createValue()
    },
  })

  const createExport = (): unknown => {
    // A regular function also works as a base class.
    const target = function () {} as unknown as Record<PropertyKey, unknown>
    return new Proxy(target, {
      get: (object, key) => key === 'then' || key in object ? object[key] : createExport(),
      apply: () => createValue(),
    } as ProxyHandler<typeof target>)
  }

  return {
    modules: Object.fromEntries(Object.entries(declared).map(([name, exports]) => [
      name,
      Object.fromEntries(['default', ...exports].map(key => [key, createExport()])),
    ])),
    takeValueUsage() {
      const used = valueUsed
      valueUsed = false
      return used
    },
  }
}
