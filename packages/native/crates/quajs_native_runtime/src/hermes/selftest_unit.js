// Compiled to native C/machine code via `shermes -O -w -emit-c -exported-unit=qua_hermes_selftest_unit`
// during `build.rs` to verify real native SHUnit execution in Rust unit tests.
(() => {
  const wm = new WeakMap();
  const baseState = { count: 41n, label: 'aot' };
  wm.set(baseState, 'tracked');
  const stateProxy = new Proxy(baseState, {
    get(target, prop) {
      if (prop === 'nextCount') {
        return target.count + 1n;
      }
      return target[prop];
    },
  });

  let lastIntent = null;
  let unsubscribe = null;

  const app = {
    async bootstrap() {
      await Promise.resolve();
      unsubscribe = globalThis.__quaNativeRendererBridge.subscribe(async (intent) => {
        lastIntent = intent;
        await Promise.resolve();
        globalThis.__quaNativePipelineBridge.emit('view/update', {
          view: {
            proxyCount: stateProxy.nextCount.toString(),
            weakTracked: wm.get(baseState),
            intentType: intent.type,
          },
        });
      });
      globalThis.__quaNativePipelineBridge.emit('view/update', {
        view: {
          booted: true,
          proxyCount: stateProxy.nextCount.toString(),
        },
      });
      return true;
    },
    writeAndReadStorage(key, val) {
      if (typeof globalThis.__quaNativeProductStorage !== 'function') {
        return 'no-storage';
      }
      globalThis.__quaNativeProductStorage('write', key, val);
      return globalThis.__quaNativeProductStorage('read', key);
    },
    scheduleDelayedPing(delayMs) {
      setTimeout(() => {
        globalThis.__quaNativePipelineBridge.emit('timer/fired', { ok: true });
      }, delayMs);
      return true;
    },
    getDiagnostics() {
      return {
        lastIntent,
        proxyCount: stateProxy.nextCount.toString(),
      };
    },
    destroy() {
      if (typeof unsubscribe === 'function') {
        unsubscribe();
        unsubscribe = null;
      }
      return true;
    },
  };

  if (typeof globalThis.__quaInstallResidentAppNamespace === 'function') {
    globalThis.__quaInstallResidentAppNamespace(app);
  }
  return app;
})();
