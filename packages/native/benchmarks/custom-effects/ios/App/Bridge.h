/// Runs the test and returns after its last line. `line` is called from another thread.
void custom_effects_run(void (*line)(const char *text, void *context), void *context);
