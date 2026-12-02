# Screen readers

A screen reader announces, for each element it reaches, its **name**, **role**, **state** and **value**, and then a hint when one exists. For example: "Email, edit text, required, invalid entry, Enter a valid email". Testing with a screen reader means checking that each changed element announces those four correctly, in a sensible order, and that changes on the screen are announced.

## What to verify on every changed screen

1. **Arrival:** the screen or page title is announced, and focus starts at the top or the main heading. It does not stay on the previous screen's control.
2. **Linear reading:** swiping or arrowing through the content reads everything meaningful in a logical order. Decorative images, duplicated icon text and offscreen content are not read.
3. **Controls:** each one announces a name that matches its visible label, the right role (button, link, checkbox, tab, heading), and its state (selected, expanded, checked, disabled).
4. **Actions:** every action can be activated (double tap, or Enter/Space), including custom gestures, through visible controls or custom actions.
5. **Forms:** labels, required state, format hints and errors are announced, and the error is reached or announced after submit.
6. **Dynamic changes:** loading, results, saved and error messages are announced once, without stealing focus unless the user must act.
7. **Dialogs and sheets:** focus moves in and stays inside, the background is not reachable, closing returns focus to the trigger.

## Running a real screen reader

| Screen reader | Platform | Start | Move | Activate |
| --- | --- | --- | --- | --- |
| VoiceOver | iOS | Settings → Accessibility, or the Accessibility Shortcut | Swipe right/left; rotor for headings and links | Double tap |
| TalkBack | Android | Volume keys shortcut, or Settings → Accessibility | Swipe right/left; reading controls | Double tap |
| VoiceOver | macOS | Cmd+F5 | VO (Ctrl+Option) + arrows; VO+U for the rotor | VO+Space |
| NVDA | Windows | Ctrl+Alt+N | Down arrow; H for headings, Tab for controls | Enter or Space |

Record what was announced for each changed element in the evidence, as text.

## When a real screen reader is not available

The screen reader reads the accessibility tree, so inspecting the tree is valid evidence for name, role, state, value and order. Note the method in the evidence.

- **Web:**
  - Playwright `browser_snapshot` or Chrome DevTools `take_snapshot`, taken after each step of the flow;
  - compare the names, roles and states with what the screen shows.
- **iOS:** the Xcode Accessibility Inspector, and the XCUITest accessibility audit.
- **Android:** the Accessibility Scanner, the Layout Inspector, and the semantics tree in Compose tests.
- **React Native and Flutter:** queries by role and label in tests, and the semantics debugger (`showSemanticsDebugger` in Flutter).

Live announcements (live regions, announcements) cannot be fully proven from a static tree. Report them as "verified in code, not heard" unless a screen reader run confirmed them.
