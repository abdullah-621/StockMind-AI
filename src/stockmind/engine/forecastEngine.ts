import type {
  ForecastModelName,
  ForecastOutput,
  MaterialRecord,
  ModelEvaluationMetrics,
  MonthlyDemandPoint,
} from './types';

export const FORECAST_ENGINE_NAME = 'StockMind statistical forecast (Moving Average / Holt / Seasonal Naive)';
export const FORECAST_ENGINE_VERSION = 'forecast-walkforward-v2.1-bom';

const MODELS: ForecastModelName[] = ['Moving Average', 'Holt Exponential Smoothing', 'Seasonal Naive'];

function addMonths(ym: string, offset: number): string {
  const [yStr, mStr] = ym.split('-');
  const date = new Date(Date.UTC(Number(yStr), Number(mStr) - 1 + offset, 1));
  return `${date.getUTCFullYear()}-${String(date.getUTCMonth() + 1).padStart(2, '0')}`;
}

function predictMovingAverage(history: number[], horizon: number, windowSize = 3): number[] {
  const buf = [...history];
  const preds: number[] = [];
  for (let i = 0; i < horizon; i++) {
    const slice = buf.slice(-Math.min(windowSize, buf.length));
    const avg = slice.length > 0 ? slice.reduce((a, b) => a + b, 0) / slice.length : 0;
    const val = Math.max(0, Number(avg.toFixed(1)));
    preds.push(val);
    buf.push(val);
  }
  return preds;
}

function predictHolt(history: number[], horizon: number, alpha = 0.38, beta = 0.14): number[] {
  if (history.length === 0) return Array(horizon).fill(0);
  if (history.length === 1) return Array(horizon).fill(Math.max(0, history[0]!));
  let level = history[0]!;
  let trend = history[1]! - history[0]!;
  for (let i = 1; i < history.length; i++) {
    const prevLevel = level;
    level = alpha * history[i]! + (1 - alpha) * (level + trend);
    trend = beta * (level - prevLevel) + (1 - beta) * trend;
  }
  const preds: number[] = [];
  let cumulative = 0;
  for (let h = 1; h <= horizon; h++) {
    // Damped trend so long horizons do not run away
    cumulative += trend * Math.pow(0.85, h - 1);
    preds.push(Math.max(0, Number((level + cumulative).toFixed(1))));
  }
  return preds;
}

function predictSeasonalNaive(
  history: number[],
  horizon: number,
  seasonalPeakMonths: number[],
  lastPeriodYm: string,
): number[] {
  const preds: number[] = [];
  for (let h = 1; h <= horizon; h++) {
    let val = 0;
    if (history.length >= 12) {
      // Same month one year earlier (repeats the last full year for longer horizons)
      val = history[history.length - 12 + ((h - 1) % 12)]!;
    } else if (history.length > 0) {
      // Under a year of history: last value, lifted in the material's peak months
      val = history[history.length - 1]!;
      const targetMonth = Number(addMonths(lastPeriodYm, h).split('-')[1]);
      if (seasonalPeakMonths.includes(targetMonth)) val *= 1.15;
    }
    preds.push(Math.max(0, Number(val.toFixed(1))));
  }
  return preds;
}

function predict(
  model: ForecastModelName,
  history: number[],
  horizon: number,
  peaks: number[],
  lastYm: string,
): number[] {
  if (model === 'Moving Average') return predictMovingAverage(history, horizon);
  if (model === 'Seasonal Naive') return predictSeasonalNaive(history, horizon, peaks, lastYm);
  return predictHolt(history, horizon);
}

function computeMetrics(modelName: ForecastModelName, actuals: number[], preds: number[]): ModelEvaluationMetrics {
  const n = Math.min(actuals.length, preds.length);
  if (n === 0) return { modelName, mae: 0, rmse: 0, wape: 0, validationPeriods: 0 };
  let absErr = 0;
  let sqErr = 0;
  let absActual = 0;
  for (let i = 0; i < n; i++) {
    const err = actuals[i]! - preds[i]!;
    absErr += Math.abs(err);
    sqErr += err * err;
    absActual += Math.abs(actuals[i]!);
  }
  return {
    modelName,
    mae: Number((absErr / n).toFixed(2)),
    rmse: Number(Math.sqrt(sqErr / n).toFixed(2)),
    // With no actual demand in the window WAPE is undefined; report 0 when the model also predicted 0, else 100.
    wape: absActual > 0 ? Number(((absErr / absActual) * 100).toFixed(1)) : absErr > 0 ? 100 : 0,
    validationPeriods: n,
  };
}

export interface WalkForwardFold {
  period: string;
  trainMonths: number;
  actual: number;
  predictions: Record<ForecastModelName, number>;
}

/**
 * Chronological walk-forward validation: for each validation month, every model is fitted only on the
 * months before it and predicts that one month. No future value is ever visible to a model.
 */
export function walkForwardValidate(
  values: number[],
  periods: string[],
  seasonalPeakMonths: number[],
  maxFolds = 6,
): WalkForwardFold[] {
  const n = values.length;
  const minTrain = Math.max(2, Math.min(n - 1, Math.max(3, n - maxFolds)));
  const folds: WalkForwardFold[] = [];
  for (let t = minTrain; t < n; t++) {
    const train = values.slice(0, t);
    const trainLastYm = periods[t - 1]!;
    const predictions = {} as Record<ForecastModelName, number>;
    for (const m of MODELS) predictions[m] = predict(m, train, 1, seasonalPeakMonths, trainLastYm)[0] ?? 0;
    folds.push({ period: periods[t]!, trainMonths: train.length, actual: values[t]!, predictions });
  }
  return folds;
}

/**
 * Demand forecast for one material. Compares three statistical models by walk-forward validation
 * and picks the lowest WAPE unless the user chose a model.
 */
export function runDemandForecast(
  material: MaterialRecord,
  history: MonthlyDemandPoint[],
  horizonMonths = 3,
  preferredModel?: ForecastModelName,
  upcomingBomQty = 0,
  bomDemandByMonth: Record<string, number> = {},
): ForecastOutput {
  const horizon = Math.min(12, Math.max(1, Math.round(horizonMonths)));
  const sorted = [...history].sort((a, b) => a.period.localeCompare(b.period));
  const values = sorted.map((p) => Number(p.actualQty ?? 0));
  const periods = sorted.map((p) => p.period);
  const lastYm = periods[periods.length - 1] ?? new Date().toISOString().slice(0, 7);

  const folds = values.length >= 3 ? walkForwardValidate(values, periods, material.seasonalPeakMonths) : [];
  const actuals = folds.map((f) => f.actual);
  const evaluations = MODELS.map((m) => computeMetrics(m, actuals, folds.map((f) => f.predictions[m])));

  const bestByWape = [...evaluations].sort((a, b) => a.wape - b.wape || a.rmse - b.rmse)[0]!;
  const selectedModel = preferredModel && MODELS.includes(preferredModel) ? preferredModel : bestByWape.modelName;
  const selectedEval = evaluations.find((e) => e.modelName === selectedModel)!;

  // Honest zero: a material with no consumption for 3+ months is not forecast from stale history.
  let trailingZeroMonths = 0;
  for (let i = values.length - 1; i >= 0 && values[i] === 0; i--) trailingZeroMonths++;
  const zeroDemand = values.length === 0 || trailingZeroMonths >= 3;

  const futurePreds = zeroDemand
    ? Array<number>(horizon).fill(0)
    : predict(selectedModel, values, horizon, material.seasonalPeakMonths, lastYm);

  const lastValue = values[values.length - 1] ?? 0;
  const residualScale = zeroDemand ? 0 : Math.max(selectedEval.rmse, lastValue * 0.08);

  const fitted = new Map(folds.map((f) => [f.period, f.predictions[selectedModel]]));
  const series: MonthlyDemandPoint[] = sorted.map((pt) => {
    const f = fitted.get(pt.period);
    return { period: pt.period, actualQty: pt.actualQty, isForecast: false, ...(f === undefined ? {} : { forecastQty: f }) };
  });
  // BOM-driven demand: what open production orders still need, by due month. It is a known input, not a
  // prediction, so each month's forecast is never below it. Overdue orders fall in the first forecast month.
  const bomByMonth = new Map<string, number>();
  let bomBeyond = 0;
  const firstYm = addMonths(lastYm, 1);
  const lastForecastYm = addMonths(lastYm, horizon);
  for (const [ym, qty] of Object.entries(bomDemandByMonth)) {
    if (!(qty > 0)) continue;
    if (ym > lastForecastYm) bomBeyond += qty;
    else {
      const key = ym < firstYm ? firstYm : ym;
      bomByMonth.set(key, (bomByMonth.get(key) ?? 0) + qty);
    }
  }
  const round1 = (n: number) => Number(n.toFixed(1));
  const finalPreds: number[] = [];
  for (let h = 1; h <= horizon; h++) {
    const statVal = futurePreds[h - 1] ?? 0;
    const bomQty = round1(bomByMonth.get(addMonths(lastYm, h)) ?? 0);
    const pointVal = Math.max(statVal, bomQty);
    finalPreds.push(pointVal);
    // Uncertainty grows with the square root of the horizon
    const band = Number((1.65 * residualScale * Math.sqrt(h)).toFixed(1));
    series.push({
      period: addMonths(lastYm, h),
      actualQty: null,
      isForecast: true,
      forecastQty: pointVal,
      statisticalQty: statVal,
      bomDemandQty: bomQty,
      lowerBound: Math.max(bomQty, 0, Number((statVal - band).toFixed(1))),
      upperBound: Math.max(bomQty, Number((statVal + band).toFixed(1))),
    });
  }

  const bomWithin = [...bomByMonth.values()].reduce((a, b) => a + b, 0);

  const recent = values.slice(-3);
  const prior = values.slice(-6, -3);
  const recent3Avg = recent.length ? recent.reduce((a, b) => a + b, 0) / recent.length : 0;
  const prior3Avg = prior.length ? prior.reduce((a, b) => a + b, 0) / prior.length : 0;
  const trendPct = prior3Avg > 0 ? Number((((recent3Avg - prior3Avg) / prior3Avg) * 100).toFixed(1)) : 0;

  const notice = zeroDemand
    ? values.length === 0
      ? `No consumption history is recorded for ${material.sku}, so the forecast is zero.`
      : `${material.sku} has had no consumption for the last ${trailingZeroMonths} months, so the forecast is held at zero rather than repeating older demand.` +
        (upcomingBomQty > 0
          ? ` Open production orders still need material; that BOM-driven demand is shown month by month and is the only demand in this forecast.`
          : ' No open production order needs it.')
    : null;

  const influentialFactors = [
    {
      factor: 'Recent 3-Month Consumption Momentum',
      weightLabel: zeroDemand ? 'No recent demand' : `${trendPct >= 0 ? '+' : ''}${trendPct}% vs prior quarter`,
      description: zeroDemand
        ? `Nothing consumed in the last ${trailingZeroMonths} months.`
        : `Trailing 3-month average is ${recent3Avg.toFixed(1)} ${material.uom}/mo.`,
    },
    {
      factor: 'BOM-driven demand (open production orders)',
      weightLabel: `${round1(bomWithin + bomBeyond).toLocaleString()} ${material.uom} still to issue`,
      description:
        bomWithin + bomBeyond > 0
          ? `Known input, not a prediction: required minus issued on open orders, by due month. ${round1(bomWithin).toLocaleString()} ${material.uom} falls inside this horizon; a month's forecast is never below it.`
          : 'No open production order currently needs this material.',
    },
    {
      factor: 'Seasonality',
      weightLabel: material.seasonalPeakMonths.length ? `Peak months: ${material.seasonalPeakMonths.join(', ')}` : 'Flat year-round',
      description: zeroDemand
        ? 'Peak months are on record, but with no recent consumption they are not applied.'
        : values.length >= 12
          ? 'Seasonal Naive repeats the same month of last year.'
          : 'Under 12 months of history: seasonal pattern cannot be confirmed from data yet.',
    },
    {
      factor: 'Supplier Lead Time',
      weightLabel: `${material.leadTimeDays} days`,
      description: `Replenishment from ${material.supplierName} must be planned ${material.leadTimeDays} days ahead.`,
    },
  ];

  const minTrainMonths = folds[0]?.trainMonths ?? 0;
  return {
    materialId: material.id,
    sku: material.sku,
    materialName: material.name,
    selectedModel,
    evaluations,
    series,
    nextPeriodForecast: finalPreds[0] ?? 0,
    totalHorizonForecast: Number(finalPreds.reduce((a, b) => a + b, 0).toFixed(1)),
    influentialFactors,
    splitSummary: folds.length
      ? `Walk-forward validation: ${folds.length} one-month-ahead tests (${folds[0]!.period} to ${folds[folds.length - 1]!.period}), each trained only on earlier months (${minTrainMonths}+ months).`
      : 'Not enough history to validate (fewer than 3 months).',
    modelVersion: FORECAST_ENGINE_VERSION,
    engineName: FORECAST_ENGINE_NAME,
    horizonMonths: horizon,
    modelChosenBy: preferredModel && MODELS.includes(preferredModel) ? 'User selection' : 'Lowest WAPE',
    validation: {
      method: 'Walk-forward (expanding window, one month ahead)',
      folds: folds.length,
      minTrainMonths,
      firstPeriod: folds[0]?.period ?? null,
      lastPeriod: folds[folds.length - 1]?.period ?? null,
    },
    zeroDemand,
    notice,
    bomDemand: {
      totalOpenQty: round1(bomWithin + bomBeyond),
      withinHorizonQty: round1(bomWithin),
      beyondHorizonQty: round1(bomBeyond),
      byMonth: [...bomByMonth.entries()].sort((a, b) => a[0].localeCompare(b[0])).map(([period, qty]) => ({ period, qty: round1(qty) })),
    },
  };
}
