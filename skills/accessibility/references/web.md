# Web accessibility

## Semantics and ARIA

- Use the native element:
  - `button` for actions, `a href` for navigation;
  - `input`, `select` and `textarea` with a `label`;
  - `h1`–`h6` in order without skipped levels;
  - `ul`/`ol`, `table` with `th`;
  - landmarks: `header`, `nav`, `main`, `footer`, `aside`.
- A clickable `div` or `span` is a finding unless it has a role, `tabindex="0"`, and Enter/Space handlers. Even then, prefer the native element.
- ARIA follows the WAI-ARIA Authoring Practices pattern of the widget (dialog, menu, tabs, combobox, disclosure, listbox):
  - required owned elements and states;
  - no conflicting role on a native element;
  - no `aria-hidden="true"` on a focusable element or its ancestor;
  - `aria-labelledby` and `aria-describedby` point to existing ids.
- Accessible name precedence: `aria-labelledby`, then `aria-label`, then the content or `label`, then `title`. The name must contain the visible label (2.5.3).

## Keyboard and focus

- Walk every changed flow with Tab, Shift+Tab, Enter, Space, the arrows (inside composite widgets) and Esc (to close).
- Focus order follows the reading order. A positive `tabindex` is a finding.
- **Dialogs:**
  - focus moves into the dialog on open and stays inside while it is open;
  - Esc closes it;
  - focus returns to the trigger on close;
  - the background is inert (`inert` or `aria-modal="true"` with the content hidden from assistive technology).
- **SPA route changes:** move focus to the new heading or main region, and update `document.title`.
- **Visible focus:** at least 3:1 against adjacent colors. It is never removed without a replacement, and never hidden by sticky elements (2.4.11).

## Forms

- Every field has a visible, programmatic label. A placeholder is not a label.
- Required state uses `required` or `aria-required`. Formats are stated before input.
- Errors:
  - shown as text near the field, linked with `aria-describedby`;
  - the field has `aria-invalid="true"`;
  - the error is announced (focus moves to the first error, or an error summary with links is shown);
  - the error says how to fix it.
- Use `autocomplete` on personal data fields. Allow paste in password and code fields.

## Dynamic content

- Status messages (saved, results count, loading finished) use `role="status"` or `aria-live="polite"`. Use `role="alert"` only for urgent errors. The live region exists before its text changes.
- Loading states set `aria-busy` or announce progress. Skeletons are hidden from assistive technology.
- Toasts with an action stay until dismissed, or the action is reachable elsewhere.

## Media and motion

- Video has captions, and audio has a transcript.
- Respect `prefers-reduced-motion`. Autoplaying motion longer than 5 seconds can be paused.

## Tools

Use what the repository has; do not add tools on your own.
- **Rule engines:**
  - axe: `@axe-core/playwright`, `@axe-core/react`, `jest-axe`, `cypress-axe`, `vitest-axe`;
  - pa11y;
  - Lighthouse accessibility.
- **Lint:** `eslint-plugin-jsx-a11y`, `eslint-plugin-vuejs-accessibility`, `@angular-eslint/template` accessibility rules.
- **Running application:**
  - The Playwright `browser_snapshot` and the Chrome DevTools `take_snapshot` return the accessibility tree. Use them to check names, roles, states and order.
  - `browser_console_messages` and `list_console_messages` give the console for the console gate.
  - The network request tools show failed requests.
- Framework dev warnings (React key and prop warnings, hydration mismatches, Vue warnings, Angular warnings) are console warnings: they fail the gate when the change introduced them, and are observations when they already exist on the target branch.
