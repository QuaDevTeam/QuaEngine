# Custom effect speed test

Live audio effects could one day run code that a game developer brings as a WASM module. iOS does not let an app compile WASM to machine code while it runs, so this test measures whether an interpreter is fast enough on a phone. See [the design](../../../../docs/design/live-audio-effects.md#custom-code).

It is a workspace of its own. The engine does not depend on anything in it.

## Run it

Needs Rust from `rustup` with the targets named below, and Node.js. Each test takes about a minute.

| Command                 | Measures                                                  | Also needs                                                      |
| ----------------------- | --------------------------------------------------------- | --------------------------------------------------------------- |
| `node run.mjs iphone`   | Rust, the interpreter and the browser engine of an iPhone | Xcode, a cable, `aarch64-apple-ios` and `aarch64-apple-ios-sim` |
| `node run.mjs android`  | Rust, the interpreter and machine code                    | Android SDK and NDK, USB debugging, `aarch64-linux-android`     |
| `node run.mjs web`      | The browser of any phone in the same Wi-Fi                | `openssl`                                                       |
| `node run.mjs computer` | The same as `android`, on this computer                   | Nothing                                                         |

All commands also need the target `wasm32-unknown-unknown`.

**iPhone:** the command builds the app and opens it in Xcode. Choose your team under _Signing & Capabilities_, choose the iPhone at the top, and press Run. The phone needs Developer Mode, and may ask you to trust the developer under _Settings › General › VPN & Device Management_. Press Start in the app, and share the result when it is done.

**Web:** the page uses HTTPS with a certificate that is made on your computer, so the phone warns before it opens the page. Without HTTPS, Safari does not compile WASM, and the results would be up to 35 times too slow. On an iPhone, prefer the app: it includes this test.

Close other apps, turn Low Power Mode off, and do not touch the phone during the test. `android`, `web` and `computer` save the report in `results/`.

## Read the result

The numbers are percent of one core for four voices:

- **full:** without pauses, at the highest clock.
- **mean, p99, max:** in callbacks of 10.7 ms with pauses between them, as in a game. This is what counts.
- **load:** the time to prepare the module and four voices.

Each line shows the worse of two rounds. `ok` means a mean of at most 10 % and a p99 of at most 30 %. `WRONG SOUND` means that an engine did not return the samples of the Rust version.

| Effect        | Size   | What it does                                            |
| ------------- | ------ | ------------------------------------------------------- |
| `ring`        | Light  | Ring modulator and a low-pass filter                    |
| `vocoder`     | Medium | Robot voice with 16 bands                               |
| `spectral`    | Heavy  | Formant shift with an FFT of 1024 samples               |
| `weak_signal` | Heavy  | The built-in effect; as `rust` it is what games run now |

`wasmi` counts instructions, so that it could stop a module that never returns. `jit` is machine code made by Wasmtime, which Android allows and iOS does not.

An emulator or simulator runs at the speed of the computer. Use it only to check that the test works.
