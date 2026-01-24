
import React, { useState } from 'react';
import { ApiKey } from '../types';

interface SettingsProps {
  apiKeys: ApiKey[];
  onAddKey: (name: string, value: string) => void;
  onRemoveKey: (id: string) => void;
  onClose: () => void;
  soundsEnabled: boolean;
  onToggleSounds: () => void;
}

const Settings: React.FC<SettingsProps> = ({ 
  apiKeys, 
  onAddKey, 
  onRemoveKey, 
  onClose, 
  soundsEnabled, 
  onToggleSounds 
}) => {
  const [newName, setNewName] = useState('');
  const [newValue, setNewValue] = useState('');

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (newName && newValue) {
      onAddKey(newName, newValue);
      setNewName('');
      setNewValue('');
    }
  };

  const handleSystemKeyManagement = async () => {
    if (window.aistudio && typeof window.aistudio.openSelectKey === 'function') {
      await window.aistudio.openSelectKey();
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 backdrop-blur-md p-4">
      <div className="w-full max-w-lg bg-slate-900 border border-cyan-500/30 rounded-xl overflow-hidden shadow-2xl">
        <div className="p-6 border-b border-cyan-500/20 flex justify-between items-center">
          <h2 className="font-orbitron text-lg text-cyan-400 tracking-wider uppercase">Modular Matrix</h2>
          <button onClick={onClose} className="text-slate-400 hover:text-white transition-colors">
            <svg className="w-6 h-6" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" d="M6 18L18 6M6 6l12 12"></path></svg>
          </button>
        </div>

        <div className="p-6 space-y-6">
          {/* Audio Preference */}
          <div className="flex items-center justify-between p-4 bg-slate-950/40 border border-slate-800 rounded-xl">
            <div className="flex flex-col gap-1">
              <span className="text-[10px] font-orbitron text-cyan-400/80 uppercase tracking-widest">Acoustic Feedback</span>
              <span className="text-[8px] text-slate-600 uppercase font-mono tracking-tighter">UI_SOUND_SENSORS</span>
            </div>
            <button 
              onClick={onToggleSounds}
              className={`w-12 h-5 rounded-full relative transition-all duration-300 border ${soundsEnabled ? 'bg-cyan-500/20 border-cyan-500/40 shadow-[0_0_10px_rgba(34,211,238,0.15)]' : 'bg-slate-800 border-slate-700'}`}
            >
              <div className={`absolute top-0.5 h-3.5 w-3.5 rounded-full transition-all duration-300 ${soundsEnabled ? 'right-1 bg-cyan-400 shadow-[0_0_5px_rgba(34,211,238,1)]' : 'left-1 bg-slate-600'}`}></div>
            </button>
          </div>

          {/* System Key Management */}
          <div className="p-4 bg-cyan-950/20 border border-cyan-500/10 rounded-xl space-y-3">
             <div className="flex justify-between items-center">
                <h3 className="text-[10px] font-orbitron text-cyan-400 uppercase tracking-widest">Standard Key (Normal)</h3>
                <div className="flex items-center gap-2">
                   <div className="w-1 h-1 rounded-full bg-cyan-400 animate-pulse"></div>
                   <span className="text-[7px] font-mono text-cyan-400 uppercase tracking-widest">ACTIVE</span>
                </div>
             </div>
             <p className="text-[9px] text-slate-500 leading-relaxed">
               Your environment API key is automatically synced. This allows for standard conversational features without additional project billing.
             </p>
             <button
              onClick={handleSystemKeyManagement}
              className="w-full bg-slate-800/50 hover:bg-slate-700/50 border border-slate-700/50 text-slate-400 font-orbitron py-2.5 rounded-lg transition-all text-[9px] tracking-[0.2em] uppercase"
             >
               Switch to Paid Project (Advanced)
             </button>
             <p className="text-[7px] text-slate-600 font-mono text-center">Requires Paid Google Cloud Project</p>
          </div>

          <form onSubmit={handleSubmit} className="space-y-4 pt-2">
             <h3 className="text-[10px] font-orbitron text-slate-500 uppercase tracking-widest px-1">External API Connectors</h3>
            <div className="grid grid-cols-2 gap-4">
              <input
                type="text"
                placeholder="Service (e.g. Spotify)"
                className="bg-slate-800 border border-slate-700 rounded-lg px-4 py-2 text-[10px] focus:outline-none focus:border-cyan-500 text-cyan-50"
                value={newName}
                onChange={(e) => setNewName(e.target.value)}
              />
              <input
                type="password"
                placeholder="API Key / Token"
                className="bg-slate-800 border border-slate-700 rounded-lg px-4 py-2 text-[10px] focus:outline-none focus:border-cyan-500 text-cyan-50"
                value={newValue}
                onChange={(e) => setNewValue(e.target.value)}
              />
            </div>
            <button
              type="submit"
              className="w-full bg-cyan-600/10 hover:bg-cyan-500/20 border border-cyan-500/20 text-cyan-400 font-orbitron py-2 rounded-lg transition-all text-[9px] tracking-widest uppercase"
            >
              Add Connector
            </button>
          </form>

          <div className="space-y-3 max-h-48 overflow-y-auto pr-2 custom-scrollbar">
            {apiKeys.length === 0 && <p className="text-slate-600 text-[10px] italic text-center py-4">No active external connectors.</p>}
            {apiKeys.map((key) => (
              <div key={key.id} className="flex items-center justify-between p-3 bg-slate-800/30 border border-slate-700/30 rounded-lg group">
                <div className="flex items-center gap-3">
                  <div className="w-1.5 h-1.5 rounded-full bg-cyan-500/50 animate-pulse"></div>
                  <div>
                    <p className="text-[10px] font-medium text-slate-300 uppercase tracking-wider">{key.name}</p>
                    <p className="text-[8px] text-slate-600 font-mono">****{key.value.slice(-4)}</p>
                  </div>
                </div>
                <button
                  onClick={() => onRemoveKey(key.id)}
                  className="text-red-500/40 hover:text-red-400 transition-all"
                >
                  <svg className="w-3.5 h-3.5" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" d="M19 7l-.867 12.142A2 2 0 0116.138 21H7.862a2 2 0 01-1.995-1.858L5 7m5 4v6m4-6v6m1-10V4a1 1 0 00-1-1h-4a1 1 0 00-1 1v3M4 7h16"></path></svg>
                </button>
              </div>
            ))}
          </div>
        </div>
      </div>
    </div>
  );
};

export default Settings;
