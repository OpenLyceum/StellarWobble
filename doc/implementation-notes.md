# Stellar Wobble — implementation notes

This note covers architecture and decisions; the physics is in [model.md](model.md).

## Layout

```
src/
  StellarWobble{Colors,Constants,Namespace}.ts   colours (with default + projector), constants (SI), namespace
  common/
    TimeModel.ts                template-owned composable clock
    model/orbitPhysics.ts       pure two-body + line-of-sight functions (no SceneryStack beyond Vector3)
    model/stellarSpectrum.ts    absorption lines, Doppler shift, spectrum intensity, magnification factor
    model/starAppearance.ts     temperature / relative radius from mass (drawing only)
    model/OrbitalSystem.ts      shared model of Wobble + Viewing Angle (Properties, clock in orbits, RV trace)
    view/blackbodyColor.ts      approximate blackbody RGB colour from effective temperature
    view/SpectrumStripNode.ts   canvas strip painted per pixel column from an intensity function
    view/FullSpectrumNode.ts    380–700 nm lab + star strips, line labels, zoom boxes
    view/SpectralLineZoomNode.ts  ±1 nm window: strips, profile, rest marker, shift arrow, Δλ, magnification
    view/ChartFrameNode.ts      bamboo chart frame (copied from RelativisticDynamics)
    view/controls.ts            createNumberControl (log scale), createCheckbox, explanation button, equation node
    view/formatters.ts          periods, speeds, planet masses with localized units
    view/StarNode.ts            glowing star coloured by temperature
  doppler/        DopplerModel (two speed scales), WaveViewNode (camera-follows-star wavefronts)
  wobble/         WobbleModel (OrbitalSystem edge-on), TopViewNode, LiveRVChartNode
  viewing-angle/  ViewingAngleModel (+ minimum mass), Orbit3DViewNode, SkyViewNode, PhaseRVChartNode
  observatory/    ObservatoryModel, ObservatoryTarget (enumeration), PlanetSignal, periodogram (Lomb–Scargle),
                  ObservatoryChartNode, PeriodogramNode (drawn in place of the chart)
  preferences/    StellarWobblePreferencesModel (?showEquations), constructed in src/main.ts and passed explicitly
```

## Decisions

- **Separate from ExtrasolarPlanets.** That sim is a faithful NAAP port and keeps the NAAP
  approximations, including eccentric orbits. This sim teaches the Doppler measurement, the geometry
  and "we see the star, not the planet", so it keeps orbits circular and uses the exact barycentric
  form.
- **The clock runs in orbits, not seconds.** Periods range from about a day to about 11 years, and
  one orbit always takes 8 s of wall-clock time at normal speed. The live chart uses days via P. The
  trace is a sweep: after `TRACE_ORBITS` it restarts from the left, so chart ranges change only when
  the parameters change, never every frame.
- **Magnification is explicit.** Every place that exaggerates the drawing (the zoomed shift, the
  star's orbit, the wave picture) labels the exaggeration on screen. The factors come from
  `shiftMagnification` (1-2-5 steps).
- **The Viewing Angle view moves Earth, not the orbit.** The orbit is fixed in the 3-D scene and the
  "To Earth" arrow follows i and λ, so the screen is about where we stand. The camera is
  orthographic, drawn with plain Paths, and rotated by dragging the background or with the arrow
  keys (the view node is focusable).
- **Observatory residual uses null for "no data".** `NumberProperty` rejects NaN, so the residual is
  `Property<number | null>`.
- **The period slider steps 0.00005 decade.** NumberControl rounds both the slider and the arrow
  buttons to multiples of `delta`, so on a logarithmic control `delta` is the relative resolution of
  every reachable value. The earlier 0.002 decade (0.46 %) left the best fit of a long run between two
  reachable periods. The arrow keys and the double-arrow buttons use a separate 0.01-decade step
  (`coarseDelta` in `createNumberControl`), so a period can be set by hand in a reasonable number of
  steps; Shift + arrow key and the single-arrow buttons keep the fine step.
- **Observing stops at 300 measurements.** The buttons are disabled and the count says "(maximum)"
  until the data are cleared, so no night is dropped silently and the chart always starts at day 0.
- **Slider values are spoken without markup.** `createNumberControl` gives NumberDisplay a visual and
  an accessible string; masses are spoken in words (`a11y.units`).
- **The periodogram is cached and drawn per pixel column.** `ObservatoryModel.periodogram()` computes
  it on first use after the data change (rotation recurrence, no trig in the inner loop), and
  `PeriodogramNode` draws the highest power in each pixel column so no narrow peak disappears.
- **Explicit preferences wiring.** `src/main.ts` creates one `StellarWobblePreferencesModel` instance
  and passes it explicitly to `StellarWobblePreferencesNode` and each screen (`DopplerScreen`,
  `WobbleScreen`, `ViewingAngleScreen`, `ObservatoryScreen`). Screen views pass its
  `showEquationsProperty` to `createEquationNode`.
- **Component-owned options and disposal.** `SpectrumStripNode` owns its `canvasBounds`
  (`StrictOmit<CanvasNodeOptions, "canvasBounds">`) and disposes its `Multilink` in `dispose()`;
  `StarNode` owns its glow/disc `children` (`StrictOmit<NodeOptions, "children">`) and unlinks
  `starMassProperty` in `dispose()`. `FullSpectrumNode` and `SpectralLineZoomNode` similarly clean up
  their listeners and child strips on `dispose()`.

## Testing

Vitest unit suite (`npm test`):

- `tests/orbitPhysics.test.ts` and `tests/stellarSpectrum.test.ts` — two-body kinematics, `M_p sin i`
  inversion and Doppler shifts against known systems.
- `tests/OrbitalSystem.test.ts` — momentum balance, `sin i` scaling, orbit clock and trace sweep.
- `tests/timeWindow.test.ts` — Observatory chart zoom and scroll limits.
- `tests/ObservatoryModel.test.ts` — archive targets' minimum masses, noise statistics (with and
  without stellar jitter), `0.00005`-decade period step, the 300-measurement limit, periodogram peak selection (also on very
  long runs) and resets.
- `tests/screenViews.test.ts` — the real screen views: drawn star speed below the wave speed, fit
  steps, spoken slider values in every locale, the face-on warning and the star-orbit labels.
- `tests/periodogram.test.ts` — Lomb–Scargle power (noiseless peak `= 1`, trig recurrence vs direct
  evaluation, golden-section peak refinement and weak signals in noise).
- `tests/TimeModel.test.ts` and `tests/memory-leak.test.ts` — `TimeModel`, `OrbitalSystem`,
  `StarNode`, `SpectrumStripNode`, `SpectralLineZoomNode` and `FullSpectrumNode` disposal.

In the dev console the screen models are `phet.joist.sim.screens[i].model`, at index `0` when the URL
has `?screens=n`.
