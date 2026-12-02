# Mobile accessibility

## Properties by platform

| Need | iOS (UIKit / SwiftUI) | Android (Views / Compose) | React Native | Flutter |
| --- | --- | --- | --- | --- |
| Name | `accessibilityLabel` / `.accessibilityLabel()` | `contentDescription`, `labelFor` / `Modifier.semantics { contentDescription }` | `accessibilityLabel` (or `aria-label`) | `Semantics(label:)`, `tooltip`, `semanticLabel` |
| Role | `accessibilityTraits` (`.button`, `.header`, `.link`, `.selected`) / `.accessibilityAddTraits()` | `role` / `Role.Button`, `heading()` | `accessibilityRole` (or `role`) | `Semantics(button:, header:, link:)` |
| State and value | `accessibilityValue`, traits | `stateDescription`, `selected`, `toggleableState` | `accessibilityState` (`disabled`, `selected`, `checked`, `expanded`, `busy`), `accessibilityValue` | `Semantics(checked:, selected:, enabled:, value:)` |
| Hint | `accessibilityHint` | `hint` / `onClick(label=)` | `accessibilityHint` | `Semantics(hint:)` |
| Grouping | `shouldGroupAccessibilityChildren`, `.accessibilityElement(children: .combine)` | `focusable` container, `mergeDescendants = true` | `accessible={true}` on the container | `MergeSemantics` |
| Hide decorative | `isAccessibilityElement = false`, `.accessibilityHidden(true)` | `importantForAccessibility="no"`, `invisibleToUser()` | `accessibilityElementsHidden`, `importantForAccessibility="no-hide-descendants"` | `ExcludeSemantics` |
| Announce | `UIAccessibility.post(notification: .announcement, ...)` | `accessibilityLiveRegion`, `liveRegion` | `AccessibilityInfo.announceForAccessibility`, `accessibilityLiveRegion` | `SemanticsService.announce` |
| Custom actions | `accessibilityCustomActions` | `customActions` | `accessibilityActions` + `onAccessibilityAction` | `Semantics(customSemanticsActions:)` |

## Rules

- **Touch targets:**
  - at least 44×44 pt on iOS and 48×48 dp on Android, including the hit area;
  - small icons need padding or a hit slop (`hitSlop` in React Native);
  - WCAG 2.5.8 (24×24) is the floor.
- **Reading order:**
  - the screen reader order matches the visual order;
  - headers are marked;
  - related label and value are read together;
  - a modal or sheet keeps focus inside (`accessibilityViewIsModal`, `importantForAccessibility` on the background).
- **Text scaling:**
  - layouts work at the largest Dynamic Type and Android font scale;
  - no fixed heights that clip text;
  - icons with meaning keep a label.
- **Color and contrast:**
  - same ratios as web (4.5:1 text, 3:1 large text and UI);
  - check light and dark mode.
- **Gestures:**
  - every swipe, long press or drag action also exists as a visible control or a custom accessibility action;
  - nothing requires shake or tilt only.
- **Screen changes:**
  - on navigation, focus starts at the screen title or first element;
  - focus does not stay on a control of the previous screen.
- **Reduce motion:** respect the Reduce Motion setting (`UIAccessibility.isReduceMotionEnabled`, `AccessibilityInfo.isReduceMotionEnabled`, `animator duration scale`).

## Tools

Use what the repository has.
- **Unit and integration:**
  - React Native Testing Library queries by role and label (`getByRole`, `getByLabelText`); a test that can only find an element by test ID is a hint of a missing name;
  - Flutter `meetsGuideline(androidTapTargetGuideline)`, `iOSTapTargetGuideline`, `labeledTapTargetGuideline`, `textContrastGuideline`.
- **UI tests:**
  - Espresso `AccessibilityChecks.enable()`;
  - XCUITest `try app.performAccessibilityAudit()` (Xcode 15+);
  - Maestro or Detox flows when present.
- **Inspection:** Xcode Accessibility Inspector, Android Accessibility Scanner, Layout Inspector semantics.
- **Logs for the console gate:**
  - Metro and React Native LogBox warnings;
  - the Xcode console;
  - `adb logcat --pid=$(adb shell pidof -s <package>)`.
  - Yellow-box or LogBox warnings fail the gate like errors.
