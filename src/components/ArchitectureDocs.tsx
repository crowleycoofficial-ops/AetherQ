import React from 'react';
import { BookOpen, Cpu, ShieldCheck, Activity, Layers, Database, Lock } from 'lucide-react';

export const ArchitectureDocs: React.FC = () => {
  return (
    <div className="bg-slate-950 border border-slate-800 rounded-xl p-6 shadow-2xl text-slate-300 space-y-8 font-sans text-sm leading-relaxed overflow-y-auto max-h-[740px]">
      {/* Title */}
      <div className="border-b border-slate-800 pb-4">
        <div className="flex items-center space-x-2 text-cyan-400 mb-1">
          <BookOpen className="w-5 h-5" />
          <h2 className="text-xl font-bold text-slate-100">
            Dossier d'Architecture & Spécifications Mathématiques
          </h2>
        </div>
        <p className="text-xs text-slate-400 font-mono">
          AETHER-Q : Ingestion Multi-QPU, Reconstruction de Takens, Exposants de Lyapunov & Homologie Persistante
        </p>
      </div>

      {/* 1. Architecture Globale et Schéma des Flux */}
      <section className="space-y-3">
        <h3 className="text-base font-bold text-slate-100 flex items-center space-x-2">
          <Cpu className="w-4 h-4 text-cyan-400" />
          <span>1. Architecture Globale et Flux de Données</span>
        </h3>
        <p className="text-slate-300">
          Le framework est structuré en trois couches étanches garantissant une isolation stricte entre l'acquisition
          matérielle asynchrone, le décodage non linéaire et l'analyse topologique des données (TDA).
        </p>

        <div className="bg-slate-900 border border-slate-800 rounded-lg p-4 font-mono text-xs text-cyan-300 overflow-x-auto">
          <pre>{`[ SOURCES QUANTIQUES & JEUX DE DONNÉES ]
  ├── IBM Quantum (Qiskit Runtime >= 2.0 : counts_or_bitstrings / observables ; qiskit.pulse retiré)
  ├── Dépôts Publics Vérifiés (Zenodo, NIST : integrated_iq, averaged_iq_sweep, HDF5, MAT, CSV)
  ├── AWS Braket (Rigetti Ankaa, IonQ Forte, QuEra Aquila)
  └── Azure Quantum (Quantinuum H-Series)
                 │
                 ▼ (gRPC / HTTPS asynchrone avec Exponential Backoff)
[ MODULE 1 : INGESTION & DATA LAKE ]
  ├── Abstract Provider Interface (base_provider.py)
  ├── Ingestion Queue (AsyncIO Worker Pool)
  └── Local Partitioned Storage (Apache Parquet + Snappy / DuckDB)
                 │
                 ▼ (Séries temporelles non discriminées)
[ MODULE 2 : PIPELINE DE DÉCODAGE & CHAOS ]
  ├── Filtres spectraux adaptatifs (Wiener & Wavelet Packet Denoising)
  ├── Information Mutuelle Moyenne (AMI) ──> Délai optimal τ
  ├── Faux Voisins les Plus Proches (FNN) ──> Dimension m
  ├── Plongement de Takens : v(t) = [x(t), x(t+τ), ..., x(t+(m-1)τ)]
  ├── Algorithme de Rosenstein / Kantz ──> Exposant de Lyapunov λ_max
  └── Dimension de corrélation de Grassberger-Procaccia D2
                 │
                 ▼ (Espace des phases déplié & Matrices de densité)
[ MODULE 3 : DÉTECTION DE CANAUX NON STANDARDS ]
  ├── Analyse Topologique des Données (TDA - Filtration Vietoris-Rips)
  ├── Paires de persistance (H0: composantes, H1: cycles fermés, H2: cavités)
  ├── Distance de Wasserstein / Bottleneck par rapport au bruit de Lindblad
  └── Auto-Encodeur Variationnel PyTorch (VAE Anomaly Scoring)
                 │
                 ▼
[ EXTENSION FACULTATIVE : active_experiment_design/ + server_runtime/ ]
  ├── Q-learning tabulaire (état M0/M1/M2 + qualité + mémoire)
  ├── Persistance SQLite WAL (data/runtime/aetherq_runtime.sqlite, triggers append-only + chaîne SHA-256)
  ├── Validation Statistique des Règles (n >= 3, R_moy > 0.01, cohérence >= 66%, t >= 1.5)
  ├── File de Calcul Dédiée + Workers Python isolés (SIGKILL sur timeout CPU bloquant)
  ├── Banc Expériences A/B/C (Signatures vs surrogates FFT, Inter-datasets, Balayage paramètres)
  ├── Orchestrateur @google/genai côté serveur (gemini-4-hydrogen, JSON contraint)
  └── Approbation humaine obligatoire (dispatch_performed=false) & évaluation externe
                 │
                 ▼
[ RAPPORT DE DIAGNOSTIC & VERDICT DE DÉTERMINISME ]`}</pre>
        </div>
      </section>

      {/* 2. Théorie & Fondements Mathématiques */}
      <section className="space-y-4">
        <h3 className="text-base font-bold text-slate-100 flex items-center space-x-2">
          <Activity className="w-4 h-4 text-rose-400" />
          <span>2. Fondements Mathématiques & Justification Algorithmique</span>
        </h3>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          <div className="bg-slate-900/60 p-4 rounded-lg border border-slate-800 space-y-2">
            <h4 className="font-semibold text-rose-300 text-xs uppercase tracking-wider font-mono">
              Théorème de Plongement de Takens (1981)
            </h4>
            <p className="text-xs text-slate-300 leading-relaxed">
              Pour un système dynamique autonome régie par une variété différentiable de dimension $d$, si nous
              n'observons qu'une seule observable scalaire $s(t) = h(x(t))$, le vecteur des retards :
            </p>
            <div className="bg-slate-950 p-2 rounded border border-slate-800 font-mono text-center text-xs text-cyan-300">
              v(t) = [s(t), s(t+&tau;), s(t+2&tau;), ..., s(t+(m-1)&tau;)]
            </div>
            <p className="text-xs text-slate-400">
              constitue un plongement topologique (difféomorphisme lisse) dès lors que $m &gt; 2d$. Les invariants
              géométriques de l'espace des phases réel (dimensions fractales, exposants de Lyapunov) sont ainsi préservés.
            </p>
          </div>

          <div className="bg-slate-900/60 p-4 rounded-lg border border-slate-800 space-y-2">
            <h4 className="font-semibold text-rose-300 text-xs uppercase tracking-wider font-mono">
              Exposant Maximal de Lyapunov (&lambda;<sub>max</sub>)
            </h4>
            <p className="text-xs text-slate-300 leading-relaxed">
              Caractérise le taux de divergence exponentielle de trajectoires infinitésimalement proches dans l'espace des
              phases :
            </p>
            <div className="bg-slate-950 p-2 rounded border border-slate-800 font-mono text-center text-xs text-rose-300">
              &lambda;<sub>max</sub> = lim<sub>t&rarr;&infin;</sub> (1/t) &middot; ln(||&delta;x(t)|| / ||&delta;x(0)||)
            </div>
            <p className="text-xs text-slate-400">
              Un exposant <strong>&lambda;<sub>max</sub> &gt; 0</strong> est la preuve formelle et nécessaire d'un
              comportement chaotique déterministe (sensibilité aux conditions initiales), excluant l'hypothèse d'un bruit
              thermique markovien purement aléatoire.
            </p>
          </div>
        </div>

        <div className="bg-slate-900/60 p-4 rounded-lg border border-slate-800 space-y-2">
          <h4 className="font-semibold text-purple-300 text-xs uppercase tracking-wider font-mono">
            Homologie Persistante (TDA) & Filtration de Vietoris-Rips
          </h4>
          <p className="text-xs text-slate-300 leading-relaxed">
            Pour un nuage de points spatial, le complexe de Vietoris-Rips VR<sub>&epsilon;</sub>(X) inclut un
            simplexe &sigma; si la distance maximale par paire est inf&eacute;rieure &agrave; &epsilon;. En faisant varier &epsilon;,
            nous traquons la naissance (b) et la mort (d) des g&eacute;n&eacute;rateurs du groupe d'homologie H<sub>k</sub>. Dans un bruit
            thermique de d&eacute;coh&eacute;rence, les cycles meurent quasi-instantan&eacute;ment (d - b &approx; 0). L'&eacute;mergence d'une persistance
            prolong&eacute;e atteste d'une vari&eacute;t&eacute; g&eacute;om&eacute;trique sous-jacente non al&eacute;atoire.
          </p>
        </div>
      </section>

      {/* 3. Sécurité & Tolérance aux Pannes */}
      <section className="space-y-3">
        <h3 className="text-base font-bold text-slate-100 flex items-center space-x-2">
          <ShieldCheck className="w-4 h-4 text-emerald-400" />
          <span>3. S&eacute;curit&eacute; (OWASP) & R&eacute;silience Op&eacute;rationnelle</span>
        </h3>
        <div className="grid grid-cols-1 md:grid-cols-3 gap-3 text-xs">
          <div className="p-3 bg-slate-900 rounded-lg border border-slate-800">
            <span className="font-bold text-slate-200 block mb-1">Authentification Forte</span>
            <p className="text-slate-400">
              Isolation des cl&eacute;s API QPU dans un coffre-fort de secrets chiffr&eacute; (KMS). Pas de token en clair dans le code
              ni les logs.
            </p>
          </div>
          <div className="p-3 bg-slate-900 rounded-lg border border-slate-800">
            <span className="font-bold text-slate-200 block mb-1">Tol&eacute;rance aux Coupures</span>
            <p className="text-slate-400">
              Strat&eacute;gie de repli exponentiel avec Jitter. Bascule automatique vers le moteur synth&eacute;tique physique en cas
              de d&eacute;connexion cloud.
            </p>
          </div>
          <div className="p-3 bg-slate-900 rounded-lg border border-slate-800">
            <span className="font-bold text-slate-200 block mb-1">Validation Stricte</span>
            <p className="text-slate-400">
              V&eacute;rification des invariants physiques : positivit&eacute; des matrices de densit&eacute; (&rho; &ge; 0), Tr(&rho;) = 1,
              et filtrage des valeurs aberrantes IQ.
            </p>
          </div>
        </div>
      </section>
    </div>
  );
};
