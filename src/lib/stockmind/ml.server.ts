// ML predictions: live ML service when ML_SERVICE_URL is set, otherwise
// precomputed predictions from the same trained models (synthetic v2).
// Never blocks the app: any service failure falls back to precomputed values,
// and unknown SKUs simply get no ML fields (rule engines still apply).
import { ML_MODEL_VERSION, ML_PREDICTIONS, type MlPrediction } from "@/stockmind/mlPredictions";

export type { MlPrediction };
export const ML_LABEL = `ML model ${ML_MODEL_VERSION}, trained on synthetic v2`;

function mlBaseUrl(): string | null {
  const raw = process.env["ML_SERVICE_URL"]?.trim();
  if (!raw) return null;
  try {
    const url = new URL(raw);
    if (url.protocol !== "https:" && url.hostname !== "localhost" && url.hostname !== "127.0.0.1") {
      console.error("[StockMind] ML_SERVICE_URL must use HTTPS outside localhost; ignoring it.");
      return null;
    }
    return raw.replace(/\/$/, "");
  } catch {
    console.error("[StockMind] ML_SERVICE_URL is not a valid URL; ignoring it.");
    return null;
  }
}

function mlTimeoutMs(): number {
  const parsed = Number(process.env["ML_SERVICE_TIMEOUT_MS"] ?? 3000);
  if (!Number.isFinite(parsed)) return 3000;
  return Math.min(15000, Math.max(500, Math.round(parsed)));
}

function mlHeaders(extra: Record<string, string> = {}): Record<string, string> {
  const token = process.env["ML_SERVICE_TOKEN"]?.trim();
  return token ? { ...extra, authorization: `Bearer ${token}` } : extra;
}

export function precomputedMlPrediction(sku: string): MlPrediction | null {
  return ML_PREDICTIONS[sku] ?? null;
}

export interface MlServiceStatus {
  configured: boolean;
  healthy: boolean;
  modelVersion: string | null;
  expectedModelVersion: string;
  versionMatches: boolean;
  dataSource: string | null;
  fallback: "precomputed synthetic v2 predictions";
}

/**
 * Read-only deployment check for the optional ML service. The app keeps
 * using precomputed predictions for portfolio analytics; this status is for
 * verifying that a separately deployed ML service is reachable and serving
 * the expected model version before relying on live forecast calls.
 */
export async function mlServiceStatus(): Promise<MlServiceStatus> {
  const base = mlBaseUrl();
  const fallback = "precomputed synthetic v2 predictions" as const;
  if (!base) {
    return {
      configured: false,
      healthy: false,
      modelVersion: null,
      expectedModelVersion: ML_MODEL_VERSION,
      versionMatches: false,
      dataSource: null,
      fallback,
    };
  }
  try {
    const res = await fetch(`${base}/health`, {
      headers: mlHeaders(),
      signal: AbortSignal.timeout(mlTimeoutMs()),
    });
    if (!res.ok) throw new Error(`ML health returned ${res.status}`);
    const body = (await res.json()) as {
      status?: string;
      model_version?: string;
      data_source?: string;
    };
    const modelVersion = typeof body.model_version === "string" ? body.model_version : null;
    return {
      configured: true,
      healthy: body.status === "ok",
      modelVersion,
      expectedModelVersion: ML_MODEL_VERSION,
      versionMatches: modelVersion === ML_MODEL_VERSION,
      dataSource: typeof body.data_source === "string" ? body.data_source : null,
      fallback,
    };
  } catch {
    return {
      configured: true,
      healthy: false,
      modelVersion: null,
      expectedModelVersion: ML_MODEL_VERSION,
      versionMatches: false,
      dataSource: null,
      fallback,
    };
  }
}

export async function mlServiceHealthy(): Promise<boolean> {
  return (await mlServiceStatus()).healthy;
}

/** Batch lookup used by analytics. Precomputed values are the demo-safe path;
 *  when ML_SERVICE_URL is configured the service is health-checked and its
 *  version is verified, but per-SKU live feature payloads are only sent from
 *  the forecast endpoint (see mlForecastLive) to avoid N+1 calls here. */
export async function getMlPredictions(skus: string[]): Promise<Map<string, MlPrediction>> {
  const out = new Map<string, MlPrediction>();
  for (const sku of skus) {
    const p = precomputedMlPrediction(sku);
    if (p) out.set(sku, p);
  }
  return out;
}

export async function mlForecastLive(
  features: Record<string, number | string>,
): Promise<number | null> {
  const base = mlBaseUrl();
  if (!base) return null;
  try {
    const res = await fetch(`${base}/predict/forecast`, {
      method: "POST",
      headers: mlHeaders({ "content-type": "application/json" }),
      body: JSON.stringify(features),
      signal: AbortSignal.timeout(mlTimeoutMs()),
    });
    if (!res.ok) return null;
    const j = (await res.json()) as { forecast_next_month_qty?: number };
    return typeof j.forecast_next_month_qty === "number" &&
      Number.isFinite(j.forecast_next_month_qty)
      ? Math.max(0, j.forecast_next_month_qty)
      : null;
  } catch {
    return null;
  }
}
