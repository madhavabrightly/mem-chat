# Memory Twin AI

**AMD Developer Hackathon 2026 — Track 3: Unicorn / Open Innovation**

An AI-powered digital memory twin that stores fictional personal memories, retrieves relevant ones via embeddings and RAG, generates warm human-like responses, and provides real-time voice calls with VAD+ASR+TTS — all running on **AMD ROCm** compute.

**Live demo:** https://deranged-applaud-sloppy.ngrok-free.dev

**GitHub:** https://github.com/madhavabrightly/mem-chat

---

## Innovation Features

### 1. Memory Atlas (Timeline View)
A visual timeline page that groups fictional memories by life category (Childhood, Family, Career, Advice, Faith & Kindness, Humor). Each memory card shows category, emotion, tags, and the full story text.

### 2. Explainable RAG Panel
Every chat response includes a transparent "How This Answer Was Generated" panel showing:
- Your question
- Embedding model used (Qwen3-Embedding-0.6B)
- Vector database (ChromaDB with cosine similarity)
- Top 3 retrieved memories with relevance scores
- Final LLM model used (Qwen2.5-7B-Instruct)
- Retrieval time, generation time, and total time in milliseconds

### 3. Real-Time Voice Call Pipeline
Full live call with VAD detection → SenseVoice ASR → /chat RAG → TTS speech → avatar reaction:
- **VAD + Backend ASR pipeline** (`vadLiveCall.js`) — combines `@ricky0123/vad-web` browser-side voice activity detection with backend SenseVoiceSmall ASR for reliable transcription in all browsers (Chrome, Edge, Firefox, Safari)
- Audio validation (minimum samples, non-silent check) prevents misfires
- AbortController cancellation for every stage (VAD, ASR, chat, TTS)
- Explicit state machine (8 states: idle → initializing → listening → speech_detected → transcribing → paused → stopping → error)
- **Natural barge-in**: VAD runs continuously during AI response — when user speaks, TTS stops immediately and switches to listening mode (feels like a real phone call)
- Session isolation: each call gets a unique session token; results from old calls never affect active calls
- TTS watchdog: 15-second timeout prevents stuck speech from blocking the pipeline
- Proactive AI: asks contextual questions every 45s of silence, "where are you baby" after 5min idle

### 4. Consent & Safety Guardrail
A clear ethical notice displayed prominently:
> "Memory Twin AI is a consent-based digital memory simulation. It does not claim to be a real person. It answers only from stored fictional memories. No real personal data is used."

### 5. AMD Compute Proof Page
A dedicated page that fetches `/compute-status` and displays:
- Device name, Torch version, ROCm/CUDA availability
- LLM model, Embedding model, TTS model, ASR model
- Model cache path, ChromaDB path
- **"Copy Proof Text"** button — copies formatted AMD compute proof to clipboard

### 6. Hackathon Demo Mode
Runs 3 preset questions sequentially:
1. *"What advice would you give me?"*
2. *"Tell me about your childhood."*
3. *"What made you proud?"*

Each step shows: AI answer, retrieved memories, AMD compute status, and timing.

### 7. Reliable Memory Saving
Memory detection in chat ("remember that...", "my favorite...") now follows a guaranteed path:
1. Detect memory intent
2. Validate extracted memory (dangerous input rejection via regex patterns)
3. Call POST /memories API
4. Wait for backend persistence confirmation with `memory_id`
5. Incremental ChromaDB upsert (no full rebuild)
6. Display confirmed "Memory saved" with ID
7. On failure: display "Memory was not saved. Retry."

### 8. Retry with Full Context Preservation
Every failed message stores a complete `retry_payload` including:
- Original question text
- Request ID
- Companion selection
- History snapshot
- Temporary context reference

The Retry button calls `retryMessage(messageId)` which resends the original payload — never the cleared input field.

### 9. NLP Corpus Style Intelligence
The companion adapts its speaking style based on casual dialogue patterns from the `nlp-corpus` dataset:
- Detects casual markers (contractions, slang, informal phrases)
- Builds a `style_hint` that guides the LLM to match the user's tone
- Warm, natural responses that feel like talking to a close friend

### 10. Summarise Command
Say "summarise", "summarize", "recap", "tldr", or "catch me up" to get:
- **Normal chat**: structured summary of recent turns + relevant memories + LLM-generated recap
- **Imported WhatsApp/JSON**: speaker breakdown, key moments, natural summary of the conversation
- Works with both active session memory and imported chat history

---

## Recent Updates

- **Live Call Fix**: Switched from unreliable browser `SpeechRecognition` to VAD + backend ASR pipeline. Works in all browsers, supports natural barge-in interrupt.
- **Summarise Command**: Added "summarise" / "recap" / "tldr" detection for both normal chats and imported WhatsApp conversations.
- **NLP Corpus Integration**: Added casual dialogue intelligence via `nlp-corpus` for warmer, more natural responses.
- **GitHub Push**: Code now available at https://github.com/madhavabrightly/twin-ai

---

## Why This Is Original

"The originality of Memory Twin AI is not training a new foundation model; it is the consent-aware memory architecture, explainable RAG flow, emotional memory interface, real-time voice pipeline, and AMD-powered inference pipeline."

---

## WhatsApp-style Memory Chat

User messages and AI replies are displayed like a modern messenger:
- User messages appear as green bubbles on the right
- AI responses appear as white bubbles on the left with companion avatar
- Each message shows a formatted timestamp (from stored `created_at`)
- Typing indicator with animated dots while backend generates
- "based on memories" badge only when memories were actually retrieved
- Error bubbles include a Retry button
- Imported files validate size (5MB max), character count (50K max), chunk count (200 max)

---

## 3D Live Companion (Three.js)

The app includes a real-time 3D anime-style companion powered by Three.js + React Three Fiber:
- **434 KB optimized GLB** model with full bone rig
- **Choose companion:** Select Male or Female before starting (persists in localStorage)
- **Door opening animation:** Companion enters through an animated door
- **Reactive states:** idle, listening, thinking (with particle effects), speaking (with mouth animation), greeting, emotional reactions
- **Browser TTS** with gender-specific voice selection:
  - Male: pitch 0.92, rate 0.88
  - Female: pitch 1.08, rate 0.94
- **Mute/Replay/Stop controls** in LiveAvatarPanel
- **Mood detection:** Companion reacts based on memory context:
  - Humor → funny expression
  - Career → proud expression
  - Advice → thoughtful expression
  - Faith & Kindness → kind expression
  - Otherwise → calm/warm expression
- **Avatar Action Director:** Qwen3-0.6B refines gesture plans while speech plays

---

## Models

All 9 models downloaded and loadable from ModelScope/HuggingFace. Total ~16 GB on disk, all running locally on AMD ROCm:

| Key | Model | Size | Source | Purpose |
|-----|-------|------|--------|---------|
| **llm** | [Qwen/Qwen2.5-7B-Instruct](https://huggingface.co/Qwen/Qwen2.5-7B-Instruct) | ~4 GB | HuggingFace | Main chat LLM — Flash Attention 2, bfloat16, KV cache |
| **embedding** | [Qwen/Qwen3-Embedding-0.6B](https://huggingface.co/Qwen/Qwen3-Embedding-0.6B) | ~0.6 GB | HuggingFace | 1024-dim normalized embeddings for RAG |
| **tts** | [iic/CosyVoice-300M](https://www.modelscope.cn/models/iic/CosyVoice-300M) | ~1.5 GB | ModelScope | Synthetic companion speech (v1) |
| **tts2** | [iic/CosyVoice2-0.5B](https://www.modelscope.cn/models/iic/CosyVoice2-0.5B) | ~2 GB | ModelScope | Enhanced TTS with better prosody |
| **asr** | [iic/SenseVoiceSmall](https://www.modelscope.cn/models/iic/SenseVoiceSmall) | ~0.5 GB | ModelScope | Multilingual voice transcription (zh/en/ja/ko/yue) |
| **reranker** | [Qwen/Qwen3-Reranker-0.6B](https://huggingface.co/Qwen/Qwen3-Reranker-0.6B) | ~0.6 GB | HuggingFace | Re-ranks top-k retrieved memories for precision |
| **emotion** | [iic/emotion2vec_plus_large](https://www.modelscope.cn/models/iic/emotion2vec_plus_large) | ~2 GB | ModelScope | Detects emotion from voice/audio |
| **avatar_action** | [Qwen/Qwen3-0.6B](https://huggingface.co/Qwen/Qwen3-0.6B) | ~1.6 GB | HuggingFace | Directs avatar gestures/actions from text |
| **avatar_video** | [AI-ModelScope/MuseTalk](https://www.modelscope.cn/models/AI-ModelScope/MuseTalk) | ~3.4 GB | ModelScope | Lip-sync avatar video generation |

**Model storage:** All models are stored **outside** the repo in `/workspace/memory_twin_models/` (excluded via `.gitignore`). Download scripts in `backend/scripts/` handle automatic fetching from ModelScope/HuggingFace.

**AMD ROCm optimizations:**
- `attn_implementation="flash_attention_2"` for LLM
- `torch_dtype=torch.bfloat16` for all transformer models
- `aiter` backend for ROCm-accelerated attention
- KV cache enabled for fast multi-turn chat
- Models loaded once at startup, kept warm in VRAM (51 GB total available)

---

## Datasets

**The datasets are NOT used to train the model.** They serve as the **Memory Vault** — collections of fictional memories and dialogue patterns that the system retrieves from via RAG and uses for style intelligence.

### Primary Dataset: Memory Vault (`memories.json`)

A custom-curated dataset of **18 fictional personal memories** across 10 life categories:

| Category | Count | Example |
|----------|-------|---------|
| Childhood | 2 | Learning to ride a bike, first day of school |
| Family | 3 | Sunday dinners at Grandma's, family traditions |
| Career | 2 | The promotion that almost wasn't, first job interview |
| Advice | 2 | Advice under the stars, grandfather's wisdom |
| Faith & Kindness | 2 | Acts of kindness, spiritual moments |
| Humor | 2 | Funny family stories, embarrassing moments |
| Personal | 2 | Personal reflections, life lessons |
| Identity | 1 | Self-identity statements |
| Explicit facts | 1 | Verifiable personal facts |
| Rules | 1 | Behavioral rules/preferences |

Each memory has: `memory_id`, `title`, `category`, `text`, `emotion`, `tags`, `source`, `created_at`.

**Location:** `backend/data/memories.json` (embedded into ChromaDB on startup)

### Secondary Datasets

| Dataset | Role | Usage |
|---------|------|-------|
| `memories.json` (custom) | **Primary Memory Vault** | Embedded into ChromaDB for RAG retrieval |
| Imported WhatsApp/JSON files | **Temporary Context** | sessionStorage, bounded & validated |
| `nlp-corpus` (casual dialogue) | **Style Intelligence** | Detects casual markers → builds `style_hint` for LLM tone matching |
| WhatsApp export parser | **Conversation Import** | Parses `_chat.txt` files → extracts messages → indexes in ChromaDB |

### Dataset Statistics

- **18 memories** in primary vault (10 categories)
- **246 lines** of structured JSON
- **~5 KB** total memory text
- **1024-dim** embeddings per memory (Qwen3-Embedding-0.6B)
- **Cosine similarity** for retrieval (HNSW index, tuned parameters)
- **Top-k=6** default retrieval, re-ranked by Qwen3-Reranker-0.6B

### Data Flow

```
memories.json (18 fictional memories)
    ↓
Qwen3-Embedding-0.6B → 1024-dim vectors
    ↓
ChromaDB (cosine, HNSW)
    ↓
User query → embed → top-k=6 retrieve → rerank → top-3
    ↓
Qwen2.5-7B-Instruct (with style_hint from nlp-corpus)
    ↓
Warm, contextual response
```

---

## Architecture

```
User text or voice
    ↓
Input validation (sanitize, reject injection)
    ↓
Optional memory-save detection (auto_memory_extractor)
    ↓
VAD detection (@ricky0123/vad-web) — vadLiveCall.js pipeline
    ↓
Audio validation (min samples, non-silent check)
    ↓
SenseVoice ASR (backend /asr/transcribe)
    ↓
Fast route classification (greeting / memory / exact / app-identity / summarise)
    ↓
Hybrid retrieval (BM25 + dense embeddings + RRF fusion)
    ↓
ChromaDB cosine search (HNSW, ef_search=100, ef_construction=200)
    ↓
Optional reranker (Qwen3-Reranker-0.6B)
    ↓
Qwen2.5-7B-Instruct response generation (with style_hint from nlp-corpus)
    ↓
Language guard (English-only enforcement)
    ↓
Safe response guard (fallback_answer.py)
    ↓
Avatar mood + animation plan (avatar_director.py)
    ↓
Browser TTS ↔ backend CosyVoice TTS
    ↓
Return safely to listening / idle
    ↓
(VAD continues running → barge-in if user speaks during TTS)
```

### Backend Concurrency

```
asyncio event loop
  ├── Semaphore(1) — LLM generation
  ├── Semaphore(1) — Embedding computation
  ├── Semaphore(1) — ASR transcription
  ├── Semaphore(1) — TTS synthesis
  └── ThreadPoolExecutor(4) — blocking LLM calls
```

### Error Handling

Structured error codes returned from every endpoint:
- `CHAT_TIMEOUT` (retryable), `CHAT_CANCELLED`, `BACKEND_UNREACHABLE`
- `ASR_UNAVAILABLE`, `ASR_TIMEOUT`, `ASR_CANCELLED`
- `TTS_UNAVAILABLE`, `TTS_CANCELLED`
- `MEMORY_SAVE_FAILED` (retryable), `MEMORY_VALIDATION_FAILED`
- `MODEL_UNAVAILABLE` (retryable), `RETRIEVAL_FAILED` (retryable)
- `QUEUE_FULL`, `INTERNAL_ERROR` (retryable)

---

## AMD Compute

```text
Torch Version: 2.9.1+gitff65f5b
ROCm Version: ROCm (AMD)
GPU Available: True
Device: AMD Radeon Graphics
LLM Model: Qwen/Qwen2.5-7B-Instruct
Embedding Model: Qwen/Qwen3-Embedding-0.6B
TTS Model: iic/CosyVoice-300M
ASR Model: iic/SenseVoiceSmall
Model Cache: /workspace/memory_twin_models
ChromaDB Path: /workspace/memory_twin_chroma
```

Evidence endpoints:
- `GET /compute-status` — full JSON device report
- `GET /compute` — alias for the same endpoint
- Every `/chat` response includes `compute_status`

---

## Project Structure

```
projects/ai-chat/
├── backend/
│   ├── app.py                          # FastAPI entry (all endpoints)
│   ├── config.py                       # Model IDs, paths, feature toggles
│   ├── core/
│   │   ├── service_container.py        # Singleton DI container
│   │   ├── lru_cache.py                # Thread-safe LRU with TTL
│   │   └── lifespan.py                 # Startup/shutdown lifecycle
│   ├── models/
│   │   ├── model_registry.py           # Path detection for all 9 models
│   │   ├── llm_loader.py               # Qwen2.5-7B-Instruct (flash_attn2, bf16)
│   │   ├── embedding_loader.py         # Qwen3-Embedding-0.6B (SentenceTransformer)
│   │   ├── tts_loader.py               # CosyVoice-300M
│   │   ├── tts_service.py              # CosyVoice2 service
│   │   ├── asr_loader.py               # SenseVoiceSmall (FunASR)
│   │   ├── avatar_video_loader.py      # MuseTalk
│   │   └── emotion_service.py          # emotion2vec + text heuristics
│   ├── services/
│   │   ├── auto_memory_extractor.py    # Inline memory extraction from chat
│   │   ├── avatar_director.py          # Mood → expression/gesture planner
│   │   ├── companion_profile.py        # Male/female companion configs
│   │   ├── conversation_memory.py      # Sliding-window history trimmer
│   │   ├── fallback_answer.py          # Safe fallback answers
│   │   ├── fast_query_router.py        # Deterministic route classification
│   │   ├── language_guard.py           # English-only enforcement
│   │   ├── memory_importer.py          # WhatsApp/JSON → SQLite + Chroma
│   │   ├── reranker_service.py         # Qwen3-Reranker
│   │   ├── streaming_llm_service.py    # SSE streaming LLM
│   │   ├── style_profile_builder.py    # Companion style profiles
│   │   └── voice_router.py             # TTS routing: v2 → v1 → browser
│   ├── rag/
│   │   ├── memory_store.py             # ChromaDB (cosine, HNSW, upsert)
│   │   ├── retriever.py               # Hybrid (dense+BM25+RRF)
│   │   ├── question_classifier.py      # 7-category classifier
│   │   ├── answer_classifier.py        # EXACT/INFERENCE/UNKNOWN
│   │   ├── source_cards.py            # Verbatim source card builder
│   │   ├── temporal_retriever.py       # Date-filtered retrieval
│   │   └── query_transform.py         # HyDE + RRF fusion
│   ├── utils/
│   │   ├── compute_status.py           # AMD/ROCm status reporter
│   │   └── logging_config.py          # JSON/plain logging config
│   ├── tests/
│   │   ├── test_app_concurrency.py     # Error codes, semaphores, lifecycle
│   │   └── test_memory_truth_contract.py # 731-line comprehensive test suite
│   └── scripts/
│       ├── download_selected_models.py
│       ├── download_upgrade_models.py
│       ├── download_avatar_action_model.py
│       └── verify_selected_models.py
├── frontend/
│   ├── src/
│   │   ├── App.jsx                    # Root with 7 routes + companion panel
│   │   ├── context/ChatContext.jsx    # Persistent messages via localStorage
│   │   ├── api/
│   │   │   ├── memoryApi.js           # requestJson helper, SSE streaming, saveMemory
│   │   │   └── asrApi.js              # ASR transcription client
│   │   ├── avatar/
│   │   │   ├── VirtualCompanion.jsx   # Three.js 3D companion
│   │   │   ├── AvatarController.js    # GLB pose controller
│   │   │   ├── LipSyncController.js   # Audio-reactive lip sync
│   │   │   ├── FacialController.js    # Expression blending
│   │   │   └── ProceduralRigController.js # Procedural bone animation
│   │   ├── components/ (18 total)
│   │   │   ├── ChatScreen.jsx         # WhatsApp-style chat with retry, import, memory save
│   │   │   ├── LiveCallScreen.jsx     # VAD → ASR → /chat → TTS state machine
│   │   │   ├── AnimeAvatarStage.jsx   # SVG 2D companion (fallback)
│   │   │   ├── LiveAvatarPanel.jsx    # Right sidebar with companion, controls, engine status
│   │   │   ├── CompanionSelector.jsx  # Male/female selection cards
│   │   │   ├── VoiceSelector.jsx      # Voice dropdown
│   │   │   ├── MemoryVault.jsx        # Memory card browser
│   │   │   ├── MemoryAtlas.jsx        # Timeline grouped by category
│   │   │   ├── AMDProof.jsx           # Compute proof with copy-to-clipboard
│   │   │   ├── AMDComputeStatus.jsx   # Mini compute status panel
│   │   │   ├── HackathonDemo.jsx      # 3-question automated demo
│   │   │   ├── RAGTracePanel.jsx      # Explainable RAG panel
│   │   │   ├── ImportMemory.jsx       # Per-message file import
│   │   │   └── GlowingOrb.jsx         # Decorative animated orb
│   │   └── utils/
│   │       ├── voiceEngine.js         # Browser TTS with op IDs, watchdog, reactive state
│   │       ├── vadRecorder.js          # VAD with state machine, session tokens, audio validation
│   │       ├── vadLiveCall.js          # VAD + backend ASR pipeline (live call)
│   │       ├── liveSpeechRecognition.js # Browser SpeechRecognition fallback
│   │       ├── activeTranscriber.js    # Mutual exclusion: VAD ↔ browser SR
│   │       ├── nlpCorpus.js            # NLP corpus style intelligence
│   │       ├── avatarMood.js          # Mood inference from answer
│   │       ├── avatarActionPlan.js    # Avatar action plan generator
│   │       ├── memoryDetector.js      # Memory save intent detection
│   │       ├── importParser.js        # WhatsApp TXT/JSON parser
│   │       ├── tempImportStore.js     # sessionStorage wrapper
│   │       └── languageGuard.js       # English-only safety net
│   └── styles.css                     # Warm premium UI
├── scripts/
│   └── deploy_cloud.sh                # Production deployment script
├── README.md
├── PROJECT_GUIDE.md
└── .gitignore
```

---

## Setup Instructions

### Prerequisites
- Python 3.10+
- Node.js 18+
- AMD GPU with ROCm recommended (CPU fallback available)

### 1. Clone & Install

```bash
git clone https://github.com/madhavabrightly/ai-chat.git
cd projects/ai-chat

# Backend
pip install -r backend/requirements.txt

# Frontend
cd frontend
NODE_ENV=development npm install
```

### 2. Download Models

```bash
# Core models (LLM, embedding, TTS, ASR, avatar action, MuseTalk)
python backend/scripts/download_selected_models.py

# Upgrade models (reranker, emotion, CosyVoice2)
python backend/scripts/download_upgrade_models.py

# Optional: avatar action director
python backend/scripts/download_avatar_action_model.py
```

### 3. Run

```bash
# Terminal 1: Backend
cd /workspace/projects/ai-chat/backend
python -m uvicorn app:app --host 0.0.0.0 --port 8000

# Terminal 2: Frontend
cd /workspace/projects/ai-chat/frontend
npm run dev -- --host 0.0.0.0 --port 3090
```

Open **http://localhost:3090** in your browser.

### 4. Public Tunnel (for sharing)

```bash
cloudflared tunnel --url http://127.0.0.1:3090 --no-tls-verify
```

---

## Tests

### Frontend (120 tests, 8 files)

```bash
cd /workspace/projects/ai-chat/frontend
NODE_ENV=development npx vitest run
```

| Test File | Tests | Coverage |
|-----------|-------|----------|
| memoryApi.test.js | 15 | requestJson, error handling, cancellation |
| ChatContext.test.jsx | 12 | CRUD, persistence, validation, retry payloads |
| voiceEngine.test.js | 17 | op IDs, callbacks, cancel, subscriptions |
| vadRecorder.test.js | 13 | state machine, session isolation, stale callbacks |
| vadLiveCall.test.js | 21 | VAD + backend ASR pipeline, barge-in, session tokens |
| liveSpeechRecognition.test.js | 19 | support detection, state machine, callbacks |
| activeTranscriber.test.js | 22 | mutual exclusion, pause/resume, subscriptions |
| VirtualCompanion.test.jsx | 1 | 3D avatar rendering |

### Backend

```bash
cd /workspace/projects/ai-chat
python -m pytest backend/tests/test_app_concurrency.py -v
python -m pytest backend/tests/test_memory_truth_contract.py -v
python -m pytest backend/tests/test_avatar_director.py -v
```

---

## API Endpoints

| Method | Path | Description |
|--------|------|-------------|
| GET | /health | Liveness probe |
| GET | /compute-status | AMD ROCm device report |
| GET | /compute | Alias for compute-status |
| GET | /memories | List all memories |
| POST | /memories | Save a new memory (validated, atomic write, incremental ChromaDB) |
| POST | /chat | RAG chat (async, semaphore-guarded, timeout 45s) |
| POST | /chat/stream | SSE streaming chat |
| POST | /asr/transcribe | Transcribe audio blob with SenseVoiceSmall |
| POST | /reload-memory | Rebuild ChromaDB index |
| POST | /memory/import/preview | Upload file → parse → preview |
| GET | /session/recent | Recent session turns |
| GET | /session/context | Recent session context string |
| POST | /session/clear | Clear session memory |
| GET | /session/stats | Session memory statistics |
| GET | /{full_path:path} | SPA fallback (serves frontend) |

---

## Key Architecture Decisions

- **No model training** — pre-trained models used as-is. Innovation is in the RAG architecture, real-time voice pipeline, consent-aware design, and AMD-powered inference.
- **VAD + SenseVoice ASR pipeline** — `vadLiveCall.js` combines `@ricky0123/vad-web` browser-side VAD with backend SenseVoiceSmall ASR. Works reliably in all browsers (Chrome, Edge, Firefox, Safari) unlike browser `SpeechRecognition` which has a 60s timeout and Firefox/Safari incompatibility.
- **Natural barge-in** — VAD runs continuously during AI response. When user speaks, `onSpeechStart` fires → `cancelActiveResponse('barge_in')` stops TTS immediately and switches to listening mode.
- **State machine for live call** — explicit 8-state state machine (idle → initializing → listening → speech_detected → transcribing → paused → stopping → error) prevents race conditions, stale closures, and resource leaks.
- **Session tokens** — every VAD instance, ASR request, chat request, and TTS operation gets a unique token ensuring old callbacks never affect current state.
- **Incremental ChromaDB** — saves use `upsert()` (idempotent) and bump memory version, no full rebuild.
- **TTS watchdog** — 15-second timeout per utterance chunk prevents stuck speech from blocking the voice pipeline.
- **SVG + Three.js hybrid** — SVG anime companion as instant fallback, Three.js 3D GLB for rich animation when available.
- **NLP corpus style intelligence** — `nlpCorpus.js` detects casual dialogue patterns and builds a `style_hint` that guides the LLM to match the user's tone for warmer, more natural responses.
- **Summarise command** — detects "summarise", "recap", "tldr", "catch me up" keywords and generates structured summaries for both normal chats and imported WhatsApp conversations.

---

## License

MIT — Open Innovation for the AMD Developer Hackathon 2026
