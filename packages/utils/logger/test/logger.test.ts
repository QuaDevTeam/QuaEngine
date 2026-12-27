import { afterEach, describe, expect, it, vi } from 'vitest'
import { clearLoggerCache, getPackageLogger, LogLevel, setGlobalLogLevel } from '../src'

describe('@quajs/logger', () => {
  afterEach(() => {
    clearLoggerCache()
    vi.restoreAllMocks()
  })

  it('propagates setGlobalLogLevel to existing module/withData child loggers and newly created loggers', () => {
    const infoSpy = vi.spyOn(console, 'info').mockImplementation(() => {})
    const debugSpy = vi.spyOn(console, 'debug').mockImplementation(() => {})

    const root = getPackageLogger('engine')
    const child = root.module('runtime').withData({ tag: 1 })

    setGlobalLogLevel(LogLevel.SILENT)
    child.info('suppressed')
    const lateLogger = getPackageLogger('late').module('sub')
    lateLogger.info('also suppressed')
    expect(infoSpy).not.toHaveBeenCalled()

    setGlobalLogLevel(LogLevel.DEBUG)
    child.debug('enabled child')
    lateLogger.debug('enabled late')
    expect(debugSpy).toHaveBeenCalledTimes(2)
  })
})
