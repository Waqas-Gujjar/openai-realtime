import 'dotenv/config';
import fs from 'fs';
import http from 'http';
import WebSocket, { WebSocketServer } from 'ws';
import fetch from 'node-fetch';

const PORT = parseInt(process.env.PORT) || 9090;

// Validate environment variables
if (!process.env.OPENAI_API_KEY) {
  console.error('ERROR: OPENAI_API_KEY environment variable is required');
  console.error('Please create a .env file with: OPENAI_API_KEY=your_api_key_here');
  process.exit(1);
}

console.log('Environment check:');
console.log('- OpenAI API Key:', process.env.OPENAI_API_KEY ? 'Set ✓' : 'Missing ✗');
console.log('- Model:', process.env.OPENAI_REALTIME_MODEL || 'gpt-4o-realtime-preview');
console.log('- Port:', PORT);

// RAG helpers
function cosineSimilarity(a, b) { let d=0,na=0,nb=0; const n=Math.min(a.length,b.length); for(let i=0;i<n;i++){d+=a[i]*b[i];na+=a[i]*a[i];nb+=b[i]*b[i];} return d/(Math.sqrt(na)*Math.sqrt(nb)+1e-8); }
async function embed(text){ const r=await fetch('https://api.openai.com/v1/embeddings',{method:'POST',headers:{'Authorization':`Bearer ${process.env.OPENAI_API_KEY}`,'Content-Type':'application/json'},body:JSON.stringify({model:'text-embedding-3-large',input:text})}); if(!r.ok) throw new Error(await r.text()); const j=await r.json(); return j.data[0].embedding; }
function loadIndex(){ try{ return JSON.parse(fs.readFileSync('rag_index.json','utf8')).entries;}catch{return[];} }

async function retrieveContext(q,k=3){ const idx=loadIndex(); if(!idx.length) return []; const qEmb=await embed(q); return idx.map(e=>({...e,score:cosineSimilarity(qEmb,e.embedding)})).sort((a,b)=>b.score-a.score).slice(0,k); }

// Minimal static server
const server = http.createServer((req,res)=>{
  if(req.method==='GET' && req.url==='/') { res.writeHead(200,{'Content-Type':'text/html'}); return res.end(fs.readFileSync('static/index.html')); }
  if(req.method==='GET' && req.url==='/client.js'){ res.writeHead(200,{'Content-Type':'application/javascript'}); return res.end(fs.readFileSync('static/client.js')); }
  if(req.method==='GET' && req.url==='/api/guidelines'){ const entries=loadIndex().map(e=>({id:e.id,title:e.title})); res.writeHead(200,{'Content-Type':'application/json'}); return res.end(JSON.stringify({guidelines:entries})); }
  if(req.method==='POST' && req.url==='/api/guidelines'){ let body=''; req.on('data',c=>body+=c); req.on('end', async()=>{ try{ const j=JSON.parse(body||'{}'); const title=(j.title||'guideline.md').replace(/[^a-z0-9_\-\.]/gi,'_'); const content=j.content||''; fs.mkdirSync('guidelines',{recursive:true}); fs.writeFileSync(`guidelines/${title}`,content,'utf8'); const emb=await embed(content); const entries=loadIndex(); const i=entries.findIndex(e=>e.id===title); if(i>=0) entries[i]={id:title,title,content,embedding:emb}; else entries.push({id:title,title,content,embedding:emb}); fs.writeFileSync('rag_index.json',JSON.stringify({entries},null,2)); res.writeHead(200,{'Content-Type':'application/json'}); res.end(JSON.stringify({ok:true,saved:{id:title,title}})); } catch(e){ res.writeHead(400,{'Content-Type':'application/json'}); res.end(JSON.stringify({ok:false,error:e.message})); } }); return; }
  res.writeHead(404); res.end();
});

// WS: Browser <-> Our server <-> OpenAI Realtime WS (audio in/out)
const wss = new WebSocketServer({ server, path: '/ws' });

wss.on('connection', async (client) => {
  let oa = null; // OpenAI Realtime WS
  let sampleRate = 24000; // OpenAI Realtime prefers 24kHz
  let isConnected = false;
  let keepAliveInterval = null;
  let lastResponseTime = 0;
  let isGeneratingResponse = false;
  let bytesAppendedSinceLastCommit = 0;

  function connectOpenAI(){
    try {
      console.log('Connecting to OpenAI Realtime API...');
    const url = `wss://api.openai.com/v1/realtime?model=${encodeURIComponent(process.env.OPENAI_REALTIME_MODEL||'gpt-4o-realtime-preview')}`;
      oa = new WebSocket(url, { 
        headers: { 
          Authorization: `Bearer ${process.env.OPENAI_API_KEY}`,
          'OpenAI-Beta': 'realtime=v1'
        } 
      });
    oa.binaryType = 'arraybuffer';
      
      oa.on('open', async ()=>{
        console.log('OpenAI Realtime connected');
        isConnected = true;
        client.send(JSON.stringify({type:'stage',stage:'realtime_connected'}));
        
        // Fetch recent guideline titles and top contents for RAG priming
        let ragIntro = '';
        try {
          const entries = loadIndex();
          const top = entries.slice(0, 5).map(e => `- ${e.title}`).join('\n');
          ragIntro = entries.length ? `Company Guidelines (summaries available):\n${top}\n` : '';
        } catch {}

        // Initialize session with robust call-center configuration
        const sessionUpdate = {
          type: 'session.update',
          session: {
            modalities: ['text', 'audio'],
            instructions: `${ragIntro}\nYou are a professional English-speaking call center agent. 

CRITICAL RULES:
1. You must ALWAYS respond in English language only. Never speak Spanish, Chinese, Japanese, French, or any other language under any circumstances.
2. You MUST complete every sentence and thought fully. Never stop speaking mid-sentence or leave responses incomplete.
3. Always finish what you're saying completely before ending your response.

CONVERSATION STYLE: Be SMART and CONCISE. Listen more, talk less. Give SHORT, direct responses - maximum 1-2 sentences. Don't over-explain or give long detailed answers. Be helpful but BRIEF.

SMART RESPONSES: 
- Answer the specific question asked, nothing more
- Don't provide extra information unless specifically requested
- Use simple, clear language
- Let the caller lead the conversation
- Ask SHORT follow-up questions when needed

WHEN YOU DON'T KNOW: Say briefly: "I don't have that information. Let me connect you with a specialist."

RESPONSE APPROACH: BE CONCISE. Listen carefully to what the caller actually needs. Give the shortest helpful answer possible. Don't ramble, don't over-explain, don't provide extra details unless asked.`,
            // Use preferred voice if set, otherwise default to 'marin'
            voice: (client && client.preferredVoice) ? client.preferredVoice : 'marin',
            input_audio_format: 'pcm16',
            output_audio_format: 'pcm16',
            input_audio_transcription: {
              model: 'whisper-1'
            },
            turn_detection: {
              type: 'server_vad',
              threshold: 0.6,
              prefix_padding_ms: 300,
              silence_duration_ms: 1000
            },
            tools: [],
            tool_choice: 'auto',
            temperature: 0.7,
            max_response_output_tokens: 700
          }
        };
        
        oa.send(JSON.stringify(sessionUpdate));
        console.log('Session configuration sent');
        
        // Add initial greeting as assistant to start the call politely
        setTimeout(() => {
          oa.send(JSON.stringify({
            type: 'response.create',
            response: { 
              modalities: ['text', 'audio'], 
              instructions: 'Say in English only: "Hello, this is Support. How may I help you today?"',
              voice: (client && client.preferredVoice) ? client.preferredVoice : 'marin'
            }
          }));
        }, 600);
        
        // Set up keep-alive ping every 30 seconds
        keepAliveInterval = setInterval(() => {
          if (oa && oa.readyState === WebSocket.OPEN) {
            console.log('Sending keep-alive ping...');
            oa.ping();
          }
        }, 30000);
      });
      
    oa.on('message', async (data, isBinary)=>{
        if (isBinary) { 
          client.send(data, { binary: true }); 
          return; 
        }
        
        try { 
          const msg = JSON.parse(data.toString());
          console.log('OpenAI message:', msg.type);
          
          // Handle different message types
          switch(msg.type) {
            case 'session.created':
              console.log('Session created successfully');
              break;
              
            case 'session.updated':
              console.log('Session updated successfully');
              client.send(JSON.stringify({type:'stage',stage:'session_ready'}));
              break;
              
            case 'input_audio_buffer.speech_started':
              console.log('Speech started detected');
              client.send(JSON.stringify({type:'speech_started'}));
              // Reset audio byte counter when new speech starts
              bytesAppendedSinceLastCommit = 0;
              break;
              
            case 'input_audio_buffer.speech_stopped':
              console.log('Speech stopped detected');
              client.send(JSON.stringify({type:'speech_stopped'}));
              
              // Auto-response: commit buffer and generate a response if not already generating
              {
                const now = Date.now();
                if (!isGeneratingResponse && (now - lastResponseTime) > 2000) { // Increased throttle time
                  // Avoid committing if too little audio appended - be more conservative
                  if (bytesAppendedSinceLastCommit < (sampleRate * 2 * 0.5)) { // ~500ms minimum
                    console.log('Skip commit: insufficient audio data (', bytesAppendedSinceLastCommit, 'bytes, need', (sampleRate * 2 * 0.5), ')');
                    return;
                  }
                  
                  // Add a delay to ensure speech has truly stopped
                  setTimeout(() => {
                    if (!isGeneratingResponse && bytesAppendedSinceLastCommit >= (sampleRate * 2 * 0.5)) {
                      console.log('Creating response with', bytesAppendedSinceLastCommit, 'bytes of audio');
                      isGeneratingResponse = true;
                      lastResponseTime = Date.now();
                      
                      // Send commit
                      oa.send(JSON.stringify({ type: 'input_audio_buffer.commit' }));
                      
                      // Wait a bit before creating response to ensure commit is processed
                      setTimeout(() => {
                        if (isGeneratingResponse) {
                          oa.send(JSON.stringify({ type: 'response.create' }));
                        }
                      }, 150);
                      
                      bytesAppendedSinceLastCommit = 0;
                    }
                  }, 400);
                } else {
                  console.log('Response throttled - waiting for previous response to complete or too soon');
                }
              }
              break;
              
            case 'input_audio_buffer.committed':
              console.log('Audio buffer committed');
              break;
              
            case 'conversation.item.created':
              console.log('Conversation item created:', msg.item?.type);
              break;
              
            case 'conversation.item.input_audio_transcription.completed':
              console.log('Transcription completed:', msg.transcript);
              if (msg.transcript) {
                // Retrieve RAG context for this utterance if available
                try {
                  const top = await retrieveContext(msg.transcript, 3);
                  const context = top.map(s => `- ${s.title}: ${s.content.slice(0,300)}`).join('\n');
                  if (context) {
                    // Insert user + context as a system nudge
                    oa.send(JSON.stringify({
                      type: 'conversation.item.create',
                      item: {
                        type: 'message',
                        role: 'system',
                        content: [{ type: 'input_text', text: `Relevant company context:\n${context}` }]
                      }
                    }));
                  }
                } catch {}
                client.send(JSON.stringify({type:'transcript', text: msg.transcript, role: 'user'}));
              }
              break;
              
            case 'response.created':
              console.log('Response created - AI is now speaking');
              isGeneratingResponse = true; // Ensure flag is set
              client.send(JSON.stringify({type:'response_started'}));
              break;

            case 'input_audio_buffer.cleared':
              console.log('Input audio buffer cleared');
              break;
              
            case 'response.output_item.added':
              console.log('Response output item added:', msg.item?.type);
              break;
              
            case 'response.audio_transcript.delta':
              if (msg.delta) {
                client.send(JSON.stringify({type:'asr_partial', text: msg.delta}));
              }
              break;
              
            case 'response.audio_transcript.done':
              console.log('Response transcript done:', msg.transcript);
              if (msg.transcript) {
                // Check if this looks like an incomplete response (ends abruptly)
                const transcript = msg.transcript.trim();
                const endsIncomplete = transcript.endsWith(' and') || transcript.endsWith(' or') || 
                                     transcript.endsWith(' to') || transcript.endsWith(' for') || 
                                     transcript.endsWith(' with') || transcript.endsWith(' in') ||
                                     transcript.endsWith(' of') || transcript.endsWith(' that') ||
                                     transcript.endsWith(' the') || transcript.endsWith(' a') ||
                                     transcript.endsWith(',') || transcript.endsWith(' I') ||
                                     transcript.endsWith(' help') || transcript.endsWith(' remain') ||
                                     transcript.endsWith(' will') || transcript.endsWith(' can') ||
                                     transcript.endsWith(' my') || transcript.endsWith(' our');
                
                if (endsIncomplete) {
                  console.log('⚠️  INCOMPLETE RESPONSE DETECTED:', transcript);
                  console.log('Response was cut off prematurely - this should not happen');
                  // Still send it but mark as incomplete
                  client.send(JSON.stringify({type:'transcript', text: msg.transcript + ' [INCOMPLETE]', role: 'assistant'}));
                } else {
                  client.send(JSON.stringify({type:'transcript', text: msg.transcript, role: 'assistant'}));
                }
              }
              break;
              
            case 'response.audio.delta':
              // Smooth playback: accumulate small chunks into slightly larger frames
              if (!client._audioChunkBuffer) client._audioChunkBuffer = [];
              if (msg.delta) {
                client._audioChunkBuffer.push(Buffer.from(msg.delta, 'base64'));
                const total = client._audioChunkBuffer.reduce((n,b)=>n+b.length,0);
                if (total >= 24000 || client._audioChunkBuffer.length >= 8) {
                  const buff = Buffer.concat(client._audioChunkBuffer);
                  client._audioChunkBuffer = [];
                  client.send(buff, { binary: true });
                }
              }
              break;
              
            case 'response.audio.done':
              console.log('Audio response completed');
              // Flush any remaining buffered audio to avoid truncation
              if (client._audioChunkBuffer && client._audioChunkBuffer.length) {
                const buff = Buffer.concat(client._audioChunkBuffer);
                client._audioChunkBuffer = [];
                client.send(buff, { binary: true });
              }
              break;
              
            case 'response.done':
              console.log('Response completed - AI finished speaking');
              isGeneratingResponse = false; // Reset flag when response is done
              // Flush any remaining audio chunks
              if (client._audioChunkBuffer && client._audioChunkBuffer.length) {
                const buff = Buffer.concat(client._audioChunkBuffer);
                client._audioChunkBuffer = [];
                client.send(buff, { binary: true });
              }
              break;
              
            case 'response.cancelled':
              console.log('Response cancelled');
              isGeneratingResponse = false; // Reset flag when response is cancelled
              break;
              
            case 'error':
              console.error('OpenAI error:', msg.error);
              client.send(JSON.stringify({type:'error', error: msg.error}));
              break;
              
            default:
              console.log('Unhandled OpenAI message type:', msg.type);
          }
        } catch(e) {
          console.error('Error parsing OpenAI message:', e);
        }
      });
      
      oa.on('close', (code, reason)=>{
        console.log(`OpenAI connection closed: ${code} ${reason}`);
        isConnected = false;
        if (keepAliveInterval) {
          clearInterval(keepAliveInterval);
          keepAliveInterval = null;
        }
        client.send(JSON.stringify({type:'stage',stage:'realtime_disconnected'}));
      });
      
      oa.on('error', (error)=>{
        console.error('OpenAI WebSocket error:', error);
        isConnected = false;
        isGeneratingResponse = false; // Reset response flag on error
        if (keepAliveInterval) {
          clearInterval(keepAliveInterval);
          keepAliveInterval = null;
        }
        client.send(JSON.stringify({type:'error', error: error.message}));
      });
      
    } catch(error) {
      console.error('Error connecting to OpenAI:', error);
      client.send(JSON.stringify({type:'error', error: error.message}));
    }
  }

  client.on('message', async (data, isBinary) => {
    if (!isBinary) {
      try {
        const msg = JSON.parse(data.toString());
        console.log('Client message:', msg.type);
        
        if (msg.type==='hello' && msg.sampleRate){ 
          sampleRate = msg.sampleRate; 
          // Stash preferred voice if provided
          if (typeof msg.voice === 'string') client.preferredVoice = msg.voice;
          if (!oa || !isConnected) connectOpenAI(); 
        }
        
        if (msg.type==='barge_in' && oa && oa.readyState===WebSocket.OPEN){ 
          console.log('Barge-in detected - user wants to speak');
          
          // Re-enable response cancellation but with a small delay
          if (isGeneratingResponse) {
            setTimeout(() => {
              if (isGeneratingResponse) {
                console.log('Cancelling AI response due to user interruption');
                try {
                  oa.send(JSON.stringify({type:'response.cancel'}));
                } catch(e) {
                  console.log('Response cancel failed:', e.message);
                }
                isGeneratingResponse = false;
              }
            }, 300); // Short delay to avoid false interruptions
          }
          
          // Clear input buffer for new user input
          oa.send(JSON.stringify({type:'input_audio_buffer.clear'}));
        }
        
        // Handle conversation creation for new audio input
        if (msg.type==='start_conversation' && oa && oa.readyState===WebSocket.OPEN) {
          console.log('Starting conversation...');
          // No need to create conversation items manually - the API handles this
          // Just ensure the session is ready for audio input
        }
        
        // Handle manual response trigger (for testing)
        if (msg.type==='trigger_response' && oa && oa.readyState===WebSocket.OPEN) {
          console.log('Manual response triggered...');
          if (bytesAppendedSinceLastCommit > 0) {
            oa.send(JSON.stringify({
              type: 'input_audio_buffer.commit'
            }));
            bytesAppendedSinceLastCommit = 0;
          }
          oa.send(JSON.stringify({
            type: 'response.create',
            response: {
              modalities: ['text', 'audio'],
              instructions: 'Respond in English only to help the customer.',
              voice: (client && client.preferredVoice) ? client.preferredVoice : 'marin'
            }
          }));
        }
        
      } catch(e) {
        console.error('Error parsing client message:', e);
      }
      return;
    }
    
    // Handle binary audio data
    if (oa && oa.readyState===WebSocket.OPEN && isConnected) {
      try {
        // Send audio data with proper format
        const audioAppend = {
          type: 'input_audio_buffer.append',
          audio: Buffer.from(data).toString('base64')
        };
        oa.send(JSON.stringify(audioAppend));
        bytesAppendedSinceLastCommit += data.byteLength || data.length || 0;
      } catch(e) {
        console.error('Error sending audio data:', e);
      }
    }
  });

  client.on('close', ()=>{ 
    console.log('Client disconnected');
    try { 
      if (keepAliveInterval) {
        clearInterval(keepAliveInterval);
        keepAliveInterval = null;
      }
      if (oa && oa.readyState===WebSocket.OPEN) {
        oa.close(); 
      }
    } catch(e) {
      console.error('Error closing OpenAI connection:', e);
    }
  });
});

server.listen(PORT, ()=>console.log(`Realtime server on http://localhost:${PORT}`));


