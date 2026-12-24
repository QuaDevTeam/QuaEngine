#include <qua_hermes.h>

using namespace qua_hermes;

extern "C" {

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

} // extern "C"
