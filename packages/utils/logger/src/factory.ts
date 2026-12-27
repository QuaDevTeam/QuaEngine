import type { LoggerConfig, LogLevel } from './types'
import { Logger } from './logger'

const loggerCache = new Map<string, Logger>()
let globalLogLevel: LogLevel | undefined

export function createLogger(packageName: string, config: Omit<LoggerConfig, 'packageName'> = {}): Logger {
  const cacheKey = `${packageName}:${JSON.stringify(config)}`

  if (loggerCache.has(cacheKey)) {
    return loggerCache.get(cacheKey)!
  }

  const logger = new Logger({
    ...config,
    level: config.level ?? globalLogLevel,
    packageName,
  })
  if (config.level !== undefined) {
    logger.setLevel(config.level)
  }

  loggerCache.set(cacheKey, logger)
  return logger
}

export function getPackageLogger(packageName: string): Logger {
  return createLogger(packageName)
}

export function setGlobalLogLevel(level: LogLevel): void {
  globalLogLevel = level
  for (const logger of loggerCache.values()) {
    logger.applyGlobalLevel(level)
  }
}

export function clearLoggerCache(): void {
  loggerCache.clear()
  globalLogLevel = undefined
}
