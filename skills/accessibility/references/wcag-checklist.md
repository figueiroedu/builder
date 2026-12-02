# WCAG 2.2 checklist for changed screens

These are the A and AA success criteria that changed screens fail most often. The full list is the normative reference: https://www.w3.org/TR/WCAG22/. WCAG 2.2 removed 4.1.1 Parsing; do not report it. For native apps, apply each criterion through WCAG2ICT: "page" means screen, and "keyboard" also covers external keyboards, switch access and screen reader focus.

## Perceivable

| SC | Level | What to check | Web | Mobile |
| --- | --- | --- | --- | --- |
| 1.1.1 Non-text Content | A | Informative images and icons have a text alternative. Decorative ones are hidden from assistive technology. Icon-only buttons have a name. | `alt`, `aria-label`, `alt=""` / `aria-hidden="true"` for decorative | `accessibilityLabel`, `contentDescription`; `importantForAccessibility="no"`, `accessibilityElementsHidden`, `isAccessibilityElement = false` |
| 1.3.1 Info and Relationships | A | Headings, lists, tables, groups and label/field links exist in code, not only visually. | Semantic elements, `<label for>`, `fieldset`/`legend`, `th` with `scope` | Header trait or role, grouping of related elements |
| 1.3.2 Meaningful Sequence | A | The reading order matches the visual and logical order. | DOM order; no positive `tabindex`; CSS order does not reorder meaning | Accessibility order, `accessibilityElements`, `traversalBefore`/`traversalAfter` |
| 1.3.4 Orientation | AA | Works in portrait and landscape unless essential. | No orientation lock | No locked orientation without need |
| 1.3.5 Identify Input Purpose | AA | Fields about the user declare their purpose. | `autocomplete` tokens | `textContentType`, `autofillHints` |
| 1.4.1 Use of Color | A | Color is never the only signal (errors, links, status). | | |
| 1.4.3 Contrast (Minimum) | AA | Text has a contrast ratio of at least 4.5:1, or 3:1 for large text (24px, or 18.66px bold). | Computed colors, including hover, focus and disabled hints | Including dark mode |
| 1.4.4 Resize Text | AA | Readable and usable at 200% text size. | Browser zoom 200% | Dynamic Type / font scale at the largest sizes |
| 1.4.10 Reflow | AA | No two-dimensional scrolling at 320 CSS px width. | Viewport 320px | Small screens, landscape |
| 1.4.11 Non-text Contrast | AA | UI component boundaries, states and meaningful graphics reach 3:1. | Borders, focus rings, icons | |
| 1.4.12 Text Spacing | AA | No loss of content with increased line, letter and word spacing. | | |
| 1.4.13 Content on Hover or Focus | AA | Tooltips and popovers are dismissible, hoverable and persistent. | | |

## Operable

| SC | Level | What to check | Web | Mobile |
| --- | --- | --- | --- | --- |
| 2.1.1 Keyboard | A | Every function works from the keyboard. | Tab, Shift+Tab, Enter, Space, arrows, Esc | External keyboard, switch access, screen reader activation |
| 2.1.2 No Keyboard Trap | A | Focus can always leave a component. | Modals trap focus only while open and release it on close | |
| 2.2.1 Timing Adjustable | A | Time limits can be extended or turned off. | Session timeouts, auto-dismissing toasts with actions | |
| 2.3.1 Three Flashes | A | Nothing flashes more than three times a second. | | |
| 2.4.1 Bypass Blocks | A | Skip link or landmarks. | `main`, `nav`, skip link | |
| 2.4.2 Page Titled | A | Each page or route has a descriptive title. | `document.title` changes on SPA routes | Screen title announced |
| 2.4.3 Focus Order | A | Focus moves in a meaningful order, and to opened dialogs and back to the trigger on close. | | |
| 2.4.4 Link Purpose | A | The link text, with its context, says where it goes. | No bare "click here" | |
| 2.4.6 Headings and Labels | AA | Headings and labels describe their content. | | |
| 2.4.7 Focus Visible | AA | The keyboard focus is visible. | No `outline: none` without a replacement | Focus highlight on keyboard and switch |
| 2.4.11 Focus Not Obscured (Minimum) | AA | The focused element is not fully hidden by sticky headers, footers or banners. | | |
| 2.5.1 Pointer Gestures | A | Multipoint or path gestures have a single-pointer alternative. | | Pinch, swipe actions |
| 2.5.2 Pointer Cancellation | A | The action fires on up-event or can be aborted. | | |
| 2.5.3 Label in Name | A | The accessible name contains the visible label text. | | Matters for voice control |
| 2.5.4 Motion Actuation | A | Shake or tilt actions have a UI alternative and can be disabled. | | |
| 2.5.7 Dragging Movements | AA | Dragging has a single-pointer alternative. | Sortable lists, sliders | |
| 2.5.8 Target Size (Minimum) | AA | Targets are at least 24×24 CSS px, or have enough spacing. | | Platform guidance is stricter: 44×44 pt on iOS, 48×48 dp on Android; use it as the bar for apps |

## Understandable

| SC | Level | What to check |
| --- | --- | --- |
| 3.1.1 Language of Page | A | `lang` on `html`; app locale set. |
| 3.1.2 Language of Parts | AA | `lang` on passages in another language. |
| 3.2.1 On Focus / 3.2.2 On Input | A | Focusing a control or changing a value does not change context unexpectedly. |
| 3.2.3 Consistent Navigation / 3.2.4 Consistent Identification | AA | The same components behave and are named the same across screens. |
| 3.2.6 Consistent Help | A | Help mechanisms stay in the same relative place. |
| 3.3.1 Error Identification | A | Errors are identified in text and linked to the field. |
| 3.3.2 Labels or Instructions | A | Fields have visible labels; required fields and formats are stated. |
| 3.3.3 Error Suggestion | AA | The error says how to fix it. |
| 3.3.4 Error Prevention (Legal, Financial, Data) | AA | Review, confirm or undo for important submissions. |
| 3.3.7 Redundant Entry | A | Information already given is not asked again in the same process. |
| 3.3.8 Accessible Authentication (Minimum) | AA | No cognitive test to log in: allow paste and password managers, no transcribing codes without an alternative. |

## Robust

| SC | Level | What to check |
| --- | --- | --- |
| 4.1.2 Name, Role, Value | A | Every control exposes its name, role, state and value, and updates them when they change (expanded, selected, checked, disabled, busy). |
| 4.1.3 Status Messages | AA | Status and result messages are announced without moving focus (live region, `accessibilityLiveRegion`, `UIAccessibility.post(.announcement)`). |
