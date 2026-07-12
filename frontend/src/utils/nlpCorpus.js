/**
 * NLP Corpus Utility — Enhances AI chat with casual dialogue patterns
 *
 * Uses the nlp-corpus package (50,000+ text samples from NUS SMS Corpus
 * and Friends TV show transcripts) to:
 *   - Detect casual/slang language patterns
 *   - Provide example responses for training context
 *   - Improve human-like conversational parsing
 *
 * The corpus is loaded lazily on first use to avoid blocking startup.
 */

import nlpCorpus from 'nlp-corpus'

// Lazy-loaded corpus cache
let _allTexts = null
let _casualPatterns = null

/**
 * Common casual/slang patterns from SMS and TV dialogue
 */
const CASUAL_MARKERS = [
  /\b(lol|lmao|rofl|omg|idk|tbh|smh|fyi|btw|imo|imho)\b/i,
  /\b(yeah|yep|nope|yup|nah|haha|hehe|wow|ouch|oof)\b/i,
  /\b(gonna|wanna|gotta|kinda|sorta|dunno)\b/i,
  /\b(hey|hi|yo|sup|what's up|wassup)\b/i,
  /\b(thanks|thx|ty|pls|plz)\b/i,
  /\b(love|lol|haha|funny|cute|adorable)\b/i,
  /[!]{2,}/,
  /\?{2,}/,
  /\.{3,}/,
]

/**
 * Detect if a message contains casual/slang patterns
 */
export function isCasualMessage(text) {
  if (!text || typeof text !== 'string') return false
  return CASUAL_MARKERS.some((re) => re.test(text))
}

/**
 * Get casual dialogue examples from the corpus
 * Used to provide context for the LLM to generate more natural responses
 */
export function getCasualExamples(count = 5) {
  try {
    const samples = nlpCorpus.random(count)
    return samples.filter((s) => typeof s === 'string' && s.length > 10 && s.length < 200)
  } catch (err) {
    console.warn('[nlpCorpus] Failed to get casual examples:', err)
    return []
  }
}

/**
 * Get a batch of texts from the corpus for context enrichment
 */
export function getCorpusBatch(count = 10) {
  try {
    if (_allTexts === null) {
      _allTexts = nlpCorpus.some(count * 2)
    }
    return _allTexts.slice(0, count)
  } catch (err) {
    console.warn('[nlpCorpus] Failed to get corpus batch:', err)
    return []
  }
}

/**
 * Analyze message style and return metadata for the LLM
 */
export function analyzeMessageStyle(text) {
  const isCasual = isCasualMessage(text)
  const hasEmoji = /[\u{1F600}-\u{1F64F}]|[\u{1F300}-\u{1F5FF}]|[\u{1F680}-\u{1F6FF}]/u.test(text)
  const isQuestion = /\?/.test(text)
  const isExclamation = /!/.test(text)
  const wordCount = text ? text.split(/\s+/).filter(Boolean).length : 0

  let style = 'neutral'
  if (isCasual && hasEmoji) style = 'casual_warm'
  else if (isCasual) style = 'casual'
  else if (hasEmoji) style = 'warm'
  else if (isQuestion) style = 'inquisitive'
  else if (isExclamation) style = 'enthusiastic'

  return {
    isCasual,
    hasEmoji,
    isQuestion,
    isExclamation,
    wordCount,
    style,
  }
}

/**
 * Build a style hint string for the LLM prompt
 */
export function buildStyleHint(text) {
  const analysis = analyzeMessageStyle(text)
  const hints = []

  if (analysis.isCasual) hints.push('casual tone')
  if (analysis.hasEmoji) hints.push('emoji-friendly')
  if (analysis.isQuestion) hints.push('answer naturally')
  if (analysis.wordCount < 5) hints.push('keep response brief')
  if (analysis.wordCount > 30) hints.push('detailed response ok')

  return hints.length > 0 ? hints.join(', ') : 'natural conversational'
}

/**
 * Get corpus statistics
 */
export function getCorpusStats() {
  try {
    const samples = nlpCorpus.some(100)
    const avgLength = samples.reduce((sum, s) => sum + (s?.length || 0), 0) / samples.length
    return {
      available: true,
      sampleSize: samples.length,
      avgSampleLength: Math.round(avgLength),
      totalDocs: 100, // nlp-corpus has 100 doc files
    }
  } catch (err) {
    return {
      available: false,
      error: err.message,
    }
  }
}

export default {
  isCasualMessage,
  getCasualExamples,
  getCorpusBatch,
  analyzeMessageStyle,
  buildStyleHint,
  getCorpusStats,
}
