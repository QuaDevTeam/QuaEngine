import type { MiddlewareNext, PipelineContext, PipelineTransport, PipelineTransportContext } from '../src/index'
import { describe, expect, it, vi } from 'vitest'
import { Middleware, Pipeline, Plugin } from '../src/index'

describe('pipeline Integration', () => {
  describe('complete workflow', () => {
    // Create a logging middleware
    class LoggingMiddleware extends Middleware {
      logs: string[] = []

      constructor(eventTypes?: string[]) {
        super(eventTypes)
      }

      async handle(context: PipelineContext, next: MiddlewareNext) {
        this.logs.push(`[MIDDLEWARE] Before: ${context.event.type}`)
        await next()
        this.logs.push(`[MIDDLEWARE] After: ${context.event.type}`)
      }
    }

    // Create a validation middleware
    class ValidationMiddleware extends Middleware {
      constructor() {
        super(['user:action'])
      }

      async handle(context: PipelineContext, next: MiddlewareNext) {
        if (context.event.type === 'user:action' && !context.event.payload) {
          context.stopPropagation = true
          return
        }
        await next()
      }
    }

    // Create a caching transport
    class CacheTransport implements PipelineTransport {
      readonly name = 'cache-transport'
      private cache = new Map<string, any>()
      private context?: PipelineTransportContext

      setup(context: PipelineTransportContext) {
        this.context = context
      }

      async publish(context: PipelineContext, transport: PipelineTransportContext) {
        this.cache.set(`${context.event.type}:${JSON.stringify(context.event.payload)}`, {
          ...context.event,
        })

        await transport.deliver(context)
      }

      getCacheSize(): number {
        return this.cache.size
      }

      async replayEvents(type: string) {
        if (!this.context) {
          return
        }

        for (const event of this.cache.values()) {
          if (event.type === type) {
            await this.context.deliver({
              ...event,
              id: `replay-${event.type}-${Date.now()}`,
            })
          }
        }
      }
    }

    it('should demonstrate complete pipeline workflow', async () => {
      // Create pipeline with middlewares and plugins
      const loggingMiddleware = new LoggingMiddleware()
      const validationMiddleware = new ValidationMiddleware()
      const cacheTransport = new CacheTransport()

      const pipeline = new Pipeline({
        middlewares: [loggingMiddleware, validationMiddleware],
        transport: cacheTransport,
      })

      // Set up listeners
      const userActionListener = vi.fn()
      const gameEventListener = vi.fn()
      const allEventListener = vi.fn()

      pipeline.on('user:action', userActionListener)
      pipeline.on('game:event', gameEventListener)
      pipeline.on('*', allEventListener)

      // Test 1: Valid user action
      await pipeline.emit('user:action', { action: 'move', x: 10, y: 20 })

      expect(userActionListener).toHaveBeenCalledOnce()
      expect(allEventListener).toHaveBeenCalledTimes(1)
      expect(loggingMiddleware.logs).toContain('[MIDDLEWARE] Before: user:action')
      expect(loggingMiddleware.logs).toContain('[MIDDLEWARE] After: user:action')
      expect(cacheTransport.getCacheSize()).toBe(1)

      // Test 2: Invalid user action (should be blocked by validation)
      await pipeline.emit('user:action', null)

      expect(userActionListener).toHaveBeenCalledOnce() // Still only once
      expect(allEventListener).toHaveBeenCalledTimes(1) // Still only once (blocked)
      expect(cacheTransport.getCacheSize()).toBe(1) // Stopped events never reach transport

      // Test 3: Game event (not filtered by validation middleware)
      await pipeline.emit('game:event', { score: 100 })

      expect(gameEventListener).toHaveBeenCalledOnce()
      expect(allEventListener).toHaveBeenCalledTimes(2) // Now twice
      expect(loggingMiddleware.logs).toContain('[MIDDLEWARE] Before: game:event')
      expect(loggingMiddleware.logs).toContain('[MIDDLEWARE] After: game:event')
      expect(cacheTransport.getCacheSize()).toBe(2)

      // Test 4: Cache replay
      const replayListener = vi.fn()
      pipeline.on('user:action', replayListener)

      await cacheTransport.replayEvents('user:action')

      expect(replayListener).toHaveBeenCalledTimes(1)
    })

    it('should handle error scenarios gracefully', async () => {
      class ErrorMiddleware extends Middleware {
        async handle(context: PipelineContext, next: MiddlewareNext) {
          if (context.event.payload === 'error') {
            throw new Error('Middleware error')
          }
          await next()
        }
      }

      class ErrorPlugin extends Plugin {
        readonly name = 'error-plugin'

        async setup(_pipeline: Pipeline) {
          throw new Error('Plugin setup error')
        }
      }

      const pipeline = new Pipeline({
        middlewares: [new ErrorMiddleware()],
        plugins: [new ErrorPlugin()],
      })

      const listener = vi.fn()
      pipeline.on('test', listener)

      // Normal event should work
      await pipeline.emit('test', 'normal')
      expect(listener).toHaveBeenCalledWith(
        expect.objectContaining({
          event: expect.objectContaining({
            payload: 'normal',
          }),
        }),
      )

      // Error event should throw
      await expect(pipeline.emit('test', 'error')).rejects.toThrow('Middleware error')

      // Listener errors should be handled gracefully
      const errorListener = vi.fn(() => {
        throw new Error('Listener error')
      })
      const normalListener = vi.fn()

      pipeline.on('error-test', errorListener)
      pipeline.on('error-test', normalListener)

      await pipeline.emit('error-test', 'data')

      expect(errorListener).toHaveBeenCalledOnce()
      expect(normalListener).toHaveBeenCalledOnce()
    })

    it('should support dynamic plugin installation', async () => {
      const pipeline = new Pipeline()

      // Create plugin that can be installed later
      class DynamicTransport implements PipelineTransport {
        readonly name = 'dynamic-transport'
        interceptedEvents: any[] = []

        publish(context: PipelineContext, transport: PipelineTransportContext) {
          this.interceptedEvents.push({ type: context.event.type, payload: context.event.payload })
          return transport.deliver(context)
        }
      }

      class DynamicPlugin extends Plugin {
        readonly name = 'dynamic-plugin'
        readonly transport = new DynamicTransport()

        setup(pipeline: Pipeline) {
          pipeline.setTransport(this.transport)
        }
      }

      const listener = vi.fn()
      pipeline.on('test', listener)

      // Emit event before plugin
      await pipeline.emit('test', 'before-plugin')
      expect(listener).toHaveBeenCalledTimes(1)

      // Install plugin dynamically
      const dynamicPlugin = new DynamicPlugin()
      pipeline.use(dynamicPlugin)

      // Emit event after plugin
      await pipeline.emit('test', 'after-plugin')
      expect(listener).toHaveBeenCalledTimes(2)
      expect(dynamicPlugin.transport.interceptedEvents).toHaveLength(1)
      expect(dynamicPlugin.transport.interceptedEvents[0]).toEqual({
        type: 'test',
        payload: 'after-plugin',
      })
    })

    it('should maintain performance with many listeners and events', async () => {
      const pipeline = new Pipeline()
      const listeners: any[] = []

      // Add many listeners
      for (let i = 0; i < 100; i++) {
        const listener = vi.fn()
        listeners.push(listener)
        pipeline.on('performance-test', listener)
      }

      const startTime = Date.now()

      // Emit many events
      for (let i = 0; i < 100; i++) {
        await pipeline.emit('performance-test', i)
      }

      const endTime = Date.now()
      const duration = endTime - startTime

      // Should complete within reasonable time (adjust threshold as needed)
      expect(duration).toBeLessThan(1000) // 1 second

      // All listeners should have been called for all events
      listeners.forEach((listener) => {
        expect(listener).toHaveBeenCalledTimes(100)
      })
    })
  })

  describe('version export', () => {
    it('should export correct version', async () => {
      const { version } = await import('../src/index')
      expect(version).toBe('0.2.1')
    })
  })

  describe('middleware removal during dispatch', () => {
    it('removes middleware by instance without skipping the next middleware in-flight', async () => {
      const pipeline = new Pipeline()
      const order: string[] = []
      class SelfRemovingMiddleware extends Middleware {
        async handle(_ctx: PipelineContext, next: MiddlewareNext) {
          order.push('first')
          pipeline.removeMiddleware(this)
          await next()
        }
      }
      const first = new SelfRemovingMiddleware()
      const second = async (_ctx: PipelineContext, next: MiddlewareNext) => {
        order.push('second')
        await next()
      }

      pipeline.addMiddleware(first)
      pipeline.addMiddleware(second)
      pipeline.on('mw-test', () => {
        order.push('listener')
      })

      await pipeline.emit('mw-test', 'payload')
      expect(order).toEqual(['first', 'second', 'listener'])

      order.length = 0
      await pipeline.emit('mw-test', 'payload')
      expect(order).toEqual(['second', 'listener'])
    })
  })
})
