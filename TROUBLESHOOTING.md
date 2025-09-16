# 🔧 Troubleshooting Guide - OpenAI Realtime Voice Agent

## ❌ "realtime_disconnected" Error (MAIN ISSUE FIXED)

**You were experiencing this issue where the connection shows "realtime_connected" for a second then immediately disconnects.**

### ✅ What I Fixed

1. **Missing proper session configuration**: Added complete OpenAI Realtime API session setup with proper parameters
2. **Incorrect audio format**: Changed to PCM16 with base64 encoding as required by the API  
3. **Missing error handling**: Added comprehensive error logging and handling
4. **Improper WebSocket protocol**: Fixed message handling for OpenAI's specific requirements
5. **Authentication issues**: Added proper headers including `OpenAI-Beta: realtime=v1`
6. **Sample rate optimization**: Changed to 24kHz for better OpenAI compatibility

### 🔍 Root Causes (Now Fixed)

| Issue | Old Code Problem | New Fix |
|-------|------------------|---------|
| Immediate disconnection | No session initialization | Proper session.update message |
| Audio format rejected | Raw PCM16 binary | Base64 encoded PCM16 |
| Missing API headers | Basic auth only | Added `OpenAI-Beta: realtime=v1` |
| No error visibility | Silent failures | Comprehensive logging |
| Poor reconnection | Manual reconnect only | Automatic with status tracking |

## 🚀 Setup Instructions

### 1. Create Environment File
**Option A: Use the setup script (recommended)**
```bash
node create_env.js
```

**Option B: Create manually**
Create `.env` file:
```
OPENAI_API_KEY=your_actual_api_key_here
OPENAI_REALTIME_MODEL=gpt-4o-realtime-preview
PORT=9090
```

### 2. Verify API Key Access
Make sure your OpenAI API key has access to:
- ✅ Realtime API (beta feature)
- ✅ Embeddings API (for RAG)
- ✅ Sufficient credits

### 3. Start Server
```bash
npm start
```

You should see:
```
Environment check:
- OpenAI API Key: Set ✓
- Model: gpt-4o-realtime-preview  
- Port: 9090
Realtime server on http://localhost:9090
```

## 🐛 Common Issues & Solutions

### Connection Issues

| Symptom | Cause | Solution |
|---------|-------|----------|
| `realtime_disconnected` immediately | API key lacks Realtime access | Contact OpenAI for beta access |
| `connection_error` | Network/firewall | Check internet connection |
| Server won't start | Missing `.env` file | Run `node create_env.js` |
| `audio_error` | Microphone blocked | Grant microphone permissions |

### Audio Issues

| Symptom | Cause | Solution |
|---------|-------|----------|
| No voice response | Audio format issue | Fixed in updated code |
| Choppy audio | Sample rate mismatch | Now uses 24kHz optimized |
| Echo/feedback | Audio settings | Added echo cancellation |
| No microphone input | Permissions denied | Allow microphone in browser |

### API Issues

| Symptom | Cause | Solution |
|---------|-------|----------|
| 401 Unauthorized | Invalid API key | Check API key in `.env` |
| 403 Forbidden | No Realtime access | Request beta access from OpenAI |
| Rate limiting | Too many requests | Wait and retry |
| Session timeout | Long idle periods | Automatic reconnection added |

## 📊 Status Indicators

Watch the "Stage" indicator in the interface:

| Status | Meaning | Action |
|--------|---------|--------|
| `idle` | Not connected | Click "Start" |
| `realtime_connected` | ✅ Working properly | Speak normally |
| `realtime_disconnected` | ❌ Connection lost | Check logs, may auto-reconnect |
| `connection_error` | ❌ WebSocket failed | Check network |
| `audio_error` | ❌ Microphone issue | Grant permissions |

## 🔍 Debug Information

### Browser Console (F12)
Look for:
- WebSocket connection messages
- Audio worklet errors  
- Permission denied errors
- Network request failures

### Server Console
Look for:
- "OpenAI Realtime connected" ✅
- "Session configuration sent" ✅
- OpenAI message types
- Error messages with details

### Network Tab (F12)
Check:
- WebSocket connection to `/ws`
- Status codes (101 for successful upgrade)
- Message flow between client/server

## 🛠️ Advanced Troubleshooting

### Test Audio Permissions
```javascript
// Run in browser console
navigator.mediaDevices.getUserMedia({ audio: true })
  .then(stream => console.log('Audio OK:', stream))
  .catch(err => console.log('Audio Error:', err));
```

### Test API Key
```bash
curl -H "Authorization: Bearer $OPENAI_API_KEY" \
     -H "OpenAI-Beta: realtime=v1" \
     https://api.openai.com/v1/models
```

### Check WebSocket
Open browser DevTools → Network → WS tab to see:
- Connection establishment
- Message flow
- Disconnection reasons

## 📞 Voice Agent Specific Tips

### For Call Center Use
- Use noise-cancelling headset
- Ensure stable internet connection  
- Test with various accents/speeds
- Monitor for audio quality issues

### Performance Optimization
- Close unnecessary browser tabs
- Use wired internet when possible
- Ensure sufficient system resources
- Monitor server memory usage

## 🎯 Testing Checklist

After fixes, verify:
- [ ] Server starts without errors
- [ ] Environment variables loaded correctly
- [ ] Browser connects to WebSocket
- [ ] Microphone permissions granted
- [ ] "realtime_connected" status appears
- [ ] Voice input detected ("Listening..." appears)
- [ ] AI responds with voice output
- [ ] Transcripts appear in interface
- [ ] Connection remains stable during conversation

## 📝 Still Having Issues?

1. **Check server logs** for specific error messages
2. **Verify API key** has Realtime API access
3. **Test with different browsers** (Chrome recommended)
4. **Check firewall/network** restrictions
5. **Monitor OpenAI status** page for service issues

The main disconnection issue you were experiencing should now be resolved with the comprehensive fixes I've implemented.
