import { useEffect, useRef, useState } from 'react';
import type { SimulatorPayload } from '../types/contracts';
import {
  MonteCarloEngine,
  type MatchLockMap,
  type SimulationOutput,
} from '../lib/monteCarloCore';
import type { WorkerRequest, WorkerResponse } from '../workers/monteCarlo.worker';

export interface UseMonteCarloSimulatorResult {
  simulation: SimulationOutput | null;
  baseline: SimulationOutput | null;
  isInitializing: boolean;
  isSimulating: boolean;
  error: string | null;
}

export function useMonteCarloSimulator(
  simulator: SimulatorPayload,
  locks: MatchLockMap,
): UseMonteCarloSimulatorResult {
  const [simulation, setSimulation] = useState<SimulationOutput | null>(null);
  const [baseline, setBaseline] = useState<SimulationOutput | null>(null);
  const [isInitializing, setIsInitializing] = useState(true);
  const [isSimulating, setIsSimulating] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const workerRef = useRef<Worker | null>(null);
  const fallbackEngineRef = useRef<MonteCarloEngine | null>(null);
  const workerReadyRef = useRef(false);
  const latestRequestIdRef = useRef(0);
  const currentLocksRef = useRef<MatchLockMap>(locks);

  // Mantém a referência mais recente das travas para a janela de inicialização do Worker
  currentLocksRef.current = locks;

  // Inicializa o Worker uma única vez por payload simulator.json
  useEffect(() => {
    workerReadyRef.current = false;
    setIsInitializing(true);
    setIsSimulating(true);
    setError(null);

    const initRequestId = ++latestRequestIdRef.current;

    if (typeof Worker === 'undefined') {
      try {
        const engine = new MonteCarloEngine(simulator);
        fallbackEngineRef.current = engine;
        workerReadyRef.current = true;
        setBaseline(engine.baseline);
        const initialLocks = currentLocksRef.current;
        const initialResult =
          Object.keys(initialLocks).length > 0 ? engine.simulate(initialLocks) : engine.baseline;
        setSimulation(initialResult);
        setIsInitializing(false);
        setIsSimulating(false);
      } catch (err: unknown) {
        setError(
          err instanceof Error ? err.message : 'Falha ao inicializar o motor Monte Carlo.',
        );
        setIsInitializing(false);
        setIsSimulating(false);
      }
      return () => {
        fallbackEngineRef.current = null;
        workerReadyRef.current = false;
      };
    }

    const worker = new Worker(new URL('../workers/monteCarlo.worker.ts', import.meta.url), {
      type: 'module',
    });
    workerRef.current = worker;

    worker.onmessage = (event: MessageEvent<WorkerResponse>) => {
      const msg = event.data;

      if (msg.type === 'ready') {
        workerReadyRef.current = true;
        setBaseline(msg.result);
        setIsInitializing(false);

        const activeLocks = currentLocksRef.current;
        if (Object.keys(activeLocks).length > 0) {
          const simReqId = ++latestRequestIdRef.current;
          setIsSimulating(true);
          const req: WorkerRequest = {
            type: 'simulate',
            requestId: simReqId,
            locks: activeLocks,
          };
          worker.postMessage(req);
        } else if (msg.requestId === latestRequestIdRef.current) {
          setSimulation(msg.result);
          setIsSimulating(false);
          setError(null);
        }
        return;
      }

      // Descarta respostas obsoletas de cliques rápidos anteriores
      if (msg.requestId !== latestRequestIdRef.current) {
        return;
      }

      if (msg.type === 'result') {
        setSimulation(msg.result);
        setIsSimulating(false);
        setError(null);
        return;
      }

      if (msg.type === 'error') {
        setError(msg.message);
        setIsSimulating(false);
      }
    };

    worker.onerror = (event: ErrorEvent) => {
      setError(event.message || 'Erro interno no Web Worker de simulação.');
      setIsInitializing(false);
      setIsSimulating(false);
    };

    const initMsg: WorkerRequest = {
      type: 'init',
      requestId: initRequestId,
      payload: simulator,
    };
    worker.postMessage(initMsg);

    return () => {
      worker.terminate();
      workerRef.current = null;
      workerReadyRef.current = false;
    };
  }, [simulator]);

  // Re-simula trafegando apenas o mapa de travas sempre que `locks` mudar
  useEffect(() => {
    if (!workerReadyRef.current) {
      return;
    }

    const reqId = ++latestRequestIdRef.current;

    if (workerRef.current) {
      setIsSimulating(true);
      const req: WorkerRequest = {
        type: 'simulate',
        requestId: reqId,
        locks,
      };
      workerRef.current.postMessage(req);
      return;
    }

    if (fallbackEngineRef.current) {
      try {
        const result = fallbackEngineRef.current.simulate(locks);
        if (reqId === latestRequestIdRef.current) {
          setSimulation(result);
          setIsSimulating(false);
          setError(null);
        }
      } catch (err: unknown) {
        if (reqId === latestRequestIdRef.current) {
          setError(err instanceof Error ? err.message : 'Falha na simulação Monte Carlo.');
          setIsSimulating(false);
        }
      }
    }
  }, [locks]);

  return {
    simulation,
    baseline,
    isInitializing,
    isSimulating,
    error,
  };
}
