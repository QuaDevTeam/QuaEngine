/** Runs every sample effect in a worker of the page. The clock of Safari counts whole milliseconds. */
const RATE = 48_000
const BLOCK = 128
const VOICES = 4

/** Similar to speech: a buzz with noise, in syllables. */
function speech() {
  return Float32Array.from({ length: 375 * BLOCK }, (_, index) => {
    const time = index / RATE
    const syllable = Math.max(0, Math.sin(time * 4 * Math.PI))
    return (0.6 * (time * 140 % 1) - 0.3 + 0.1 * (Math.random() - 0.5)) * syllable
  })
}

const rest = milliseconds => new Promise(resolve => setTimeout(resolve, milliseconds))

async function measure(code, input) {
  const started = performance.now()
  const module = new WebAssembly.Module(code)
  const voices = Array.from({ length: VOICES }, () => {
    const { exports } = new WebAssembly.Instance(module, {})
    const address = exports.init(RATE, 1)
    return { process: exports.process, block: () => new Float32Array(exports.memory.buffer, address, BLOCK) }
  })
  const load = performance.now() - started

  let position = 0
  let check = 0
  /** Process so many blocks and return the time in milliseconds. */
  const run = (blocks) => {
    const start = performance.now()
    for (let count = 0; count < blocks; count++) {
      for (const voice of voices) {
        const block = voice.block()
        block.set(input.subarray(position, position + BLOCK))
        voice.process(BLOCK)
        check += block[0]
      }
      position = (position + BLOCK) % input.length
    }
    return performance.now() - start
  }
  const percent = (time, blocks) => time / (blocks * BLOCK / RATE * 1000) * 100

  // The browser first translates quickly and then again with more care.
  for (const end = performance.now() + 400; performance.now() < end;)
    run(100)
  let time = 0
  let blocks = 0
  while (time < 400) {
    time += run(375)
    blocks += 375
  }
  const full = percent(time, blocks)

  // Short work with pauses, because the clock of the processor falls while it rests.
  time = 0
  for (let burst = 0; burst < 30; burst++) {
    await rest(40 + Math.random() * 10)
    time += run(38)
  }
  const mean = percent(time, 30 * 38)
  if (!Number.isFinite(check))
    throw new Error('the sound is not finite')
  return { full, mean, load }
}

onmessage = async ({ data }) => {
  const input = speech()
  for (const [name, code] of Object.entries(data)) {
    try {
      const { full, mean, load } = await measure(code, input)
      postMessage(`${name.padEnd(11)}${full.toFixed(2).padStart(6)}${mean.toFixed(2).padStart(7)}${load.toFixed(0).padStart(4)}ms ${mean <= 10 ? 'ok' : 'slow'}`)
    }
    catch (error) {
      postMessage(`${name.padEnd(11)} failed: ${error.message}`)
    }
  }
  postMessage(null)
}
