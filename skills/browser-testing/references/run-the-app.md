# Running the application

## Find the command

The repository's own documents come first: the ADR, the test manual, the agent instructions, the README. When they are silent, infer from the stack and record the command you chose in the evidence.

| Stack | Dev server | Local build |
| --- | --- | --- |
| Node (generic) | `npm run dev` / `start` (pnpm, yarn or bun, according to the lockfile) | `npm run build`, then `npm run start` or `preview` |
| Next.js | `next dev` | `next build && next start` |
| Vite (React, Vue, Svelte) | `vite` | `vite build && vite preview` |
| Angular | `ng serve` | `ng build`, then serve `dist/` with the repository's server |
| Nuxt | `nuxt dev` | `nuxt build && nuxt preview` |
| Rails | `bin/dev` or `bin/rails server` | `RAILS_ENV=production` only when the manual covers it |
| Django | `python manage.py runserver` | as the manual defines |
| Spring Boot | `./mvnw spring-boot:run` / `./gradlew bootRun` | `package`/`bootJar`, then `java -jar` |
| Docker Compose | `docker compose up -d` (the services the manual lists) | `docker compose up -d --build` |

- Install dependencies with the lockfile's frozen command (`npm ci`, `pnpm install --frozen-lockfile`, `bundle install`) only when they are missing.
- Never upgrade dependencies or change the lockfile.

## Dev server or local build

Use the dev server unless a criterion depends on something only the build produces:
- SSR and hydration;
- code splitting and lazy routes;
- a service worker or PWA;
- variables injected at build time;
- minification-sensitive behavior;
- caching headers;
- performance;
- production-only feature flags.

The ADR or the manual can make the build mandatory.

## Start, wait, record

- Start the dependencies first: containers, migrations and seed, as the manual says.
- Run the server in the background from the worktree, with its output in a log, for example `npm run dev > /tmp/<task>-<repo>-server.log 2>&1`.
- Wait for readiness by polling the URL until it answers, with a time limit: `curl -sf -o /dev/null <url>`. If it does not come up, read the log and report it as `stuck` with the log excerpt.
- Record the URL, the port, the commands and the commit or worktree in the evidence.

## Ports

If the default port is busy, change it with the option the stack supports: `PORT=`, `--port`, `-p`, the Compose override or the repository's config. Never kill a process you did not start. If the port cannot be changed without editing code, report `stuck`.

## Logs

The server log belongs to the console gate. Errors and warnings printed by the server while the changed screens are used are reported like browser console messages.

## Cleanup

Stop the servers and containers you started. Leave them running only while blocked on a manual login, so the resumed job finds the session alive.
