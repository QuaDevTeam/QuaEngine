// Precompiled at build.rs time to HBC bytecode (`qua_hermes_bridge_prelude.hbc`)
// so `libhermesvmlean_a` initializes the entire QuaEngine runtime bridge with
// zero runtime JS source parsing and zero global controller leakage.
(() => {
  {
    const write = globalThis.__quaNativeConsoleWrite;
    const stringify = (value) => {
      if (typeof value === 'string') return value;
      if (value instanceof Error) {
        const desc = `${value.name || 'Error'}: ${value.message}`;
        return value.stack ? `${desc}\n${value.stack}` : desc;
      }
      if (typeof value === 'bigint') return `${value}n`;
      if (typeof value === 'function') return `[Function: ${value.name || 'anonymous'}]`;
      if (typeof value === 'undefined') return 'undefined';
      if (value === null) return 'null';
      if (typeof value === 'object') {
        try {
          return JSON.stringify(value) ?? String(value);
        } catch {
          return String(value);
        }
      }
      return String(value);
    };
    const format = (values) => {
      let text = '';
      for (let i = 0; i < values.length; i += 1) {
        if (i > 0) text += ' ';
        text += stringify(values[i]);
      }
      return text;
    };
    const emit = typeof write === 'function'
      ? (level) => (...values) => {
          try {
            write(level, format(values));
          } catch {
            // Never let logging failures break narrative execution.
          }
        }
      : () => () => {};
    Object.defineProperty(globalThis, 'console', {
      value: Object.freeze({
        debug: emit('debug'),
        error: emit('error'),
        info: emit('info'),
        log: emit('info'),
        trace: emit('trace'),
        warn: emit('warn'),
      }),
      enumerable: false,
      configurable: false,
      writable: false,
    });
  }

  Object.defineProperty(globalThis, '__quaJscObservePromise', {
    value(value) {
      if (!(value instanceof Promise)) return null;
      const result = { state: 0, value: undefined };
      value.then(
        (resolved) => {
          result.state = 1;
          result.value = resolved;
        },
        (reason) => {
          result.state = 2;
          result.value = reason;
        },
      );
      return result;
    },
    enumerable: false,
    configurable: false,
    writable: false,
  });

  if (typeof globalThis.AbortController !== 'function') {
    class QuaAbortSignal {
      constructor() {
        this.aborted = false;
        this.reason = undefined;
        this._listeners = [];
      }
      addEventListener(type, listener) {
        if (type === 'abort' && typeof listener === 'function') {
          this._listeners.push(listener);
        }
      }
      removeEventListener(type, listener) {
        if (type === 'abort') {
          this._listeners = this._listeners.filter((candidate) => candidate !== listener);
        }
      }
    }
    class QuaAbortController {
      constructor() {
        this.signal = new QuaAbortSignal();
      }
      abort(reason) {
        if (this.signal.aborted) return;
        this.signal.aborted = true;
        this.signal.reason = reason;
        for (const listener of this.signal._listeners.slice()) {
          listener.call(this.signal, { type: 'abort', target: this.signal });
        }
      }
    }
    Object.defineProperty(globalThis, 'AbortSignal', {
      value: QuaAbortSignal,
      enumerable: false,
      configurable: true,
      writable: true,
    });
    Object.defineProperty(globalThis, 'AbortController', {
      value: QuaAbortController,
      enumerable: false,
      configurable: true,
      writable: true,
    });
  }

  // Encoding Standard UTF-8 codecs. This Hermes build has neither class.
  if (typeof globalThis.TextEncoder !== 'function') {
    const encodeInto = (source, target) => {
      let read = 0;
      let written = 0;
      while (read < source.length) {
        let code = source.charCodeAt(read);
        let units = 1;
        if (code >= 0xd800 && code <= 0xdfff) {
          const next = code <= 0xdbff && read + 1 < source.length ? source.charCodeAt(read + 1) : 0;
          if (next >= 0xdc00 && next <= 0xdfff) {
            code = 0x10000 + ((code - 0xd800) << 10) + (next - 0xdc00);
            units = 2;
          } else {
            code = 0xfffd;
          }
        }
        const size = code < 0x80 ? 1 : code < 0x800 ? 2 : code < 0x10000 ? 3 : 4;
        if (written + size > target.length) break;
        if (size === 1) {
          target[written] = code;
        } else {
          for (let i = size - 1; i > 0; i -= 1) {
            target[written + i] = 0x80 | (code & 0x3f);
            code >>= 6;
          }
          target[written] = (0xf00 >> size) & 0xff | code;
        }
        written += size;
        read += units;
      }
      return { read, written };
    };
    class TextEncoder {
      get encoding() {
        return 'utf-8';
      }
      encode(input = '') {
        const source = String(input);
        const target = new Uint8Array(source.length * 3);
        return target.slice(0, encodeInto(source, target).written);
      }
      encodeInto(source, destination) {
        return encodeInto(String(source), destination);
      }
    }
    Object.defineProperty(globalThis, 'TextEncoder', {
      value: TextEncoder,
      enumerable: false,
      configurable: true,
      writable: true,
    });
  }
  if (typeof globalThis.TextDecoder !== 'function') {
    const labels = new Set(['utf-8', 'utf8', 'unicode-1-1-utf-8', 'unicode11utf8', 'unicode20utf8', 'x-unicode20utf8']);
    const states = new WeakMap();
    const viewBytes = (input) => {
      if (input === undefined) return new Uint8Array(0);
      if (input instanceof ArrayBuffer) return new Uint8Array(input);
      if (ArrayBuffer.isView(input)) return new Uint8Array(input.buffer, input.byteOffset, input.byteLength);
      throw new TypeError('TextDecoder.decode requires an ArrayBuffer or a view.');
    };
    const resetSequence = (state) => {
      state.needed = 0;
      state.code = 0;
      state.lower = 0x80;
      state.upper = 0xbf;
    };
    class TextDecoder {
      constructor(label = 'utf-8', options = {}) {
        if (!labels.has(String(label).trim().toLowerCase())) {
          throw new RangeError(`TextDecoder supports only UTF-8 in this runtime, not "${label}".`);
        }
        const state = { fatal: Boolean(options?.fatal), ignoreBOM: Boolean(options?.ignoreBOM), streaming: false, started: false };
        resetSequence(state);
        states.set(this, state);
      }
      get encoding() {
        return 'utf-8';
      }
      get fatal() {
        return states.get(this).fatal;
      }
      get ignoreBOM() {
        return states.get(this).ignoreBOM;
      }
      decode(input, options = {}) {
        const state = states.get(this);
        const bytes = viewBytes(input);
        if (!state.streaming) {
          state.started = false;
          resetSequence(state);
        }
        state.streaming = Boolean(options?.stream);
        let text = '';
        let units = [];
        const push = (code) => {
          if (!state.started) {
            state.started = true;
            if (code === 0xfeff && !state.ignoreBOM) return;
          }
          if (code < 0x10000) units.push(code);
          else units.push(0xd7c0 + (code >> 10), 0xdc00 + (code & 0x3ff));
          if (units.length >= 4096) {
            text += String.fromCharCode.apply(null, units);
            units = [];
          }
        };
        const invalid = () => {
          resetSequence(state);
          if (state.fatal) {
            state.streaming = false;
            throw new TypeError('The encoded data was not valid UTF-8.');
          }
          push(0xfffd);
        };
        for (let i = 0; i < bytes.length; i += 1) {
          const byte = bytes[i];
          if (state.needed === 0) {
            if (byte < 0x80) {
              push(byte);
            } else if (byte >= 0xc2 && byte <= 0xdf) {
              state.needed = 1;
              state.code = byte & 0x1f;
            } else if (byte >= 0xe0 && byte <= 0xef) {
              // Reject overlong forms and surrogates at the second byte.
              if (byte === 0xe0) state.lower = 0xa0;
              if (byte === 0xed) state.upper = 0x9f;
              state.needed = 2;
              state.code = byte & 0x0f;
            } else if (byte >= 0xf0 && byte <= 0xf4) {
              if (byte === 0xf0) state.lower = 0x90;
              if (byte === 0xf4) state.upper = 0x8f;
              state.needed = 3;
              state.code = byte & 0x07;
            } else {
              invalid();
            }
          } else if (byte < state.lower || byte > state.upper) {
            // The byte does not continue this sequence, so decode it again on its own.
            invalid();
            i -= 1;
          } else {
            state.lower = 0x80;
            state.upper = 0xbf;
            state.code = (state.code << 6) | (byte & 0x3f);
            state.needed -= 1;
            if (state.needed === 0) push(state.code);
          }
        }
        if (!state.streaming && state.needed > 0) invalid();
        return text + String.fromCharCode.apply(null, units);
      }
    }
    Object.defineProperty(globalThis, 'TextDecoder', {
      value: TextDecoder,
      enumerable: false,
      configurable: true,
      writable: true,
    });
  }

  if (typeof globalThis.setTimeout !== 'function') {
    let nextTimerId = 1;
    const timers = new Map();
    Object.defineProperty(globalThis, 'setTimeout', {
      value(callback, delay = 0, ...args) {
        if (typeof callback !== 'function') {
          throw new TypeError('setTimeout callback must be a function.');
        }
        const id = nextTimerId++;
        const normalizedDelay = Number.isFinite(Number(delay)) ? Math.max(0, Number(delay)) : 0;
        timers.set(id, { callback, args, dueAt: Date.now() + normalizedDelay });
        return id;
      },
      enumerable: false,
      configurable: true,
      writable: true,
    });
    Object.defineProperty(globalThis, 'clearTimeout', {
      value(id) {
        timers.delete(id);
      },
      enumerable: false,
      configurable: true,
      writable: true,
    });
    Object.defineProperty(globalThis, '__quaNativePumpTimers', {
      value() {
        const now = Date.now();
        const due = Array.from(timers.entries())
          .filter(([, timer]) => timer.dueAt <= now)
          .sort((a, b) => a[1].dueAt - b[1].dueAt || a[0] - b[0]);
        for (const [id, timer] of due) {
          if (!timers.delete(id)) continue;
          timer.callback(...timer.args);
        }
      },
      enumerable: false,
      configurable: false,
      writable: false,
    });
    Object.defineProperty(globalThis, '__quaNativeNextTimerDelay', {
      value() {
        let deadline = Infinity;
        for (const timer of timers.values()) deadline = Math.min(deadline, timer.dueAt);
        return deadline === Infinity ? -1 : Math.max(0, deadline - Date.now());
      },
      enumerable: false,
      configurable: false,
      writable: false,
    });
  }

  const rendererState = { listener: undefined, lastError: undefined };
  Object.defineProperty(globalThis, '__quaNativeRendererBridge', {
    value: Object.freeze({
      subscribe(listener) {
        if (typeof listener !== 'function') {
          throw new TypeError('Native renderer intent bridge subscribe requires a function.');
        }
        rendererState.listener = listener;
        let active = true;
        return () => {
          if (active && rendererState.listener === listener) {
            rendererState.listener = undefined;
          }
          active = false;
        };
      },
      dispatch(intent) {
        if (typeof rendererState.listener !== 'function') {
          return false;
        }
        const pending = rendererState.listener(intent);
        Promise.resolve(pending).catch((err) => {
          rendererState.lastError = err instanceof Error ? err.message : String(err);
        });
        return true;
      },
    }),
    enumerable: false,
    configurable: false,
    writable: false,
  });

  let pipelineMessages = [];
  Object.defineProperty(globalThis, '__quaNativePipelineBridge', {
    value: Object.freeze({
      emit(event, payload) {
        if (typeof event !== 'string' || event.length === 0) {
          throw new TypeError('Native pipeline bridge requires an event name.');
        }
        const payloadJson = payload === undefined ? '{}' : JSON.stringify(payload);
        if (payloadJson === undefined) {
          throw new TypeError(`Native pipeline event ${event} payload is not JSON-serializable.`);
        }
        pipelineMessages.push({ event, payloadJson });
      },
      drain() {
        const drained = pipelineMessages;
        pipelineMessages = [];
        return drained;
      },
    }),
    enumerable: false,
    configurable: false,
    writable: false,
  });

  const assertSafeBridgeText = (val, label) => {
    if (typeof val !== 'string' || val.trim() !== val || val.length === 0 || val.length > 256 || /[\u0000-\u001F\u007F]/.test(val)) {
      throw new TypeError(`Native StepContext requires a safe ${label}.`);
    }
  };

  // Map each active StepContext.engine instance to its private continuation state so
  // concurrent suspended GameSteps never overwrite one another's helper bridge.
  const engineStates = new WeakMap();
  // Long-lived listeners run outside a GameStep, so no host continuation can resume them.
  const rejectListenerSuspension = (state, operation) => {
    if (!state.inListener) return;
    state.listenerSuspended = true;
    throw new Error(`Pipeline listener callback cannot suspend on ${operation}.`);
  };
  const invokeStepHelper = (moduleName, exportName, engineArg, args) => {
    assertSafeBridgeText(moduleName, 'helper module');
    assertSafeBridgeText(exportName, 'helper export');
    if (exportName === '__proto__' || exportName === 'prototype' || exportName === 'constructor') {
      throw new TypeError(`Blocked helper export ${exportName}.`);
    }
    const state = engineArg && typeof engineArg === 'object' ? engineStates.get(engineArg) : undefined;
    if (!state) {
      throw new TypeError(`Helper ${moduleName}.${exportName} requires an active native StepContext.engine.`);
    }
    rejectListenerSuspension(state, 'helper calls');
    if (state.pending) {
      throw new Error('Native StepContext can only suspend one helper call continuation at a time.');
    }
    const argsJson = JSON.stringify(args, (_k, v) => {
      if (typeof v === 'function' || typeof v === 'symbol' || typeof v === 'undefined') {
        throw new TypeError(`Helper ${moduleName}.${exportName} arguments must be JSON-serializable.`);
      }
      return v;
    });
    return new Promise((resolve) => {
      state.pending = { kind: 'helper', module: moduleName, exportName, argsJson, resolve };
    });
  };
  Object.defineProperty(globalThis, '__quaNativeStepHelperCall', {
    value: invokeStepHelper,
    enumerable: false,
    configurable: false,
    writable: false,
  });

  // Built-in shared helper catalog for sandboxed / standalone precompiled `.hbc` modules.
  const createNativeHelper = (moduleName, exportName) => async (engine, ...args) => {
    return await invokeStepHelper(moduleName, exportName, engine, args);
  };
  const assertHelperString = (value, label) => {
    if (typeof value !== 'string') {
      throw new TypeError(`${label} must be a string.`);
    }
  };
  const helperObjectOptions = (options) => {
    if (options === undefined) return {};
    if (!options || typeof options !== 'object' || Array.isArray(options)) {
      throw new TypeError('QuaEngine story helper options must be an object when provided.');
    }
    return options;
  };
  const normalizeQuiChildren = (children) => {
    if (children === undefined || children === null || typeof children === 'boolean') {
      return [];
    }
    if (Array.isArray(children)) {
      const flattened = [];
      for (const child of children) {
        if (child === undefined || child === null || typeof child === 'boolean') continue;
        if (Array.isArray(child)) flattened.push(...normalizeQuiChildren(child));
        else flattened.push(child);
      }
      return flattened;
    }
    return [children];
  };
  const quiFragment = Symbol.for('qua.ui.fragment');
  const quiJsx = (type, props = {}, key) => {
    const { children, ...rest } = props || {};
    return {
      $$typeof: Symbol.for('qua.ui.element'),
      type,
      key: key ?? null,
      props: rest,
      children: normalizeQuiChildren(children),
    };
  };
  const quauiRuntimeModule = Object.freeze({
    Fragment: quiFragment,
    quiElement(type, props = {}, ...children) {
      return {
        $$typeof: Symbol.for('qua.ui.element'),
        type,
        key: props?.key ?? null,
        props: props || {},
        children: normalizeQuiChildren(children),
      };
    },
    createQuiActions(options = {}) {
      const rawScope = typeof options === 'string' ? options : (options?.scope ?? 'default');
      const callbacks = new Map();
      let counter = 0;
      return {
        bind(nodeId, slot, callback) {
          const safeScope = String(rawScope).replace(/[^A-Za-z0-9._-]/g, '_');
          const safeNode = String(nodeId).replace(/[^A-Za-z0-9._-]/g, '_');
          const safeSlot = String(slot).replace(/[^A-Za-z0-9._-]/g, '_');
          const action = `cb.${safeScope}.${safeNode}.${safeSlot}.${++counter}`;
          callbacks.set(action, callback);
          return { event: 'ui/intent', action };
        },
        async dispatch(action, payload) {
          const fn = callbacks.get(action);
          if (!fn) return false;
          await fn(payload);
          return true;
        },
        has(action) {
          return callbacks.has(action);
        },
        clear() {
          callbacks.clear();
        },
        get size() {
          return callbacks.size;
        },
      };
    },
  });
  const helperCatalog = Object.create(null);
  helperCatalog['@quajs/engine'] = Object.freeze({
    RenderToLogicEvents: Object.freeze({
      USER_ADVANCE: 'user/advance',
      USER_CHOICE_SELECT: 'user/choice_select',
      ADVANCE: 'render/advance',
      CHOICE_SELECT: 'choice/select',
      SCENE_READY: 'scene/ready',
      UI_INTENT: 'ui/intent',
      USER_INPUT_COMMAND: 'user/input_command',
      USER_TEXT_INPUT: 'user/text_input',
      AUDIO_UNLOCKED: 'audio/unlocked',
      AUDIO_ENDED: 'audio/ended',
    }),
    resolveQuaText: async (ctx, parts, options) => {
      if (Array.isArray(parts)) {
        const resolved = [];
        for (const part of parts) {
          const value = await part;
          resolved.push(value === undefined || value === null ? '' : String(value));
        }
        return resolved.join('');
      }
      if (typeof parts === 'function') return String(await parts(ctx));
      if (parts && typeof parts === 'object' && typeof parts.key === 'string') {
        return await ctx.t(parts.key, parts.options ?? options);
      }
      return String(parts ?? '');
    },
    node: (id, options = {}) => {
      assertHelperString(id, 'node id');
      return { kind: 'node', id, ...helperObjectOptions(options) };
    },
    label: (id, options = {}) => {
      assertHelperString(id, 'label id');
      return { kind: 'label', id, ...helperObjectOptions(options) };
    },
    scene: (sceneId, options = {}) => {
      assertHelperString(sceneId, 'scene id');
      return { kind: 'scene', sceneId, ...helperObjectOptions(options) };
    },
    script: (moduleId, options = {}) => {
      assertHelperString(moduleId, 'script module id');
      return { kind: 'script', moduleId, ...helperObjectOptions(options) };
    },
    checkpoint: (id) => {
      assertHelperString(id, 'checkpoint id');
      return { kind: 'checkpoint', id };
    },
    packageNode: (packageId, nodeId, options = {}) => {
      assertHelperString(packageId, 'package id');
      assertHelperString(nodeId, 'package node id');
      return { kind: 'package-node', packageId, nodeId, ...helperObjectOptions(options) };
    },
    image: (name, options = {}) => {
      assertHelperString(name, 'image name');
      return { type: 'images', name, ...helperObjectOptions(options) };
    },
  });
  helperCatalog['@quajs/quaui/jsx-runtime'] = Object.freeze({
    Fragment: quiFragment,
    jsx: quiJsx,
    jsxs: quiJsx,
    jsxDEV: quiJsx,
  });
  helperCatalog['@quajs/quaui'] = quauiRuntimeModule;
  helperCatalog['@quajs/quaui/runtime'] = quauiRuntimeModule;
  helperCatalog['@quajs/plugin-ui-surface'] = Object.freeze({
    defineUiSurface: (definition) => definition,
    UiSlot: (props) => ({
      $$typeof: Symbol.for('qua.ui.slot'),
      type: 'UiSlot',
      props: props || {},
      children: [],
    }),
    openUiSurfaceWithEngine: createNativeHelper('@quajs/plugin-ui-surface', 'openUiSurfaceWithEngine'),
    closeUiSurfaceWithEngine: createNativeHelper('@quajs/plugin-ui-surface', 'closeUiSurfaceWithEngine'),
    updateUiSurfaceWithEngine: createNativeHelper('@quajs/plugin-ui-surface', 'updateUiSurfaceWithEngine'),
  });
  const helperExports = {
    '@quajs/character': ['speakWithEngine', 'narrateWithEngine', 'showWithEngine', 'hideWithEngine', 'hideAllCharactersWithEngine', 'moveWithEngine', 'expressionWithEngine', 'spriteWithEngine'],
    '@quajs/character/animation': ['playCharacterEnterWithEngine', 'playCharacterFadeWithEngine', 'playCharacterExitWithEngine'],
    '@quajs/plugin-achievement': ['unlockAchievementWithEngine', 'openAchievementBoardWithEngine'],
    '@quajs/plugin-animation': ['registerAnimationWithEngine', 'playTimelineWithEngine', 'playLayerShaderWithEngine', 'playAnimationWithEngine'],
    '@quajs/plugin-audio': ['configureAudioChapterWithEngine', 'playVoiceWithEngine', 'playBGMWithEngine', 'playSFXWithEngine', 'playAmbientWithEngine', 'setAudioGainWithEngine', 'setAudioEqWithEngine', 'setAudioAutomationWithEngine', 'stopAudioWithEngine', 'pauseAudioWithEngine', 'resumeAudioWithEngine', 'seekAudioWithEngine', 'stopVoiceWithEngine', 'stopBGMWithEngine', 'stopSFXWithEngine', 'stopAmbientWithEngine'],
    '@quajs/plugin-background': ['setBackgroundWithEngine', 'clearBackgroundWithEngine', 'setVideoBackgroundWithEngine', 'setLayeredBackgroundWithEngine', 'addBackgroundLayerWithEngine', 'removeBackgroundLayerWithEngine', 'clearBackgroundLayersWithEngine', 'transitionBackgroundWithEngine', 'transitionBackgroundLayerWithEngine', 'showCgOverlayWithEngine', 'hideCgOverlayWithEngine'],
    '@quajs/plugin-backlog': ['setBacklogPolicyWithEngine'],
    '@quajs/plugin-gallery': ['unlockGalleryEntryWithEngine', 'openGallerySceneWithEngine'],
    '@quajs/plugin-inventory': ['grantInventoryItemWithEngine', 'consumeInventoryItemWithEngine', 'setInventoryItemQuantityWithEngine'],
    '@quajs/plugin-live2d': ['showLive2DWithEngine', 'updateLive2DWithEngine', 'hideLive2DWithEngine', 'removeLive2DWithEngine', 'clearLive2DWithEngine', 'bindCharacterLive2DWithEngine', 'unbindCharacterLive2DWithEngine', 'playLive2DMotionWithEngine', 'setLive2DExpressionWithEngine', 'setLive2DParamsWithEngine', 'setLive2DLipSyncWithEngine'],
    '@quajs/plugin-spine': ['showSpineWithEngine', 'updateSpineWithEngine', 'hideSpineWithEngine', 'removeSpineWithEngine', 'clearSpineWithEngine', 'bindCharacterSpineWithEngine', 'unbindCharacterSpineWithEngine', 'playSpineAnimationWithEngine', 'clearSpineTrackWithEngine', 'setSpineSkinWithEngine', 'setSpineLipSyncWithEngine'],
    '@quajs/plugin-story-graph': ['setStoryMetadataWithEngine', 'emitStoryEventWithEngine', 'setStoryChapterSelectWithEngine'],
  };
  for (const [modName, names] of Object.entries(helperExports)) {
    const modObj = Object.create(null);
    for (const exportName of names) {
      modObj[exportName] = createNativeHelper(modName, exportName);
    }
    helperCatalog[modName] = Object.freeze(modObj);
  }
  Object.defineProperty(globalThis, '__quaNativeSharedModules', {
    value: Object.freeze(helperCatalog),
    enumerable: false,
    configurable: false,
    writable: false,
  });

  const ENGINE_METHODS = [
    'showDialogue', 'hideDialogue', 'showChoices', 'clearChoices', 'jumpToChoice',
    'gotoScene', 'pushScene', 'popScene', 'setBackgroundProjection',
    'setAnimationProjection', 'removeAnimationProjection', 'clearAnimationProjections',
    'showCharacter', 'hideCharacter', 'moveCharacter', 'setCharacterExpression', 'setCharacterSprite',
    'showUI', 'hideUI', 'updateUI', 'setPluginProjection', 'setLayoutProjection',
    'setFlowControlOptions', 'setDialogueOptions', 'setFlowControlMode',
    'setFlowControlPolicy', 'resetFlowControlPolicy', 'saveToSlot', 'loadFromSlot',
    'quickSave', 'quickLoad', 'autoSave', 'createRollbackAnchor', 'markRollbackBoundary',
    'fixRollback', 'startAuto', 'stopAuto', 'startSkip', 'stopSkip', 'startFastForward', 'stopFastForward',
  ];

  // Sealed controller tables owned solely by the host C++ shim.
  const namespaces = new Map();
  const stepRunHandles = new Map();
  const stepResumeHandles = new Map();
  const pipelineListenerHandles = new Map();
  let nextRunIndex = 0;
  let nextResumeIndex = 0;
  let nextSubscriptionIndex = 0;

  const formatError = (err) => {
    if (err instanceof Error) {
      return `${err.name || 'Error'}: ${err.message}`;
    }
    return String(err);
  };

  const jsonStrict = (value, label) => {
    const encoded = JSON.stringify(value, (_k, v) => {
      if (typeof v === 'function' || typeof v === 'symbol') {
        throw new TypeError(`${label} must be JSON-serializable.`);
      }
      return v;
    });
    return encoded;
  };

  const buildStepContext = (baseCtx, state, moduleNamespaceId) => {
    const ctx = baseCtx && typeof baseCtx === 'object' ? Object.assign({}, baseCtx) : {};
    const engine = Object.create(null);
    const pipeline = Object.create(null);
    const assertSafeText = (val, label) => {
      if (typeof val !== 'string' || val.trim() !== val || val.length === 0 || val.length > 256 || /[\u0000-\u001F\u007F]/.test(val)) {
        throw new TypeError(`Native StepContext requires a safe ${label}.`);
      }
    };
    const assertNoPending = (label) => {
      if (state.pending) {
        throw new Error(`Native StepContext can only suspend one ${label} continuation at a time.`);
      }
    };
    for (const method of ENGINE_METHODS) {
      Object.defineProperty(engine, method, {
        enumerable: true,
        value: (...args) => {
          const argsJson = JSON.stringify(args, (_k, v) => {
            if (typeof v === 'function' || typeof v === 'symbol' || typeof v === 'undefined') {
              throw new TypeError(`Native StepContext command ${method} arguments must be JSON-serializable.`);
            }
            return v;
          });
          state.commands.push({ target: 'engine', method, argsJson });
        },
      });
    }
    Object.defineProperty(engine, 'waitFor', {
      enumerable: true,
      value: (event, matcher) => {
        assertSafeText(event, 'waitFor event');
        if (matcher !== undefined && typeof matcher !== 'function') {
          throw new TypeError('Native StepContext engine.waitFor matcher must be a function.');
        }
        assertNoPending('engine.waitFor');
        rejectListenerSuspension(state, 'engine.waitFor');
        return new Promise((resolve) => {
          state.pending = { kind: 'wait', event, matcher, resolve };
        });
      },
    });
    Object.defineProperty(ctx, 't', {
      enumerable: true,
      configurable: true,
      value: (key, options) => {
        assertSafeText(key, 'translation key');
        let optionsJson;
        if (options !== undefined) {
          optionsJson = JSON.stringify(options, (_k, v) => {
            if (typeof v === 'function' || typeof v === 'symbol' || typeof v === 'undefined') {
              throw new TypeError('Native StepContext t options must be JSON-serializable.');
            }
            return v;
          });
          if (!optionsJson || (!optionsJson.startsWith('{') && !optionsJson.startsWith('['))) {
            throw new TypeError('Native StepContext t options must be an object or array.');
          }
        }
        assertNoPending('translation');
        rejectListenerSuspension(state, 'ctx.t');
        return new Promise((resolve) => {
          state.pending = { kind: 'translation', key, optionsJson, resolve };
        });
      },
    });
    Object.defineProperty(pipeline, 'emit', {
      enumerable: true,
      value: (event, payload) => {
        assertSafeText(event, 'pipeline event');
        let payloadJson;
        if (payload !== undefined) {
          payloadJson = JSON.stringify(payload, (_k, v) => {
            if (typeof v === 'function' || typeof v === 'symbol' || typeof v === 'undefined') {
              throw new TypeError('Native StepContext pipeline.emit payload must be JSON-serializable.');
            }
            return v;
          });
        }
        assertNoPending('pipeline.emit');
        rejectListenerSuspension(state, 'pipeline.emit');
        return new Promise((resolve) => {
          state.pending = { kind: 'pipeline', event, payloadJson, resolve };
        });
      },
    });
    Object.defineProperty(pipeline, 'on', {
      enumerable: true,
      value: (event, listener) => {
        assertSafeText(event, 'pipeline event');
        if (typeof listener !== 'function') {
          throw new TypeError('Native StepContext pipeline listener must be a function.');
        }
        for (const rec of pipelineListenerHandles.values()) {
          if (rec.moduleNamespaceId === moduleNamespaceId && rec.event === event && rec.listener === listener) {
            return;
          }
        }
        const subscriptionId = `${moduleNamespaceId}:pipeline:${++nextSubscriptionIndex}`;
        pipelineListenerHandles.set(subscriptionId, {
          subscriptionId,
          moduleNamespaceId,
          event,
          listener,
          state,
        });
        state.subscriptions.push({ op: 'subscribe', subscriptionId, moduleNamespaceId, event });
      },
    });
    Object.defineProperty(pipeline, 'off', {
      enumerable: true,
      value: (event, listener) => {
        assertSafeText(event, 'pipeline event');
        if (typeof listener !== 'function') {
          throw new TypeError('Native StepContext pipeline listener must be a function.');
        }
        for (const [subId, rec] of pipelineListenerHandles.entries()) {
          if (rec.moduleNamespaceId === moduleNamespaceId && rec.event === event && rec.listener === listener) {
            pipelineListenerHandles.delete(subId);
            state.subscriptions.push({ op: 'unsubscribe', subscriptionId: subId, moduleNamespaceId, event });
            return;
          }
        }
      },
    });
    Object.freeze(engine);
    Object.freeze(pipeline);
    engineStates.set(engine, state);
    Object.defineProperty(ctx, 'engine', { value: engine, enumerable: true, configurable: true });
    Object.defineProperty(ctx, 'pipeline', { value: pipeline, enumerable: true, configurable: true });
    return ctx;
  };

  const registerNamespace = (namespaceId, rawCandidate) => {
    let candidate = rawCandidate;
    if (candidate instanceof Promise) {
      const obs = globalThis.__quaJscObservePromise(candidate);
      if (!obs || obs.state === 0) {
        return JSON.stringify({ ok: false, code: 'evaluationFailed', message: 'Hermes bytecode module returned an unresolved top-level Promise.' });
      }
      if (obs.state === 2) {
        return JSON.stringify({ ok: false, code: 'evaluationFailed', message: formatError(obs.value) });
      }
      candidate = obs.value;
    }
    if (!candidate || typeof candidate !== 'object') {
      return JSON.stringify({ ok: false, code: 'missingModuleNamespace', message: 'Hermes bytecode module did not register a namespace object.' });
    }
    namespaces.set(namespaceId, candidate);
    return JSON.stringify({ ok: true, moduleNamespaceId: namespaceId });
  };

  return Object.freeze({
    registerEvaluatedNamespace(namespaceId, evaluatedValue) {
      return registerNamespace(namespaceId, evaluatedValue);
    },
    checkStepBoundary(resumeHandleId, state) {
      const commands = state.commands.splice(0, state.commands.length);
      const pipelineSubscriptions = state.subscriptions.splice(0, state.subscriptions.length);
      const obs = state.observed;
      if (obs && obs.state === 2) {
        stepResumeHandles.delete(resumeHandleId);
        return JSON.stringify({
          ok: false,
          code: 'stepRunFailed',
          message: 'Native Hermes AOT GameStep run failed.',
          detail: formatError(obs.value),
        });
      }
      if (state.pending) {
        const p = state.pending;
        stepResumeHandles.set(resumeHandleId, state);
        const out = {
          ok: true,
          commands,
          ...(pipelineSubscriptions.length ? { pipelineSubscriptions } : {}),
        };
        if (p.kind === 'wait') {
          out.pendingWait = { resumeHandleId, event: p.event };
        } else if (p.kind === 'translation') {
          out.pendingTranslation = { resumeHandleId, key: p.key, ...(p.optionsJson !== undefined ? { optionsJson: p.optionsJson } : {}) };
        } else if (p.kind === 'pipeline') {
          out.pendingPipelineEmit = { resumeHandleId, event: p.event, ...(p.payloadJson !== undefined ? { payloadJson: p.payloadJson } : {}) };
        } else if (p.kind === 'helper') {
          out.pendingHelperCall = { resumeHandleId, module: p.module, exportName: p.exportName, ...(p.argsJson !== undefined ? { argsJson: p.argsJson } : {}) };
        }
        return JSON.stringify(out);
      }
      if (obs && obs.state === 0) {
        stepResumeHandles.delete(resumeHandleId);
        return JSON.stringify({
          ok: false,
          code: 'stepRunFailed',
          message: 'Native Hermes AOT GameStep promise remained pending without a host continuation.',
        });
      }
      stepResumeHandles.delete(resumeHandleId);
      return JSON.stringify({
        ok: true,
        commands,
        ...(pipelineSubscriptions.length ? { pipelineSubscriptions } : {}),
      });
    },
    callExport(namespaceId, exportName, argsJson) {
      const ns = namespaces.get(namespaceId);
      if (!ns) {
        return JSON.stringify({ ok: false, code: 'missingModuleNamespace', message: `Unknown module namespace "${namespaceId}".` });
      }
      if (!Object.prototype.hasOwnProperty.call(ns, exportName) && !(exportName in ns)) {
        return JSON.stringify({ ok: false, code: 'missingExport', message: `Module namespace "${namespaceId}" has no export "${exportName}".` });
      }
      const fn = ns[exportName];
      if (typeof fn !== 'function') {
        return JSON.stringify({ ok: false, code: 'exportNotCallable', message: `Export "${exportName}" is not callable.` });
      }
      let args = [];
      if (argsJson !== undefined && argsJson !== '') {
        try {
          args = JSON.parse(argsJson);
        } catch (err) {
          return JSON.stringify({ ok: false, code: 'invalidArguments', message: 'Invalid export arguments JSON.', detail: formatError(err) });
        }
        if (!Array.isArray(args)) {
          return JSON.stringify({ ok: false, code: 'invalidArguments', message: 'Export arguments must be a JSON array.' });
        }
      }
      try {
        const result = fn(...args);
        if (result instanceof Promise) {
          const obs = globalThis.__quaJscObservePromise(result);
          return { pendingPromise: obs };
        }
        if (result === undefined) {
          return JSON.stringify({ ok: true });
        }
        const valueJson = jsonStrict(result, 'Export return value');
        if (valueJson === undefined) {
          return JSON.stringify({ ok: false, code: 'unsupportedReturnValue', message: 'Export return value is not JSON-serializable.' });
        }
        return JSON.stringify({ ok: true, valueJson });
      } catch (err) {
        return JSON.stringify({ ok: false, code: 'evaluationFailed', message: `Export "${exportName}" threw an exception.`, detail: formatError(err) });
      }
    },
    finishExportPromise(obs) {
      if (!obs || obs.state === 0) {
        // Long-running async exports (e.g. bootstrap spawning background loading)
        // settle microtasks synchronously and leave background Promises in flight;
        // if still pending after microtask drain, check if rejected vs background.
        return JSON.stringify({ ok: true });
      }
      if (obs.state === 2) {
        return JSON.stringify({ ok: false, code: 'evaluationFailed', message: 'Async export rejected.', detail: formatError(obs.value) });
      }
      if (obs.value === undefined) {
        return JSON.stringify({ ok: true });
      }
      try {
        const valueJson = jsonStrict(obs.value, 'Async export return value');
        if (valueJson === undefined) {
          return JSON.stringify({ ok: false, code: 'unsupportedReturnValue', message: 'Async export return value is not JSON-serializable.' });
        }
        return JSON.stringify({ ok: true, valueJson });
      } catch (err) {
        return JSON.stringify({ ok: false, code: 'unsupportedReturnValue', message: formatError(err) });
      }
    },
    callStepFactory(namespaceId, exportName, scopeJson) {
      const ns = namespaces.get(namespaceId);
      if (!ns) {
        return JSON.stringify({ ok: false, code: 'missingModuleNamespace', message: `Unknown module namespace "${namespaceId}".` });
      }
      const factory = ns[exportName];
      if (typeof factory === 'undefined') {
        return JSON.stringify({ ok: false, code: 'missingExport', message: `Missing GameStep factory export "${exportName}".` });
      }
      if (typeof factory !== 'function') {
        return JSON.stringify({ ok: false, code: 'exportNotCallable', message: `Export "${exportName}" is not a GameStep factory function.` });
      }
      let scope;
      if (scopeJson !== undefined && scopeJson !== '') {
        try {
          scope = JSON.parse(scopeJson);
        } catch (err) {
          return JSON.stringify({ ok: false, code: 'invalidScope', message: 'Invalid GameStep factory scope JSON.', detail: formatError(err) });
        }
      }
      try {
        const out = scope === undefined ? factory() : factory(scope);
        return { factoryResult: out, namespaceId };
      } catch (err) {
        return JSON.stringify({ ok: false, code: 'evaluationFailed', message: 'GameStep factory threw.', detail: formatError(err) });
      }
    },
    finishStepFactory(holder) {
      let stepsRaw = holder.factoryResult;
      const namespaceId = holder.namespaceId;
      if (stepsRaw instanceof Promise) {
        const obs = globalThis.__quaJscObservePromise(stepsRaw);
        if (!obs || obs.state === 0) {
          return JSON.stringify({ ok: false, code: 'invalidStepFactoryResult', message: 'Async GameStep factory did not settle within microtasks.' });
        }
        if (obs.state === 2) {
          return JSON.stringify({ ok: false, code: 'evaluationFailed', message: 'Async GameStep factory rejected.', detail: formatError(obs.value) });
        }
        stepsRaw = obs.value;
      }
      if (!Array.isArray(stepsRaw)) {
        return JSON.stringify({ ok: false, code: 'invalidStepFactoryResult', message: 'GameStep factory must return an array of steps.' });
      }
      const descriptors = [];
      for (let i = 0; i < stepsRaw.length; i += 1) {
        const step = stepsRaw[i];
        if (!step || typeof step !== 'object' || typeof step.uuid !== 'string' || !step.uuid.trim() || typeof step.run !== 'function') {
          return JSON.stringify({ ok: false, code: 'invalidStepDescriptor', message: `Invalid GameStep descriptor at index ${i}.` });
        }
        let metadataJson;
        if (step.metadata !== undefined) {
          try {
            metadataJson = jsonStrict(step.metadata, 'GameStep metadata');
          } catch (err) {
            return JSON.stringify({ ok: false, code: 'invalidStepDescriptor', message: formatError(err) });
          }
        }
        const runHandleId = `${namespaceId}:step:${++nextRunIndex}`;
        stepRunHandles.set(runHandleId, { moduleNamespaceId: namespaceId, run: step.run });
        descriptors.push({
          uuid: step.uuid,
          runHandleId,
          ...(metadataJson !== undefined ? { metadataJson } : {}),
        });
      }
      return JSON.stringify({ ok: true, steps: descriptors });
    },
    startStepRun(runHandleId, ctxJson) {
      const handle = stepRunHandles.get(runHandleId);
      if (!handle) {
        return JSON.stringify({ ok: false, code: 'missingRunHandle', message: `Unknown GameStep run handle "${runHandleId}".` });
      }
      let baseCtx = {};
      if (ctxJson !== undefined && ctxJson !== '') {
        try {
          baseCtx = JSON.parse(ctxJson);
        } catch (err) {
          return JSON.stringify({ ok: false, code: 'invalidStepContext', message: 'Invalid StepContext JSON.', detail: formatError(err) });
        }
        if (!baseCtx || typeof baseCtx !== 'object' || Array.isArray(baseCtx)) {
          return JSON.stringify({ ok: false, code: 'invalidStepContext', message: 'StepContext JSON must be an object.' });
        }
      }
      const resumeHandleId = `${handle.moduleNamespaceId}:resume:${++nextResumeIndex}`;
      const state = {
        moduleNamespaceId: handle.moduleNamespaceId,
        resumeHandleId,
        commands: [],
        subscriptions: [],
        pending: null,
        observed: null,
        inListener: false,
        listenerSuspended: false,
      };
      const stepCtx = buildStepContext(baseCtx, state, handle.moduleNamespaceId);
      try {
        const ret = handle.run(stepCtx);
        state.observed = ret instanceof Promise ? globalThis.__quaJscObservePromise(ret) : { state: 1, value: ret };
        return { stepState: state, resumeHandleId };
      } catch (err) {
        return JSON.stringify({ ok: false, code: 'stepRunFailed', message: 'GameStep run threw synchronously.', detail: formatError(err) });
      }
    },
    beginStepResume(resumeHandleId, payloadJson) {
      const state = stepResumeHandles.get(resumeHandleId);
      if (!state || !state.pending) {
        return JSON.stringify({ ok: false, code: 'missingResumeHandle', message: `Unknown GameStep resume handle "${resumeHandleId}".` });
      }
      let payload;
      if (payloadJson !== undefined && payloadJson !== '') {
        try {
          payload = JSON.parse(payloadJson);
        } catch (err) {
          return JSON.stringify({ ok: false, code: 'invalidResumePayload', message: 'Invalid resume payload JSON.', detail: formatError(err) });
        }
      }
      const current = state.pending;
      if (current.kind === 'translation' && typeof payload !== 'string') {
        return JSON.stringify({ ok: false, code: 'invalidResumePayload', message: 'Translation continuation requires a string payload.' });
      }
      if (current.kind === 'wait' && typeof current.matcher === 'function') {
        try {
          if (current.matcher(payload) !== true) {
            return { stepState: state, resumeHandleId };
          }
        } catch (err) {
          stepResumeHandles.delete(resumeHandleId);
          return JSON.stringify({ ok: false, code: 'stepRunFailed', message: 'waitFor matcher threw.', detail: formatError(err) });
        }
      }
      state.pending = null;
      // A listener interrupted by its time limit never reached finishPipelineListener.
      state.inListener = false;
      current.resolve(payload);
      return { stepState: state, resumeHandleId };
    },
    dispatchPipelineListener(subscriptionId, contextJson) {
      const rec = pipelineListenerHandles.get(subscriptionId);
      if (!rec) {
        return JSON.stringify({ ok: false, code: 'evaluationFailed', message: `Unknown pipeline subscription "${subscriptionId}".` });
      }
      let contextObj;
      try {
        contextObj = JSON.parse(contextJson);
      } catch (err) {
        return JSON.stringify({ ok: false, code: 'invalidArguments', message: 'Invalid pipeline listener context JSON.', detail: formatError(err) });
      }
      // Stays set until finishPipelineListener so that code after an `await` is still
      // recognized as listener code.
      const state = rec.state;
      state.inListener = true;
      state.listenerSuspended = false;
      let observed = null;
      try {
        const ret = rec.listener(contextObj);
        if (ret instanceof Promise) observed = globalThis.__quaJscObservePromise(ret);
      } catch (err) {
        observed = { state: 2, value: err };
      }
      return { listenerState: state, observed, subscriptionId };
    },
    finishPipelineListener(holder) {
      const { listenerState: state, observed: obs, subscriptionId } = holder;
      const suspended = state.listenerSuspended || obs?.state === 0;
      state.inListener = false;
      state.listenerSuspended = false;
      const commands = state.commands.splice(0, state.commands.length);
      const pipelineSubscriptions = state.subscriptions.splice(0, state.subscriptions.length);
      if (suspended) {
        return JSON.stringify({
          ok: false,
          code: 'unsupportedStepContextCommand',
          message: `Hermes AOT pipeline listener subscription "${subscriptionId}" returned a pending continuation.`,
          detail: 'Pipeline listener callbacks may run async code that settles immediately, but ctx.engine.waitFor, ctx.t, ctx.pipeline.emit, and helper-call continuations are not supported inside long-lived listeners.',
        });
      }
      if (obs?.state === 2) {
        return JSON.stringify({ ok: false, code: 'evaluationFailed', message: 'Pipeline listener failed.', detail: formatError(obs.value) });
      }
      return JSON.stringify({
        ok: true,
        commands,
        ...(pipelineSubscriptions.length ? { pipelineSubscriptions } : {}),
      });
    },
    dispatchIntent(type, payloadJson) {
      return globalThis.__quaNativeRendererBridge.dispatch({
        type,
        ...(payloadJson !== undefined ? { payloadJson } : {}),
      });
    },
    drainPipelineJson() {
      return JSON.stringify(globalThis.__quaNativePipelineBridge.drain());
    },
    nextTimerDelayMs() {
      return globalThis.__quaNativeNextTimerDelay();
    },
    pumpTimers() {
      globalThis.__quaNativePumpTimers();
    },
    releaseNamespace(namespaceId) {
      namespaces.delete(namespaceId);
      for (const [k, v] of stepRunHandles.entries()) {
        if (v.moduleNamespaceId === namespaceId) stepRunHandles.delete(k);
      }
      for (const [k, v] of stepResumeHandles.entries()) {
        if (v.moduleNamespaceId === namespaceId) stepResumeHandles.delete(k);
      }
      for (const [k, v] of pipelineListenerHandles.entries()) {
        if (v.moduleNamespaceId === namespaceId) pipelineListenerHandles.delete(k);
      }
    },
    hasNamespace(namespaceId) {
      return namespaces.has(namespaceId);
    },
    countsJson() {
      return JSON.stringify({
        namespaces: namespaces.size,
        stepRuns: stepRunHandles.size,
        stepResumes: stepResumeHandles.size,
        listeners: pipelineListenerHandles.size,
      });
    },
  });
})();
