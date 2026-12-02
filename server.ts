/**
 * Point d'entrée full-stack AETHER-Q (Express + Vite en développement / dist en production).
 * Expose les endpoints /api/runtime/* couplant ActiveExperimentAgent à :
 * - une mémoire persistante structurée sur disque (data/runtime/aetherq_runtime_state.json)
 * - une file de calcul dédiée bornée (DedicatedComputeQueue)
 * - l'orchestrateur @google/genai côté serveur (gemini-4-hydrogen)
 */

import 'dotenv/config';
import express from 'express';
import { timingSafeEqual, createHash } from 'node:crypto';
import * as path from 'node:path';
import { createServer as createViteServer } from 'vite';
import { AetherQServerRuntime } from './src/server_runtime/aetherqRuntime';
import { MissingGeminiKeyError } from './src/server_runtime/geminiOrchestrator';

async function bootstrap(): Promise<void> {
  const app = express();
  // Protect all runtime endpoints, including reset, training, orchestration and reads.
  const accessToken=process.env.AETHERQ_ACCESS_TOKEN || '';
  const localDev=process.env.NODE_ENV !== 'production' && process.env.AETHERQ_LOCAL_DEV === '1';
  app.disable('x-powered-by');
  app.use((req,res,next)=>{
    res.setHeader('Cache-Control','no-store');
    const localAccess=localDev && ['127.0.0.1','::1','::ffff:127.0.0.1'].includes(req.socket.remoteAddress || '') && !accessToken;
    if (!localAccess && accessToken.length<24) return res.status(503).json({error:'AETHERQ_ACCESS_TOKEN absent ou trop court.'});
    const expected='Basic '+Buffer.from('aetherq:'+accessToken).toString('base64');
    const digest=(s:string)=>createHash('sha256').update(s).digest();
    if (!localAccess && !timingSafeEqual(digest(req.headers.authorization || ''),digest(expected))){
      res.setHeader('WWW-Authenticate','Basic realm="AETHER-Q", charset="UTF-8"');
      return res.status(401).json({error:'Authentification requise.'});
    }
    if (req.method==='POST' && req.headers.origin) {
      let expectedOrigin:string;
      try {expectedOrigin=process.env.APP_URL ? new URL(process.env.APP_URL).origin : new URL(req.protocol+'://'+req.get('host')).origin;}
      catch {return res.status(403).json({error:'Origine non configurée.'});}
      if(req.headers.origin!==expectedOrigin)return res.status(403).json({error:'Origine refusée.'});
    }
    if (req.method==='POST' && !req.is('application/json')) return res.status(415).json({error:'JSON requis.'});
    next();
  });
  app.use(express.json({ limit: '4mb' }));

  const runtime = new AetherQServerRuntime({
    storagePath: process.env.AETHERQ_RUNTIME_STORE || './data/runtime/aetherq_runtime.sqlite',
    maxConcurrency: 2,
    defaultTimeoutMs: 30_000,
  });

  app.get('/api/runtime/health', async (_req, res) => {
    try {
      const state = await runtime.getStatePayload();
      res.json({
        ok: true,
        schemaVersion: state.schemaVersion,
        storageEngine: state.storageEngine,
        ledgerIntegrity: state.ledgerIntegrity,
        geminiConfigured: state.geminiConfigured,
        workerMetrics: state.workerMetrics,
      });
    } catch (err) {
      res.status(500).json({
        error: err instanceof Error ? err.message : 'Erreur santé runtime.',
      });
    }
  });

  app.get('/api/runtime/state', async (_req, res) => {
    try {
      const state = await runtime.getStatePayload();
      res.json(state);
    } catch (err) {
      res.status(500).json({
        error: err instanceof Error ? err.message : 'Impossible de lire l’état persisté.',
      });
    }
  });

  app.get('/api/runtime/ledger/verify', async (_req, res) => {
    try {
      const status = await runtime.verifyLedger();
      res.json(status);
    } catch (err) {
      res.status(500).json({
        error: err instanceof Error ? err.message : 'Échec de vérification du registre immuable.',
      });
    }
  });

  app.post('/api/runtime/propose', async (req, res) => {
    try {
      const { observation, allowExploration } = req.body ?? {};
      const result = await runtime.propose({ observation, allowExploration });
      res.json(result);
    } catch (err) {
      res.status(400).json({
        error: err instanceof Error ? err.message : 'Échec de génération de proposition.',
      });
    }
  });

  app.post('/api/runtime/execute-proposal', async (req, res) => {
    try {
      const { proposal, observationBefore, seed } = req.body ?? {};
      const result = await runtime.executeProposal({ proposal, observationBefore, seed });
      res.json(result);
    } catch (err) {
      res.status(400).json({
        error: err instanceof Error ? err.message : 'Échec d’exécution sur le simulateur.',
      });
    }
  });

  app.post('/api/runtime/train', async (req, res) => {
    try {
      const { episodes, observation } = req.body ?? {};
      const result = await runtime.trainBatch({ episodes, observation });
      res.json(result);
    } catch (err) {
      res.status(400).json({
        error: err instanceof Error ? err.message : 'Échec de l’entraînement par lot.',
      });
    }
  });

  app.post('/api/runtime/evaluate', async (req, res) => {
    try {
      const { observation, title, provenance } = req.body ?? {};
      const result = await runtime.evaluateObservation({ observation, title, provenance });
      res.json(result);
    } catch (err) {
      res.status(400).json({
        error: err instanceof Error ? err.message : 'Échec de l’évaluation.',
      });
    }
  });

  app.post('/api/runtime/experiment/a', async (req, res) => {
    try {
      const { series, title, sha256, provenance } = req.body ?? {};
      const payload = await runtime.runExperimentA({ series, title, sha256, provenance });
      res.json(payload);
    } catch (err) {
      res.status(400).json({
        error: err instanceof Error ? err.message : 'Échec Expérience A.',
      });
    }
  });

  app.post('/api/runtime/experiment/b', async (req, res) => {
    try {
      const { datasets, includeSyntheticControls } = req.body ?? {};
      const payload = await runtime.runExperimentB({ datasets, includeSyntheticControls });
      res.json(payload);
    } catch (err) {
      res.status(400).json({
        error: err instanceof Error ? err.message : 'Échec Expérience B.',
      });
    }
  });

  app.post('/api/runtime/experiment/c', async (req, res) => {
    try {
      const { series, title, sha256, provenance } = req.body ?? {};
      const payload = await runtime.runExperimentC({ series, title, sha256, provenance });
      res.json(payload);
    } catch (err) {
      res.status(400).json({
        error: err instanceof Error ? err.message : 'Échec Expérience C.',
      });
    }
  });

  app.post('/api/runtime/test-worker-timeout', async (req, res) => {
    try {
      const { timeoutMs } = req.body ?? {};
      const payload = await runtime.testWorkerTimeoutLiberation(
        typeof timeoutMs === 'number' && timeoutMs >= 50 ? timeoutMs : 220
      );
      res.json(payload);
    } catch (err) {
      res.status(500).json({
        error: err instanceof Error ? err.message : 'Échec du test de libération timeout worker.',
      });
    }
  });

  app.post('/api/runtime/orchestrate', async (req, res) => {
    try {
      const { goal, maxSteps, observation } = req.body ?? {};
      const report = await runtime.orchestrateGoal({ goal, maxSteps, observation });
      res.json(report);
    } catch (err) {
      if (err instanceof MissingGeminiKeyError) {
        res.status(503).json({
          code: err.code,
          error: err.message,
        });
        return;
      }
      const message = err instanceof Error ? err.message : 'Erreur d’orchestration Gemini.';
      res.status(502).json({
        code: 'GEMINI_UPSTREAM_ERROR',
        error: message,
      });
    }
  });

  app.post('/api/runtime/reset', async (_req, res) => {
    try {
      const state = await runtime.reset();
      res.json(state);
    } catch (err) {
      res.status(500).json({
        error: err instanceof Error ? err.message : 'Impossible de réinitialiser le runtime.',
      });
    }
  });

  if (process.env.NODE_ENV !== 'production') {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(process.cwd(), 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  const port = Number(process.env.PORT || 3000);
  app.listen(port, localDev && !accessToken ? '127.0.0.1' : '0.0.0.0', () => {
    console.log(`[AETHER-Q] Server runtime + UI listening on http://0.0.0.0:${port}`);
  });
}

bootstrap().catch((err) => {
  console.error('[AETHER-Q] Fatal server startup error:', err);
  process.exit(1);
});
