// Helpers shared by every QuaEngine C++ file that talks to Hermes.
#pragma once

#include <hermes/hermes.h>
#include <jsi/jsi.h>

#include <cstdint>
#include <cstring>
#include <memory>
#include <string>
#include <vector>

namespace jsi = facebook::jsi;
namespace fhermes = facebook::hermes;

extern "C" {

/// Text owned by C++. Release it with `qua_hermes_string_free`.
struct QuaHermesStringOut {
  char *data;
  size_t len;
};

typedef void (*QuaHermesFreeRustBuf)(char *ptr, size_t len);

void qua_hermes_string_free(QuaHermesStringOut out);

/// Whether the bytes are Hermes bytecode of the version this library runs. Hermes trusts the
/// rest of the file, so callers must know where it came from.
bool qua_hermes_is_bytecode(const uint8_t *bytes, size_t len, QuaHermesStringOut *err_out);

uint32_t qua_hermes_bytecode_version();

} // extern "C"

namespace qua_hermes {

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

/// Hermes does not see how much memory a host buffer holds. Reporting it lets the garbage
/// collector run before dropped packages and images pile up.
inline jsi::ArrayBuffer array_buffer(jsi::Runtime &rt, std::shared_ptr<RustBuffer> data) {
  const size_t size = data->size();
  jsi::ArrayBuffer buffer(rt, std::move(data));
  try {
    buffer.setExternalMemoryPressure(rt, size);
  } catch (const jsi::JSINativeException &) {
    // Larger than the heap limit. Such a buffer works but cannot be counted.
  }
  return buffer;
}

/// The bytes a typed array refers to. They stay valid until JavaScript runs again.
struct ByteView {
  const uint8_t *data;
  size_t len;
};

inline ByteView byte_view(jsi::Runtime &rt, const jsi::Value &value) {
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

inline QuaHermesStringOut alloc_out(const std::string &str) {
  if (str.empty()) {
    return QuaHermesStringOut{nullptr, 0};
  }
  char *buf = new char[str.size()];
  std::memcpy(buf, str.data(), str.size());
  return QuaHermesStringOut{buf, str.size()};
}

} // namespace qua_hermes
