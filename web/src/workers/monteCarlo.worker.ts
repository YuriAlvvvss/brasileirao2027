import type { SimulatorPayload } from '../types/contracts';
import {
  MonteCarloEngine,
  type MatchLockMap,
  type SimulationOutput,
} from '../lib/monteCarloCore';

export type WorkerRequest =
  | {
      type: 'init';
      requestId: number;
      payload: SimulatorPayload;
      simulations?: number;
      seed?: number;
    }
  | {
      type: 'simulate';
      requestId: number;
      locks: MatchLockMap;
    };

export type WorkerResponse =
  | {
      type: 'ready';
      requestId: number;
      result: SimulationOutput;
    }
  | {
      type: 'result';
      requestId: number;
      result: SimulationOutput;
    }
  | {
      type: 'error';
      requestId: number;
      message: string;
    };

interface WorkerGlobalScopeLike {
  onmessage: ((event: MessageEvent<WorkerRequest>) => void) | null;
  postMessage: (message: WorkerResponse) => void;
}

const workerScope = self as unknown as WorkerGlobalScopeLike;

let engine: MonteCarloEngine | null = null;

workerScope.onmessage = (event: MessageEvent<WorkerRequest>) => {
  const msg = event.data;

  try {
    if (msg.type === 'init') {
      engine = new MonteCarloEngine(msg.payload, {
        simulations: msg.simulations,
        seed: msg.seed,
      });
      workerScope.postMessage({
        type: 'ready',
        requestId: msg.requestId,
        result: engine.baseline,
      });
      return;
    }

    if (msg.type === 'simulate') {
      if (!engine) {
        workerScope.postMessage({
          type: 'error',
          requestId: msg.requestId,
          message: 'Motor Monte Carlo ainda não foi inicializado no Web Worker.',
        });
        return;
      }

      const result = engine.simulate(msg.locks);
      workerScope.postMessage({
        type: 'result',
        requestId: msg.requestId,
        result,
      });
    }
  } catch (err: unknown) {
    const message =
      err instanceof Error ? err.message : 'Erro inesperado durante a simulação Monte Carlo.';
    workerScope.postMessage({
      type: 'error',
      requestId: msg.requestId,
      message,
    });
  }
};
