// 40 promise jobs of one millisecond each, for native-smoke.gd.
let completed = 0
function job() {
  const until = Date.now() + 1
  while (Date.now() < until);
  if (++completed < 40)
    Promise.resolve().then(job)
}
Promise.resolve().then(job)
globalThis.__quaTick = () => {}
globalThis.__quaInspect = () => ({ completed })
