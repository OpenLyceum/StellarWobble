/**
 * Tests that build the real screen views: the drawn star speed, the fit
 * sliders' steps, the sliders' spoken values, the face-on warning, and the
 * labels of the magnified star orbits.
 */

import type { NumberProperty } from "scenerystack/axon";
import { localeProperty } from "scenerystack/joist";
import { type Node, Text } from "scenerystack/scenery";
import { NumberControl } from "scenerystack/scenery-phet";
import type { ScreenView } from "scenerystack/sim";
import { ArrowButton } from "scenerystack/sun";
import { Tandem } from "scenerystack/tandem";
import { afterEach, describe, expect, it } from "vitest";
import { OrbitalSystem } from "../src/common/model/OrbitalSystem.js";
import { DopplerModel } from "../src/doppler/model/DopplerModel.js";
import { DopplerScreenView } from "../src/doppler/view/DopplerScreenView.js";
import { starDisplayVelocity } from "../src/doppler/view/WaveViewNode.js";
import { StringManager } from "../src/i18n/StringManager.js";
import { ObservatoryModel } from "../src/observatory/model/ObservatoryModel.js";
import { ObservatoryScreenView } from "../src/observatory/view/ObservatoryScreenView.js";
import { StellarWobblePreferencesModel } from "../src/preferences/StellarWobblePreferencesModel.js";
import { MAX_MEASUREMENTS, WAVE_DISPLAY_SPEED } from "../src/StellarWobbleConstants.js";
import { ViewingAngleModel } from "../src/viewing-angle/model/ViewingAngleModel.js";
import { createFaceOnWarningStringProperty } from "../src/viewing-angle/view/faceOnWarning.js";
import { Orbit3DViewNode } from "../src/viewing-angle/view/Orbit3DViewNode.js";
import { SkyViewNode } from "../src/viewing-angle/view/SkyViewNode.js";
import { ViewingAngleScreenView } from "../src/viewing-angle/view/ViewingAngleScreenView.js";
import { WobbleModel } from "../src/wobble/model/WobbleModel.js";
import { WobbleScreenView } from "../src/wobble/view/WobbleScreenView.js";

const LOCALES = ["en", "es", "fr"] as const;
const preferences = new StellarWobblePreferencesModel();
const options = { tandem: Tandem.OPT_OUT };

/** Text without the invisible bidirectional marks LocalizedString adds. */
const clean = (text: string): string => text.replace(/[\u202a-\u202e]/g, "");

const numberControls = (view: Node): NumberControl[] =>
  view.getSubtreeNodes().filter((node) => node instanceof NumberControl);

/** What a screen reader says for the control's value (its slider's aria-valuetext). */
const spokenValue = (control: NumberControl): string =>
  clean((control.slider as unknown as { readonly ariaValueText: string }).ariaValueText);

const texts = (view: Node): string[] =>
  view
    .getSubtreeNodes()
    .filter((node) => node instanceof Text)
    .map((node) => clean(node.string));

afterEach(() => {
  localeProperty.value = "en";
});

describe("Doppler wave picture", () => {
  it.each([false, true])(
    "draws the star slower than its light at every slider corner (planet speeds: %s)",
    (planet) => {
      const model = new DopplerModel();
      model.planetSpeedsProperty.value = planet;
      const radialProperty: NumberProperty = planet ? model.radialVelocityMsProperty : model.radialVelocityKmsProperty;
      const sidewaysProperty: NumberProperty = planet
        ? model.sidewaysVelocityMsProperty
        : model.sidewaysVelocityKmsProperty;
      for (const radial of [radialProperty.range.min, radialProperty.range.max]) {
        for (const sideways of [sidewaysProperty.range.min, sidewaysProperty.range.max]) {
          radialProperty.value = radial;
          sidewaysProperty.value = sideways;
          const speed = starDisplayVelocity(model.velocityFractionProperty.value).magnitude;
          expect(speed).toBeGreaterThan(0);
          expect(speed).toBeLessThan(0.9 * WAVE_DISPLAY_SPEED);
        }
      }
    },
  );
});

describe("Slider values for screen readers", () => {
  const views: [string, () => ScreenView][] = [
    ["Doppler", () => new DopplerScreenView(new DopplerModel(), preferences, options)],
    ["Wobble", () => new WobbleScreenView(new WobbleModel(), preferences, options)],
    ["Viewing Angle", () => new ViewingAngleScreenView(new ViewingAngleModel(), preferences, options)],
    ["Observatory", () => new ObservatoryScreenView(new ObservatoryModel(), preferences, options)],
  ];
  it.each(views)("have no markup on the %s screen in any locale", (_name, create) => {
    const controls = numberControls(create());
    expect(controls.length).toBeGreaterThan(0);
    for (const locale of LOCALES) {
      localeProperty.value = locale;
      for (const control of controls) {
        const spoken = spokenValue(control);
        expect(spoken).toMatch(/\d/);
        expect(spoken).not.toContain("<");
      }
    }
  });

  it("say the mass units in words", () => {
    const view = new WobbleScreenView(new WobbleModel(), preferences, options);
    const spoken = numberControls(view).map((control) => spokenValue(control));
    expect(spoken).toContain("1 Jupiter masses");
    expect(spoken).toContain("1 solar masses");
  });
});

describe("Observatory fit controls", () => {
  const model = new ObservatoryModel();
  const view = new ObservatoryScreenView(model, preferences, options);
  const controlTitled = (title: string): NumberControl => {
    const control = numberControls(view).find((candidate) => texts(candidate).includes(title));
    if (!control) {
      throw new Error(`expected a control titled ${title}`);
    }
    return control;
  };
  const periodControl = controlTitled("Period");
  const amplitudeControl = controlTitled("Amplitude");

  it.each([
    ["period", periodControl, 0.00005],
    ["amplitude", amplitudeControl, 0.002],
  ] as const)("step the %s by 0.01 decade, 0.1 with Page Up/Down, and finely with Shift", (_name, control, fine) => {
    expect(control.slider.keyboardStep).toBe(0.01);
    expect(control.slider.pageKeyboardStep).toBe(0.1);
    expect(control.slider.shiftKeyboardStep).toBe(fine);
  });

  it("have coarse buttons that move the period 2.3 % and stop at the ends of the range", () => {
    const buttons = periodControl.getSubtreeNodes().filter((node) => node instanceof ArrowButton);
    expect(buttons.length).toBe(4);
    const byX = buttons.sort((a, b) => a.globalBounds.centerX - b.globalBounds.centerX);
    const [coarseDown, coarseUp] = [byX[0], byX[3]];
    model.fitPeriodProperty.value = 10;
    coarseUp?.pdomClick();
    expect(model.fitPeriodProperty.value).toBeCloseTo(10.233, 3);
    coarseDown?.pdomClick();
    expect(model.fitPeriodProperty.value).toBeCloseTo(10, 3);
    model.fitPeriodProperty.value = 5000;
    expect(coarseUp?.enabled).toBe(false);
    expect(coarseDown?.enabled).toBe(true);
    model.fitPeriodProperty.value = 1;
    expect(coarseUp?.enabled).toBe(true);
    expect(coarseDown?.enabled).toBe(false);
  });

  it("say when the data set is full", () => {
    model.observe(MAX_MEASUREMENTS - 1);
    expect(texts(view).some((text) => text.includes("(maximum)"))).toBe(false);
    model.observe(1);
    expect(texts(view).some((text) => text.startsWith("Measurements: 300 over") && text.includes("(maximum)"))).toBe(
      true,
    );
  });
});

describe("Face-on warning", () => {
  it.each(LOCALES)("claims no Doppler shift only at exactly 0° (%s)", (locale) => {
    localeProperty.value = locale;
    const system = new OrbitalSystem();
    const strings = StringManager.getInstance().getViewingAngleStrings();
    const warningProperty = createFaceOnWarningStringProperty(system.inclinationProperty);
    system.inclinationProperty.value = 0;
    expect(system.semiAmplitudeProperty.value).toBe(0);
    expect(warningProperty.value).toBe(strings.faceOnWarningStringProperty.value);
    system.inclinationProperty.value = 2;
    expect(system.semiAmplitudeProperty.value).toBeGreaterThan(0);
    expect(warningProperty.value).toBe(strings.nearlyFaceOnWarningStringProperty.value);
    expect(warningProperty.value).not.toBe(strings.faceOnWarningStringProperty.value);
    system.inclinationProperty.value = 3;
    expect(warningProperty.value).toBe("");
  });
});

describe("Viewing Angle star-orbit labels", () => {
  it("print each view's magnification and follow the planet's mass", () => {
    const system = new OrbitalSystem();
    // Jupiter and the Sun: the star's orbit is 1/1048 of the planet's.
    system.planetMassProperty.value = 1;
    const orbitView = new Orbit3DViewNode(system, 390, 330);
    const skyView = new SkyViewNode(system, 185);
    // 115 px / 1048 → at most 30 px; 70.3 px / 1048 → at most 16.65 px.
    expect(texts(orbitView)).toContain("Star's motion drawn ×200");
    expect(texts(skyView)).toContain("Star's motion drawn ×200");
    system.planetMassProperty.value = 13;
    expect(texts(orbitView)).toContain("Star's motion drawn ×20");
    orbitView.dispose();
    skyView.dispose();
  });
});
