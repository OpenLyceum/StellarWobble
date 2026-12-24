import { OBSERVATORY_MODEL_SETTINGS } from "../../StellarWobbleConstants.js";
/**
 * ObservatoryModel.ts
 *
 * Model for the Observatory screen: the user observes a target star night after
 * night, gets one noisy radial velocity per night, and adjusts a model curve
 * (period, amplitude, phase) until it fits. From the fitted period and
 * amplitude and the star's known mass comes the planet's minimum mass.
 *
 * Observations: each night is `cadence` days after the previous one, with the
 * time of night jittered by up to ±0.2 day and a 20 % chance that clouds push
 * it back by a further night. Each measurement has Gaussian noise of the chosen
 * spectrograph precision, which is also its error bar. With stellar jitter on,
 * the star's own surface motions add STELLAR_JITTER_MS more scatter that the
 * error bar does not include (as for real stars).
 *
 * Tools for the fit: the scatter about the model, also in units of the error
 * bars (about 1 = the model fits to within the noise), and a Lomb–Scargle
 * periodogram whose highest peak can be used as the model's period.
 */

import {
  BooleanProperty,
  DerivedProperty,
  Emitter,
  EnumerationProperty,
  NumberProperty,
  Property,
  type TReadOnlyProperty,
} from "scenerystack/axon";
import { dotRandom, Range } from "scenerystack/dot";
import type { TModel } from "scenerystack/joist";
import { minimumPlanetMass } from "../../common/model/orbitPhysics.js";
import {
  CADENCE_RANGE_DAYS,
  DAY_S,
  FIT_AMPLITUDE_RANGE_MS,
  FIT_PERIOD_RANGE_DAYS,
  INSTRUMENT_PRECISIONS_MS,
  JUPITER_MASS_KG,
  MAX_MEASUREMENTS,
  PERIODOGRAM_MAX_FREQUENCIES,
  PERIODOGRAM_MIN_MEASUREMENTS,
  PERIODOGRAM_OVERSAMPLING,
  STELLAR_JITTER_MS,
  SUN_MASS_KG,
} from "../../StellarWobbleConstants.js";
import { ObservatoryTarget } from "./ObservatoryTarget.js";
import { type PlanetSignal, randomMysterySignal, referenceSignal, signalVelocity } from "./PlanetSignal.js";
import { highestPeakPeriod, lombScargle, type Periodogram } from "./periodogram.js";

/** RMS residual (m/s) and the same scatter in units of each error bar. */
type Residuals = {
  readonly rms: number;
  readonly normalized: number;
};

/** Residuals of a fit against the measurements, or null with no data. */
function residualsOf(measurements: readonly Measurement[], fit: Omit<PlanetSignal, "starMass">): Residuals | null {
  if (measurements.length === 0) {
    return null;
  }
  let sum = 0;
  let normalizedSum = 0;
  for (const measurement of measurements) {
    const difference = measurement.velocity - signalVelocity(fit, measurement.time);
    sum += difference * difference;
    normalizedSum += (difference / measurement.uncertainty) ** 2;
  }
  return {
    rms: Math.sqrt(sum / measurements.length),
    normalized: Math.sqrt(normalizedSum / measurements.length),
  };
}

/** One radial-velocity measurement. */
export type Measurement = {
  /** Time, days since the first night. */
  readonly time: number;
  /** Measured radial velocity, m/s. */
  readonly velocity: number;
  /** 1σ uncertainty (the error bar), m/s. */
  readonly uncertainty: number;
};

/** Largest random shift of the time of night, days. */
const TIME_OF_NIGHT_JITTER: number = OBSERVATORY_MODEL_SETTINGS.TIME_OF_NIGHT_JITTER;

/** Chance that clouds cost a night. */
const CLOUD_PROBABILITY: number = OBSERVATORY_MODEL_SETTINGS.CLOUD_PROBABILITY;

export class ObservatoryModel implements TModel {
  public readonly targetProperty = new EnumerationProperty(ObservatoryTarget.MYSTERY);

  /** The true signal of the current target (hidden from the user until revealed). */
  public readonly signalProperty: Property<PlanetSignal>;

  /** Spectrograph precision (1σ noise of one measurement), m/s. */
  public readonly precisionProperty = new NumberProperty(OBSERVATORY_MODEL_SETTINGS.PRECISION_DEFAULT, {
    validValues: [...INSTRUMENT_PRECISIONS_MS],
  });

  /** Days between observing nights. */
  public readonly cadenceProperty = new NumberProperty(1, { range: CADENCE_RANGE_DAYS });

  /** The user's model: period (days), amplitude (m/s), phase (0–1). */
  public readonly fitPeriodProperty = new NumberProperty(OBSERVATORY_MODEL_SETTINGS.FIT_PERIOD_DEFAULT, {
    range: FIT_PERIOD_RANGE_DAYS,
  });
  public readonly fitAmplitudeProperty = new NumberProperty(OBSERVATORY_MODEL_SETTINGS.FIT_AMPLITUDE_DEFAULT, {
    range: FIT_AMPLITUDE_RANGE_MS,
  });
  public readonly fitPhaseProperty = new NumberProperty(0, { range: new Range(0, 1) });

  /** Plot the data folded on the fitted period (phase on the x axis). */
  public readonly foldProperty = new BooleanProperty(false);

  /** Draw the user's model curve. */
  public readonly showModelProperty = new BooleanProperty(true);

  /** Show the true signal. */
  public readonly revealProperty = new BooleanProperty(false);

  /** Add the star's own surface jitter to new measurements (not included in their error bars). */
  public readonly jitterProperty = new BooleanProperty(false);

  /** Show the periodogram in place of the measurements. */
  public readonly showPeriodogramProperty = new BooleanProperty(false);

  /** Measurements so far, oldest first. */
  public readonly measurements: Measurement[] = [];

  /** Fires when {@link measurements} changes. */
  public readonly measurementsChangedEmitter = new Emitter();

  /** Number of measurements (for readouts and descriptions). */
  private readonly _measurementCountProperty = new NumberProperty(0);
  public readonly measurementCountProperty: TReadOnlyProperty<number> = this._measurementCountProperty;

  /** A copy of {@link measurements}, republished once per observing batch or clear. */
  private readonly measurementsSnapshotProperty = new Property<readonly Measurement[]>([]);

  /** Time from the first measurement to the last, days (0 with fewer than two). */
  public readonly measurementSpanProperty: TReadOnlyProperty<number> = new DerivedProperty(
    [this.measurementsSnapshotProperty],
    (measurements) => (measurements.at(-1)?.time ?? 0) - (measurements[0]?.time ?? 0),
  );

  /** Whether the data set holds MAX_MEASUREMENTS: no more nights until it is cleared. */
  public readonly isFullProperty: TReadOnlyProperty<boolean> = new DerivedProperty(
    [this.measurementCountProperty],
    (count) => count >= MAX_MEASUREMENTS,
  );

  /** Both residuals of the user's model against the measurements, computed together (null with no data). */
  private readonly residualsProperty: TReadOnlyProperty<Residuals | null>;

  /** Root-mean-square difference between the measurements and the user's model, m/s (null with no data). */
  public readonly residualProperty: TReadOnlyProperty<number | null>;

  /**
   * The same scatter in units of each measurement's error bar, √(mean (residual/σ)²):
   * about 1 when the model fits to within the noise (null with no data).
   */
  public readonly normalizedResidualProperty: TReadOnlyProperty<number | null>;

  /** Minimum planet mass from the user's model, Jupiter masses. */
  public readonly inferredMassProperty: TReadOnlyProperty<number>;

  /** Time of the next observing night, days. */
  private nextNight = 0;

  /** The periodogram of the current measurements, computed on first use (undefined = not yet). */
  private cachedPeriodogram: Periodogram | null | undefined;

  public constructor() {
    this.signalProperty = new Property(randomMysterySignal());

    this.inferredMassProperty = new DerivedProperty(
      [this.fitAmplitudeProperty, this.fitPeriodProperty, this.signalProperty],
      (amplitude, period, signal) =>
        minimumPlanetMass(amplitude, period * DAY_S, signal.starMass * SUN_MASS_KG) / JUPITER_MASS_KG,
    );

    this.targetProperty.lazyLink((target) => {
      this.signalProperty.value =
        target === ObservatoryTarget.MYSTERY ? randomMysterySignal() : referenceSignal(target);
      this.clearData();
      this.revealProperty.value = false;
    });

    this.residualsProperty = new DerivedProperty(
      [this.measurementsSnapshotProperty, this.fitPeriodProperty, this.fitAmplitudeProperty, this.fitPhaseProperty],
      (measurements, period, amplitude, phase) => residualsOf(measurements, { period, amplitude, phase }),
    );
    this.residualProperty = new DerivedProperty([this.residualsProperty], (residuals) => residuals?.rms ?? null);
    this.normalizedResidualProperty = new DerivedProperty(
      [this.residualsProperty],
      (residuals) => residuals?.normalized ?? null,
    );

    this.measurementsChangedEmitter.addListener(() => {
      this.cachedPeriodogram = undefined;
    });
  }

  /** The user's model velocity at a time (days), m/s. */
  public fitVelocity(time: number): number {
    return signalVelocity(
      {
        period: this.fitPeriodProperty.value,
        amplitude: this.fitAmplitudeProperty.value,
        phase: this.fitPhaseProperty.value,
      },
      time,
    );
  }

  /** Observes `nights` nights, adding one measurement per night, up to MAX_MEASUREMENTS in all. */
  public observe(nights: number): void {
    const signal = this.signalProperty.value;
    const precision = this.precisionProperty.value;
    const jitter = this.jitterProperty.value ? STELLAR_JITTER_MS : 0;
    const count = Math.min(nights, MAX_MEASUREMENTS - this.measurements.length);
    if (count <= 0) {
      return;
    }
    for (let i = 0; i < count; i++) {
      while (dotRandom.nextDouble() < CLOUD_PROBABILITY) {
        this.nextNight += 1;
      }
      const time = Math.max(0, this.nextNight + (dotRandom.nextDouble() * 2 - 1) * TIME_OF_NIGHT_JITTER);
      this.measurements.push({
        time: time,
        velocity:
          signalVelocity(signal, time) + dotRandom.nextGaussian() * precision + dotRandom.nextGaussian() * jitter,
        uncertainty: precision,
      });
      this.nextNight += this.cadenceProperty.value;
    }
    this._measurementCountProperty.value = this.measurements.length;
    this.measurementsSnapshotProperty.value = this.measurements.slice();
    this.measurementsChangedEmitter.emit();
  }

  /** Removes every measurement and starts again at day 0. */
  public clearData(): void {
    this.measurements.length = 0;
    this.nextNight = 0;
    this._measurementCountProperty.value = 0;
    this.measurementsSnapshotProperty.value = [];
    this.measurementsChangedEmitter.emit();
  }

  /** Replaces the mystery star with a new random one. */
  public newMysteryStar(): void {
    this.targetProperty.value = ObservatoryTarget.MYSTERY;
    this.signalProperty.value = randomMysterySignal();
    this.clearData();
    this.revealProperty.value = false;
  }

  /**
   * The Lomb–Scargle periodogram of the measurements over the fit's period range,
   * or null with fewer than PERIODOGRAM_MIN_MEASUREMENTS. Cached until the data change.
   */
  public periodogram(): Periodogram | null {
    if (this.cachedPeriodogram === undefined) {
      this.cachedPeriodogram =
        this.measurements.length < PERIODOGRAM_MIN_MEASUREMENTS
          ? null
          : lombScargle(this.measurements.map(toPeriodogramPoint), {
              minPeriod: FIT_PERIOD_RANGE_DAYS.min,
              maxPeriod: FIT_PERIOD_RANGE_DAYS.max,
              oversampling: PERIODOGRAM_OVERSAMPLING,
              maxFrequencies: PERIODOGRAM_MAX_FREQUENCIES,
            });
    }
    return this.cachedPeriodogram;
  }

  /**
   * The refined period, days, of the highest periodogram peak whose period lies
   * in [minPeriod, maxPeriod] (the whole range by default), or null without a periodogram.
   */
  public peakPeriod(minPeriod = FIT_PERIOD_RANGE_DAYS.min, maxPeriod = FIT_PERIOD_RANGE_DAYS.max): number | null {
    const periodogram = this.periodogram();
    if (!periodogram) {
      return null;
    }
    // Frequencies increase along the grid, so the longest period comes first.
    const frequencies = periodogram.frequencies;
    let from = 0;
    while (from < frequencies.length && 1 / (frequencies[from] ?? 1) > maxPeriod) {
      from++;
    }
    let to = frequencies.length - 1;
    while (to >= 0 && 1 / (frequencies[to] ?? 1) < minPeriod) {
      to--;
    }
    const period = highestPeakPeriod(this.measurements.map(toPeriodogramPoint), periodogram, from, to);
    return period === null ? null : FIT_PERIOD_RANGE_DAYS.constrainValue(period);
  }

  /** Sets the model's period to the highest periodogram peak (in a period range, if given). */
  public usePeakPeriod(minPeriod?: number, maxPeriod?: number): void {
    const period = this.peakPeriod(minPeriod, maxPeriod);
    if (period !== null) {
      this.fitPeriodProperty.value = period;
    }
  }

  public reset(): void {
    this.precisionProperty.reset();
    this.cadenceProperty.reset();
    this.fitPeriodProperty.reset();
    this.fitAmplitudeProperty.reset();
    this.fitPhaseProperty.reset();
    this.foldProperty.reset();
    this.showModelProperty.reset();
    this.jitterProperty.reset();
    this.showPeriodogramProperty.reset();
    this.targetProperty.reset();
    this.newMysteryStar();
  }

  public step(_dt: number): void {
    // Nothing animates: observations happen when the user asks for them.
  }
}

/** A measurement as the periodogram takes it. */
function toPeriodogramPoint(measurement: Measurement): { time: number; value: number; uncertainty: number } {
  return { time: measurement.time, value: measurement.velocity, uncertainty: measurement.uncertainty };
}
