/**
 * Memory Twin AI — Live Call Modal
 *
 * Full-screen immersive live call experience with:
 *   - Large 3D avatar (VirtualCompanion) as the focal point
 *   - Proactive AI: asks questions based on conversation context
 *   - Natural interrupt: VAD-based barge-in (no separate button)
 *   - 5-minute idle detection: "where are you baby" with contextual memory
 *   - Auto-chat turn-taking between user and AI
 *   - Action tag → mood/gesture triggers
 *
 * This component wraps the existing LiveCallScreen logic and presents it
 * as a modal overlay. It can be triggered from ChatScreen or any other
 * screen via the `open` prop.
 */

import { useState, useEffect, useRef, useCallback } from 'react'
import VirtualCompanion from '../avatar/VirtualCompanion.jsx'
import { useChat } from '../context/ChatContext.jsx'
import { sendChatMessageStream, speculativeRag, proactiveAI, getSessionRecent, getSessionContext } from '../api/memoryApi.js'
import detectAvatarMood from '../utils/avatarMood.js'
import { guardAnswer } from '../utils/languageGuard.js'
import {
  createSpeechQueue,
  stopSpeaking,
  subscribeSpeaking,
} from '../utils/voiceEngine.js'
import {
  startVadLiveCall,
  stopVadLiveCall,
  subscribePipelineState,
  getPipelineState,
  isPipelineActive,
  PIPELINE_STATE,
} from '../utils/vadLiveCall.js'

// ── Constants ──────────────────────────────────────────────────────────────
const IDLE_TIMEOUT_MS = 5 * 60 * 1000 // 5 minutes
const PROACTIVE_INTERVAL_MS = 45 * 1000 // Ask a question every 45s of silence
const SPEECH_FLUSH_MS = 320
const DUPLICATE_TRANSCRIPT_MS = 1400

// ── Call State Machine ─────────────────────────────────────────────────────
const CALL_STATE = Object.freeze({
  IDLE: 'idle',
  CONNECTING: 'connecting',
  LISTENING: 'listening',
  USER_SPEAKING: 'user_speaking',
  THINKING: 'thinking',
  AI_SPEAKING: 'ai_speaking',
  INTERRUPTED: 'interrupted',
  PROACTIVE: 'proactive', // AI is asking a proactive question
  IDLE_PROMPT: 'idle_prompt', // AI noticed user is away
  ENDED: 'ended',
  ERROR: 'error',
})

const VALID_TRANSITIONS = {
  [CALL_STATE.IDLE]: [CALL_STATE.CONNECTING, CALL_STATE.ENDED],
  [CALL_STATE.CONNECTING]: [CALL_STATE.LISTENING, CALL_STATE.ERROR, CALL_STATE.ENDED],
  [CALL_STATE.LISTENING]: [CALL_STATE.USER_SPEAKING, CALL_STATE.THINKING, CALL_STATE.PROACTIVE, CALL_STATE.IDLE_PROMPT, CALL_STATE.ENDED],
  [CALL_STATE.USER_SPEAKING]: [CALL_STATE.THINKING, CALL_STATE.LISTENING, CALL_STATE.ENDED],
  [CALL_STATE.THINKING]: [CALL_STATE.AI_SPEAKING, CALL_STATE.LISTENING, CALL_STATE.ENDED],
  [CALL_STATE.AI_SPEAKING]: [CALL_STATE.LISTENING, CALL_STATE.USER_SPEAKING, CALL_STATE.INTERRUPTED, CALL_STATE.ENDED],
  [CALL_STATE.INTERRUPTED]: [CALL_STATE.USER_SPEAKING, CALL_STATE.LISTENING, CALL_STATE.ENDED],
  [CALL_STATE.PROACTIVE]: [CALL_STATE.AI_SPEAKING, CALL_STATE.LISTENING, CALL_STATE.USER_SPEAKING, CALL_STATE.ENDED],
  [CALL_STATE.IDLE_PROMPT]: [CALL_STATE.AI_SPEAKING, CALL_STATE.LISTENING, CALL_STATE.USER_SPEAKING, CALL_STATE.ENDED],
  [CALL_STATE.ERROR]: [CALL_STATE.LISTENING, CALL_STATE.ENDED],
  [CALL_STATE.ENDED]: [CALL_STATE.IDLE],
}

// ── Helpers ────────────────────────────────────────────────────────────────
function normalizeForSpeech(text) {
  return String(text || '')
    .replace(/```[\s\S]*?```/g, ' ')
    .replace(/`([^`]+)`/g, '$1')
    .replace(/\[([^\]]+)\]\([^)]+\)/g, '$1')
    .replace(/https?:\/\/\S+/g, ' ')
    .replace(/[#*_>~]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
}

function splitSpeakablePhrases(buffer, force = false) {
  let remaining = String(buffer || '').replace(/\s+/g, ' ').trimStart()
  const phrases = []
  while (remaining.trim()) {
    const sentence = remaining.match(/[.!?](?=\s|$)/)
    if (sentence && sentence.index >= 8) {
      const end = sentence.index + 1
      phrases.push(remaining.slice(0, end).trim())
      remaining = remaining.slice(end).trimStart()
      continue
    }
    const words = remaining.trim().split(/\s+/)
    if (words.length >= 10) {
      phrases.push(words.slice(0, 10).join(' '))
      remaining = words.slice(10).join(' ')
      continue
    }
    if (force) {
      phrases.push(remaining.trim())
      remaining = ''
    }
    break
  }
  return { phrases, rest: remaining }
}

function transitionCallState(current, next) {
  const allowed = VALID_TRANSITIONS[current] || []
  if (!allowed.includes(next)) {
    console.warn(`[LIVE_MODAL] invalid transition ${current} → ${next}`)
    return false
  }
  return next
}

// ── Idle prompt templates (contextual "where are you baby") ────────────────
function buildIdlePrompt({ lastTopic, memories, companionType }) {
  const isFemale = companionType !== 'male'
  const petName = isFemale ? 'baby' : 'handsome'

  // Try to use last conversation topic for context
  if (lastTopic) {
    const prompts = [
      `Hey ${petName}, you went quiet on me. Still thinking about ${lastTopic}?`,
      `Where'd you go, ${petName}? I was just getting into ${lastTopic}.`,
      `${petName}? You've been gone a while. Everything okay?`,
    ]
    return prompts[Math.floor(Math.random() * prompts.length)]
  }

  // Try to use a memory for context
  if (memories && memories.length > 0) {
    const mem = memories[0]
    const prompts = [
      `Hey ${petName}, you disappeared on me. I was hoping to hear more about ${mem.title.toLowerCase()}.`,
      `${petName}? Still there? I had a thought about ${mem.title.toLowerCase()} I wanted to share.`,
      `Where are you, ${petName}? Come back, I miss chatting with you.`,
    ]
    return prompts[Math.floor(Math.random() * prompts.length)]
  }

  // Generic fallback
  const generic = [
    `Hey ${petName}, where'd you go? I'm right here waiting for you.`,
    `${petName}? You've been quiet for a while. Everything alright?`,
    `Where are you, ${petName}? Come back, I was enjoying our chat.`,
  ]
  return generic[Math.floor(Math.random() * generic.length)]
}

// ── Proactive question generator ───────────────────────────────────────────
function buildProactiveQuestion({ lastTopic, memories, companionType, turnCount }) {
  const isFemale = companionType !== 'male'
  const petName = isFemale ? 'baby' : 'handsome'

  // Early conversation: ask about them
  if (turnCount <= 2) {
    const openers = [
      `So ${petName}, tell me something about yourself that most people don't know.`,
      `What's on your mind today, ${petName}? I'm all ears.`,
      `Hey ${petName}, what's the best thing that happened to you this week?`,
    ]
    return openers[Math.floor(Math.random() * openers.length)]
  }

  // Use last topic for follow-up
  if (lastTopic) {
    const followUps = [
      `That reminds me, ${petName} — what do you think about ${lastTopic} these days?`,
      `Speaking of that, ${petName}, has anything changed since we last talked about ${lastTopic}?`,
      `I'm curious, ${petName} — how do you feel about ${lastTopic} now?`,
    ]
    return followUps[Math.floor(Math.random() * followUps.length)]
  }

  // Use a memory for context
  if (memories && memories.length > 0) {
    const mem = memories[Math.floor(Math.random() * Math.min(3, memories.length))]
    const questions = [
      `${petName}, I remember you mentioned ${mem.title.toLowerCase()}. How's that going?`,
      `Hey ${petName}, tell me more about ${mem.title.toLowerCase()} — I'd love to hear the details.`,
      `${petName}, what do you think about ${mem.title.toLowerCase()} now that some time has passed?`,
    ]
    return questions[Math.floor(Math.random() * questions.length)]
  }

  // Generic proactive
  const generic = [
    `So ${petName}, what's something you're looking forward to?`,
    `Tell me, ${petName} — if you could do anything right now, what would it be?`,
    `${petName}, what's been on your heart lately?`,
  ]
  return generic[Math.floor(Math.random() * generic.length)]
}

// ── Component ──────────────────────────────────────────────────────────────
export default function LiveCallModal({ open, onClose, companion: initialCompanion = 'female' }) {
  const { addMessage } = useChat()
  const [companion] = useState(() => localStorage.getItem('mt_companion') || initialCompanion)
  const [callState, setCallState] = useState(CALL_STATE.IDLE)
  const [avatarState, setAvatarState] = useState('idle')
  const [avatarMood, setAvatarMood] = useState('calm')
  const [avatarPlan, setAvatarPlan] = useState(null)
  const [lastUserText, setLastUserText] = useState('')
  const [lastAiText, setLastAiText] = useState('')
  const [partialText, setPartialText] = useState('')
  const [muted, setMuted] = useState(false)
  const [typedInput, setTypedInput] = useState('')
  const [senderror, setSenderror] = useState('')
  const [speaking, setSpeaking] = useState(false)
  const [idleSeconds, setIdleSeconds] = useState(0)
  const [showDebug, setShowDebug] = useState(false)
  const [debug, setDebug] = useState([])

  // ── Refs ────────────────────────────────────────────────────────────────
  const callStateRef = useRef(callState)
  const companionRef = useRef(companion)
  const mutedRef = useRef(muted)
  const processingRef = useRef(false)
  const currentTtsOpRef = useRef(null)
  const currentAbortRef = useRef(null)
  const callSessionRef = useRef(null)
  const responseGenerationRef = useRef(0)
  const phraseBufferRef = useRef('')
  const phraseTimerRef = useRef(null)
  const lastTranscriptRef = useRef({ text: '', at: 0 })
  const lastUserActivityRef = useRef(Date.now())
  const lastAiSpeakEndRef = useRef(Date.now())
  const proactiveTimerRef = useRef(null)
  const idleCheckTimerRef = useRef(null)
  const turnCountRef = useRef(0)
  const lastTopicRef = useRef('')
  const speculativeRagControllerRef = useRef(null)
  const lastSpeculativeTextRef = useRef('')
  const typedRef = useRef(null)

  // ── Sync refs with state ────────────────────────────────────────────────
  useEffect(() => { callStateRef.current = callState }, [callState])
  useEffect(() => { companionRef.current = companion }, [companion])
  useEffect(() => { mutedRef.current = muted }, [muted])

  const addDebug = useCallback((msg) => {
    console.log(`[LIVE_MODAL] ${msg}`)
    setDebug(prev => [...prev.slice(-15), { msg, t: new Date().toLocaleTimeString() }])
  }, [])

  // ── Speaking state subscription ─────────────────────────────────────────
  useEffect(() => subscribeSpeaking(setSpeaking), [])

  // ── Pipeline state subscription ─────────────────────────────────────────
  useEffect(() => {
    const unsub = subscribePipelineState((state) => {
      addDebug(`pipeline=${state}`)
    })
    return unsub
  }, [addDebug])

  // ── Idle timer (5 min) + proactive timer (45s of silence) ───────────────
  useEffect(() => {
    if (!open || callState === CALL_STATE.IDLE || callState === CALL_STATE.ENDED) return

    // Track user activity
    const activityHandler = () => {
      lastUserActivityRef.current = Date.now()
      setIdleSeconds(0)
    }
    window.addEventListener('mousemove', activityHandler)
    window.addEventListener('keydown', activityHandler)
    window.addEventListener('click', activityHandler)

    // Idle check every 10 seconds
    idleCheckTimerRef.current = setInterval(() => {
      const now = Date.now()
      const idleMs = now - lastUserActivityRef.current
      const sinceLastAi = now - lastAiSpeakEndRef.current
      setIdleSeconds(Math.floor(idleMs / 1000))

      // 5-minute idle: trigger "where are you baby"
      if (idleMs >= IDLE_TIMEOUT_MS && callStateRef.current === CALL_STATE.LISTENING) {
        addDebug(`idle_5min_triggered`)
        triggerIdlePrompt()
      }
    }, 10000)

    // Proactive question every 45s of silence (after AI finished speaking)
    proactiveTimerRef.current = setInterval(() => {
      const now = Date.now()
      const sinceLastAi = now - lastAiSpeakEndRef.current
      if (
        sinceLastAi >= PROACTIVE_INTERVAL_MS &&
        callStateRef.current === CALL_STATE.LISTENING &&
        !processingRef.current
      ) {
        addDebug(`proactive_question_triggered`)
        triggerProactiveQuestion()
      }
    }, 15000) // Check every 15s

    return () => {
      window.removeEventListener('mousemove', activityHandler)
      window.removeEventListener('keydown', activityHandler)
      window.removeEventListener('click', activityHandler)
      if (idleCheckTimerRef.current) {
        clearInterval(idleCheckTimerRef.current)
        idleCheckTimerRef.current = null
      }
      if (proactiveTimerRef.current) {
        clearInterval(proactiveTimerRef.current)
        proactiveTimerRef.current = null
      }
    }
  }, [open, callState])

  // ── Cleanup on unmount/close ────────────────────────────────────────────
  useEffect(() => {
    if (!open) return
    return () => {
      clearPhraseTimer()
      cancelActiveResponse('unmount')
      stopVadLiveCall()
      stopSpeaking()
      if (speculativeRagControllerRef.current) {
        try { speculativeRagControllerRef.current.abort() } catch {}
        speculativeRagControllerRef.current = null
      }
      if (idleCheckTimerRef.current) clearInterval(idleCheckTimerRef.current)
      if (proactiveTimerRef.current) clearInterval(proactiveTimerRef.current)
    }
  }, [open])

  // ── Load session context on open (fast memory restoration) ──────────────
  useEffect(() => {
    if (!open) return
    let cancelled = false
    ;(async () => {
      try {
        const result = await getSessionRecent({ n: 20 })
        if (cancelled || !result?.ok) return
        const turns = result.turns || []
        if (turns.length > 0) {
          // Set last topic from session
          const lastUser = [...turns].reverse().find(t => t.role === 'user')
          if (lastUser) {
            lastTopicRef.current = lastUser.content
            setLastUserText(lastUser.content)
          }
          const lastAi = [...turns].reverse().find(t => t.role === 'assistant')
          if (lastAi) {
            setLastAiText(lastAi.content)
          }
          turnCountRef.current = turns.filter(t => t.role === 'user').length
          addDebug(`session_loaded turns=${turns.length} topic="${lastUser?.content?.slice(0, 40) || 'none'}"`)
        }
      } catch (e) {
        addDebug(`session_load_error=${e.message}`)
      }
    })()
    return () => { cancelled = true }
  }, [open, addDebug])
  }, [open])

  // ── State transition helper ─────────────────────────────────────────────
  const transitionTo = useCallback((newState) => {
    const current = callStateRef.current
    if (transitionCallState(current, newState)) {
      callStateRef.current = newState
      setCallState(newState)
      addDebug(`state=${current}→${newState}`)
    }
  }, [addDebug])

  // ── Phrase timer helpers ────────────────────────────────────────────────
  function clearPhraseTimer() {
    if (phraseTimerRef.current) {
      clearTimeout(phraseTimerRef.current)
      phraseTimerRef.current = null
    }
  }

  function finishTurn(generationId, mood = 'calm') {
    if (responseGenerationRef.current !== generationId) return
    currentTtsOpRef.current = null
    processingRef.current = false
    phraseBufferRef.current = ''
    clearPhraseTimer()
    setAvatarState(mood)
    lastAiSpeakEndRef.current = Date.now()
    if (callStateRef.current !== CALL_STATE.ENDED) {
      transitionTo(CALL_STATE.LISTENING)
    }
  }

  function cancelActiveResponse(reason = 'cancel') {
    responseGenerationRef.current += 1
    clearPhraseTimer()
    phraseBufferRef.current = ''
    if (currentAbortRef.current) {
      try { currentAbortRef.current.abort() } catch {}
      currentAbortRef.current = null
    }
    if (currentTtsOpRef.current) {
      try { currentTtsOpRef.current.cancel() } catch {}
      currentTtsOpRef.current = null
    }
    stopSpeaking()
    processingRef.current = false
    addDebug(`cancel_response=${reason}`)
  }

  function queueSpeechFromBuffer(speechQueue, force = false) {
    if (!speechQueue) return
    const { phrases, rest } = splitSpeakablePhrases(phraseBufferRef.current, force)
    phraseBufferRef.current = rest
    for (const phrase of phrases) {
      const clean = normalizeForSpeech(phrase)
      if (clean) speechQueue.enqueue(clean)
    }
  }

  function schedulePhraseFlush(generationId, speechQueue) {
    clearPhraseTimer()
    if (!speechQueue) return
    phraseTimerRef.current = setTimeout(() => {
      phraseTimerRef.current = null
      if (responseGenerationRef.current !== generationId) return
      const words = phraseBufferRef.current.trim().split(/\s+/).filter(Boolean)
      if (words.length >= 6) {
        queueSpeechFromBuffer(speechQueue, true)
      }
    }, SPEECH_FLUSH_MS)
  }

  // ── Send transcript to chat ─────────────────────────────────────────────
  async function sendTranscriptToChat(text, opts = {}) {
    const transcript = String(text || '').replace(/\s+/g, ' ').trim()
    if (!transcript || callStateRef.current === CALL_STATE.ENDED) return

    // Cancel any in-flight response (natural interrupt)
    if (currentAbortRef.current || currentTtsOpRef.current || processingRef.current) {
      cancelActiveResponse('superseded')
    }

    const generationId = responseGenerationRef.current + 1
    responseGenerationRef.current = generationId

    const abortController = new AbortController()
    currentAbortRef.current = abortController
    processingRef.current = true
    phraseBufferRef.current = ''
    setSenderror('')
    setPartialText('')
    setLastUserText(transcript)
    setLastAiText('')
    setAvatarPlan({ mood: avatarMood, movement: 'listening', gesture: 'attentive' })
    turnCountRef.current += 1

    // Extract topic for proactive context
    const topicMatch = transcript.match(/(?:about|regarding|on)\s+([a-z\s]{3,30})/i)
    if (topicMatch) lastTopicRef.current = topicMatch[1].trim()

    transitionTo(CALL_STATE.THINKING)
    setAvatarState('thinking')
    addDebug(`stream_start="${transcript.slice(0, 80)}"`)

    // Cancel speculative RAG
    if (speculativeRagControllerRef.current) {
      try { speculativeRagControllerRef.current.abort() } catch {}
      speculativeRagControllerRef.current = null
    }
    lastSpeculativeTextRef.current = ''

    let fullAnswer = ''
    let retrievedMemories = []
    let finalHandled = false
    let firstTokenSeen = false
    let mood = 'calm'

    const speechQueue = mutedRef.current ? null : createSpeechQueue({
      companionType: companionRef.current || 'female',
      onStart: () => {
        if (responseGenerationRef.current !== generationId) return
        addDebug('voice_started')
        transitionTo(CALL_STATE.AI_SPEAKING)
        setAvatarState('speaking')
      },
      onEnd: () => {
        addDebug('voice_ended')
        finishTurn(generationId, mood)
      },
      onCancel: () => addDebug('voice_cancelled'),
      onError: (e) => {
        addDebug(`voice_error=${e?.error || e?.message || 'unknown'}`)
        finishTurn(generationId, mood)
      },
    })
    currentTtsOpRef.current = speechQueue

    try {
      const result = await sendChatMessageStream({
        question: transcript,
        companionType: companionRef.current || 'female',
        history: [],
        tempContext: null,
        voiceMode: true,
        emotion: avatarMood ? { emotion: avatarMood, score: 0.8 } : null,
        signal: abortController.signal,
        onToken: (delta) => {
          if (responseGenerationRef.current !== generationId) return
          if (currentAbortRef.current !== abortController) return
          if (!delta) return
          fullAnswer += delta
          setLastAiText(guardAnswer(fullAnswer))
          if (!firstTokenSeen) {
            firstTokenSeen = true
            transitionTo(CALL_STATE.AI_SPEAKING)
            setAvatarState(mutedRef.current ? 'thoughtful' : 'speaking')
            addDebug('first_token')
          }
          phraseBufferRef.current += delta
          queueSpeechFromBuffer(speechQueue, false)
          schedulePhraseFlush(generationId, speechQueue)
        },
        onTrace: (trace) => {
          if (responseGenerationRef.current !== generationId) return
          addDebug(`retrieval_ms=${trace?.retrieval_ms || trace?.ms || 0}`)
        },
        onAvatarAction: (plan) => {
          if (responseGenerationRef.current !== generationId) return
          setAvatarPlan(plan || null)
          if (plan?.mood) {
            mood = plan.mood
            setAvatarMood(plan.mood)
          }
          addDebug(`avatar_action=${plan?.movement || plan?.gesture || plan?.mood || 'plan'}`)
        },
        onDone: (done) => {
          if (responseGenerationRef.current !== generationId) return
          if (finalHandled && !done?.answer) return
          finalHandled = true
          const safeAnswer = guardAnswer(done?.answer || fullAnswer).trim()
          fullAnswer = safeAnswer
          retrievedMemories = done?.retrieved_memories || retrievedMemories
          mood = detectAvatarMood(safeAnswer, retrievedMemories)
          if (done?.avatar_action_plan) {
            setAvatarPlan(done.avatar_action_plan)
            if (done.avatar_action_plan.mood) mood = done.avatar_action_plan.mood
          }
          setAvatarMood(mood)
          setLastAiText(safeAnswer)
          addDebug(`stream_done chars=${safeAnswer.length}`)

          if (addMessage) {
            const requestId = done?.request_id || `live_${Date.now()}`
            addMessage('user', transcript, { request_id: requestId })
            addMessage('assistant', safeAnswer, {
              request_id: requestId,
              memory_based: retrievedMemories.length > 0,
              retrieved_memories: retrievedMemories,
              status: 'complete',
            })
          }

          queueSpeechFromBuffer(speechQueue, true)
          if (speechQueue) {
            speechQueue.close()
          } else {
            finishTurn(generationId, mood)
          }
        },
        onError: (err) => {
          if (responseGenerationRef.current !== generationId) return
          if (err?.code === 'CANCELLED') return
          const message = err?.message || 'Live response failed. Try again.'
          addDebug(`stream_error=${message}`)
          setSenderror(message)
          transitionTo(CALL_STATE.ERROR)
          setAvatarState('thoughtful')
          if (speechQueue) {
            try { speechQueue.cancel() } catch {}
          }
          finishTurn(generationId, 'thoughtful')
        },
      })

      if (!result.ok && result.code !== 'CANCELLED' && responseGenerationRef.current === generationId) {
        setSenderror(result.code || 'Stream error')
        transitionTo(CALL_STATE.ERROR)
        finishTurn(generationId, 'thoughtful')
      }
    } catch (e) {
      if (abortController.signal.aborted) return
      if (responseGenerationRef.current !== generationId) return
      addDebug(`stream_exception=${e.message}`)
      setSenderror(e.message || 'Live response failed.')
      transitionTo(CALL_STATE.ERROR)
      finishTurn(generationId, 'thoughtful')
    } finally {
      if (currentAbortRef.current === abortController) {
        currentAbortRef.current = null
      }
      if (!speechQueue && responseGenerationRef.current === generationId) {
        processingRef.current = false
      }
    }
  }

  // ── Proactive AI question ───────────────────────────────────────────────
  async function triggerProactiveQuestion() {
    if (processingRef.current || callStateRef.current !== CALL_STATE.LISTENING) return

    addDebug(`proactive_triggered`)
    transitionTo(CALL_STATE.PROACTIVE)

    try {
      const result = await proactiveAI({
        trigger: 'proactive',
        lastTopic: lastTopicRef.current,
        turnCount: turnCountRef.current,
        companionType: companionRef.current,
      })

      if (result?.ok && result.text) {
        addDebug(`proactive_q="${result.text.slice(0, 60)}"`)
        if (result.mood) setAvatarMood(result.mood)
        await sendTranscriptToChat(result.text, { isProactive: true })
      } else {
        // Fallback to local template
        const fallback = buildProactiveQuestion({
          lastTopic: lastTopicRef.current,
          memories: [],
          companionType: companionRef.current,
          turnCount: turnCountRef.current,
        })
        await sendTranscriptToChat(fallback, { isProactive: true })
      }
    } catch (e) {
      addDebug(`proactive_error=${e.message}`)
      // Fallback
      const fallback = buildProactiveQuestion({
        lastTopic: lastTopicRef.current,
        memories: [],
        companionType: companionRef.current,
        turnCount: turnCountRef.current,
      })
      await sendTranscriptToChat(fallback, { isProactive: true })
    }
  }

  // ── Idle prompt ("where are you baby") ──────────────────────────────────
  async function triggerIdlePrompt() {
    if (processingRef.current) return

    addDebug(`idle_triggered`)
    transitionTo(CALL_STATE.IDLE_PROMPT)

    try {
      const result = await proactiveAI({
        trigger: 'idle',
        lastTopic: lastTopicRef.current,
        turnCount: turnCountRef.current,
        companionType: companionRef.current,
        idleSeconds: idleSeconds,
      })

      if (result?.ok && result.text) {
        addDebug(`idle_prompt="${result.text.slice(0, 60)}"`)
        if (result.mood) setAvatarMood(result.mood)
        await sendTranscriptToChat(result.text, { isIdlePrompt: true })
      } else {
        // Fallback
        const fallback = buildIdlePrompt({
          lastTopic: lastTopicRef.current,
          memories: [],
          companionType: companionRef.current,
        })
        await sendTranscriptToChat(fallback, { isIdlePrompt: true })
      }
    } catch (e) {
      addDebug(`idle_error=${e.message}`)
      const fallback = buildIdlePrompt({
        lastTopic: lastTopicRef.current,
        memories: [],
        companionType: companionRef.current,
      })
      await sendTranscriptToChat(fallback, { isIdlePrompt: true })
    }
  }

  // ── VAD handlers ────────────────────────────────────────────────────────
  function handleSpeechStart() {
    if (callStateRef.current === CALL_STATE.ENDED) return
    lastUserActivityRef.current = Date.now()
    setIdleSeconds(0)

    // Natural interrupt: if AI is speaking or thinking, cancel and switch to user
    if (
      callStateRef.current === CALL_STATE.AI_SPEAKING ||
      callStateRef.current === CALL_STATE.THINKING ||
      callStateRef.current === CALL_STATE.PROACTIVE ||
      callStateRef.current === CALL_STATE.IDLE_PROMPT ||
      processingRef.current
    ) {
      cancelActiveResponse('barge_in')
      transitionTo(CALL_STATE.INTERRUPTED)
      setTimeout(() => {
        if (callStateRef.current === CALL_STATE.INTERRUPTED) {
          transitionTo(CALL_STATE.USER_SPEAKING)
        }
      }, 120)
    } else {
      transitionTo(CALL_STATE.USER_SPEAKING)
    }
    setAvatarState('listening')
  }

  function handleInterimTranscript(text) {
    if (callStateRef.current === CALL_STATE.ENDED) return
    const transcript = String(text || '').replace(/\s+/g, ' ').trim()
    if (!transcript) return
    setPartialText(transcript)
    lastUserActivityRef.current = Date.now()
    setIdleSeconds(0)
    if (callStateRef.current !== CALL_STATE.USER_SPEAKING) {
      transitionTo(CALL_STATE.USER_SPEAKING)
    }
    // Speculative RAG
    if (transcript.length >= 8) {
      const prev = lastSpeculativeTextRef.current
      const delta = Math.abs(transcript.length - prev.length)
      if (delta >= 3 || transcript !== prev) {
        lastSpeculativeTextRef.current = transcript
        if (speculativeRagControllerRef.current) {
          try { speculativeRagControllerRef.current.abort() } catch {}
        }
        const controller = new AbortController()
        speculativeRagControllerRef.current = controller
        speculativeRag({ question: transcript, nResults: 3, signal: controller.signal })
          .then((result) => {
            if (controller.signal.aborted) return
            if (result?.ok && result.count > 0) {
              addDebug(`speculative_rag=${result.count} in ${result.ms}ms`)
            }
          })
          .catch(() => {})
      }
    }
  }

  function handleFinalTranscript(text) {
    if (callStateRef.current === CALL_STATE.ENDED) return
    const transcript = String(text || '').replace(/\s+/g, ' ').trim()
    setPartialText('')
    if (!transcript) {
      transitionTo(CALL_STATE.LISTENING)
      return
    }
    const now = Date.now()
    if (
      transcript.toLowerCase() === lastTranscriptRef.current.text.toLowerCase() &&
      now - lastTranscriptRef.current.at < DUPLICATE_TRANSCRIPT_MS
    ) {
      addDebug('duplicate_transcript_skipped')
      transitionTo(CALL_STATE.LISTENING)
      return
    }
    lastTranscriptRef.current = { text: transcript, at: now }
    sendTranscriptToChat(transcript)
  }

  function handleSpeechError(e) {
    const message = e?.code === 'MIC_PERMISSION_DENIED'
      ? 'Microphone permission is blocked. Allow the mic in the browser and start again.'
      : (e?.message || e?.code || 'Speech recognition failed.')
    addDebug(`speech_error=${message}`)
    setSenderror(message)
    setAvatarState('thoughtful')
    transitionTo(CALL_STATE.ERROR)
  }

  // ── Start/end call ──────────────────────────────────────────────────────
  async function startCall() {
    setSenderror('')
    setLastUserText('')
    setLastAiText('')
    setPartialText('')
    setAvatarPlan(null)
    setDebug([])
    turnCountRef.current = 0
    lastTopicRef.current = ''
    lastUserActivityRef.current = Date.now()
    lastAiSpeakEndRef.current = Date.now()
    transitionTo(CALL_STATE.CONNECTING)

    callSessionRef.current = { token: `call_${Date.now()}`, startedAt: Date.now() }
    const sessionToken = callSessionRef.current.token

    const result = await startVadLiveCall({
      onSpeechStart: () => {
        if (callSessionRef.current?.token !== sessionToken) return
        handleSpeechStart()
      },
      onInterim: (text) => {
        if (callSessionRef.current?.token !== sessionToken) return
        handleInterimTranscript(text)
      },
      onSpeechEnd: (text, meta) => {
        if (callSessionRef.current?.token !== sessionToken) return
        addDebug(`asr_model=${meta?.asr_model || 'unknown'}`)
        handleFinalTranscript(text)
      },
      onError: (e) => {
        if (callSessionRef.current?.token !== sessionToken) return
        handleSpeechError(e)
      },
    })

    if (callSessionRef.current?.token !== sessionToken) return

    if (result.ok) {
      transitionTo(CALL_STATE.LISTENING)
      setAvatarState('listening')
      addDebug('call_started')
    } else {
      transitionTo(CALL_STATE.ERROR)
      const errMsg = result.error === 'not_supported'
        ? 'VAD is not available in this browser. Use Chrome, Edge, or Firefox.'
        : 'Failed to start microphone: ' + (result.error || 'unknown')
      setSenderror(errMsg)
    }
  }

  function endCall() {
    addDebug('end_call')
    cancelActiveResponse('end_call')
    stopVadLiveCall()
    stopSpeaking()
    callSessionRef.current = null
    processingRef.current = false
    setPartialText('')
    transitionTo(CALL_STATE.ENDED)
    setAvatarState('idle')
    setAvatarPlan(null)
    if (idleCheckTimerRef.current) clearInterval(idleCheckTimerRef.current)
    if (proactiveTimerRef.current) clearInterval(proactiveTimerRef.current)
  }

  function sendTyped() {
    const text = typedInput.trim()
    if (!text) return
    setTypedInput('')
    setPartialText('')
    sendTranscriptToChat(text)
  }

  // ── Render ──────────────────────────────────────────────────────────────
  if (!open) return null

  const isRunning = callState !== CALL_STATE.IDLE && callState !== CALL_STATE.ENDED
  const isFemale = companion !== 'male'
  const petName = isFemale ? 'baby' : 'handsome'

  return (
    <div className="live-modal-overlay" role="dialog" aria-modal="true" aria-label="Live Call">
      <div className="live-modal">
        {/* Close button */}
        <button className="live-modal-close" onClick={onClose} aria-label="Close live call">
          ✕
        </button>

        {/* 3D Avatar stage */}
        <div className="live-modal-stage">
          <VirtualCompanion
            companion={companion}
            state={avatarState}
            mood={avatarMood}
            isSpeaking={speaking && !muted}
            avatarPlan={avatarPlan}
            variant="livecall"
          />
          <div className={`live-modal-status ${callState}`}>
            {callState === CALL_STATE.LISTENING && (idleSeconds > 30 ? `💭 Waiting for you, ${petName}...` : '🎤 Listening...')}
            {callState === CALL_STATE.USER_SPEAKING && '🗣️ Hearing you...'}
            {callState === CALL_STATE.THINKING && '⚡ Thinking...'}
            {callState === CALL_STATE.AI_SPEAKING && '💬 Speaking...'}
            {callState === CALL_STATE.INTERRUPTED && '⏹️ Interrupted'}
            {callState === CALL_STATE.PROACTIVE && '💭 Asking you something...'}
            {callState === CALL_STATE.IDLE_PROMPT && '👋 Checking on you...'}
            {callState === CALL_STATE.ENDED && '📴 Call ended'}
            {callState === CALL_STATE.ERROR && '⚠️ Error'}
            {callState === CALL_STATE.IDLE && '📞 Ready to talk'}
            {callState === CALL_STATE.CONNECTING && '🎙️ Connecting...'}
          </div>
        </div>

        {/* Transcript overlay */}
        <div className="live-modal-transcript">
          {partialText && <div className="lm-interim">Hearing: {partialText}</div>}
          {lastUserText && <div className="lm-user">You: {lastUserText}</div>}
          {lastAiText && <div className="lm-ai">Twin: {lastAiText}</div>}
          {senderror && <div className="lm-error">⚠️ {senderror}</div>}
        </div>

        {/* Controls */}
        <div className="live-modal-controls">
          {!isRunning ? (
            <button className="lm-btn lm-btn-primary" onClick={startCall}>
              📞 Start Live Call
            </button>
          ) : (
            <>
              <button className="lm-btn lm-btn-danger" onClick={endCall}>
                📴 End Call
              </button>
              <button className="lm-btn lm-btn-ghost" onClick={() => setMuted(!muted)}>
                {muted ? '🔇 Voice Off' : '🔊 Voice On'}
              </button>
            </>
          )}
        </div>

        {/* Type input (always available during call) */}
        {isRunning && (
          <div className="live-modal-input-row">
            <input
              ref={typedRef}
              className="lm-input"
              placeholder={`Type to ${petName}...`}
              value={typedInput}
              onChange={e => setTypedInput(e.target.value)}
              onKeyDown={e => {
                if (e.key === 'Enter' && !e.shiftKey) {
                  e.preventDefault()
                  sendTyped()
                }
              }}
            />
            <button className="lm-btn lm-btn-send" onClick={sendTyped} disabled={!typedInput.trim()}>
              Send
            </button>
          </div>
        )}

        {/* Debug toggle */}
        <div className="live-modal-debug-toggle" onClick={() => setShowDebug(!showDebug)}>
          {showDebug ? '🔽 Hide' : '▶ Debug'}
        </div>
        {showDebug && (
          <div className="live-modal-debug">
            <div>State: {callState} | Idle: {idleSeconds}s | Turns: {turnCountRef.current}</div>
            <div>Topic: {lastTopicRef.current || '(none)'}</div>
            <div className="debug-log">{debug.map((d, i) => <div key={i}><span className="debug-t">{d.t}</span> {d.msg}</div>)}</div>
          </div>
        )}
      </div>
    </div>
  )
}
