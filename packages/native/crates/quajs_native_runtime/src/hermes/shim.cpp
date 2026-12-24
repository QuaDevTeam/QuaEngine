#include <hermes/Public/GCConfig.h>
#include <hermes/Public/JSOutOfMemoryError.h>
#include <hermes/Public/RuntimeConfig.h>
#include <hermes/hermes.h>
#include <jsi/jsi.h>

#include <cstdint>
#include <cstring>
#include <memory>
#include <string>
#include <vector>

namespace jsi = facebook::jsi;
namespace fhermes = facebook::hermes;

namespace {

class ByteVecBuffer final : public jsi::Buffer {
 public:
  ByteVecBuffer(const uint8_t *bytes, size_t len) : bytes_(bytes, bytes + len) {}
  size_t size() const override { return bytes_.size(); }
  const uint8_t *data() const override { return bytes_.data(); }

 private:
  std::vector<uint8_t> bytes_;
};

/// Bytecode embedded in the executable. It outlives every runtime, so Hermes reads
/// it in place and the OS pages it in on demand.
class StaticBuffer final : public jsi::Buffer {
 public:
  StaticBuffer(const uint8_t *bytes, size_t len) : bytes_(bytes), len_(len) {}
  size_t size() const override { return len_; }
  const uint8_t *data() const override { return bytes_; }

 private:
  const uint8_t *bytes_;
  size_t len_;
};

/// Hands a buffer allocated by Rust to JavaScript without copying it.
class RustBuffer final : public jsi::MutableBuffer {
 public:
  RustBuffer(char *bytes, size_t len, void (*release)(char *, size_t))
      : bytes_(bytes), len_(len), release_(release) {}
  ~RustBuffer() override {
    if (bytes_) release_(bytes_, len_);
  }
  RustBuffer(const RustBuffer &) = delete;
  RustBuffer &operator=(const RustBuffer &) = delete;
  size_t size() const override { return len_; }
  uint8_t *data() override { return reinterpret_cast<uint8_t *>(bytes_); }

 private:
  char *bytes_;
  size_t len_;
  void (*release_)(char *, size_t);
};

/// The bytes a typed array refers to. They stay valid until JavaScript runs again.
struct ByteView {
  const uint8_t *data;
  size_t len;
};

ByteView byte_view(jsi::Runtime &rt, const jsi::Value &value) {
  if (!value.isObject()) throw jsi::JSError(rt, "Expected a Uint8Array");
  jsi::Object view = value.getObject(rt);
  jsi::Value buffer_value = view.getProperty(rt, "buffer");
  if (!buffer_value.isObject() || !buffer_value.getObject(rt).isArrayBuffer(rt)) {
    throw jsi::JSError(rt, "Expected a Uint8Array");
  }
  jsi::ArrayBuffer buffer = buffer_value.getObject(rt).getArrayBuffer(rt);
  const double offset = view.getProperty(rt, "byteOffset").asNumber();
  const double length = view.getProperty(rt, "byteLength").asNumber();
  if (!(offset >= 0) || !(length >= 0) ||
      offset + length > static_cast<double>(buffer.size(rt))) {
    throw jsi::JSError(rt, "Byte view is out of range");
  }
  return ByteView{buffer.data(rt) + static_cast<size_t>(offset), static_cast<size_t>(length)};
}

} // namespace

extern "C" {

typedef void (*QuaHermesConsoleCallback)(
    void *user_data,
    const char *level_ptr,
    size_t level_len,
    const char *msg_ptr,
    size_t msg_len);

typedef bool (*QuaHermesStorageCallback)(
    void *user_data,
    const char *op_ptr,
    size_t op_len,
    const char *key_ptr,
    size_t key_len,
    const char *val_ptr,
    size_t val_len,
    bool has_val,
    char **out_ptr,
    size_t *out_len);

typedef void (*QuaHermesFreeRustBuf)(char *ptr, size_t len);

typedef bool (*QuaHermesHostServiceCallback)(
    void *user_data,
    const char *request_ptr,
    size_t request_len,
    const uint8_t *bytes_ptr,
    size_t bytes_len,
    bool has_bytes,
    bool *out_is_bytes,
    char **out_ptr,
    size_t *out_len);

struct QuaHermesStringOut {
  char *data;
  size_t len;
};

struct QuaHermesRuntime {
  std::unique_ptr<fhermes::HermesRuntime> rt;
  std::unique_ptr<jsi::Object> controller;
  std::unique_ptr<jsi::Function> interrupt_probe;
  /// Set once the JS heap limit was hit. Hermes state is undefined afterwards, so
  /// the runtime only accepts destruction.
  bool out_of_memory = false;
  QuaHermesConsoleCallback console_cb = nullptr;
  void *console_ud = nullptr;
  QuaHermesStorageCallback storage_cb = nullptr;
  void *storage_ud = nullptr;
  QuaHermesHostServiceCallback host_service_cb = nullptr;
  void *host_service_ud = nullptr;
  QuaHermesFreeRustBuf free_rust_buf = nullptr;
};

static QuaHermesStringOut alloc_out(const std::string &str) {
  if (str.empty()) {
    return QuaHermesStringOut{nullptr, 0};
  }
  char *buf = new char[str.size()];
  std::memcpy(buf, str.data(), str.size());
  return QuaHermesStringOut{buf, str.size()};
}

void qua_hermes_string_free(QuaHermesStringOut out) {
  if (out.data) {
    delete[] out.data;
  }
}

bool qua_hermes_is_bytecode(
    const uint8_t *bytes,
    size_t len,
    QuaHermesStringOut *err_out) {
  try {
    if (!bytes || len == 0) {
      if (err_out) *err_out = alloc_out("Empty module bytes.");
      return false;
    }
    auto *root = jsi::castInterface<fhermes::IHermesRootAPI>(fhermes::makeHermesRootAPI());
    if (!root) {
      if (err_out) *err_out = alloc_out("Hermes Root API unavailable.");
      return false;
    }
    if (!root->isHermesBytecode(bytes, len)) {
      if (err_out) {
        *err_out = alloc_out(
            "Hermes AOT runtime rejects plain-text JS modules; precompiled .hbc bytecode is required.");
      }
      return false;
    }
    std::string sanity_err;
    if (!root->hermesBytecodeSanityCheck(bytes, len, &sanity_err)) {
      if (err_out) {
        *err_out = alloc_out(
            sanity_err.empty() ? "Invalid or incompatible Hermes .hbc bytecode." : sanity_err);
      }
      return false;
    }
    return true;
  } catch (const std::exception &ex) {
    if (err_out) *err_out = alloc_out(ex.what());
    return false;
  } catch (...) {
    if (err_out) *err_out = alloc_out("Unknown C++ exception validating Hermes bytecode.");
    return false;
  }
}

uint32_t qua_hermes_bytecode_version() {
  try {
    auto *root = jsi::castInterface<fhermes::IHermesRootAPI>(fhermes::makeHermesRootAPI());
    return root ? root->getBytecodeVersion() : 0;
  } catch (...) {
    return 0;
  }
}

static void drain_all_microtasks(fhermes::HermesRuntime &rt) {
  while (!rt.drainMicrotasks(-1)) {
  }
}

/// Stops the time limit of the call that just ended. Hermes only polls its timeout
/// flag from interpreted code, so a limit that expired inside a native function
/// (JSON.stringify, storage) is still pending here and would interrupt whichever
/// call runs next. The probe is compiled with break checks and absorbs it.
static void disarm_time_limit(QuaHermesRuntime *handle) {
  handle->rt->unwatchTimeLimit();
  if (!handle->interrupt_probe) return;
  try {
    handle->interrupt_probe->call(*handle->rt);
  } catch (const ::hermes::vm::JSOutOfMemoryError &) {
    handle->out_of_memory = true;
  } catch (const jsi::JSIException &) {
  }
}

} // extern "C"

/// Runs one host call: applies the time limit, converts C++ and JS exceptions to an
/// error string, and retires the runtime when the JS heap is exhausted.
template <typename Body>
static bool guarded(
    QuaHermesRuntime *handle,
    uint64_t timeout_ms,
    QuaHermesStringOut *err_out,
    Body body) {
  static const char *const kOutOfMemory =
      "The JavaScript heap limit was reached; this runtime can no longer run code.";
  if (!handle) return false;
  if (handle->out_of_memory) {
    if (err_out) *err_out = alloc_out(kOutOfMemory);
    return false;
  }
  std::string error;
  bool ok = false;
  try {
    if (timeout_ms > 0) {
      handle->rt->watchTimeLimit(
          timeout_ms > 60000 ? 60000 : static_cast<uint32_t>(timeout_ms));
    }
    body(*handle->rt);
    ok = true;
  } catch (const ::hermes::vm::JSOutOfMemoryError &ex) {
    handle->out_of_memory = true;
    error = std::string(kOutOfMemory) + " " + ex.what();
  } catch (const std::exception &ex) {
    error = ex.what();
  } catch (...) {
    error = "Unknown C++ exception in Hermes bridge call.";
  }
  if (timeout_ms > 0) {
    if (handle->out_of_memory) {
      handle->rt->unwatchTimeLimit();
    } else {
      disarm_time_limit(handle);
    }
  }
  if (!ok && err_out) *err_out = alloc_out(error);
  return ok;
}

extern "C" {

static jsi::Value utf8_value(jsi::Runtime &rt, const char *ptr, size_t len) {
  return jsi::String::createFromUtf8(rt, reinterpret_cast<const uint8_t *>(ptr), len);
}

static jsi::Value optional_utf8_value(
    jsi::Runtime &rt,
    const char *ptr,
    size_t len,
    bool present) {
  return present ? utf8_value(rt, ptr, len) : jsi::Value::undefined();
}

static jsi::Function controller_fn(QuaHermesRuntime *h, const char *name) {
  return h->controller->getPropertyAsFunction(*h->rt, name);
}

QuaHermesRuntime *qua_hermes_runtime_new(
    const uint8_t *prelude_hbc,
    size_t prelude_len,
    const uint8_t *probe_hbc,
    size_t probe_len,
    uint64_t max_heap_bytes,
    QuaHermesConsoleCallback console_cb,
    void *console_ud,
    QuaHermesFreeRustBuf free_rust_buf,
    QuaHermesStringOut *err_out) {
  try {
    auto gc_builder = ::hermes::vm::GCConfig::Builder()
                          .withInitHeapSize(8 << 20);
    if (max_heap_bytes > 0) {
      gc_builder.withMaxHeapSize(static_cast<::hermes::vm::gcheapsize_t>(max_heap_bytes));
    } else {
      gc_builder.withMaxHeapSize(1024u << 20);
    }

    auto cfg = ::hermes::vm::RuntimeConfig::Builder()
                   .withGCConfig(gc_builder.build())
                   .withEnableJIT(false)
                   .withForceJIT(false)
                   .withEnableEval(false)
                   .withES6Proxy(true)
                   .withES6BlockScoping(true)
                   .withEnableAsyncGenerators(true)
                   .withMicrotaskQueue(true)
                   .withEnableGenerator(true)
                   .build();

    auto rt = fhermes::makeHermesRuntime(cfg);
    if (!rt) {
      if (err_out) *err_out = alloc_out("Failed to allocate HermesRuntime.");
      return nullptr;
    }

    auto wrapper = std::make_unique<QuaHermesRuntime>();
    wrapper->rt = std::move(rt);
    wrapper->console_cb = console_cb;
    wrapper->console_ud = console_ud;
    wrapper->free_rust_buf = free_rust_buf;

    QuaHermesRuntime *raw_ptr = wrapper.get();
    auto console_fn = jsi::Function::createFromHostFunction(
        *wrapper->rt,
        jsi::PropNameID::forAscii(*wrapper->rt, "__quaNativeConsoleWrite"),
        2,
        [raw_ptr](
            jsi::Runtime &runtime,
            const jsi::Value &,
            const jsi::Value *args,
            size_t count) -> jsi::Value {
          if (count >= 2 && raw_ptr->console_cb && args[0].isString() && args[1].isString()) {
            std::string level = args[0].getString(runtime).utf8(runtime);
            std::string msg = args[1].getString(runtime).utf8(runtime);
            raw_ptr->console_cb(
                raw_ptr->console_ud,
                level.data(),
                level.size(),
                msg.data(),
                msg.size());
          }
          return jsi::Value::undefined();
        });
    wrapper->rt->global().setProperty(*wrapper->rt, "__quaNativeConsoleWrite", std::move(console_fn));

    auto buf = std::make_shared<ByteVecBuffer>(prelude_hbc, prelude_len);
    jsi::Value ctrl_val = wrapper->rt->evaluateJavaScript(buf, "qua-native:hermes-prelude.hbc");
    drain_all_microtasks(*wrapper->rt);
    if (!ctrl_val.isObject()) {
      if (err_out) *err_out = alloc_out("Hermes prelude bytecode did not return a controller object.");
      return nullptr;
    }
    wrapper->controller = std::make_unique<jsi::Object>(ctrl_val.getObject(*wrapper->rt));
    wrapper->interrupt_probe = std::make_unique<jsi::Function>(
        wrapper->rt
            ->evaluateJavaScript(
                std::make_shared<ByteVecBuffer>(probe_hbc, probe_len),
                "qua-native:hermes-interrupt-probe.hbc")
            .getObject(*wrapper->rt)
            .getFunction(*wrapper->rt));
    return wrapper.release();
  } catch (const std::exception &ex) {
    if (err_out) *err_out = alloc_out(ex.what());
    return nullptr;
  } catch (...) {
    if (err_out) *err_out = alloc_out("Unknown C++ exception creating HermesRuntime.");
    return nullptr;
  }
}

void qua_hermes_runtime_free(QuaHermesRuntime *handle) {
  if (!handle) return;
  try {
    handle->rt->unwatchTimeLimit();
    handle->interrupt_probe.reset();
    handle->controller.reset();
    handle->rt.reset();
  } catch (...) {}
  delete handle;
}

bool qua_hermes_install_storage(
    QuaHermesRuntime *handle,
    QuaHermesStorageCallback cb,
    void *user_data,
    QuaHermesStringOut *err_out) {
  return guarded(handle, 0, err_out, [&](fhermes::HermesRuntime &rt) {
    handle->storage_cb = cb;
    handle->storage_ud = user_data;
    auto fn = jsi::Function::createFromHostFunction(
        rt,
        jsi::PropNameID::forAscii(rt, "__quaNativeProductStorage"),
        3,
        [handle](
            jsi::Runtime &runtime,
            const jsi::Value &,
            const jsi::Value *args,
            size_t count) -> jsi::Value {
          if (count < 2 || count > 3 || !handle->storage_cb) {
            throw jsi::JSError(runtime, "Storage expects an operation, key and optional value");
          }
          if (!args[0].isString() || !args[1].isString() || (count == 3 && !args[2].isUndefined() && !args[2].isString())) {
            throw jsi::JSError(runtime, "Storage arguments must be strings");
          }
          std::string op = args[0].getString(runtime).utf8(runtime);
          std::string key = args[1].getString(runtime).utf8(runtime);
          bool has_val = count == 3 && args[2].isString();
          std::string val = has_val ? args[2].getString(runtime).utf8(runtime) : std::string();
          char *out_ptr = nullptr;
          size_t out_len = 0;
          bool ok = handle->storage_cb(
              handle->storage_ud,
              op.data(),
              op.size(),
              key.data(),
              key.size(),
              has_val ? val.data() : nullptr,
              val.size(),
              has_val,
              &out_ptr,
              &out_len);
          std::string text(out_ptr ? out_ptr : "", out_len);
          if (out_ptr && handle->free_rust_buf) {
            handle->free_rust_buf(out_ptr, out_len);
          }
          if (!ok) {
            throw jsi::JSError(runtime, text.empty() ? "Product storage operation failed" : text);
          }
          return jsi::String::createFromUtf8(
              runtime,
              reinterpret_cast<const uint8_t *>(text.data()),
              text.size());
        });
    rt.global().setProperty(rt, "__quaNativeProductStorage", std::move(fn));
  });
}

/// Installs `__quaNativeHostService(request, bytes?)`. The request is JSON. The result is
/// JSON text or an ArrayBuffer.
bool qua_hermes_install_host_service(
    QuaHermesRuntime *handle,
    QuaHermesHostServiceCallback cb,
    void *user_data,
    QuaHermesStringOut *err_out) {
  return guarded(handle, 0, err_out, [&](fhermes::HermesRuntime &rt) {
    handle->host_service_cb = cb;
    handle->host_service_ud = user_data;
    auto fn = jsi::Function::createFromHostFunction(
        rt,
        jsi::PropNameID::forAscii(rt, "__quaNativeHostService"),
        2,
        [handle](
            jsi::Runtime &runtime,
            const jsi::Value &,
            const jsi::Value *args,
            size_t count) -> jsi::Value {
          if (count < 1 || count > 2 || !args[0].isString()) {
            throw jsi::JSError(runtime, "Host services expect a request and optional bytes");
          }
          const std::string request = args[0].getString(runtime).utf8(runtime);
          const bool has_bytes = count == 2 && !args[1].isUndefined();
          const ByteView bytes = has_bytes ? byte_view(runtime, args[1]) : ByteView{nullptr, 0};
          bool is_bytes = false;
          char *out_ptr = nullptr;
          size_t out_len = 0;
          const bool ok = handle->host_service_cb(
              handle->host_service_ud,
              request.data(),
              request.size(),
              bytes.data,
              bytes.len,
              has_bytes,
              &is_bytes,
              &out_ptr,
              &out_len);
          auto out = std::make_shared<RustBuffer>(out_ptr, out_len, handle->free_rust_buf);
          if (ok && is_bytes) return jsi::ArrayBuffer(runtime, std::move(out));
          const std::string text(out_ptr ? out_ptr : "", out_len);
          if (!ok) throw jsi::JSError(runtime, text.empty() ? "Host service failed" : text);
          return jsi::String::createFromUtf8(runtime, text);
        });
    rt.global().setProperty(rt, "__quaNativeHostService", std::move(fn));
  });
}

/// Installs `__quaNativeEvaluateBytecode(bytes, sourceUrl)`, which evaluates a
/// verified `.hbc` module in this runtime and returns its completion value.
/// Hermes trusts bytecode, so only the resident app runtime may receive this.
bool qua_hermes_install_bytecode_loader(
    QuaHermesRuntime *handle,
    QuaHermesStringOut *err_out) {
  return guarded(handle, 0, err_out, [&](fhermes::HermesRuntime &rt) {
    auto fn = jsi::Function::createFromHostFunction(
        rt,
        jsi::PropNameID::forAscii(rt, "__quaNativeEvaluateBytecode"),
        2,
        [handle](
            jsi::Runtime &runtime,
            const jsi::Value &,
            const jsi::Value *args,
            size_t count) -> jsi::Value {
          if (count != 2 || !args[1].isString()) {
            throw jsi::JSError(runtime, "Bytecode evaluation expects a Uint8Array and a source URL");
          }
          const ByteView view = byte_view(runtime, args[0]);
          auto bytes = std::make_shared<ByteVecBuffer>(view.data, view.len);
          QuaHermesStringOut err{nullptr, 0};
          if (!qua_hermes_is_bytecode(bytes->data(), bytes->size(), &err)) {
            std::string message(err.data ? err.data : "", err.len);
            qua_hermes_string_free(err);
            throw jsi::JSError(runtime, message);
          }
          return handle->rt->evaluateJavaScript(
              bytes, args[1].getString(runtime).utf8(runtime));
        });
    rt.global().setProperty(rt, "__quaNativeEvaluateBytecode", std::move(fn));
  });
}

/// `is_static` promises that the bytes outlive the process's runtimes and are
/// aligned for in-place reads.
bool qua_hermes_eval_bytecode(
    QuaHermesRuntime *handle,
    const uint8_t *hbc_bytes,
    size_t hbc_len,
    bool is_static,
    const char *asset_ptr,
    size_t asset_len,
    const char *ns_ptr,
    size_t ns_len,
    uint64_t timeout_ms,
    QuaHermesStringOut *json_out,
    QuaHermesStringOut *err_out) {
  if (!handle || !qua_hermes_is_bytecode(hbc_bytes, hbc_len, err_out)) {
    return false;
  }
  return guarded(handle, timeout_ms, err_out, [&](fhermes::HermesRuntime &rt) {
    std::shared_ptr<const jsi::Buffer> buffer;
    if (is_static) {
      buffer = std::make_shared<StaticBuffer>(hbc_bytes, hbc_len);
    } else {
      buffer = std::make_shared<ByteVecBuffer>(hbc_bytes, hbc_len);
    }
    jsi::Value ret = rt.evaluateJavaScript(buffer, std::string(asset_ptr, asset_len));
    drain_all_microtasks(rt);
    jsi::Value fin = controller_fn(handle, "registerEvaluatedNamespace")
                         .call(rt, utf8_value(rt, ns_ptr, ns_len), ret);
    drain_all_microtasks(rt);
    *json_out = alloc_out(fin.getString(rt).utf8(rt));
  });
}

bool qua_hermes_call_export(
    QuaHermesRuntime *handle,
    const char *ns_ptr,
    size_t ns_len,
    const char *export_ptr,
    size_t export_len,
    const char *args_ptr,
    size_t args_len,
    bool has_args,
    uint64_t timeout_ms,
    QuaHermesStringOut *json_out,
    QuaHermesStringOut *err_out) {
  return guarded(handle, timeout_ms, err_out, [&](fhermes::HermesRuntime &rt) {
    jsi::Value res = controller_fn(handle, "callExport")
                         .call(
                             rt,
                             utf8_value(rt, ns_ptr, ns_len),
                             utf8_value(rt, export_ptr, export_len),
                             optional_utf8_value(rt, args_ptr, args_len, has_args));
    drain_all_microtasks(rt);
    if (res.isObject()) {
      jsi::Value obs = res.getObject(rt).getProperty(rt, "pendingPromise");
      res = controller_fn(handle, "finishExportPromise").call(rt, obs);
      drain_all_microtasks(rt);
    }
    *json_out = alloc_out(res.getString(rt).utf8(rt));
  });
}

bool qua_hermes_call_step_factory(
    QuaHermesRuntime *handle,
    const char *ns_ptr,
    size_t ns_len,
    const char *export_ptr,
    size_t export_len,
    const char *scope_ptr,
    size_t scope_len,
    bool has_scope,
    uint64_t timeout_ms,
    QuaHermesStringOut *json_out,
    QuaHermesStringOut *err_out) {
  return guarded(handle, timeout_ms, err_out, [&](fhermes::HermesRuntime &rt) {
    jsi::Value res = controller_fn(handle, "callStepFactory")
                         .call(
                             rt,
                             utf8_value(rt, ns_ptr, ns_len),
                             utf8_value(rt, export_ptr, export_len),
                             optional_utf8_value(rt, scope_ptr, scope_len, has_scope));
    drain_all_microtasks(rt);
    if (res.isObject()) {
      res = controller_fn(handle, "finishStepFactory").call(rt, res);
      drain_all_microtasks(rt);
    }
    *json_out = alloc_out(res.getString(rt).utf8(rt));
  });
}

bool qua_hermes_step_run_or_resume(
    QuaHermesRuntime *handle,
    bool is_resume,
    const char *handle_ptr,
    size_t handle_len,
    const char *payload_ptr,
    size_t payload_len,
    bool has_payload,
    uint64_t timeout_ms,
    QuaHermesStringOut *json_out,
    QuaHermesStringOut *err_out) {
  return guarded(handle, timeout_ms, err_out, [&](fhermes::HermesRuntime &rt) {
    jsi::Value res = controller_fn(handle, is_resume ? "beginStepResume" : "startStepRun")
                         .call(
                             rt,
                             utf8_value(rt, handle_ptr, handle_len),
                             optional_utf8_value(rt, payload_ptr, payload_len, has_payload));
    drain_all_microtasks(rt);
    if (res.isObject()) {
      jsi::Object holder = res.getObject(rt);
      jsi::Value r_id = holder.getProperty(rt, "resumeHandleId");
      jsi::Value st = holder.getProperty(rt, "stepState");
      res = controller_fn(handle, "checkStepBoundary").call(rt, r_id, st);
      drain_all_microtasks(rt);
    }
    *json_out = alloc_out(res.getString(rt).utf8(rt));
  });
}

bool qua_hermes_dispatch_pipeline_listener(
    QuaHermesRuntime *handle,
    const char *sub_ptr,
    size_t sub_len,
    const char *ctx_ptr,
    size_t ctx_len,
    uint64_t timeout_ms,
    QuaHermesStringOut *json_out,
    QuaHermesStringOut *err_out) {
  return guarded(handle, timeout_ms, err_out, [&](fhermes::HermesRuntime &rt) {
    jsi::Value res = controller_fn(handle, "dispatchPipelineListener")
                         .call(rt, utf8_value(rt, sub_ptr, sub_len), utf8_value(rt, ctx_ptr, ctx_len));
    drain_all_microtasks(rt);
    if (res.isObject()) {
      res = controller_fn(handle, "finishPipelineListener").call(rt, res);
      drain_all_microtasks(rt);
    }
    *json_out = alloc_out(res.getString(rt).utf8(rt));
  });
}

bool qua_hermes_dispatch_intent(
    QuaHermesRuntime *handle,
    const char *type_ptr,
    size_t type_len,
    const char *payload_ptr,
    size_t payload_len,
    bool has_payload,
    uint64_t timeout_ms,
    bool *dispatched_out,
    QuaHermesStringOut *err_out) {
  return guarded(handle, timeout_ms, err_out, [&](fhermes::HermesRuntime &rt) {
    jsi::Value res = controller_fn(handle, "dispatchIntent")
                         .call(
                             rt,
                             utf8_value(rt, type_ptr, type_len),
                             optional_utf8_value(rt, payload_ptr, payload_len, has_payload));
    drain_all_microtasks(rt);
    *dispatched_out = res.getBool();
  });
}

bool qua_hermes_drain_pipeline_json(
    QuaHermesRuntime *handle,
    QuaHermesStringOut *json_out,
    QuaHermesStringOut *err_out) {
  return guarded(handle, 0, err_out, [&](fhermes::HermesRuntime &rt) {
    *json_out = alloc_out(
        controller_fn(handle, "drainPipelineJson").call(rt).getString(rt).utf8(rt));
  });
}

bool qua_hermes_next_timer_delay_ms(
    QuaHermesRuntime *handle,
    double *delay_out,
    QuaHermesStringOut *err_out) {
  return guarded(handle, 0, err_out, [&](fhermes::HermesRuntime &rt) {
    *delay_out = controller_fn(handle, "nextTimerDelayMs").call(rt).getNumber();
  });
}

bool qua_hermes_pump_timers(
    QuaHermesRuntime *handle,
    uint64_t timeout_ms,
    QuaHermesStringOut *err_out) {
  return guarded(handle, timeout_ms, err_out, [&](fhermes::HermesRuntime &rt) {
    controller_fn(handle, "pumpTimers").call(rt);
    drain_all_microtasks(rt);
  });
}

void qua_hermes_release_namespace(
    QuaHermesRuntime *handle,
    const char *ns_ptr,
    size_t ns_len) {
  guarded(handle, 0, nullptr, [&](fhermes::HermesRuntime &rt) {
    controller_fn(handle, "releaseNamespace").call(rt, utf8_value(rt, ns_ptr, ns_len));
  });
}

bool qua_hermes_counts_json(
    QuaHermesRuntime *handle,
    QuaHermesStringOut *json_out) {
  return guarded(handle, 0, nullptr, [&](fhermes::HermesRuntime &rt) {
    *json_out = alloc_out(controller_fn(handle, "countsJson").call(rt).getString(rt).utf8(rt));
  });
}

} // extern "C"
