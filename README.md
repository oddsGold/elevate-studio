# ElevateStudio Platform

Everything around the ElevateStudio editor: accounts, projects, file uploads, subscriptions, usage, the API the editor talks to, and media processing.
Design docs: [`docs/architecture.md`](docs/architecture.md), [`docs/database.md`](docs/database.md).

**Stack:** Next.js (App Router) · TypeScript · PostgreSQL + Prisma · Better Auth · Tailwind CSS + shadcn/ui · Vitest.

## Getting started

Requirements: Node 22+, pnpm 10, Docker.

```bash
pnpm install              # also generates the Prisma client
cp .env.example .env      # then set BETTER_AUTH_SECRET: openssl rand -base64 32
pnpm db:up                # local PostgreSQL on port 5433
pnpm db:migrate           # apply migrations
pnpm dev                  # http://localhost:3000
```

## Scripts

| Script                             | What it does                                                                       |
| ---------------------------------- | ---------------------------------------------------------------------------------- |
| `pnpm dev` / `build` / `start`     | Next.js dev server / production build / production server                          |
| `pnpm lint` · `typecheck` · `test` | ESLint · TypeScript · Vitest                                                       |
| `pnpm format` · `format:check`     | Prettier                                                                           |
| `pnpm db:up` · `db:down`           | start / stop local PostgreSQL (Docker)                                             |
| `pnpm db:migrate`                  | create and apply a migration after editing `prisma/schema.prisma`                  |
| `pnpm db:deploy`                   | apply existing migrations (CI, production)                                         |
| `pnpm db:studio`                   | browse the database                                                                |
| `pnpm auth:generate`               | regenerate Better Auth models in the Prisma schema after changing `server/auth.ts` |

## Project structure

```
app/
  (public)/        landing, pricing, terms, privacy — static pages
  (auth)/          sign in, sign up
  (app)/           pages for signed-in users; the layout checks the session
  admin/           admin area (ADMIN role only)
  api/             route handlers
shared/            code usable on both client and server
  components/ui/   shadcn/ui primitives
  components/shared/  app components (import from the index)
  constants/ hooks/ schemas/ (zod) store/ (zustand)
  services/        browser API client: API.<module>.<method>()
  lib/             utils, Better Auth client
server/            server-only code
  env.ts           validated environment
  db.ts            Prisma client
  auth.ts          Better Auth
  session.ts       session helpers for pages and layouts
  http/            route wrappers and error format for API routes
  modules/         business logic (projects, uploads, usage, billing, …)
prisma/            schema and migrations
proxy.ts           redirects signed-out visitors away from private pages
```

### Conventions

- **API routes are thin.** Wrap handlers in `route()` (public) or `authedRoute()` (signed-in, optional `role`) from `server/http/route.ts`, and put the logic in `server/modules/*`.
- **Errors are thrown, not returned.** Throw `badRequest()`, `notFound()`, `forbidden()`, … from `server/http/errors.ts` or let a zod `.parse()` fail; the wrapper turns it into `{ error, ... }` with the right status.
- **Schema changes go through migrations** (`pnpm db:migrate`), never `prisma db push`.

## Branches

Git Flow: `main` is production, `develop` is integration. Work in `feature/*` branches off `develop` and open pull requests into `develop`. CI runs format, lint, typecheck, tests, migrations and a build on every PR.
