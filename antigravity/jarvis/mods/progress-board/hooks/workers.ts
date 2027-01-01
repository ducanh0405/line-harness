import type { Run } from '../types'

const WINDOW = 12 * 60 * 60_000

// The state files agy-do.ps1 writes in %USERPROFILE%\.gemini\jarvis, one per engine.
export const workers = [['agy', 'agy-state.json'], ['codex', 'codex-state.json']] as const

// A row for a run that is going or ended within 12 hours. A missing or half-written file gives none.
export function workerRow(name: string, raw: string | undefined, now: number): Run | undefined {
  try {
    const { mode, time, result } = JSON.parse(raw ?? '')
    const age = now - Date.parse(time)
    if (typeof mode !== 'string' || !(age <= WINDOW)) return
    const minutes = Math.max(0, Math.floor(age / 60_000)) + 'm'
    if (!result) return { text: ['▶', name, mode, minutes].join(' '), finished: false }
    const mark = result === 'done' || result === 'PASS' ? '✓' : '✗'
    return { text: [mark, name, mode, result, minutes, 'ago'].join(' '), finished: true }
  } catch {
    // Read again on the next tick.
  }
}
