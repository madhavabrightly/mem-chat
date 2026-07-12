/**
 * VAD-based live call transcription pipeline.
 *
 * Combines:
 *   1. @ricky0123/vad-web (browser-side voice activity detection)
 *   2. Backend SenseVoiceSmall ASR (/asr/transcribe)
 *
 * Why this exists:
 *   - Browser SpeechRecognition is unreliable (Firefox/Safari unsupported,
 *     Chrome silently stops after ~60s, no audio chunks for ASR)
 *   - VAD gives us clean audio segments that we send to backend ASR
 *   - Works in all modern browsers (Chrome, Edge, Firefox, Safari)
 *
 * State machine:
 *   idle → initializing → listening → speech_detected → listening → ... → stopping → idle
 *   any state → error → idle
 *
 * Key features:
 *   - Session token prevents stale callbacks
 *   - Barge-in: onSpeechStart fires while AI is speaking → caller can cancel TTS
 *   - Audio validation (minimum samples, non-silent check)
 *   - Reactive state subscription
 *   - Proper cleanup on stop
 */

import {
  startVadRecording,
  stopVadRecording,
  pauseVad,
  resumeVad,
  subscribeVadState,
  getVadState,
  isVadActive,
  VAD_STATE,
} from './vadRecorder.js'
import { transcribeAudio } from '../api/asrApi.js'

// Pipeline states (higher-level than VAD_STATE)
export const PIPELINE_STATE = Object.freeze({
  IDLE: 'idle',
  INITIALIZING: 'initializing',
  LISTENING: 'listening',
  SPEECH_DETECTED: 'speech_detected',
  TRANSCRIBING: 'transcribing',
  PAUSED: 'paused',
  STOPPING: 'stopping',
  ERROR: 'error',
})

// Module state
let currentSession = null // { token, callbacks, state, abortController }
let stateSubscribers = new Set()
let sessionCounter = 0

function generateSessionToken() {
  return `vlc_${Date.now().toString(36)}_${(++sessionCounter).toString(36)}`
}

function notifyStateChange(state) {
  stateSubscribers.forEach(cb => {
    try { cb(state) } catch {}
  })
}

function transitionTo(newState) {
  if (!currentSession) return false
  currentSession.state = newState
  notifyStateChange(newState)
  return true
}

/**
 * Subscribe to pipeline state changes. Returns an unsubscribe function.
 */
export function subscribePipelineState(callback) {
  stateSubscribers.add(callback)
  try {
    callback(currentSession ? currentSession.state : PIPELINE_STATE.IDLE)
  } catch {}
  return () => stateSubscribers.delete(callback)
}

/**
 * Get current pipeline state.
 */
export function getPipelineState() {
  return currentSession ? currentSession.state : PIPELINE_STATE.IDLE
}

/**
 * Check if pipeline is actively listening (not paused, not idle).
 */
export function isPipelineActive() {
  if (!currentSession) return false
  const s = currentSession.state
  return (
    s === PIPELINE_STATE.LISTENING ||
    s === PIPELINE_STATE.SPEECH_DETECTED ||
    s === PIPELINE_STATE.TRANSCRIBING
  )
}

/**
 * Start VAD-based live call transcription.
 *
 * @param {object} options
 * @param {function} options.onSpeechStart - Called when user starts speaking (barge-in signal)
 * @param {function} options.onSpeechEnd - Called with final transcript when speech ends
 * @param {function} options.onInterim - Called with interim transcript (optional, for UI feedback)
 * @param {function} options.onError - Called on VAD or ASR error
 * @returns {Promise<{ ok: boolean, sessionToken?: string, error?: string }>}
 */
export async function startVadLiveCall({
  onSpeechStart,
  onSpeechEnd,
  onInterim,
  onError,
} = {}) {
  // Stop any existing session first
  if (currentSession) {
    stopVadLiveCall()
  }

  const sessionToken = generateSessionToken()
  currentSession = {
    token: sessionToken,
    callbacks: { onSpeechStart, onSpeechEnd, onInterim, onError },
    state: PIPELINE_STATE.IDLE,
    abortController: null,
  }

  transitionTo(PIPELINE_STATE.INITIALIZING)

  try {
    const result = await startVadRecording({
      onSpeechStart: () => {
        if (!currentSession || currentSession.token !== sessionToken) return
        transitionTo(PIPELINE_STATE.SPEECH_DETECTED)
        if (currentSession.callbacks.onSpeechStart) {
          try { currentSession.callbacks.onSpeechStart() } catch {}
        }
      },
      onSpeechEnd: async (audioBlob) => {
        if (!currentSession || currentSession.token !== sessionToken) return
        transitionTo(PIPELINE_STATE.TRANSCRIBING)

        // Send audio to backend ASR
        const abortController = new AbortController()
        currentSession.abortController = abortController

        try {
          const result = await transcribeAudio(audioBlob, {
            signal: abortController.signal,
          })

          if (!currentSession || currentSession.token !== sessionToken) return
          if (abortController.signal.aborted) return

          if (result.ok && result.transcript) {
            transitionTo(PIPELINE_STATE.LISTENING)
            if (currentSession.callbacks.onSpeechEnd) {
              try {
                currentSession.callbacks.onSpeechEnd(result.transcript, {
                  asr_model: result.asr_model,
                  request_id: result.request_id,
                })
              } catch {}
            }
          } else {
            // ASR failed but VAD worked — stay in listening, fire error
            transitionTo(PIPELINE_STATE.LISTENING)
            if (currentSession.callbacks.onError) {
              try {
                currentSession.callbacks.onError({
                  code: result.code || 'ASR_FAILED',
                  message: result.error || 'ASR failed',
                  source: 'asr',
                })
              } catch {}
            }
          }
        } catch (e) {
          if (!currentSession || currentSession.token !== sessionToken) return
          if (abortController.signal.aborted) return
          transitionTo(PIPELINE_STATE.LISTENING)
          if (currentSession.callbacks.onError) {
            try {
              currentSession.callbacks.onError({
                code: e?.name === 'AbortError' ? 'CANCELLED' : 'ASR_EXCEPTION',
                message: e?.message || 'ASR exception',
                source: 'asr',
              })
            } catch {}
          }
        } finally {
          if (currentSession && currentSession.abortController === abortController) {
            currentSession.abortController = null
          }
        }
      },
      onError: (e) => {
        if (!currentSession || currentSession.token !== sessionToken) return
        transitionTo(PIPELINE_STATE.ERROR)
        if (currentSession.callbacks.onError) {
          try {
            currentSession.callbacks.onError({
              code: 'VAD_ERROR',
              message: e?.message || 'VAD error',
              source: 'vad',
            })
          } catch {}
        }
      },
    })

    if (!currentSession || currentSession.token !== sessionToken) {
      // Session was stopped during init
      return { ok: false, error: 'session_cancelled' }
    }

    if (!result.ok) {
      transitionTo(PIPELINE_STATE.ERROR)
      currentSession = null
      return { ok: false, error: result.error || 'vad_init_failed' }
    }

    transitionTo(PIPELINE_STATE.LISTENING)
    return { ok: true, sessionToken }
  } catch (e) {
    if (currentSession && currentSession.token === sessionToken) {
      transitionTo(PIPELINE_STATE.ERROR)
      if (currentSession.callbacks.onError) {
        try {
          currentSession.callbacks.onError({
            code: 'INIT_FAILED',
            message: e?.message || 'Init failed',
            source: 'init',
          })
        } catch {}
      }
    }
    currentSession = null
    return { ok: false, error: e?.message || 'init_failed' }
  }
}

/**
 * Stop VAD-based live call transcription and clean up.
 */
export function stopVadLiveCall() {
  if (!currentSession) return

  transitionTo(PIPELINE_STATE.STOPPING)

  // Abort any in-flight ASR request
  if (currentSession.abortController) {
    try { currentSession.abortController.abort() } catch {}
    currentSession.abortController = null
  }

  const session = currentSession
  currentSession = null // Invalidate session token immediately

  stopVadRecording()

  // Notify directly since currentSession is null
  notifyStateChange(PIPELINE_STATE.IDLE)
}

/**
 * Pause VAD-based live call (keeps instance alive but stops processing).
 */
export function pauseVadLiveCall() {
  if (!currentSession) return
  if (
    currentSession.state !== PIPELINE_STATE.LISTENING &&
    currentSession.state !== PIPELINE_STATE.SPEECH_DETECTED
  ) return
  transitionTo(PIPELINE_STATE.PAUSED)
  pauseVad()
}

/**
 * Resume VAD-based live call from paused state.
 */
export function resumeVadLiveCall() {
  if (!currentSession) return
  if (currentSession.state !== PIPELINE_STATE.PAUSED) return
  resumeVad()
  transitionTo(PIPELINE_STATE.LISTENING)
}

export { VAD_STATE }
