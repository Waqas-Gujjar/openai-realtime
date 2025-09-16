let ws;
let mediaStream;
let audioCtx;
let source;
let audioQueue = [];
let isPlayingAudio = false;

function log(...args){ const el=document.getElementById('log'); el.textContent+=args.join(' ')+'\n'; el.scrollTop=el.scrollHeight; }

// Audio playback function to handle different formats
async function playAudioData(audioData) {
  // Add to queue instead of playing immediately
  audioQueue.push(audioData);
  
  // Start processing queue if not already playing
  if (!isPlayingAudio) {
    processAudioQueue();
  }
}

async function processAudioQueue() {
  if (audioQueue.length === 0) {
    isPlayingAudio = false;
    return;
  }
  
  isPlayingAudio = true;
  const audioData = audioQueue.shift();
  
  try {
    // Create audio context if not exists
    if (!audioCtx) {
      audioCtx = new (window.AudioContext || window.webkitAudioContext)();
    }
    
    // Resume audio context if suspended
    if (audioCtx.state === 'suspended') {
      await audioCtx.resume();
    }
    
    // Try to decode the audio data
    try {
      const audioBuffer = await audioCtx.decodeAudioData(audioData.slice());
      const source = audioCtx.createBufferSource();
      source.buffer = audioBuffer;
      
      // Add smooth gain control
      const gainNode = audioCtx.createGain();
      gainNode.gain.setValueAtTime(0, audioCtx.currentTime);
      gainNode.gain.linearRampToValueAtTime(1, audioCtx.currentTime + 0.005); // 5ms fade in
      
      source.connect(gainNode);
      gainNode.connect(audioCtx.destination);
      source.onended = () => {
        setTimeout(() => processAudioQueue(), 20);
      };
      source.start(0);
      log('Decoded audio played successfully');
      return; // Exit successfully
    } catch (decodeError) {
      // If decoding fails, try as raw PCM16 data (this is expected for OpenAI Realtime)
      // log('Using raw PCM16 format...'); // Reduce log spam
      
      const arrayBuffer = audioData instanceof ArrayBuffer ? audioData : audioData.buffer;
      const dataView = new DataView(arrayBuffer);
      const sourceSampleRate = 24000; // OpenAI PCM16 sample rate
      const numSamples = arrayBuffer.byteLength / 2;
      
      // Create buffer at the source sample rate so playback speed is correct
      const audioBuffer = audioCtx.createBuffer(1, numSamples, sourceSampleRate);
      const channelData = audioBuffer.getChannelData(0);
      
      for (let i = 0; i < numSamples; i++) {
        const sample = dataView.getInt16(i * 2, true);
        channelData[i] = Math.max(-1, Math.min(1, sample / 32768.0));
      }
      
      const source = audioCtx.createBufferSource();
      source.buffer = audioBuffer;
      
      // Add a gain node for smoother transitions
      const gainNode = audioCtx.createGain();
      gainNode.gain.setValueAtTime(0, audioCtx.currentTime);
      gainNode.gain.linearRampToValueAtTime(1, audioCtx.currentTime + 0.01); // 10ms fade in
      gainNode.gain.setValueAtTime(1, audioCtx.currentTime + audioBuffer.duration - 0.01);
      gainNode.gain.linearRampToValueAtTime(0, audioCtx.currentTime + audioBuffer.duration); // fade out
      
      source.connect(gainNode);
      gainNode.connect(audioCtx.destination);
      source.onended = () => {
        setTimeout(() => processAudioQueue(), 10);
      };
      source.start(0);
      log('Raw audio played successfully');
      return; // Exit successfully
    }
  } catch (error) {
    log('Audio playback failed:', error.message);
    
    // Fallback: try creating an audio element with blob
    try {
      const blob = new Blob([audioData], { type: 'audio/wav' });
      const url = URL.createObjectURL(blob);
      const audio = new Audio(url);
      audio.onended = () => {
        URL.revokeObjectURL(url);
        setTimeout(() => processAudioQueue(), 50);
      };
      audio.onerror = () => {
        URL.revokeObjectURL(url);
        setTimeout(() => processAudioQueue(), 50);
      };
      await audio.play();
      log('Fallback audio played');
    } catch (fallbackError) {
      log('All audio methods failed:', fallbackError.message);
      setTimeout(() => processAudioQueue(), 50);
    }
  }
}

async function fetchGuidelines(){ try{ const res=await fetch('/api/guidelines'); const j=await res.json(); const el=document.getElementById('guidelines'); el.innerHTML=(j.guidelines||[]).map(g=>`<div>${g.title}</div>`).join(''); }catch(e){ log('Guidelines fetch failed', e.toString()); }}

async function uploadGuideline(){ const title=document.getElementById('g-title').value||'guideline.md'; const content=document.getElementById('g-content').value||''; const btn=document.getElementById('g-upload'); const status=document.getElementById('g-status'); btn.disabled=true; status.textContent='Uploading...'; try{ const res=await fetch('/api/guidelines',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({title,content})}); const j=await res.json(); status.textContent=j.ok?'Uploaded & embedded':('Error: '+(j.error||'unknown')); await fetchGuidelines(); }catch(e){ status.textContent='Error: '+e.toString(); } finally{ btn.disabled=false; }}

async function start(){
  try {
    log('Start button clicked - initializing...');
    
    // Request audio permissions (force 24kHz context to match Realtime PCM)
    audioCtx = new (window.AudioContext||window.webkitAudioContext)({ sampleRate: 24000 });
    log('Audio context created');
    
    // Resume audio context (required for Chrome's autoplay policy)
    if (audioCtx.state === 'suspended') {
      await audioCtx.resume();
      log('Audio context resumed');
    }
    
    // Use 24kHz sample rate for better compatibility with OpenAI
    const sampleRate = 24000;
    
    log('Requesting microphone access...');
    try {
      mediaStream = await navigator.mediaDevices.getUserMedia({ 
        audio: {
          sampleRate: sampleRate,
          channelCount: 1,
          echoCancellation: true,
          noiseSuppression: true,
          autoGainControl: true
        } 
      });
      log('Microphone access granted');
    } catch (micError) {
      log('Microphone access failed:', micError.message);
      // Try with basic audio constraints
      try {
        mediaStream = await navigator.mediaDevices.getUserMedia({ audio: true });
        log('Microphone access granted with basic constraints');
      } catch (basicError) {
        throw new Error('Microphone access denied or not available');
      }
    }
    
    source = audioCtx.createMediaStreamSource(mediaStream);
    log('Audio source created');

    log('Creating WebSocket connection...');
    ws = new WebSocket(`ws://${location.host}/ws`);
    ws.binaryType = 'arraybuffer';
    
    ws.onopen = () => { 
      log('WebSocket connected');
      log('Sending hello message...');
      const voiceSel = document.getElementById('voice');
      const voice = voiceSel ? voiceSel.value : 'marin';
      ws.send(JSON.stringify({ type: 'hello', sampleRate: audioCtx.sampleRate, voice })); 
    };
    
    ws.onerror = (error) => {
      log('WebSocket error:', error);
      document.getElementById('stage').textContent = 'connection_error';
    };
    
    ws.onclose = (event) => {
      log('WebSocket closed:', event.code, event.reason);
      document.getElementById('stage').textContent = 'disconnected';
    };
    
    ws.onmessage = (evt)=>{
      if (typeof evt.data === 'string') {
        try {
          const msg = JSON.parse(evt.data);
          
          switch(msg.type) {
            case 'asr_partial':
              document.getElementById('partial').textContent = msg.text;
              break;
              
            case 'transcript':
              const transcriptDiv = document.getElementById('final');
              transcriptDiv.innerHTML += `<div><strong>${msg.role}:</strong> ${msg.text}</div>`;
              transcriptDiv.scrollTop = transcriptDiv.scrollHeight;
              break;
              
            case 'stage':
              document.getElementById('stage').textContent = msg.stage;
              if (msg.stage === 'realtime_connected') {
                log('Successfully connected to OpenAI Realtime API');
              } else if (msg.stage === 'session_ready') {
                log('Session ready - you can now speak!');
                // Send conversation start signal
                ws.send(JSON.stringify({ type: 'start_conversation' }));
              } else if (msg.stage === 'realtime_disconnected') {
                log('Disconnected from OpenAI Realtime API');
              }
              break;
              
            case 'speech_started':
              document.getElementById('partial').textContent = 'Listening...';
              // Send barge-in more quickly for better responsiveness
              let bargeInTimeout = setTimeout(() => {
                if (ws && ws.readyState === WebSocket.OPEN) {
                  console.log('User speaking detected - sending barge-in');
                  ws.send(JSON.stringify({ type: 'barge_in' }));
                }
              }, 400); // Reduced delay for better interruption
              
              // Store timeout so we can cancel it if speech stops quickly
              window.bargeInTimeout = bargeInTimeout;
              break;
              
            case 'speech_stopped':
              // Cancel barge-in if speech stopped quickly
              if (window.bargeInTimeout) {
                clearTimeout(window.bargeInTimeout);
                window.bargeInTimeout = null;
              }
              document.getElementById('partial').textContent = 'Click "Test Response" to get AI reply';
              break;
              
            case 'response_started':
              document.getElementById('partial').textContent = 'AI Speaking... (speak to interrupt)';
              break;
              
            case 'error':
              try {
                const err = typeof msg.error === 'string' ? msg.error : JSON.stringify(msg.error);
                log('Error:', err);
              } catch (e) {
                log('Error: unknown');
              }
              document.getElementById('stage').textContent = 'error';
              break;
              
            default:
              log('Unknown message type:', msg.type);
          }
        } catch(e) {
          log('Error parsing message:', e);
        }
        return;
      }
      
      // Handle binary audio data (AI response)
      try {
        // Convert the binary data to proper audio format for playback
        playAudioData(evt.data);
      } catch(e) {
        log('Error handling audio response:', e);
      }
    };
  } catch(error) {
    log('Error starting audio:', error.message || error);
    document.getElementById('stage').textContent = 'audio_error';
    // Re-enable start button on error
    document.getElementById('start').disabled = false;
    document.getElementById('stop').disabled = true;
    document.getElementById('test-response').disabled = true;
    return; // Exit early on error
  }

  if (audioCtx.audioWorklet) {
    const workletUrl = URL.createObjectURL(new Blob([
`class PCMWorkletProcessor extends AudioWorkletProcessor {
  process(inputs){ const input=inputs[0]; if(input && input[0]){ const pcm=input[0]; const buf=new ArrayBuffer(pcm.length*2); const view=new DataView(buf); for(let i=0;i<pcm.length;i++){ let s=Math.max(-1,Math.min(1,pcm[i])); view.setInt16(i*2, s<0?s*0x8000:s*0x7FFF, true);} this.port.postMessage(buf);} return true; }
}
registerProcessor('pcm-worklet', PCMWorkletProcessor);
`],{type:'application/javascript'}));
    await audioCtx.audioWorklet.addModule(workletUrl);
    const node = new AudioWorkletNode(audioCtx,'pcm-worklet');
    node.port.onmessage = (e)=>{ if(ws && ws.readyState===WebSocket.OPEN) ws.send(e.data); };
    source.connect(node).connect(audioCtx.destination);
  } else {
    const sp = audioCtx.createScriptProcessor(4096,1,1);
    sp.onaudioprocess = (e)=>{
      const pcm=e.inputBuffer.getChannelData(0); const buf=new ArrayBuffer(pcm.length*2); const view=new DataView(buf);
      for(let i=0;i<pcm.length;i++){ let s=Math.max(-1,Math.min(1,pcm[i])); view.setInt16(i*2, s<0?s*0x8000:s*0x7FFF, true);} if(ws && ws.readyState===WebSocket.OPEN) ws.send(buf);
    };
    source.connect(sp).connect(audioCtx.destination);
  }

  document.getElementById('start').disabled=true;
  document.getElementById('stop').disabled=false;
  document.getElementById('test-response').disabled=false;
}

function stop(){ 
  if(ws) ws.close(); 
  if(mediaStream) mediaStream.getTracks().forEach(t=>t.stop()); 
  // Clear audio queue and reset playback state
  audioQueue = [];
  isPlayingAudio = false;
  document.getElementById('start').disabled=false; 
  document.getElementById('stop').disabled=true; 
  document.getElementById('test-response').disabled=true; 
}

function testResponse(){ 
  if(ws && ws.readyState===WebSocket.OPEN) {
    log('Triggering test response...');
    ws.send(JSON.stringify({ type: 'trigger_response' })); 
  }
}

// Ensure DOM is loaded before attaching handlers
function initializeApp() {
  log('Initializing application...');
  
  // Add click handlers with error checking
  try {
    const startBtn = document.getElementById('start');
    const stopBtn = document.getElementById('stop');
    const testBtn = document.getElementById('test-response');
    const uploadBtn = document.getElementById('g-upload');
  
  if (!startBtn) {
    log('ERROR: Start button not found in DOM');
  } else {
    startBtn.onclick = () => {
      log('Start button clicked!');
      start().catch(err => {
        log('Start function error:', err.message || err);
      });
    };
  }
  
  if (stopBtn) stopBtn.onclick = stop;
  if (testBtn) testBtn.onclick = testResponse;
  if (uploadBtn) uploadBtn.onclick = uploadGuideline;
  
    log('Event handlers attached successfully');
  } catch(err) {
    log('Error attaching event handlers:', err.message || err);
  }

  fetchGuidelines();
}

// Initialize when DOM is ready
if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', initializeApp);
} else {
  // DOM is already loaded
  initializeApp();
}


