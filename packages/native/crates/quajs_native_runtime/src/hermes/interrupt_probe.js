// Compiled with break checks (see build.rs) so that calling it absorbs a time limit
// that expired after the interpreter's last check. `shim.cpp` calls it between host calls.
(() => () => {
  // Hermes checks for interrupts on function entry and loop back edges.
})();
