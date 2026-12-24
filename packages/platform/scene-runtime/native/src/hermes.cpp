// The Hermes side of `quajs_scene_vm`. See hermes.rs.
#include <qua_hermes.h>

#include <hermes/Public/GCConfig.h>
#include <hermes/Public/JSOutOfMemoryError.h>
#include <hermes/Public/RuntimeConfig.h>

using namespace qua_hermes;

extern "C" {

struct QuaSceneArgument {
  const char *data;
  size_t len;
  bool is_bytes;
};

enum QuaSceneReplyKind : uint8_t { kText, kBytes, kFalse, kTrue, kError };

struct QuaSceneReply {
  char *data;
  size_t len;
  uint8_t kind;
};

typedef void (*QuaSceneHost)(
    void *user_data,
    size_t function,
    const QuaSceneArgument *arguments,
    size_t count,
    QuaSceneReply *reply);

struct QuaScene {
  std::unique_ptr<fhermes::HermesRuntime> rt;
  /// Hermes state is undefined after this, so the scene only accepts destruction.
  bool out_of_memory = false;
  QuaSceneHost host = nullptr;
  void *user_data = nullptr;
  QuaHermesFreeRustBuf free_rust_buf = nullptr;
};

} // extern "C"

static jsi::Value call_host(
    QuaScene *scene,
    size_t function,
    jsi::Runtime &rt,
    const jsi::Value *args,
    size_t count) {
  std::vector<std::string> texts(count);
  std::vector<QuaSceneArgument> arguments(count);
  for (size_t i = 0; i < count; i++) {
    if (args[i].isString()) {
      texts[i] = args[i].getString(rt).utf8(rt);
      arguments[i] = {texts[i].data(), texts[i].size(), false};
    }
  }
  // JavaScript must not run between here and the call, or the views could move.
  for (size_t i = 0; i < count; i++) {
    if (!args[i].isString()) {
      const ByteView view = byte_view(rt, args[i]);
      arguments[i] = {reinterpret_cast<const char *>(view.data), view.len, true};
    }
  }
  QuaSceneReply reply{nullptr, 0, kError};
  scene->host(scene->user_data, function, arguments.data(), count, &reply);
  auto data = std::make_shared<RustBuffer>(reply.data, reply.len, scene->free_rust_buf);
  switch (reply.kind) {
    case kFalse:
      return jsi::Value(false);
    case kTrue:
      return jsi::Value(true);
    case kBytes:
      return rt.global()
          .getPropertyAsFunction(rt, "Uint8Array")
          .callAsConstructor(rt, array_buffer(rt, std::move(data)));
    case kText:
      return jsi::String::createFromUtf8(rt, data->data(), reply.len);
    default:
      throw jsi::JSError(rt, std::string(reply.data ? reply.data : "", reply.len));
  }
}

/// Converts C++ and JavaScript exceptions to text.
template <typename Body>
static bool guarded(QuaScene *scene, QuaHermesStringOut *err_out, Body body) {
  std::string error;
  try {
    if (scene->out_of_memory) throw std::runtime_error("The JavaScript heap limit was reached");
    body(*scene->rt);
    return true;
  } catch (const ::hermes::vm::JSOutOfMemoryError &ex) {
    scene->out_of_memory = true;
    error = std::string("The JavaScript heap limit was reached. ") + ex.what();
  } catch (const jsi::JSError &ex) {
    error = ex.getMessage() + "\n" + ex.getStack();
  } catch (const std::exception &ex) {
    error = ex.what();
  } catch (...) {
    error = "Unknown C++ exception in Hermes";
  }
  if (err_out) *err_out = alloc_out(error);
  return false;
}

extern "C" {

void qua_scene_free(QuaScene *scene) {
  delete scene;
}

QuaScene *qua_scene_new(
    uint64_t max_heap_bytes,
    QuaSceneHost host,
    void *user_data,
    QuaHermesFreeRustBuf free_rust_buf,
    QuaHermesStringOut *err_out) {
  auto scene = std::make_unique<QuaScene>();
  scene->host = host;
  scene->user_data = user_data;
  scene->free_rust_buf = free_rust_buf;
  try {
    scene->rt = fhermes::makeHermesRuntime(
        ::hermes::vm::RuntimeConfig::Builder()
            .withGCConfig(
                ::hermes::vm::GCConfig::Builder()
                    .withInitHeapSize(8 << 20)
                    .withMaxHeapSize(static_cast<::hermes::vm::gcheapsize_t>(max_heap_bytes))
                    .build())
            .withEnableJIT(false)
            .withEnableEval(false)
            .withES6Proxy(true)
            .withES6BlockScoping(true)
            .withEnableGenerator(true)
            .withEnableAsyncGenerators(true)
            .withMicrotaskQueue(true)
            .build());
  } catch (const std::exception &ex) {
    *err_out = alloc_out(ex.what());
    return nullptr;
  }
  return scene.release();
}

bool qua_scene_add_function(
    QuaScene *scene,
    const char *name,
    size_t name_len,
    size_t function,
    QuaHermesStringOut *err_out) {
  return guarded(scene, err_out, [&](fhermes::HermesRuntime &rt) {
    const auto id = jsi::PropNameID::forAscii(rt, name, name_len);
    rt.global().setProperty(
        rt,
        id,
        jsi::Function::createFromHostFunction(
            rt,
            id,
            0,
            [scene, function](
                jsi::Runtime &rt, const jsi::Value &, const jsi::Value *args, size_t count) {
              return call_host(scene, function, rt, args, count);
            }));
  });
}

bool qua_scene_run_program(
    QuaScene *scene,
    const uint8_t *bytes,
    size_t len,
    QuaHermesStringOut *err_out) {
  if (!qua_hermes_is_bytecode(bytes, len, err_out)) return false;
  return guarded(scene, err_out, [&](fhermes::HermesRuntime &rt) {
    rt.evaluateJavaScript(std::make_shared<ByteVecBuffer>(bytes, len), "runtime.hbc");
  });
}

bool qua_scene_tick(
    QuaScene *scene,
    double now,
    const char *events,
    size_t events_len,
    QuaHermesStringOut *err_out) {
  return guarded(scene, err_out, [&](fhermes::HermesRuntime &rt) {
    rt.global().getPropertyAsFunction(rt, "__quaTick").call(
        rt,
        now,
        jsi::String::createFromUtf8(rt, reinterpret_cast<const uint8_t *>(events), events_len));
  });
}

/// Runs at most one promise job. Sets `waiting` when more are queued.
bool qua_scene_run_job(QuaScene *scene, bool *waiting, QuaHermesStringOut *err_out) {
  return guarded(scene, err_out, [&](fhermes::HermesRuntime &rt) {
    *waiting = !rt.drainMicrotasks(1);
  });
}

bool qua_scene_request_shutdown(QuaScene *scene, QuaHermesStringOut *err_out) {
  return guarded(scene, err_out, [](fhermes::HermesRuntime &rt) {
    const jsi::Value shutdown = rt.global().getProperty(rt, "__quaShutdown");
    if (shutdown.isObject()) shutdown.getObject(rt).asFunction(rt).call(rt);
  });
}

bool qua_scene_is_closed(QuaScene *scene) {
  bool closed = false;
  guarded(scene, nullptr, [&](fhermes::HermesRuntime &rt) {
    const jsi::Value value = rt.global().getProperty(rt, "__quaClosed");
    closed = value.isBool() && value.getBool();
  });
  return closed;
}

/// Leaves `out` empty when the game offers no debug state.
void qua_scene_inspect(QuaScene *scene, QuaHermesStringOut *out) {
  guarded(scene, nullptr, [&](fhermes::HermesRuntime &rt) {
    const jsi::Value inspect = rt.global().getProperty(rt, "__quaInspect");
    if (!inspect.isObject()) return;
    const jsi::Value json = rt.global()
                                .getPropertyAsObject(rt, "JSON")
                                .getPropertyAsFunction(rt, "stringify")
                                .call(rt, inspect.getObject(rt).asFunction(rt).call(rt));
    if (json.isString()) *out = alloc_out(json.getString(rt).utf8(rt));
  });
}

} // extern "C"
