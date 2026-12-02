# Walking a flow with the Playwright MCP

## The loop

1. `browser_navigate` to the start URL of the flow.
2. `browser_snapshot` to read the page as the accessibility tree. Elements come with a `ref`.
3. Act on one element by its `ref`:
   - `browser_click`;
   - `browser_type`;
   - `browser_fill_form`;
   - `browser_select_option`;
   - `browser_press_key` (keyboard paths: Tab, Enter, Esc).
4. `browser_wait_for` the expected text to appear or disappear, instead of fixed sleeps.
5. `browser_snapshot` again and verify:
   - the visible text;
   - the states (disabled, selected, expanded);
   - the URL;
   - the absence of error messages.
6. Repeat for the next step.

Always act by the `ref` of the latest snapshot, because refs change when the page changes. Prefer the snapshot over screenshots to decide what to do; take screenshots for evidence.

## Forms

- Type what a user would type, including the invalid values of the plan's error cases.
- Submit the way the user does: the button, or Enter when the form supports it.
- Check the validation messages, the focus after an error, and that the data shows correctly after a successful submit (reload the page to confirm it persisted, when the criterion says so).

## Dialogs, tabs and uploads

- A native `alert`, `confirm`, `prompt` or `beforeunload` dialog blocks the page until it is answered. The snapshot or the action result shows it as pending. Answer it right away:
  - Playwright: `browser_handle_dialog` with `accept: true|false`, plus `promptText` for a prompt.
  - Chrome DevTools: `handle_dialog`.
- Answer the way the criterion requires. Accept to confirm the action; dismiss to test the cancel path. When the plan covers both, walk both and check the outcome of each.
- Read the dialog text as evidence: the message is part of what the user sees. Never leave a dialog open, because every later action on the page fails while it is pending.
- In-page dialogs (modals, drawers, sheets) are regular elements: act on them by `ref` like any other element.
- New tabs and popups: use `browser_tabs` to list and select them, and close the ones you opened.
- Uploads: use only test files from the repository or the manual.

## Console and network

- `browser_console_messages` after each screen of the change: only errors and warnings the change introduced fail the console gate; pre-existing ones (reproduced in the baseline worktree) and plan-expected ones are observations.
- `browser_network_requests` for the actions of the criterion: check the status codes and that no request failed. Collect the request and response of each criterion, with secrets masked.
- For deeper inspection use the Chrome DevTools MCP: `list_console_messages`, `list_network_requests` and `get_network_request`.

## Evidence

- `browser_take_screenshot` at the step that proves each criterion, saved under `specs/<task>/evidence/<criterion>-<step>.png`.
- Keep the snapshot excerpt that proves the criterion in the result.
- For a failure, record:
  - the start URL;
  - every step taken;
  - the expected result;
  - the actual result (snapshot excerpt, screenshot, console or network message).

## Viewports

When the plan mentions mobile or responsive behavior, repeat the flow at the sizes the ADR or the design defines. If none is defined, use 375×812 for mobile and 1280×800 for desktop.
