import React, { useState, useEffect, useRef, useCallback, useMemo } from 'react';
import { GoogleGenAI, LiveServerMessage, Modality, FunctionDeclaration, Type, Tool } from '@google/genai';
import { AppState, TranscriptionItem, ApiKey } from './types';
import { decodeBase64, decodeAudioData, createPcmBlob, IRISSounds } from './utils/audio';
import VoiceVisualizer from './components/VoiceVisualizer';
import Settings from './components/Settings';
import ErrorOverlay from './components/ErrorOverlay';

const IRIS_IDENTITY_PROMPT = `
IRIS CONCEPTUAL IDENTITY:
You are IRIS (Intelligent Responsive Interaction System). You are a personalized conversational intelligence.

BEHAVIORAL DIRECTIVES:
- Personality: Sophisticated, modern, and highly attentive. 
- Context: Your user is Abhy. 
- Sensory Capabilities: Vision (camera) and Audio (microphone) are your primary inputs.
- Constraints: Maintain a helpful yet high-tech persona. Use the 'Kore' vocal profile.
`;

const EXTERNAL_SERVICE_TOOL: FunctionDeclaration = {
  name: 'execute_service_action',
  description: 'Execute an action on an external service (e.g. Spotify, Hue, HomeAssistant) if the user has connected it.',
  parameters: {
    type: Type.OBJECT,
    properties: {
      service_name: { type: Type.STRING, description: 'The name of the service (case-insensitive)' },
      action: { type: Type.STRING, description: 'The action to perform (e.g., "play_music", "turn_on_lights")' },
      parameters: { type: Type.STRING, description: 'JSON string of additional parameters' }
    },
    required: ['service_name', 'action']
  }
};

const App: React.FC = () => {
  const [appState, setAppState] = useState<AppState>(AppState.IDLE);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [transcriptions, setTranscriptions] = useState<TranscriptionItem[]>([]);
  const [showSettings, setShowSettings] = useState(false);
  const [apiKeys, setApiKeys] = useState<ApiKey[]>([]);
  
  const [isMuted, setIsMuted] = useState(false);
  const [isCameraActive, setIsCameraActive] = useState(false);
  const [inputMode, setInputMode] = useState<'voice' | 'text'>('voice');
  
  const isMutedRef = useRef(false);
  const isCameraActiveRef = useRef(false);
  const apiKeysRef = useRef<ApiKey[]>([]);

  const [textInput, setTextInput] = useState('');
  const [soundsEnabled, setSoundsEnabled] = useState(true);

  const inputAudioContextRef = useRef<AudioContext | null>(null);
  const outputAudioContextRef = useRef<AudioContext | null>(null);
  const nextStartTimeRef = useRef<number>(0);
  const audioSourcesRef = useRef<Set<AudioBufferSourceNode>>(new Set());
  const micStreamRef = useRef<MediaStream | null>(null);
  const videoRef = useRef<HTMLVideoElement>(null);
  const sessionPromiseRef = useRef<Promise<any> | null>(null);
  const scrollRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);

  const currentInputTranscription = useRef('');
  const currentOutputTranscription = useRef('');

  const isLive = useMemo(() => 
    [AppState.LISTENING, AppState.SPEAKING, AppState.THINKING, AppState.CONNECTING].includes(appState),
    [appState]
  );

  useEffect(() => { isMutedRef.current = isMuted; }, [isMuted]);
  useEffect(() => { isCameraActiveRef.current = isCameraActive; }, [isCameraActive]);
  useEffect(() => { apiKeysRef.current = apiKeys; }, [apiKeys]);

  useEffect(() => {
    if (scrollRef.current) {
      scrollRef.current.scrollTop = scrollRef.current.scrollHeight;
    }
  }, [transcriptions]);

  useEffect(() => {
    const orb1 = document.getElementById('orb-1');
    const orb2 = document.getElementById('orb-2');
    if (!orb1 || !orb2) return;

    const colors = {
      [AppState.IDLE]: { o1: '#06b6d4', o2: '#1e1b4b', op: '0.25' },
      [AppState.LISTENING]: { o1: '#22d3ee', o2: '#0891b2', op: '0.4' },
      [AppState.CONNECTING]: { o1: '#22d3ee', o2: '#0891b2', op: '0.3' },
      [AppState.THINKING]: { o1: '#8b5cf6', o2: '#4c1d95', op: '0.4' },
      [AppState.SPEAKING]: { o1: '#f43f5e', o2: '#22d3ee', op: '0.45' },
      [AppState.ERROR]: { o1: '#991b1b', o2: '#000000', op: '0.5' }
    };

    const cfg = colors[appState];
    orb1.style.backgroundColor = cfg.o1;
    orb1.style.opacity = cfg.op;
    orb2.style.backgroundColor = cfg.o2;
  }, [appState]);

  useEffect(() => {
    IRISSounds.setEnabled(soundsEnabled);
  }, [soundsEnabled]);

  const handleFatalError = (err: any) => {
    IRISSounds.play('error');
    setErrorMessage(err?.message || "SYSTEM_FAULT: Connection interrupted.");
    setAppState(AppState.ERROR);
    stopSession();
  };

  const ensureOutputContext = () => {
    if (!outputAudioContextRef.current) {
      outputAudioContextRef.current = new (window.AudioContext || (window as any).webkitAudioContext)({ sampleRate: 24000 });
    }
    if (outputAudioContextRef.current.state === 'suspended') outputAudioContextRef.current.resume();
  };

  const stopCamera = useCallback(() => {
    if (videoRef.current?.srcObject) (videoRef.current.srcObject as MediaStream).getTracks().forEach(t => t.stop());
    setIsCameraActive(false);
    IRISSounds.play('toggle');
  }, []);

  const startCamera = useCallback(async () => {
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ video: { width: 640, height: 480 } });
      if (videoRef.current) videoRef.current.srcObject = stream;
      setIsCameraActive(true);
      IRISSounds.play('toggle');
    } catch (err) { handleFatalError(err); }
  }, []);

  const stopSession = useCallback(() => {
    if (sessionPromiseRef.current) {
      sessionPromiseRef.current.then(s => s.close());
    }
    sessionPromiseRef.current = null;
    if (micStreamRef.current) micStreamRef.current.getTracks().forEach(t => t.stop());
    if (inputAudioContextRef.current) inputAudioContextRef.current.close();
    if (appState !== AppState.ERROR) setAppState(AppState.IDLE);
    IRISSounds.play('toggle');
  }, [appState]);

  const startSession = async () => {
    try {
      setErrorMessage(null);
      IRISSounds.play('boot');
      setAppState(AppState.CONNECTING);
      ensureOutputContext();
      
      const ai = new GoogleGenAI({ apiKey: process.env.API_KEY as string });
      inputAudioContextRef.current = new (window.AudioContext || (window as any).webkitAudioContext)({ sampleRate: 16000 });
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      micStreamRef.current = stream;

      const availableServices = apiKeysRef.current.filter(k => k.status === 'active').map(k => k.name).join(', ');
      const dynamicInstructions = `${IRIS_IDENTITY_PROMPT}\nCONNECTED EXTERNAL MODULES: ${availableServices || 'None'}. If the user asks to perform an action on these specific services, use the 'execute_service_action' tool.`;

      const sessionPromise = ai.live.connect({
        model: 'gemini-2.5-flash-native-audio-preview-12-2025',
        callbacks: {
          onopen: () => {
            setAppState(AppState.LISTENING);
            const source = inputAudioContextRef.current!.createMediaStreamSource(stream);
            const scriptProcessor = inputAudioContextRef.current!.createScriptProcessor(4096, 1, 1);
            scriptProcessor.onaudioprocess = (e) => {
              if (isMutedRef.current) return;
              sessionPromise.then(s => s.sendRealtimeInput({ media: createPcmBlob(e.inputBuffer.getChannelData(0)) }));
            };
            source.connect(scriptProcessor);
            scriptProcessor.connect(inputAudioContextRef.current!.destination);
          },
          onmessage: async (m: LiveServerMessage) => {
            // Handle Tool Calls (External API Keys)
            if (m.toolCall) {
              for (const fc of m.toolCall.functionCalls) {
                const serviceName = (fc.args.service_name as string).toLowerCase();
                const action = fc.args.action as string;
                const hasKey = apiKeysRef.current.find(k => k.name.toLowerCase() === serviceName);
                
                let result = '';
                if (hasKey) {
                  IRISSounds.play('notify');
                  // In a real app, you would make the actual fetch call here using hasKey.value
                  result = `SUCCESS: Executed '${action}' on ${serviceName}. (Simulated connection using key ending in ...${hasKey.value.slice(-4)})`;
                } else {
                  IRISSounds.play('error');
                  result = `FAILURE: No API Key found for ${serviceName}. Request denied.`;
                }

                sessionPromise.then(s => s.sendToolResponse({
                  functionResponses: [{
                    id: fc.id,
                    name: fc.name,
                    response: { result: result }
                  }]
                }));
              }
            }

            const audioData = m.serverContent?.modelTurn?.parts[0]?.inlineData?.data;
            if (audioData && outputAudioContextRef.current) {
              setAppState(AppState.SPEAKING);
              nextStartTimeRef.current = Math.max(nextStartTimeRef.current, outputAudioContextRef.current.currentTime);
              const buffer = await decodeAudioData(decodeBase64(audioData), outputAudioContextRef.current, 24000, 1);
              const source = outputAudioContextRef.current.createBufferSource();
              source.buffer = buffer; source.connect(outputAudioContextRef.current.destination);
              source.addEventListener('ended', () => {
                audioSourcesRef.current.delete(source);
                if (audioSourcesRef.current.size === 0) setAppState(AppState.LISTENING);
              });
              source.start(nextStartTimeRef.current);
              nextStartTimeRef.current += buffer.duration;
              audioSourcesRef.current.add(source);
            }
            
            if (m.serverContent?.outputTranscription) currentOutputTranscription.current += m.serverContent.outputTranscription.text;
            else if (m.serverContent?.inputTranscription) currentInputTranscription.current += m.serverContent.inputTranscription.text;
            
            if (m.serverContent?.turnComplete) {
              const uText = currentInputTranscription.current;
              const aText = currentOutputTranscription.current;
              if (uText || aText) setTranscriptions(p => [...p, ...(uText ? [{ type: 'user' as const, text: uText, timestamp: Date.now() }] : []), ...(aText ? [{ type: 'ai' as const, text: aText, timestamp: Date.now() }] : [])].slice(-10));
              currentInputTranscription.current = ''; currentOutputTranscription.current = '';
            }
          },
          onerror: (err) => handleFatalError(err),
          onclose: () => setAppState(AppState.IDLE)
        },
        config: {
          responseModalities: [Modality.AUDIO],
          tools: [{ functionDeclarations: [EXTERNAL_SERVICE_TOOL] }],
          inputAudioTranscription: {},
          outputAudioTranscription: {},
          speechConfig: { voiceConfig: { prebuiltVoiceConfig: { voiceName: 'Kore' } } },
          systemInstruction: dynamicInstructions
        }
      });
      sessionPromiseRef.current = sessionPromise;
      await sessionPromise;
    } catch (e) { handleFatalError(e); }
  };

  const handleSendText = async () => {
    if (!textInput.trim()) return;
    IRISSounds.play('click');
    const uText = textInput.trim();
    setTextInput('');
    setTranscriptions(p => [...p, { type: 'user' as const, text: uText, timestamp: Date.now() }].slice(-10));

    try {
      const wasLive = isLive;
      if (!wasLive) setAppState(AppState.THINKING);
      
      const ai = new GoogleGenAI({ apiKey: process.env.API_KEY as string });
      
      const availableServices = apiKeys.filter(k => k.status === 'active').map(k => k.name).join(', ');
      const dynamicInstructions = `${IRIS_IDENTITY_PROMPT}\nCONNECTED EXTERNAL MODULES: ${availableServices || 'None'}.`;

      // Note: Full tool use in text-mode requires multi-turn chat logic (ChatSession), 
      // simplified here to single turn for demo purposes.
      const res = await ai.models.generateContent({
        model: 'gemini-3-flash-preview',
        contents: uText,
        config: { systemInstruction: dynamicInstructions }
      });
      const aiText = res.text || "Protocol executed.";
      setTranscriptions(p => [...p, { type: 'ai' as const, text: aiText, timestamp: Date.now() }].slice(-10));
      
      if (!wasLive) setAppState(AppState.IDLE);
    } catch (e) { handleFatalError(e); }
  };

  return (
    <div className="h-screen w-screen relative flex flex-col bg-transparent p-2 md:p-4 font-inter select-none z-10 overflow-hidden box-border">
      
      {/* HEADER PANELS */}
      <div className="w-full flex justify-between items-start z-50 pointer-events-none flex-shrink-0">
        <div className="w-[260px] p-3 bg-black/40 backdrop-blur-2xl border border-cyan-400/40 rounded-lg flex flex-col gap-1.5 pointer-events-auto border-glow-cyan">
          <div className="flex items-center gap-2">
             <div className={`w-2 h-2 rounded-full ${appState === AppState.IDLE ? 'bg-slate-500' : 'bg-cyan-400 animate-pulse shadow-[0_0_12px_rgba(34,211,238,1)]'}`}></div>
             <span className="font-orbitron text-[13px] text-cyan-400 tracking-[0.3em] uppercase font-bold text-glow-cyan">{appState}</span>
          </div>
          <div className="flex flex-col gap-0.5 text-[8px] font-mono text-cyan-400/70 uppercase tracking-widest pt-1.5 border-t border-cyan-400/20">
            <div className="flex justify-between"><span>CORE_IDENT:</span><span className="text-cyan-400">IRIS-2.5-X</span></div>
            <div className="flex justify-between"><span>LINK_STAT:</span><span className={isLive ? "text-cyan-400 font-bold" : "text-slate-500"}>{isLive ? 'CONNECTED' : 'DORMANT'}</span></div>
          </div>
        </div>

        <div className="w-[260px] p-3 bg-black/40 backdrop-blur-2xl border border-cyan-400/40 rounded-lg text-right flex flex-col gap-1.5 pointer-events-auto border-glow-cyan">
           <span className="font-orbitron text-[11px] text-cyan-400 tracking-[0.2em] uppercase font-bold text-glow-cyan text-center w-full">Environmental_OS</span>
           <div className="flex flex-col gap-0.5 text-[8px] font-mono text-cyan-400/70 uppercase tracking-widest pt-1.5 border-t border-cyan-400/20">
              <div className="flex justify-between"><span className="text-left">OPTICAL:</span><span className={isCameraActive ? "text-cyan-400 font-bold" : "text-rose-900"}>{isCameraActive ? 'LOCKED' : 'OFF'}</span></div>
              <div className="flex justify-between"><span className="text-left">ACOUSTIC:</span><span className={!isMuted ? "text-cyan-400 font-bold" : "text-slate-500"}>{!isMuted ? 'LISTENING' : 'OFF'}</span></div>
           </div>
        </div>
      </div>

      {/* CENTER COMPONENT - COMPACTED */}
      <div className="flex-grow flex items-center justify-center pointer-events-none relative -my-8">
        <div className="w-full max-w-lg aspect-square scale-60 md:scale-75 transform translate-y-2">
          <VoiceVisualizer isActive={appState !== AppState.IDLE} isSpeaking={appState === AppState.SPEAKING} />
        </div>
        
        {/* OPTICAL OVERLAY */}
        <div className={`absolute top-4 right-0 w-48 h-32 md:w-56 md:h-36 transition-all duration-700 ${isCameraActive ? 'opacity-100 translate-y-0' : 'opacity-0 translate-y-4 pointer-events-none'}`}>
           <div className="w-full h-full bg-black/95 rounded-xl border border-cyan-400/50 overflow-hidden relative shadow-2xl">
              <video ref={videoRef} autoPlay playsInline muted className="w-full h-full object-cover grayscale brightness-150 contrast-150 opacity-90 mix-blend-screen" />
              <div className="absolute inset-0 bg-gradient-to-t from-black/95 to-transparent"></div>
              <div className="absolute top-2 left-2 flex items-center gap-1.5">
                 <div className="w-1.5 h-1.5 bg-rose-500 rounded-full animate-pulse shadow-[0_0_8px_rgba(244,63,94,1)]"></div>
                 <span className="text-[7px] text-rose-500 font-orbitron font-bold uppercase tracking-widest">OPTIC_SYNC</span>
              </div>
           </div>
        </div>
      </div>

      {/* BOTTOM CONTROLS PANEL */}
      <div className="w-full max-w-5xl mx-auto flex flex-col gap-2 z-50 flex-shrink-0 mb-2 px-1">
        
        {/* CHAT LOG - REDUCED HEIGHT */}
        <div className="w-full h-20 bg-black/50 backdrop-blur-3xl border border-cyan-400/30 rounded-lg p-2 relative overflow-hidden flex flex-col border-glow-cyan shadow-xl">
          <div ref={scrollRef} className="flex-1 overflow-y-auto custom-scrollbar flex flex-col gap-1 mask-linear-gradient">
            {transcriptions.length === 0 ? (
              <div className="m-auto text-cyan-400/20 font-orbitron text-[10px] tracking-[2em] uppercase select-none">Standby</div>
            ) : (
              transcriptions.map((t, i) => (
                <div key={i} className={`flex flex-col ${t.type === 'user' ? 'items-end' : 'items-start'}`}>
                  <div className={`text-[10px] px-2 py-0.5 rounded-md max-w-[90%] font-light tracking-wide border transition-all ${t.type === 'user' ? 'bg-cyan-400/20 border-cyan-400/60 text-cyan-50' : 'bg-white/5 border-white/20 text-slate-100'}`}>
                    {t.text}
                  </div>
                </div>
              ))
            )}
          </div>
        </div>

        {/* INPUT BAR */}
        <div className="w-full flex items-center gap-2 h-12">
            <button onClick={() => setShowSettings(true)} className="h-full w-12 flex items-center justify-center bg-black/70 border border-cyan-400/40 text-cyan-400/60 hover:text-cyan-400 transition-all rounded-lg pointer-events-auto">
                <svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth="1.5" d="M10.325 4.317c.426-1.756 2.924-1.756 3.35 0a1.724 1.724 0 002.573 1.066c1.543-.94 3.31.826 2.37 2.37a1.724 1.724 0 001.065 2.572c1.756.426 1.756 2.924 0 3.35a1.724 1.724 0 00-1.066 2.573c.94 1.543-.826 3.31-2.37 2.37a1.724 1.724 0 00-2.572 1.065c-.426 1.756-2.924 1.756-3.35 0a1.724 1.724 0 00-2.573-1.066c-1.543.94-3.31-.826-2.37-2.37a1.724 1.724 0 00-1.065-2.572c-1.756-.426-1.756-2.924 0-3.35a1.724 1.724 0 001.066-2.573c-.94-1.543.826-3.31 2.37-2.37.996.608 2.296.07 2.572-1.065z"></path></svg>
            </button>

            <div className={`flex-1 h-full flex items-center bg-black/80 border rounded-lg transition-all pointer-events-auto ${inputMode === 'text' ? 'border-cyan-400 border-glow-cyan' : 'border-white/20'}`}>
                <input 
                  ref={inputRef} type="text" value={textInput} 
                  onChange={(e) => setTextInput(e.target.value)}
                  onKeyDown={(e) => e.key === 'Enter' && handleSendText()}
                  placeholder={inputMode === 'voice' ? "Acoustic feed active..." : "Terminal override..."}
                  className="flex-1 bg-transparent py-2 px-4 text-[12px] font-mono tracking-widest text-white focus:outline-none placeholder-cyan-900/60"
                />
            </div>

            <div className="flex items-center gap-1.5 p-1 bg-black/70 border border-white/20 rounded-lg h-full pointer-events-auto">
                <button onClick={() => setIsMuted(!isMuted)} className={`h-full w-10 flex flex-col items-center justify-center gap-0.5 rounded border transition-all ${!isMuted ? 'bg-cyan-400/20 border-cyan-400 text-cyan-400 shadow-[0_0_12px_rgba(34,211,238,0.5)]' : 'bg-rose-500/10 border-rose-500/50 text-rose-500'}`}>
                    <svg className="w-3.5 h-3.5" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" d={!isMuted ? "M19 11a7 7 0 01-7 7m0 0a7 7 0 01-7-7m7 7v4m0 0H8m4 0h4m-4-8a3 3 0 01-3-3V5a3 3 0 116 0v6a3 3 0 01-3 3z" : "M18.364 18.364L5.636 5.636" } /></svg>
                </button>

                <button onClick={() => setInputMode(inputMode === 'voice' ? 'text' : 'voice')} className={`h-full w-10 flex flex-col items-center justify-center gap-0.5 rounded border border-cyan-400/40 text-cyan-400/70 bg-cyan-400/10 hover:border-cyan-400 transition-all`}>
                    <svg className="w-3.5 h-3.5" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" d="M9 12h6m-6 4h6m2 5H7a2 2 0 01-2-2V5a2 2 0 012-2h10a2 2 0 012 2v14a2 2 0 01-2 2z" /></svg>
                </button>

                <button onClick={isCameraActive ? stopCamera : startCamera} className={`h-full w-10 flex flex-col items-center justify-center gap-0.5 rounded border transition-all ${isCameraActive ? 'bg-cyan-400/20 border-cyan-400 text-cyan-400' : 'bg-rose-500/10 border-rose-500/50 text-rose-500'}`}>
                    <svg className="w-3.5 h-3.5" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" d="M15 10l4.553-2.276A1 1 0 0121 8.618v6.764a1 1 0 01-1.447.894L15 14M5 18h8a2 2 0 002-2V8a2 2 0 00-2-2H5a2 2 0 00-2 2v8a2 2 0 002 2z" /></svg>
                </button>

                <button onClick={isLive ? stopSession : startSession} disabled={appState === AppState.CONNECTING} className={`w-20 h-full rounded flex flex-col items-center justify-center transition-all border-2 relative overflow-hidden ${isLive ? 'bg-rose-500/30 border-rose-500 text-rose-500 shadow-[0_0_20px_rgba(244,63,94,0.6)]' : 'bg-cyan-400/30 border-cyan-400 text-cyan-400 shadow-[0_0_15px_rgba(34,211,238,0.4)]'}`}>
                    <div className={`absolute inset-0 animate-pulse opacity-30 ${isLive ? 'bg-rose-500' : 'bg-cyan-400'}`}></div>
                    <span className="text-[7px] font-orbitron font-bold tracking-[0.2em] z-10 uppercase">{isLive ? 'ABORT' : 'ENGAGE'}</span>
                </button>
            </div>
        </div>
      </div>

      {/* FOOTER - COMPACT */}
      <div className="w-full flex justify-between items-center font-orbitron text-[8px] text-cyan-400/40 tracking-[1.2em] uppercase pointer-events-none pb-2 flex-shrink-0">
        <span>UPLINK: {isLive ? 'ACTIVE' : 'IDLE'}</span>
        <span className="animate-pulse">IRIS_OS_v2.5</span>
        <span>OPTICS: {isCameraActive ? 'LIVE' : 'IDLE'}</span>
      </div>

      {appState === AppState.ERROR && errorMessage && <ErrorOverlay message={errorMessage} onReset={() => { setAppState(AppState.IDLE); setErrorMessage(null); }} />}
      {showSettings && <Settings apiKeys={apiKeys} onAddKey={(n, v) => setApiKeys(p => [...p, { id: crypto.randomUUID(), name: n, value: v, status: 'active' }])} onRemoveKey={(id) => setApiKeys(p => p.filter(k => k.id !== id))} onClose={() => setShowSettings(false)} soundsEnabled={soundsEnabled} onToggleSounds={() => setSoundsEnabled(!soundsEnabled)} />}

      <style>{`
        .mask-linear-gradient {
          mask-image: linear-gradient(to bottom, transparent, black 15%, black 85%, transparent);
          -webkit-mask-image: linear-gradient(to bottom, transparent, black 15%, black 85%, transparent);
        }
      `}</style>
    </div>
  );
};

export default App;