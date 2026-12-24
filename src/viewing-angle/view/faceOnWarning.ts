/**
 * faceOnWarning.ts
 *
 * The Viewing Angle screen's warning at small tilts. Only an exactly face-on
 * orbit gives no Doppler shift; a nearly face-on one gives a weak signal and an
 * inferred mass far below the true one.
 */

import { DerivedProperty, type TReadOnlyProperty } from "scenerystack/axon";
import { StringManager } from "../../i18n/StringManager.js";
import { VIEWING_ANGLE_MODEL_SETTINGS } from "../../StellarWobbleConstants.js";

/** The warning for the current inclination (degrees), or "" when none is needed. */
export function createFaceOnWarningStringProperty(
  inclinationProperty: TReadOnlyProperty<number>,
): TReadOnlyProperty<string> {
  const strings = StringManager.getInstance().getViewingAngleStrings();
  return new DerivedProperty(
    [inclinationProperty, strings.faceOnWarningStringProperty, strings.nearlyFaceOnWarningStringProperty],
    (inclination, faceOn, nearlyFaceOn) => {
      if (inclination === 0) {
        return faceOn;
      }
      return inclination < VIEWING_ANGLE_MODEL_SETTINGS.NEARLY_FACE_ON_INCLINATION ? nearlyFaceOn : "";
    },
  );
}
