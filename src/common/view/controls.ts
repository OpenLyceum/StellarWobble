import { CONTROLS_SETTINGS } from "../../StellarWobbleConstants.js";
/**
 * controls.ts
 *
 * Factories for the themed controls every screen uses:
 *  - {@link createNumberControl}: a NumberControl with a units suffix, a
 *    significant-figure readout, and an optional logarithmic slider (masses and
 *    distances span several decades), with optional coarse buttons. Adapted from ExtrasolarPlanets.
 *  - {@link createCheckbox}: a themed checkbox with a text label.
 *  - {@link createExplanationButton}: an info button opening a dialog of short
 *    explanatory paragraphs.
 *  - {@link createEquationNode}: rich text shown only when the "Show equations"
 *    preference is on.
 */

import { NumberProperty, type PhetioProperty, type Property, type TReadOnlyProperty } from "scenerystack/axon";
import { Range, roundToInterval } from "scenerystack/dot";
import { combineOptions } from "scenerystack/phet-core";
import { StringUtils } from "scenerystack/phetcommon";
import { HBox, Node, RichText, Text, VBox } from "scenerystack/scenery";
import {
  InfoButton,
  type LayoutFunction,
  NumberControl,
  type NumberControlOptions,
  PhetFont,
} from "scenerystack/scenery-phet";
import { Dialog } from "scenerystack/sim";
import { ArrowButton, Checkbox, type CheckboxOptions } from "scenerystack/sun";
import { StringManager } from "../../i18n/StringManager.js";
import StellarWobbleColors from "../../StellarWobbleColors.js";
import { FONTS, STELLAR_WOBBLE_CONTROL_OPTIONS_SETTINGS } from "../../StellarWobbleConstants.js";
import {
  STELLAR_WOBBLE_CHECKBOX_OPTIONS,
  STELLAR_WOBBLE_NUMBER_CONTROL_OPTIONS,
} from "../StellarWobbleControlOptions.js";
import { formatSignificant, toPlainText } from "./chartUtils.js";

export type CreateNumberControlOptions = {
  /** Localized unit symbol appended after the value (rich text, e.g. M<sub>J</sub>). */
  unitsProperty?: TReadOnlyProperty<string>;
  /** Units as a screen reader says them (e.g. "Jupiter masses"); defaults to the symbol without markup. */
  accessibleUnitsProperty?: TReadOnlyProperty<string>;
  /** Significant figures of the readout (default 3). */
  significantFigures?: number;
  /** Arrow-button step; in decades on a logarithmic control (default 1/100 of the range, or 0.02 decade). */
  delta?: number;
  /**
   * A second, larger step, in the same unit as `delta`: adds a pair of double-arrow
   * buttons and becomes the arrow-key step (Shift + arrow key keeps `delta`).
   */
  coarseDelta?: number;
  /** Page Up / Page Down step, in the same unit as `delta` (default 1/10 of the range). */
  pageDelta?: number;
  /** Move the slider on a log₁₀ scale. */
  logarithmic?: boolean;
  /** Accessible name; defaults to the visible title. */
  accessibleName?: TReadOnlyProperty<string>;
  /** Write the units straight after the value, with no pattern (for "°"). */
  compactUnits?: boolean;
  /** Extra NumberControl options merged last. */
  numberControlOptions?: NumberControlOptions;
};

const DIALOG_TITLE_FONT = new PhetFont({ size: CONTROLS_SETTINGS.DIALOG_TITLE_FONT_SIZE, weight: "bold" });

/**
 * NumberControl's layout 4 (title and readout above, buttons beside the slider)
 * with a double-arrow button outside each single-arrow one, moving `property` by `step`.
 * The buttons are pointer-only, like NumberControl's own: the slider owns the keyboard.
 */
function createCoarseFineLayout(
  property: PhetioProperty<number>,
  range: Range,
  step: number,
  fineStep: number,
): LayoutFunction {
  const createCoarseButton = (direction: "left" | "right"): ArrowButton => {
    const change = direction === "left" ? -step : step;
    const button = new ArrowButton(
      direction,
      () => {
        property.value = range.constrainValue(roundToInterval(property.value + change, fineStep));
      },
      {
        ...STELLAR_WOBBLE_NUMBER_CONTROL_OPTIONS.arrowButtonOptions,
        numberOfArrows: 2,
        arrowSpacing: CONTROLS_SETTINGS.COARSE_ARROW_SPACING,
        tagName: null,
      },
    );
    property.link((value) => {
      button.enabled = direction === "left" ? value > range.min : value < range.max;
    });
    return button;
  };
  return (titleNode, numberDisplay, slider, decrementButton, incrementButton) =>
    new VBox({
      spacing: STELLAR_WOBBLE_CONTROL_OPTIONS_SETTINGS.STELLAR_WOBBLE_NUMBER_CONTROL_OPTIONS_VERTICAL_SPACING,
      children: [
        new HBox({
          spacing: STELLAR_WOBBLE_CONTROL_OPTIONS_SETTINGS.STELLAR_WOBBLE_NUMBER_CONTROL_OPTIONS_SLIDER_PADDING,
          children: [titleNode, new Node({ children: [numberDisplay] })],
          layoutOptions: { stretch: true },
        }),
        new HBox({
          spacing: CONTROLS_SETTINGS.COARSE_BUTTON_SPACING,
          children: [
            createCoarseButton("left"),
            ...(decrementButton ? [decrementButton] : []),
            slider,
            ...(incrementButton ? [incrementButton] : []),
            createCoarseButton("right"),
          ],
        }),
      ],
    });
}

/** Rounds a value to `significantFigures`. */
const roundToFigures = (value: number, significantFigures: number): number =>
  value === 0 ? 0 : Number(value.toPrecision(significantFigures));

/**
 * A log₁₀ proxyProperty of `property` for a logarithmic slider, kept in step both ways.
 * A value the proxyProperty sets is rounded to the readout's figures and kept in range.
 */
function createLogarithmicProxy(property: PhetioProperty<number>, range: Range, figures: number): NumberProperty {
  const proxyProperty = new NumberProperty(Math.log10(property.value), {
    range: new Range(Math.log10(range.min), Math.log10(range.max)),
  });
  let updating = false;
  proxyProperty.lazyLink((log) => {
    if (!updating) {
      updating = true;
      property.value = range.constrainValue(roundToFigures(10 ** log, figures));
      updating = false;
    }
  });
  property.lazyLink((value) => {
    if (!updating) {
      updating = true;
      proxyProperty.value = proxyProperty.range.constrainValue(Math.log10(value));
      updating = false;
    }
  });
  return proxyProperty;
}

export function createNumberControl(
  titleProperty: TReadOnlyProperty<string>,
  numberProperty: PhetioProperty<number>,
  range: Range,
  options: CreateNumberControlOptions = {},
): NumberControl {
  const figures = options.significantFigures ?? 3;
  const logarithmic = options.logarithmic ?? false;
  const units = StringManager.getInstance().getUnitStrings();

  const controlledProperty = logarithmic ? createLogarithmicProxy(numberProperty, range, figures) : numberProperty;
  const controlledRange = logarithmic ? new Range(Math.log10(range.min), Math.log10(range.max)) : range;
  const delta = options.delta ?? (logarithmic ? 0.02 : (range.max - range.min) / 100);
  const toValue = (controlled: number): number => (logarithmic ? range.constrainValue(10 ** controlled) : controlled);

  const unitsProperty = options.unitsProperty;
  const accessibleUnitsProperty = options.accessibleUnitsProperty ?? unitsProperty;
  const withUnits = (text: string, unitsText: string | undefined): string => {
    if (unitsText === undefined) {
      return text;
    }
    return options.compactUnits
      ? `${text}${unitsText}`
      : StringUtils.fillIn(units.valueUnitsPatternStringProperty.value, { value: text, units: unitsText });
  };
  // The readout is rich text; the slider's aria-valuetext must be plain.
  const format = (controlled: number): { visualString: string; accessibleString: string } => {
    const text = formatSignificant(roundToFigures(toValue(controlled), figures), figures);
    return {
      visualString: withUnits(text, unitsProperty?.value),
      accessibleString: toPlainText(withUnits(text, accessibleUnitsProperty?.value)),
    };
  };

  const coarseDelta = options.coarseDelta;
  const sliderOptions = {
    ...(coarseDelta !== undefined && { keyboardStep: coarseDelta }),
    ...(options.pageDelta !== undefined && { pageKeyboardStep: options.pageDelta }),
  };

  return new NumberControl(
    titleProperty,
    controlledProperty,
    controlledRange,
    combineOptions<NumberControlOptions>(
      {},
      STELLAR_WOBBLE_NUMBER_CONTROL_OPTIONS,
      {
        delta,
        sliderOptions,
        ...(coarseDelta !== undefined && {
          layoutFunction: createCoarseFineLayout(controlledProperty, controlledRange, coarseDelta, delta),
        }),
        accessibleName: options.accessibleName ?? titleProperty,
        titleNodeOptions: {
          fill: StellarWobbleColors.textColorProperty,
          font: FONTS.LABEL,
          maxWidth: CONTROLS_SETTINGS.CREATE_NUMBER_CONTROL_MAX_WIDTH,
        },
        numberDisplayOptions: {
          useRichText: true,
          textOptions: { fill: StellarWobbleColors.controlSurfaceTextColorProperty, font: FONTS.LABEL },
          backgroundFill: StellarWobbleColors.controlSurfaceColorProperty,
          numberFormatter: format,
          numberFormatterDependencies: [
            units.valueUnitsPatternStringProperty,
            ...(unitsProperty ? [unitsProperty] : []),
            ...(accessibleUnitsProperty && accessibleUnitsProperty !== unitsProperty ? [accessibleUnitsProperty] : []),
          ],
          maxWidth: CONTROLS_SETTINGS.CREATE_NUMBER_CONTROL_MAX_WIDTH_VARIANT_2,
        },
      },
      options.numberControlOptions,
    ),
  );
}

/** A themed checkbox with a text label. */
export function createCheckbox(
  property: Property<boolean>,
  labelProperty: TReadOnlyProperty<string>,
  options?: CheckboxOptions,
): Checkbox {
  return new Checkbox(
    property,
    new Text(labelProperty, {
      font: FONTS.LABEL,
      fill: StellarWobbleColors.textColorProperty,
      maxWidth: CONTROLS_SETTINGS.CREATE_CHECKBOX_MAX_WIDTH,
    }),
    combineOptions<CheckboxOptions>({ accessibleName: labelProperty }, STELLAR_WOBBLE_CHECKBOX_OPTIONS, options),
  );
}

/**
 * An info button that opens a dialog with a title and short paragraphs (rich
 * text, so equations can use sub- and superscripts).
 */
export function createExplanationButton(
  titleProperty: TReadOnlyProperty<string>,
  paragraphProperties: readonly TReadOnlyProperty<string>[],
  accessibleNameProperty: TReadOnlyProperty<string>,
): InfoButton {
  let dialog: Dialog | null = null;
  const textFill = StellarWobbleColors.controlSurfaceTextColorProperty;
  return new InfoButton({
    iconFill: StellarWobbleColors.accentColorProperty,
    scale: CONTROLS_SETTINGS.CREATE_EXPLANATION_BUTTON_SCALE,
    accessibleName: accessibleNameProperty,
    listener: () => {
      if (!dialog) {
        const paragraphs = paragraphProperties.map(
          (paragraph) =>
            new RichText(paragraph, {
              font: FONTS.EXPLANATION,
              fill: textFill,
              lineWrap: CONTROLS_SETTINGS.PARAGRAPHS_LINE_WRAP,
              leading: 3,
            }),
        );
        dialog = new Dialog(
          new VBox({
            align: "left",
            spacing: CONTROLS_SETTINGS.CREATE_EXPLANATION_BUTTON_SPACING,
            children: paragraphs,
          }),
          {
            title: new Text(titleProperty, {
              font: DIALOG_TITLE_FONT,
              fill: textFill,
              maxWidth: CONTROLS_SETTINGS.CREATE_EXPLANATION_BUTTON_MAX_WIDTH,
            }),
            fill: StellarWobbleColors.controlSurfaceColorProperty,
          },
        );
      }
      dialog.show();
    },
  });
}

/** Rich text visible only while the "Show equations" preference is on. */
export function createEquationNode(
  showEquationsProperty: TReadOnlyProperty<boolean>,
  equationProperty: TReadOnlyProperty<string>,
  maxWidth: number = CONTROLS_SETTINGS.DEFAULT_MAX_WIDTH,
): Node {
  return new RichText(equationProperty, {
    font: FONTS.READOUT,
    fill: StellarWobbleColors.accentColorProperty,
    maxWidth: maxWidth,
    visibleProperty: showEquationsProperty,
  });
}
