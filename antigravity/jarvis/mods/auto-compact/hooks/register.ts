// Compacts the session after a large task, when the model asks for it. From LineLuLan/line-harness.
// The model ends its final answer with a line "[auto-compact]"; this mod then calls $.session.compact().
import type { Register } from 'claude-code'

const MARKER = /^\s*\[auto-compact\]\s*$/m
const INSTRUCTIONS =
  'Keep the current task and its next step, packet paths, agy and Codex review results, ' +
  'decisions waiting for the user, work not yet committed or pushed, and the rules the user gave in this session.'
const FIRST_WAIT_MS = 1500
const RETRY_WAIT_MS = 3000
const MAX_TRIES = 5

export const register: Register = (on) => {
  on('turn.complete', async ($, e, next) => {
    const result = await next(e)
    // Main loop only, a finished answer only, and only when the model asked for it.
    if (e.agentId !== undefined || e.isAborted || e.reason !== 'answer' || !MARKER.test(e.answer)) return result

    const attempt = async (tryNumber: number): Promise<void> => {
      try {
        const outcome = await $.session.compact({ instructions: INSTRUCTIONS })
        if (outcome.skip) $.ui.toast(`auto-compact skipped: ${outcome.skip}`)
        else $.ui.toast('auto-compact: session compacted')
      } catch {
        // compact() rejects while a turn runs (the user typed again); try a few more times, then hand it back.
        if (tryNumber < MAX_TRIES) $.clock.after(RETRY_WAIT_MS, () => { void attempt(tryNumber + 1) })
        else $.ui.toast('auto-compact: the session stayed busy; run /compact when you want it')
      }
    }
    $.clock.after(FIRST_WAIT_MS, () => { void attempt(1) })
    return result
  })
}
