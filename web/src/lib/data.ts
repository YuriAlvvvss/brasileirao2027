import type {
  BrasileiraoDataBundle,
  HistoryPayload,
  LatestPayload,
  SimulatorPayload,
  ValidationPayload,
} from '../types/contracts';

function buildDataUrl(filename: string): string {
  const base = import.meta.env.BASE_URL ?? './';
  const normalizedBase = base.endsWith('/') ? base : `${base}/`;
  return `${normalizedBase}data/${filename}`;
}

async function fetchJson<T>(filename: string, signal?: AbortSignal): Promise<T> {
  const url = buildDataUrl(filename);
  const response = await fetch(url, {
    signal,
    headers: { Accept: 'application/json' },
  });
  if (!response.ok) {
    throw new Error(`Falha ao carregar ${filename} (HTTP ${response.status}).`);
  }
  return (await response.json()) as T;
}

export async function loadAllData(signal?: AbortSignal): Promise<BrasileiraoDataBundle> {
  const [latest, simulator, history, validation] = await Promise.all([
    fetchJson<LatestPayload>('latest.json', signal),
    fetchJson<SimulatorPayload>('simulator.json', signal),
    fetchJson<HistoryPayload>('history.json', signal),
    fetchJson<ValidationPayload>('validation.json', signal),
  ]);

  return { latest, simulator, history, validation };
}
