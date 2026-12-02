# Login

## Credential order

1. **ADR or test manual.** Test users, roles and how to get them (seed, fixture, sign-up flow).
2. **Manual login by the user,** when the ADR and the manual give no credentials, or the given ones fail.

Never look for credentials anywhere else: not in env files, not in code, not in fixtures the manual does not point to.

## Rules for credentials

- Use them only against a local host (`localhost`, `127.0.0.1`, `[::1]`, `*.localhost`, `*.test`), or a test environment the manual names.
- Never write a credential value in evidence, logs, notes, results, commits or screenshots. Mask it (`password: ***`), and avoid screenshots of a filled password field.
- Never create real accounts on external identity providers. A sign-up flow is used only when the manual says so, on the local application.
- If the credentials are rejected, do not retry in a loop: one retry, then manual login.

## Manual login handshake

Only Root talks to the user, so the request goes up the chain and the flow resumes in the same browser.

1. **Test executor.**
   - Navigates to the login page and stops there.
   - Does not close the page, the browser or the server.
   - Ends with `status: blocked` and `notes: "manual login required: <login url>; browser left open on the login screen; 2FA expected: yes|no|unknown"`.
2. **Tester.**
   - Returns `status: blocked`.
   - Fills `user_question` with the URL of the open window. Example: "Please log in to <app> in the browser window opened at <url>, including the 2FA code if asked, and reply when the home screen is showing."
3. **Root.**
   - Sets `awaiting_user`.
   - Asks the user the question and waits for their confirmation.
   - Dispatches the Tester again, with a job that says the Test executor resumes an authenticated session at that URL.
4. **Test executor, on resume.**
   - Lists the tabs and selects the application's tab.
   - Takes a snapshot to confirm the authenticated state: the user menu, the landing page, no login form.
   - Continues the walk. If the login form is still there, it blocks again with the same note.

## Two-factor authentication

The user types the 2FA code in the browser. Never ask for the code in text, never read it from email or SMS, and never try to bypass the second factor. If the test needs several logins (for example, two roles), group them so the user is asked once per role.

## Session persistence

The Playwright MCP and the Chrome DevTools MCP keep one browser per session, and their default profile keeps cookies. A resumed job reuses the open tab and session. If the browser was closed, the session may survive in the profile. Check with a snapshot before asking for a new login.
