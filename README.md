## OpenAI Realtime Voice Agent (Separate Project)

Low-latency voice agent using OpenAI Realtime (audio in/out), with minimal UI and RAG.

### How it works
- Browser captures mic (WebAudio) → streams PCM16 frames over WS to this server.
- Server opens one WebSocket to OpenAI Realtime (`OPENAI_REALTIME_MODEL`) and forwards audio frames directly.
- OpenAI Realtime handles ASR + LLM + TTS in a single session and streams audio back; server relays frames to the browser for playback.
- Guidelines: you can upload `.md` files; they’re embedded into `rag_index.json` and can be used by your prompts/policies.

### Setup
1) Create `.env` in this folder:
```
OPENAI_API_KEY=sk-...
OPENAI_REALTIME_MODEL=gpt-4o-realtime-preview
PORT=9090
```

2) Install deps:
```
npm install
```

3) (Optional) Add `.md` files into `guidelines/` and build index:
```
npm run index
```

4) Start:
```
npm start
```

Open `http://localhost:9090` and click Start.

### Files
- `server.js`: static server, RAG endpoints, WS bridge to OpenAI Realtime
- `static/index.html`, `static/client.js`: minimal UI (guidelines, start/stop, live stage)
- `scripts/rag_index.js`: embeddings → `rag_index.json`
- `guidelines/`: put your `.md` files here (a `.keep` file ensures the folder exists)

### Notes
- Audio path is not delayed by UI/status updates; events are passive.
- You can adapt prompts/policies inside `server.js` to incorporate retrieved KB snippets per utterance if desired.


