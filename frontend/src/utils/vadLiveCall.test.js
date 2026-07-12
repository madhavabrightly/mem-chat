/**
 * Tests for vadLiveCall.js — VAD + backend ASR pipeline.
 */

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'

// Mock vadRecorder
vi.mock('./vadRecorder.js', () => ({
  VAD_STATE: Object.freeze({
    IDLE: 'idle',
    INITIALIZING: 'initializing',
    LISTENING: 'listening',
    SPEECH_DETECTED: 'speech_detected',
    PAUSED: 'paused',
    STOPPING: 'stopping',
    ERROR: 'error',
  }),
  startVadRecording: vi.fn(),
  stopVadRecording: vi.fn(),
  pauseVad: vi.fn(),
  resumeVad: vi.fn(),
  subscribeVadState: vi.fn(() => () => {}),
  getVadState: vi.fn(() => 'idle'),
  isVadActive: vi.fn(() => false),
}))

// Mock asrApi
vi.mock('../api/asrApi.js', () => ({
  transcribeAudio: vi.fn(),
}))

import {
  startVadLiveCall,
  stopVadLiveCall,
  pauseVadLiveCall,
  resumeVadLiveCall,
  subscribePipelineState,
  getPipelineState,
  isPipelineActive,
  PIPELINE_STATE,
} from './vadLiveCall.js'
import { startVadRecording, stopVadRecording, pauseVad, resumeVad } from './vadRecorder.js'
import { transcribeAudio } from '../api/asrApi.js'

describe('vadLiveCall', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    stopVadLiveCall()
  })

  afterEach(() => {
    stopVadLiveCall()
  })

  describe('PIPELINE_STATE', () => {
    it('exports all expected states', () => {
      expect(PIPELINE_STATE.IDLE).toBe('idle')
      expect(PIPELINE_STATE.INITIALIZING).toBe('initializing')
      expect(PIPELINE_STATE.LISTENING).toBe('listening')
      expect(PIPELINE_STATE.SPEECH_DETECTED).toBe('speech_detected')
      expect(PIPELINE_STATE.TRANSCRIBING).toBe('transcribing')
      expect(PIPELINE_STATE.PAUSED).toBe('paused')
      expect(PIPELINE_STATE.STOPPING).toBe('stopping')
      expect(PIPELINE_STATE.ERROR).toBe('error')
    })
  })

  describe('getPipelineState', () => {
    it('returns IDLE when no session', () => {
      expect(getPipelineState()).toBe(PIPELINE_STATE.IDLE)
    })
  })

  describe('isPipelineActive', () => {
    it('returns false when no session', () => {
      expect(isPipelineActive()).toBe(false)
    })
  })

  describe('subscribePipelineState', () => {
    it('subscribes and immediately fires with current state', () => {
      const cb = vi.fn()
      const unsub = subscribePipelineState(cb)
      expect(cb).toHaveBeenCalledWith(PIPELINE_STATE.IDLE)
      unsub()
    })

    it('returns unsubscribe function', () => {
      const cb = vi.fn()
      const unsub = subscribePipelineState(cb)
      expect(typeof unsub).toBe('function')
      unsub()
    })

    it('fires with current state when session is active', async () => {
      startVadRecording.mockResolvedValue({ ok: true, sessionToken: 'vad_test' })
      await startVadLiveCall({ onSpeechStart: vi.fn(), onSpeechEnd: vi.fn(), onError: vi.fn() })

      const cb = vi.fn()
      const unsub = subscribePipelineState(cb)
      expect(cb).toHaveBeenCalledWith(PIPELINE_STATE.LISTENING)
      unsub()
    })
  })

  describe('startVadLiveCall', () => {
    it('starts successfully and returns session token', async () => {
      startVadRecording.mockResolvedValue({ ok: true, sessionToken: 'vad_test' })

      const result = await startVadLiveCall({
        onSpeechStart: vi.fn(),
        onSpeechEnd: vi.fn(),
        onError: vi.fn(),
      })

      expect(result.ok).toBe(true)
      expect(result.sessionToken).toMatch(/^vlc_/)
      expect(getPipelineState()).toBe(PIPELINE_STATE.LISTENING)
    })

    it('returns error when VAD init fails', async () => {
      startVadRecording.mockResolvedValue({ ok: false, error: 'mic_denied' })

      const result = await startVadLiveCall({
        onSpeechStart: vi.fn(),
        onSpeechEnd: vi.fn(),
        onError: vi.fn(),
      })

      expect(result.ok).toBe(false)
      expect(result.error).toBe('mic_denied')
    })

    it('returns error when VAD throws', async () => {
      startVadRecording.mockRejectedValue(new Error('boom'))

      const result = await startVadLiveCall({
        onSpeechStart: vi.fn(),
        onSpeechEnd: vi.fn(),
        onError: vi.fn(),
      })

      expect(result.ok).toBe(false)
      expect(result.error).toBe('boom')
    })

    it('stops existing session before starting new one', async () => {
      startVadRecording.mockResolvedValue({ ok: true, sessionToken: 'vad_1' })
      await startVadLiveCall({ onSpeechStart: vi.fn(), onSpeechEnd: vi.fn(), onError: vi.fn() })

      startVadRecording.mockResolvedValue({ ok: true, sessionToken: 'vad_2' })
      await startVadLiveCall({ onSpeechStart: vi.fn(), onSpeechEnd: vi.fn(), onError: vi.fn() })

      expect(stopVadRecording).toHaveBeenCalled()
    })
  })

  describe('stopVadLiveCall', () => {
    it('stops VAD and resets state', async () => {
      startVadRecording.mockResolvedValue({ ok: true, sessionToken: 'vad_test' })
      await startVadLiveCall({ onSpeechStart: vi.fn(), onSpeechEnd: vi.fn(), onError: vi.fn() })

      stopVadLiveCall()

      expect(stopVadRecording).toHaveBeenCalled()
      expect(getPipelineState()).toBe(PIPELINE_STATE.IDLE)
    })

    it('is safe to call when no session', () => {
      expect(() => stopVadLiveCall()).not.toThrow()
    })
  })

  describe('pauseVadLiveCall / resumeVadLiveCall', () => {
    it('pauses when listening', async () => {
      startVadRecording.mockResolvedValue({ ok: true, sessionToken: 'vad_test' })
      await startVadLiveCall({ onSpeechStart: vi.fn(), onSpeechEnd: vi.fn(), onError: vi.fn() })

      pauseVadLiveCall()

      expect(pauseVad).toHaveBeenCalled()
      expect(getPipelineState()).toBe(PIPELINE_STATE.PAUSED)
    })

    it('resumes from paused', async () => {
      startVadRecording.mockResolvedValue({ ok: true, sessionToken: 'vad_test' })
      await startVadLiveCall({ onSpeechStart: vi.fn(), onSpeechEnd: vi.fn(), onError: vi.fn() })

      pauseVadLiveCall()
      resumeVadLiveCall()

      expect(resumeVad).toHaveBeenCalled()
      expect(getPipelineState()).toBe(PIPELINE_STATE.LISTENING)
    })

    it('does not pause when not listening', async () => {
      pauseVadLiveCall()
      expect(pauseVad).not.toHaveBeenCalled()
    })

    it('does not resume when not paused', async () => {
      resumeVadLiveCall()
      expect(resumeVad).not.toHaveBeenCalled()
    })
  })

  describe('VAD callbacks', () => {
    it('fires onSpeechStart when VAD detects speech', async () => {
      let vadCallbacks = null
      startVadRecording.mockImplementation(async (opts) => {
        vadCallbacks = opts
        return { ok: true, sessionToken: 'vad_test' }
      })

      const onSpeechStart = vi.fn()
      await startVadLiveCall({ onSpeechStart, onSpeechEnd: vi.fn(), onError: vi.fn() })

      vadCallbacks.onSpeechStart()
      expect(onSpeechStart).toHaveBeenCalled()
      expect(getPipelineState()).toBe(PIPELINE_STATE.SPEECH_DETECTED)
    })

    it('fires onSpeechEnd with transcript when ASR succeeds', async () => {
      let vadCallbacks = null
      startVadRecording.mockImplementation(async (opts) => {
        vadCallbacks = opts
        return { ok: true, sessionToken: 'vad_test' }
      })
      transcribeAudio.mockResolvedValue({
        ok: true,
        transcript: 'hello world',
        asr_model: 'SenseVoiceSmall',
      })

      const onSpeechEnd = vi.fn()
      await startVadLiveCall({ onSpeechStart: vi.fn(), onSpeechEnd, onError: vi.fn() })

      const audioBlob = new Blob(['fake audio'], { type: 'audio/wav' })
      await vadCallbacks.onSpeechEnd(audioBlob)

      expect(transcribeAudio).toHaveBeenCalledWith(audioBlob, expect.objectContaining({ signal: expect.any(Object) }))
      expect(onSpeechEnd).toHaveBeenCalledWith('hello world', expect.objectContaining({ asr_model: 'SenseVoiceSmall' }))
      expect(getPipelineState()).toBe(PIPELINE_STATE.LISTENING)
    })

    it('fires onError when ASR fails', async () => {
      let vadCallbacks = null
      startVadRecording.mockImplementation(async (opts) => {
        vadCallbacks = opts
        return { ok: true, sessionToken: 'vad_test' }
      })
      transcribeAudio.mockResolvedValue({
        ok: false,
        error: 'ASR failed',
        code: 'ASR_FAILED',
      })

      const onError = vi.fn()
      await startVadLiveCall({ onSpeechStart: vi.fn(), onSpeechEnd: vi.fn(), onError })

      const audioBlob = new Blob(['fake audio'], { type: 'audio/wav' })
      await vadCallbacks.onSpeechEnd(audioBlob)

      expect(onError).toHaveBeenCalledWith(expect.objectContaining({ code: 'ASR_FAILED', source: 'asr' }))
    })

    it('fires onError when VAD errors', async () => {
      let vadCallbacks = null
      startVadRecording.mockImplementation(async (opts) => {
        vadCallbacks = opts
        return { ok: true, sessionToken: 'vad_test' }
      })

      const onError = vi.fn()
      await startVadLiveCall({ onSpeechStart: vi.fn(), onSpeechEnd: vi.fn(), onError })

      vadCallbacks.onError(new Error('vad boom'))

      expect(onError).toHaveBeenCalledWith(expect.objectContaining({ code: 'VAD_ERROR', source: 'vad' }))
      expect(getPipelineState()).toBe(PIPELINE_STATE.ERROR)
    })

    it('ignores stale callbacks after stop', async () => {
      let vadCallbacks = null
      startVadRecording.mockImplementation(async (opts) => {
        vadCallbacks = opts
        return { ok: true, sessionToken: 'vad_test' }
      })

      const onSpeechStart = vi.fn()
      await startVadLiveCall({ onSpeechStart, onSpeechEnd: vi.fn(), onError: vi.fn() })

      stopVadLiveCall()

      vadCallbacks.onSpeechStart()
      expect(onSpeechStart).not.toHaveBeenCalled()
    })
  })
})
