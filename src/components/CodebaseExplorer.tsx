import React, { useState } from 'react';
import { PYTHON_CODEBASE } from '../data/pythonCodebase';
import { PythonCodeFile } from '../types';
import { 
  FileCode, 
  Folder, 
  Copy, 
  Check, 
  Download, 
  Search, 
  Terminal, 
  Cpu, 
  Layers, 
  Activity, 
  BookOpen, 
  CheckCircle2,
  Radio,
  Sparkles,
  Compass
} from 'lucide-react';

export const CodebaseExplorer: React.FC = () => {
  const [selectedFileId, setSelectedFileId] = useState<string>('qpu_base');
  const [copied, setCopied] = useState<boolean>(false);
  const [searchQuery, setSearchQuery] = useState<string>('');
  const [activeModuleFilter, setActiveModuleFilter] = useState<string>('all');

  const selectedFile = PYTHON_CODEBASE.find((f) => f.id === selectedFileId) || PYTHON_CODEBASE[0];

  const handleCopy = () => {
    navigator.clipboard.writeText(selectedFile.code);
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  };

  const handleDownload = () => {
    const blob = new Blob([selectedFile.code], { type: 'text/plain;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = selectedFile.filename;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    URL.revokeObjectURL(url);
  };

  const filteredFiles = PYTHON_CODEBASE.filter((f) => {
    const matchesSearch =
      f.filename.toLowerCase().includes(searchQuery.toLowerCase()) ||
      f.description.toLowerCase().includes(searchQuery.toLowerCase()) ||
      f.path.toLowerCase().includes(searchQuery.toLowerCase());
    const matchesModule = activeModuleFilter === 'all' || f.module === activeModuleFilter;
    return matchesSearch && matchesModule;
  });

  const getModuleIcon = (mod: PythonCodeFile['module']) => {
    switch (mod) {
      case 'ingestion':
        return <Cpu className="w-3.5 h-3.5 text-cyan-400" />;
      case 'chaos':
        return <Activity className="w-3.5 h-3.5 text-rose-400" />;
      case 'nonstandard':
        return <Layers className="w-3.5 h-3.5 text-purple-400" />;
      case 'transmitter':
        return <Radio className="w-3.5 h-3.5 text-amber-400" />;
      case 'translation':
        return <Sparkles className="w-3.5 h-3.5 text-emerald-400" />;
      case 'simulation':
        return <Terminal className="w-3.5 h-3.5 text-emerald-400" />;
      case 'active_design':
        return <Compass className="w-3.5 h-3.5 text-cyan-300" />;
      case 'scripts':
        return <Terminal className="w-3.5 h-3.5 text-amber-400" />;
      case 'tests':
        return <CheckCircle2 className="w-3.5 h-3.5 text-blue-400" />;
      case 'docs':
        return <BookOpen className="w-3.5 h-3.5 text-slate-400" />;
    }
  };

  return (
    <div className="bg-slate-950 border border-slate-800 rounded-xl overflow-hidden shadow-2xl flex flex-col h-[740px]">
      {/* Header bar */}
      <div className="bg-slate-900/90 border-b border-slate-800 px-4 py-3 flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center space-x-2">
          <FileCode className="w-5 h-5 text-cyan-400" />
          <h2 className="text-sm font-semibold text-slate-100">
            Explorateur du Code Source Python 3.11+ (Architecture Modulaire)
          </h2>
          <span className="text-xs bg-cyan-950 text-cyan-400 px-2 py-0.5 rounded border border-cyan-800/60 font-mono">
            {PYTHON_CODEBASE.length} fichiers
          </span>
        </div>

        {/* Action Controls */}
        <div className="flex items-center space-x-2">
          <button
            onClick={handleCopy}
            className="flex items-center space-x-1.5 px-3 py-1.5 rounded-lg text-xs font-medium bg-slate-800 hover:bg-slate-700 text-slate-200 border border-slate-700 transition"
          >
            {copied ? <Check className="w-3.5 h-3.5 text-emerald-400" /> : <Copy className="w-3.5 h-3.5" />}
            <span>{copied ? 'Copié !' : 'Copier le code'}</span>
          </button>
          <button
            onClick={handleDownload}
            className="flex items-center space-x-1.5 px-3 py-1.5 rounded-lg text-xs font-medium bg-cyan-600/20 hover:bg-cyan-600/30 text-cyan-300 border border-cyan-500/40 transition"
          >
            <Download className="w-3.5 h-3.5" />
            <span>Télécharger (.py)</span>
          </button>
        </div>
      </div>

      {/* Main Container with Sidebar + Code Viewer */}
      <div className="flex-1 flex flex-col md:flex-row min-h-0">
        {/* Left Sidebar: File Tree & Filter */}
        <div className="w-full md:w-80 bg-slate-900/40 border-r border-slate-800 p-3 flex flex-col min-h-0">
          {/* Search Box */}
          <div className="relative mb-2">
            <Search className="w-3.5 h-3.5 text-slate-500 absolute left-2.5 top-2.5" />
            <input
              type="text"
              placeholder="Rechercher fichier, classe..."
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              className="w-full bg-slate-950 border border-slate-800 rounded-lg pl-8 pr-3 py-1.5 text-xs text-slate-200 placeholder-slate-500 focus:outline-none focus:border-cyan-500 transition"
            />
          </div>

          {/* Module Filter Pills */}
          <div className="flex flex-wrap gap-1 mb-2">
            {[
              { id: 'all', label: 'Tous' },
              { id: 'ingestion', label: 'Ingestion' },
              { id: 'chaos', label: 'Chaos' },
              { id: 'nonstandard', label: 'TDA/VAE' },
              { id: 'transmitter', label: 'Émetteur' },
              { id: 'translation', label: 'Traducteur' },
              { id: 'active_design', label: 'Design Actif' },
              { id: 'scripts', label: 'Scripts' },
            ].map((pill) => (
              <button
                key={pill.id}
                onClick={() => setActiveModuleFilter(pill.id)}
                className={`px-2 py-0.5 text-[10px] rounded font-mono transition ${
                  activeModuleFilter === pill.id
                    ? 'bg-cyan-500/20 text-cyan-300 border border-cyan-500/40 font-semibold'
                    : 'text-slate-400 hover:text-slate-200'
                }`}
              >
                {pill.label}
              </button>
            ))}
          </div>

          {/* File List */}
          <div className="flex-1 overflow-y-auto space-y-1 pr-1 custom-scrollbar">
            {filteredFiles.map((file) => {
              const isSelected = file.id === selectedFile.id;
              return (
                <button
                  key={file.id}
                  onClick={() => setSelectedFileId(file.id)}
                  className={`w-full text-left p-2 rounded-lg text-xs transition flex items-start space-x-2 border ${
                    isSelected
                      ? 'bg-slate-800/90 border-cyan-500/40 text-cyan-200 shadow-sm'
                      : 'border-transparent hover:bg-slate-900/60 text-slate-300'
                  }`}
                >
                  <div className="mt-0.5">{getModuleIcon(file.module)}</div>
                  <div className="flex-1 min-w-0">
                    <div className="font-mono font-medium truncate">{file.filename}</div>
                    <div className="text-[10px] text-slate-500 truncate">{file.path}</div>
                  </div>
                </button>
              );
            })}
          </div>

          {/* File description bottom banner */}
          <div className="mt-2 p-2 bg-slate-950/80 rounded border border-slate-800/80 text-[11px] text-slate-400">
            <span className="font-semibold text-slate-300 block mb-0.5">Rôle du module :</span>
            {selectedFile.description}
          </div>
        </div>

        {/* Right Area: Code Display */}
        <div className="flex-1 flex flex-col bg-slate-950 min-h-0 overflow-hidden">
          {/* File info bar */}
          <div className="px-4 py-2 bg-slate-900/50 border-b border-slate-800/80 flex items-center justify-between text-xs font-mono text-slate-400">
            <div className="flex items-center space-x-2">
              <Folder className="w-3.5 h-3.5 text-cyan-500" />
              <span>src/{selectedFile.path}</span>
            </div>
            <div className="text-[11px] text-slate-500">
              {selectedFile.code.split('\n').length} lignes | Python 3.11+
            </div>
          </div>

          {/* Code text area with line numbers */}
          <div className="flex-1 overflow-auto p-4 font-mono text-xs leading-relaxed text-slate-300 select-text">
            <pre className="grid grid-cols-[auto_1fr] gap-x-4">
              {/* Line numbers */}
              <span className="text-slate-600 text-right select-none pr-2 border-r border-slate-800">
                {selectedFile.code.split('\n').map((_, idx) => (
                  <span key={idx} className="block">
                    {idx + 1}
                  </span>
                ))}
              </span>
              {/* Code content */}
              <code className="text-slate-200 overflow-x-auto whitespace-pre">
                {selectedFile.code}
              </code>
            </pre>
          </div>
        </div>
      </div>
    </div>
  );
};
