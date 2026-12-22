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

export type MlPredictionSource = "live" | "precomputed";
export interface SourcedMlPrediction extends MlPrediction {
  source: MlPredictionSource;
}

/** One material's live-ML inputs, built by services.server.ts from app data. */
export interface MlFeatureInput {
  sku: string;
  /** Display category name from the DB, e.g. "Knitted Fabrics". */
  categoryName: string;
  /** Monthly consumed qty, oldest first (same series the engines use). */
  monthlyConsumptions: number[];
  /** Current closing/available qty across the scoped warehouses. */
  closingQty: number;
  /** Open BOM demand qty for this material. */
  openBomDemand: number;
  /** Reference month index 0-11 (training used t % 12; calendar month-1 matches). */
  monthNum: number;
}

const CATEGORY_SLUGS: Record<string, string> = {
  "Knitted Fabrics": "knitted_fabric",
  "Woven Fabrics": "woven_fabric",
  "Spinning Yarns": "yarn",
  "Trims & Accessories": "trims",
  "Dyeing Auxiliaries": "dyeing_auxiliary",
};

export function mlCategorySlug(categoryName: string): string | null {
  return CATEGORY_SLUGS[categoryName] ?? null;
}

const mean = (xs: number[]) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : 0);
const std = (xs: number[]) => {
  if (!xs.length) return 0;
  const m = mean(xs);
  return Math.sqrt(mean(xs.map((x) => (x - m) ** 2)));
};
const tail = (xs: number[], n: number) => xs.slice(-n);
const at = (xs: number[], back: number) => xs[xs.length - back] ?? 0;

/** Faithful port of fc_features() in ml-service/train_models.py. */
export function buildForecastFeatures(input: MlFeatureInput, category: string) {
  const s = input.monthlyConsumptions.map((v) => Math.max(0, Number(v) || 0));
  return {
    lag1: at(s, 1),
    lag2: at(s, 2),
    lag3: at(s, 3),
    lag12: s.length >= 12 ? at(s, 12) : mean(s),
    mean3: mean(tail(s, 3)),
    mean6: mean(tail(s, 6)),
    mean_all: mean(s),
    std_all: std(s),
    active_share: s.length ? s.filter((v) => v > 0).length / s.length : 0,
    month_num: input.monthNum,
    open_bom_demand: Math.max(0, input.openBomDemand || 0),
    category,
  };
}

/** Faithful port of ds_features() in ml-service/train_models.py. */
export function buildDeadStockFeatures(input: MlFeatureInput, category: string) {
  const s = input.monthlyConsumptions.map((v) => Math.max(0, Number(v) || 0));
  const t = s.length - 1;
  let lastNz = -1;
  s.forEach((v, i) => {
    if (v > 0) lastNz = i;
  });
  const closing = Math.max(0, input.closingQty || 0);
  const prev3 = s.length >= 6 ? mean(s.slice(-6, -3)) : mean(s);
  return {
    cons_last1: at(s, 1),
    cons_last3: tail(s, 3).reduce((a, b) => a + b, 0),
    cons_last6: tail(s, 6).reduce((a, b) => a + b, 0),
    cons_mean: mean(s),
    cons_std: std(s),
    active_share: s.length ? s.filter((v) => v > 0).length / s.length : 0,
    months_since_consumption: lastNz >= 0 ? t - lastNz : t + 1,
    trend_3v6: mean(tail(s, 3)) - prev3,
    closing_qty: closing,
    months_of_supply: closing / (mean(tail(s, 3)) + 1),
    open_bom_demand: Math.max(0, input.openBomDemand || 0),
    month_num: input.monthNum,
    category,
  };
}

interface LiveResult {
  forecast: number;
  deadStockProb: number;
}

async function postJson(base: string, path: string, body: unknown): Promise<unknown | null> {
  try {
    const res = await fetch(`${base}${path}`, {
      method: "POST",
      headers: mlHeaders({ "content-type": "application/json" }),
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(mlTimeoutMs()),
    });
    if (!res.ok) return null;
    return await res.json();
  } catch {
    return null;
  }
}

function validLive(forecast: unknown, prob: unknown): LiveResult | null {
  if (typeof forecast !== "number" || !Number.isFinite(forecast)) return null;
  if (typeof prob !== "number" || !Number.isFinite(prob)) return null;
  return {
    forecast: Math.max(0, forecast),
    deadStockProb: Math.min(1, Math.max(0, prob)),
  };
}

/** Prefer one batch call; older deployed ML services without /predict/batch
 *  fall back to per-material calls with bounded concurrency. */
async function fetchLivePredictions(
  base: string,
  items: { sku: string; forecast: unknown; deadStock: unknown }[],
): Promise<Map<string, LiveResult>> {
  const out = new Map<string, LiveResult>();
  const batch = (await postJson(base, "/predict/batch", {
    items: items.map((i) => ({ sku: i.sku, forecast: i.forecast, dead_stock: i.deadStock })),
  })) as {
    predictions?: {
      sku?: string;
      forecast_next_month_qty?: unknown;
      dead_stock_prob_90d?: unknown;
    }[];
  } | null;
  if (batch?.predictions?.length) {
    for (const p of batch.predictions) {
      if (!p.sku) continue;
      const v = validLive(p.forecast_next_month_qty, p.dead_stock_prob_90d);
      if (v) out.set(p.sku, v);
    }
    if (out.size) return out;
  }
  const CONCURRENCY = 10;
  let next = 0;
  await Promise.all(
    Array.from({ length: Math.min(CONCURRENCY, items.length) }, async () => {
      while (next < items.length) {
        const item = items[next++]!;
        const [f, d] = await Promise.all([
          postJson(base, "/predict/forecast", item.forecast),
          postJson(base, "/predict/dead-stock", item.deadStock),
        ]);
        const v = validLive(
          (f as { forecast_next_month_qty?: unknown } | null)?.forecast_next_month_qty,
          (d as { dead_stock_prob_90d?: unknown } | null)?.dead_stock_prob_90d,
        );
        if (v) out.set(item.sku, v);
      }
    }),
  );
  return out;
}

// Short in-memory cache so repeated analytics loads do not re-call the ML
// service for identical inputs. Keyed by the full feature input.
const liveCache = new Map<string, { at: number; value: LiveResult }>();
const LIVE_CACHE_TTL_MS = 5 * 60 * 1000;

/**
 * Analytics lookup with real live ML: when ML_SERVICE_URL is set, healthy and
 * serving the expected model version, per-material features are sent to the
 * ML service and results are labelled source "live". Any failure (unset,
 * unhealthy, version mismatch, timeout, bad payload, unknown category) falls
 * back per material to the precomputed synthetic-v2 prediction, labelled
 * "precomputed", so the UI can show honestly where each number came from.
 */
export async function getMlPredictionsForMaterials(
  inputs: MlFeatureInput[],
): Promise<Map<string, SourcedMlPrediction>> {
  const out = new Map<string, SourcedMlPrediction>();
  const fallbackAll = () => {
    for (const input of inputs) {
      const p = precomputedMlPrediction(input.sku);
      if (p) out.set(input.sku, { ...p, source: "precomputed" });
    }
    return out;
  };
  const base = mlBaseUrl();
  if (!base || inputs.length === 0) return fallbackAll();
  const status = await mlServiceStatus();
  if (!status.healthy || !status.versionMatches) return fallbackAll();

  const now = Date.now();
  const pending: { sku: string; forecast: unknown; deadStock: unknown; key: string }[] = [];
  for (const input of inputs) {
    const category = mlCategorySlug(input.categoryName);
    if (!category || input.monthlyConsumptions.length === 0) continue;
    const forecast = buildForecastFeatures(input, category);
    const deadStock = buildDeadStockFeatures(input, category);
    const key = JSON.stringify([input.sku, forecast, deadStock]);
    const cached = liveCache.get(key);
    if (cached && now - cached.at < LIVE_CACHE_TTL_MS) {
      out.set(input.sku, {
        sku: input.sku,
        mlForecastNextMonthQty: cached.value.forecast,
        mlDeadStockProb90d: cached.value.deadStockProb,
        source: "live",
      });
    } else {
      pending.push({ sku: input.sku, forecast, deadStock, key });
    }
  }
  if (pending.length) {
    const live = await fetchLivePredictions(base, pending);
    for (const item of pending) {
      const v = live.get(item.sku);
      if (!v) continue;
      liveCache.set(item.key, { at: now, value: v });
      out.set(item.sku, {
        sku: item.sku,
        mlForecastNextMonthQty: v.forecast,
        mlDeadStockProb90d: v.deadStockProb,
        source: "live",
      });
    }
  }
  for (const input of inputs) {
    if (out.has(input.sku)) continue;
    const p = precomputedMlPrediction(input.sku);
    if (p) out.set(input.sku, { ...p, source: "precomputed" });
  }
  return out;
}

/** Precomputed-only lookup kept for callers without feature inputs. */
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
