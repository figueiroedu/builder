---
name: accessibility
description: Verifies the accessibility of new or changed screens in web applications and mobile apps, against WCAG and platform screen reader practice. This skill should be used by the Accessibility validator when reviewing interface code and by the Test executor when testing the running application (browser or app), to check semantics, names, keyboard and focus, screen reader output, contrast and target size, and to fail any changed screen where the change introduces a console error or warning.
---

# Accessibility

Accessibility is verified twice in the flow, with the same rules. The Accessibility validator reads the code and runs the repository's automatic tools. The Test executor uses the running application the way a keyboard or screen reader user would. Both report findings tied to a WCAG success criterion or an ADR rule. A finding without a rule behind it is not a finding.

## Level and precedence

- The repository decides first. An accessibility ADR sets the level, the target platforms, the screen readers and the tools. Then come the pattern of the latest merged PRs and the existing code.
- With no ADR, the default level is **WCAG 2.2 AA**, applied to web and mobile (WCAG2ICT reading for native apps). Platform guidelines also apply: Apple Human Interface Guidelines for iOS, Material and Android accessibility guidance for Android.
- Scope is the new or changed screens and components of the task, and whatever they render. Mark the run "not applicable" when the change does not touch an interface, and say why.

## Console gate

A changed screen passes only if the change introduces no console message while it is exercised: no new error and no new warning, not only accessibility ones.
- **Web:** browser console messages and failed network requests that log errors.
- **Mobile:** the app log while the screen is used (Metro/React Native logs, Xcode console, `adb logcat` filtered to the app).

Each new message is a blocking finding: record the exact text, the screen and the action that produced it. A message that already exists on the target branch (reproduce it in the baseline worktree) is an observation for the PR description, not a blocking finding. A failure the plan expects, such as the 403 of a denial case, is recorded as expected. Never silence, filter or downgrade a message to pass.

## Workflow

1. **Read the rules.** Read the accessibility ADRs, the test manual and the plan's criteria. Note the required level, the platforms and the tools the repository already has: axe (`@axe-core/playwright`, `jest-axe`, `cypress-axe`), `eslint-plugin-jsx-a11y`, `eslint-plugin-vuejs-accessibility`, pa11y, Lighthouse, React Native Testing Library, Espresso `AccessibilityChecks`, XCUITest `performAccessibilityAudit()`, Android Lint.
2. **Map the changed surface.** List the screens, states (loading, empty, error, success, disabled) and components the change touches, plus the dialogs, menus and toasts they open.
3. **Run the automatic checks the repository has** and keep their output as evidence. Automatic tools catch only part of the problems; a clean report never ends the work.
4. **Check by hand,** with `references/wcag-checklist.md` and the platform guide: `references/web.md` or `references/mobile.md`.
   - *Accessibility validator:* reads the markup, components and styles.
   - *Test executor:* walks each changed flow with the keyboard only, then reads it as a screen reader would, following `references/screen-readers.md`.
   - The Test executor watches the console during the whole walk.
5. **Report the findings.** Each finding carries:
   - the WCAG success criterion (number, name and level) or the ADR rule;
   - the screen and the element (selector, component and file:line, or accessibility identifier);
   - what a user experiences;
   - the evidence: tool output, accessibility tree excerpt, screenshot or console text;
   - the steps to reproduce.
   - Failures of the required level and console messages are blocking. Everything else is an improvement.

## Principles

- **Native first.** A native element or platform control (`button`, `a href`, `label`, `UIButton`, `Button`) beats a generic element with ARIA or accessibility props added. ARIA that is wrong is worse than no ARIA.
- **Name, role, state, value.** Every interactive element exposes all four to assistive technology. Most screen reader failures are one of these missing or wrong.
- **Same experience, not the same pixels.** Content and actions available to a mouse or touch user must be available to keyboard, switch and screen reader users, in a logical order.
- **Do not rely on one sense.** Never convey meaning by color, position, shape or sound alone.
- **Evidence from the accessibility tree.** Judge what assistive technology receives: the Playwright or Chrome DevTools snapshot, the Accessibility Inspector, the Accessibility Scanner. The visual result alone is not the evidence.

## Checklist

- [ ] The level comes from the ADR, or WCAG 2.2 AA when there is none.
- [ ] Every changed screen and state was covered, or marked not applicable with a reason.
- [ ] The repository's automatic tools ran and their output is in the evidence.
- [ ] Keyboard (web) or screen reader focus (mobile) reaches every control in a logical order, with visible focus and no trap.
- [ ] Every control has an accessible name, a correct role and its current state; images and icons have a text alternative or are hidden as decorative.
- [ ] Text and interface contrast and the target size meet the level.
- [ ] Errors, status changes and dynamic content are announced.
- [ ] The change introduced no console error or warning on any changed screen; pre-existing ones are observations (Test executor).
- [ ] Every finding names its WCAG criterion or ADR rule, the element and the steps to reproduce.

## References

- `references/wcag-checklist.md`: the WCAG 2.2 A and AA success criteria that matter most for changed screens, with how to verify each on web and mobile.
- `references/web.md`: semantics, ARIA, keyboard and focus, forms, dynamic content and web tooling.
- `references/mobile.md`: iOS, Android, React Native and Flutter accessibility properties, target sizes, text scaling and tooling.
- `references/screen-readers.md`: what screen readers announce, how to walk a flow with VoiceOver, TalkBack and NVDA, and how to check the same through the accessibility tree.
