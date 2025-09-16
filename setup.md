## Setup & Run (OpenAI Realtime project)

1) Create `.env` in this folder (copy and fill from below):
```
OPENAI_API_KEY=sk-...
OPENAI_REALTIME_MODEL=gpt-4o-realtime-preview
PORT=9090
```

2) Install dependencies
```
npm install
```

3) Add guidelines (optional)
- Put `.md` or `.txt` files into `guidelines/`
- Build index:
```
npm run index
```

4) Start the server
```
npm start
```

Open `http://localhost:9090`, click Start, speak, and observe transcript/stages.

Notes
- The server opens a single OpenAI Realtime WS session and forwards raw PCM frames from your mic.
- UI events (`stage`) are passive and do not add latency.
- Uploaded guidelines are embedded and stored in `rag_index.json` for retrieval during the call.


