#include <hermes/Public/GCConfig.h>
#include <hermes/Public/RuntimeConfig.h>
#include <hermes/VM/static_h.h>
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

struct TimeLimitGuard {
  fhermes::HermesRuntime *rt;
  bool active;

  TimeLimitGuard(fhermes::HermesRuntime *runtime, uint64_t timeout_ms)
      : rt(runtime), active(timeout_ms > 0) {
    if (active) {
      uint32_t clamped = timeout_ms > 60000 ? 60000 : static_cast<uint32_t>(timeout_ms);
      rt->watchTimeLimit(clamped);
    }
  }
  ~TimeLimitGuard() {
    if (active) {
      rt->unwatchTimeLimit();
    }
  }
};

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

struct QuaHermesStringOut {
  char *data;
  size_t len;
};

struct QuaHermesRuntime {
  std::unique_ptr<fhermes::HermesRuntime> rt;
  std::unique_ptr<jsi::Object> controller;
  QuaHermesConsoleCallback console_cb = nullptr;
  void *console_ud = nullptr;
  QuaHermesStorageCallback storage_cb = nullptr;
  void *storage_ud = nullptr;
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
            "Hermes AOT runtime rejects plain-text JS modules; precompiled .hbc bytecode or statically linked SHUnits are required.");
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

QuaHermesRuntime *qua_hermes_runtime_new(
    const uint8_t *prelude_hbc,
    size_t prelude_len,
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
  if (!handle) return false;
  try {
    handle->storage_cb = cb;
    handle->storage_ud = user_data;
    auto fn = jsi::Function::createFromHostFunction(
        *handle->rt,
        jsi::PropNameID::forAscii(*handle->rt, "__quaNativeProductStorage"),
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
    handle->rt->global().setProperty(*handle->rt, "__quaNativeProductStorage", std::move(fn));
    return true;
  } catch (const std::exception &ex) {
    if (err_out) *err_out = alloc_out(ex.what());
    return false;
  } catch (...) {
    if (err_out) *err_out = alloc_out("Unknown C++ exception installing storage callback.");
    return false;
  }
}

static jsi::Function controller_fn(QuaHermesRuntime *h, const char *name) {
  return h->controller->getPropertyAsFunction(*h->rt, name);
}

bool qua_hermes_eval_aot_units(
    QuaHermesRuntime *handle,
    const SHUnitCreator *units,
    size_t unit_count,
    const char *ns_ptr,
    size_t ns_len,
    uint64_t timeout_ms,
    QuaHermesStringOut *json_out,
    QuaHermesStringOut *err_out) {
  if (!handle || !units || unit_count == 0) {
    if (err_out) *err_out = alloc_out("No AOT SHUnits supplied.");
    return false;
  }
  try {
    TimeLimitGuard guard(handle->rt.get(), timeout_ms);
    auto &rt = *handle->rt;
    controller_fn(handle, "beginResidentInstall").call(rt);
    jsi::Value last = jsi::Value::undefined();
    for (size_t i = 0; i < unit_count; ++i) {
      last = rt.evaluateSHUnit(units[i]);
      drain_all_microtasks(rt);
    }
    jsi::String ns_id = jsi::String::createFromUtf8(
        rt, reinterpret_cast<const uint8_t *>(ns_ptr), ns_len);
    jsi::Value fin = controller_fn(handle, "finishResidentInstall").call(rt, ns_id, last);
    drain_all_microtasks(rt);
    *json_out = alloc_out(fin.getString(rt).utf8(rt));
    return true;
  } catch (const std::exception &ex) {
    try {
      handle->rt->global().setProperty(*handle->rt, "__quaInstallResidentAppNamespace", jsi::Value::undefined());
    } catch (...) {}
    if (err_out) *err_out = alloc_out(ex.what());
    return false;
  } catch (...) {
    try {
      handle->rt->global().setProperty(*handle->rt, "__quaInstallResidentAppNamespace", jsi::Value::undefined());
    } catch (...) {}
    if (err_out) *err_out = alloc_out("Unknown C++ exception evaluating AOT SHUnits.");
    return false;
  }
}

bool qua_hermes_eval_hbc_module(
    QuaHermesRuntime *handle,
    const uint8_t *hbc_bytes,
    size_t hbc_len,
    const char *asset_ptr,
    size_t asset_len,
    const char *ns_ptr,
    size_t ns_len,
    uint64_t timeout_ms,
    QuaHermesStringOut *json_out,
    QuaHermesStringOut *err_out) {
  if (!handle) return false;
  if (!qua_hermes_is_bytecode(hbc_bytes, hbc_len, err_out)) {
    return false;
  }
  try {
    TimeLimitGuard guard(handle->rt.get(), timeout_ms);
    auto &rt = *handle->rt;
    std::string source_url(asset_ptr, asset_len);
    auto buf = std::make_shared<ByteVecBuffer>(hbc_bytes, hbc_len);
    jsi::Value ret = rt.evaluateJavaScript(buf, source_url);
    drain_all_microtasks(rt);
    jsi::String ns_id = jsi::String::createFromUtf8(
        rt, reinterpret_cast<const uint8_t *>(ns_ptr), ns_len);
    jsi::Value fin = controller_fn(handle, "registerEvaluatedNamespace").call(rt, ns_id, ret);
    drain_all_microtasks(rt);
    *json_out = alloc_out(fin.getString(rt).utf8(rt));
    return true;
  } catch (const std::exception &ex) {
    if (err_out) *err_out = alloc_out(ex.what());
    return false;
  } catch (...) {
    if (err_out) *err_out = alloc_out("Unknown C++ exception evaluating Hermes bytecode module.");
    return false;
  }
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
  if (!handle) return false;
  try {
    TimeLimitGuard guard(handle->rt.get(), timeout_ms);
    auto &rt = *handle->rt;
    jsi::Value ns_val = jsi::String::createFromUtf8(rt, reinterpret_cast<const uint8_t *>(ns_ptr), ns_len);
    jsi::Value exp_val = jsi::String::createFromUtf8(rt, reinterpret_cast<const uint8_t *>(export_ptr), export_len);
    jsi::Value args_val = has_args
        ? jsi::Value(rt, jsi::String::createFromUtf8(rt, reinterpret_cast<const uint8_t *>(args_ptr), args_len))
        : jsi::Value::undefined();
    jsi::Value res = controller_fn(handle, "callExport").call(rt, ns_val, exp_val, args_val);
    drain_all_microtasks(rt);
    if (res.isObject()) {
      jsi::Object obj = res.getObject(rt);
      jsi::Value obs = obj.getProperty(rt, "pendingPromise");
      res = controller_fn(handle, "finishExportPromise").call(rt, obs);
      drain_all_microtasks(rt);
    }
    *json_out = alloc_out(res.getString(rt).utf8(rt));
    return true;
  } catch (const std::exception &ex) {
    if (err_out) *err_out = alloc_out(ex.what());
    return false;
  } catch (...) {
    if (err_out) *err_out = alloc_out("Unknown C++ exception in Hermes bridge call.");
    return false;
  }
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
  if (!handle) return false;
  try {
    TimeLimitGuard guard(handle->rt.get(), timeout_ms);
    auto &rt = *handle->rt;
    jsi::Value ns_val = jsi::String::createFromUtf8(rt, reinterpret_cast<const uint8_t *>(ns_ptr), ns_len);
    jsi::Value exp_val = jsi::String::createFromUtf8(rt, reinterpret_cast<const uint8_t *>(export_ptr), export_len);
    jsi::Value scope_val = has_scope
        ? jsi::Value(rt, jsi::String::createFromUtf8(rt, reinterpret_cast<const uint8_t *>(scope_ptr), scope_len))
        : jsi::Value::undefined();
    jsi::Value res = controller_fn(handle, "callStepFactory").call(rt, ns_val, exp_val, scope_val);
    drain_all_microtasks(rt);
    if (res.isObject()) {
      res = controller_fn(handle, "finishStepFactory").call(rt, res);
      drain_all_microtasks(rt);
    }
    *json_out = alloc_out(res.getString(rt).utf8(rt));
    return true;
  } catch (const std::exception &ex) {
    if (err_out) *err_out = alloc_out(ex.what());
    return false;
  } catch (...) {
    if (err_out) *err_out = alloc_out("Unknown C++ exception in Hermes bridge call.");
    return false;
  }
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
  if (!handle) return false;
  try {
    TimeLimitGuard guard(handle->rt.get(), timeout_ms);
    auto &rt = *handle->rt;
    jsi::Value id_val = jsi::String::createFromUtf8(rt, reinterpret_cast<const uint8_t *>(handle_ptr), handle_len);
    jsi::Value pay_val = has_payload
        ? jsi::Value(rt, jsi::String::createFromUtf8(rt, reinterpret_cast<const uint8_t *>(payload_ptr), payload_len))
        : jsi::Value::undefined();
    const char *entry = is_resume ? "beginStepResume" : "startStepRun";
    jsi::Value res = controller_fn(handle, entry).call(rt, id_val, pay_val);
    drain_all_microtasks(rt);
    if (res.isObject()) {
      jsi::Object holder = res.getObject(rt);
      jsi::Value r_id = holder.getProperty(rt, "resumeHandleId");
      jsi::Value st = holder.getProperty(rt, "stepState");
      res = controller_fn(handle, "checkStepBoundary").call(rt, r_id, st);
      drain_all_microtasks(rt);
    }
    *json_out = alloc_out(res.getString(rt).utf8(rt));
    return true;
  } catch (const std::exception &ex) {
    if (err_out) *err_out = alloc_out(ex.what());
    return false;
  } catch (...) {
    if (err_out) *err_out = alloc_out("Unknown C++ exception in Hermes bridge call.");
    return false;
  }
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
  if (!handle) return false;
  try {
    TimeLimitGuard guard(handle->rt.get(), timeout_ms);
    auto &rt = *handle->rt;
    jsi::Value sub_val = jsi::String::createFromUtf8(rt, reinterpret_cast<const uint8_t *>(sub_ptr), sub_len);
    jsi::Value ctx_val = jsi::String::createFromUtf8(rt, reinterpret_cast<const uint8_t *>(ctx_ptr), ctx_len);
    jsi::Value res = controller_fn(handle, "dispatchPipelineListener").call(rt, sub_val, ctx_val);
    drain_all_microtasks(rt);
    if (res.isObject()) {
      res = controller_fn(handle, "finishPipelineListener").call(rt, res);
      drain_all_microtasks(rt);
    }
    *json_out = alloc_out(res.getString(rt).utf8(rt));
    return true;
  } catch (const std::exception &ex) {
    if (err_out) *err_out = alloc_out(ex.what());
    return false;
  } catch (...) {
    if (err_out) *err_out = alloc_out("Unknown C++ exception in Hermes bridge call.");
    return false;
  }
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
  if (!handle) return false;
  try {
    TimeLimitGuard guard(handle->rt.get(), timeout_ms);
    auto &rt = *handle->rt;
    jsi::Value t_val = jsi::String::createFromUtf8(rt, reinterpret_cast<const uint8_t *>(type_ptr), type_len);
    jsi::Value p_val = has_payload
        ? jsi::Value(rt, jsi::String::createFromUtf8(rt, reinterpret_cast<const uint8_t *>(payload_ptr), payload_len))
        : jsi::Value::undefined();
    jsi::Value res = controller_fn(handle, "dispatchIntent").call(rt, t_val, p_val);
    drain_all_microtasks(rt);
    *dispatched_out = res.getBool();
    return true;
  } catch (const std::exception &ex) {
    if (err_out) *err_out = alloc_out(ex.what());
    return false;
  } catch (...) {
    if (err_out) *err_out = alloc_out("Unknown C++ exception dispatching renderer intent.");
    return false;
  }
}

bool qua_hermes_drain_pipeline_json(
    QuaHermesRuntime *handle,
    QuaHermesStringOut *json_out,
    QuaHermesStringOut *err_out) {
  if (!handle) return false;
  try {
    auto &rt = *handle->rt;
    jsi::Value res = controller_fn(handle, "drainPipelineJson").call(rt);
    *json_out = alloc_out(res.getString(rt).utf8(rt));
    return true;
  } catch (const std::exception &ex) {
    if (err_out) *err_out = alloc_out(ex.what());
    return false;
  } catch (...) {
    if (err_out) *err_out = alloc_out("Unknown C++ exception in Hermes bridge call.");
    return false;
  }
}

bool qua_hermes_next_timer_delay_ms(
    QuaHermesRuntime *handle,
    double *delay_out,
    QuaHermesStringOut *err_out) {
  if (!handle) return false;
  try {
    auto &rt = *handle->rt;
    jsi::Value res = controller_fn(handle, "nextTimerDelayMs").call(rt);
    *delay_out = res.getNumber();
    return true;
  } catch (const std::exception &ex) {
    if (err_out) *err_out = alloc_out(ex.what());
    return false;
  } catch (...) {
    if (err_out) *err_out = alloc_out("Unknown C++ exception querying timer delay.");
    return false;
  }
}

bool qua_hermes_pump_timers(
    QuaHermesRuntime *handle,
    uint64_t timeout_ms,
    QuaHermesStringOut *err_out) {
  if (!handle) return false;
  try {
    TimeLimitGuard guard(handle->rt.get(), timeout_ms);
    auto &rt = *handle->rt;
    controller_fn(handle, "pumpTimers").call(rt);
    drain_all_microtasks(rt);
    return true;
  } catch (const std::exception &ex) {
    if (err_out) *err_out = alloc_out(ex.what());
    return false;
  } catch (...) {
    if (err_out) *err_out = alloc_out("Unknown C++ exception pumping timers.");
    return false;
  }
}

void qua_hermes_release_namespace(
    QuaHermesRuntime *handle,
    const char *ns_ptr,
    size_t ns_len) {
  if (!handle) return;
  try {
    auto &rt = *handle->rt;
    jsi::Value ns_val = jsi::String::createFromUtf8(rt, reinterpret_cast<const uint8_t *>(ns_ptr), ns_len);
    controller_fn(handle, "releaseNamespace").call(rt, ns_val);
  } catch (...) {}
}

bool qua_hermes_counts_json(
    QuaHermesRuntime *handle,
    QuaHermesStringOut *json_out) {
  if (!handle) return false;
  try {
    auto &rt = *handle->rt;
    jsi::Value res = controller_fn(handle, "countsJson").call(rt);
    *json_out = alloc_out(res.getString(rt).utf8(rt));
    return true;
  } catch (...) {
    return false;
  }
}

} // extern "C"
