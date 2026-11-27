# ElevateStudio Platform

Everything around the ElevateStudio editor: accounts, projects, file uploads, subscriptions, usage, the API the editor talks to, and media processing.
Design docs: [`docs/architecture.md`](docs/architecture.md), [`docs/database.md`](docs/database.md).

**Stack:** Next.js (App Router) · TypeScript · PostgreSQL + Prisma · Better Auth · Tailwind CSS + shadcn/ui · Vitest.

## Getting started

Requirements: Node 24, pnpm 10, Docker.

```bash
pnpm install              # also generates the Prisma client
cp .env.example .env      # then set BETTER_AUTH_SECRET: openssl rand -base64 32
pnpm db:up                # local PostgreSQL (port 5433) and file storage (port 9000)
pnpm db:migrate           # apply migrations
pnpm dev                  # http://localhost:3000
```

### Sign-in

Users create an account with email and password (the email has to be confirmed before the first sign-in), then sign in with the password or an emailed sign-in link. Google and Apple work for both. Sessions last 30 days and are extended on every visit.

- **Emails** (confirmation, sign-in link, password reset) work out of the box: without `RESEND_API_KEY` they are printed to the `pnpm dev` console instead of being sent.
- **Google** works once `GOOGLE_CLIENT_ID` and `GOOGLE_CLIENT_SECRET` are set. Create an OAuth client (type "Web application") in Google Cloud Console with the redirect URI `http://localhost:3000/api/auth/callback/google`.
- **Apple** works once `APPLE_CLIENT_ID` and `APPLE_CLIENT_SECRET` are set. It needs an Apple Developer account and an HTTPS domain, so it can't be tested on localhost.
- **Captcha** (Cloudflare Turnstile) protects sign-up, the emailed sign-in link and password reset once `TURNSTILE_SITE_KEY` and `TURNSTILE_SECRET_KEY` are set; without them it is off. It stays invisible unless Cloudflare asks the visitor to click "Verify you are human". For local development use Cloudflare's test keys: `1x00000000000000000000AA` / `1x0000000000000000000000000000000AA` always pass, and the site key `3x00000000000000000000FF` always shows the checkbox. Production needs real keys from the Cloudflare dashboard (Turnstile → Add widget).

### File storage

Files go to Cloudflare R2 in production. Locally `pnpm db:up` also starts [SeaweedFS](https://github.com/seaweedfs/seaweedfs), an S3-compatible server, with the bucket `elevate`; the `R2_*` values in `.env.example` already point to it. The code is the same for both, only `R2_*` changes. Browse the stored files at http://localhost:9001.

Before deploying, switch to R2: create a bucket and an API token in the Cloudflare dashboard, add a CORS rule for the site's domain (methods `PUT`, `GET`, `HEAD`, exposed header `ETag` — browsers need it for multipart uploads) and a lifecycle rule that aborts incomplete multipart uploads, set `R2_ENDPOINT=https://<account-id>.r2.cloudflarestorage.com` and the other `R2_*` values, and run `pnpm test` against it once.

### Editor

The editor is a separate repository, [Elevate-Studio-Metal](https://github.com/Elevate-Studio-Dev/Elevate-Studio-Metal). Its web build is served by this app at `/editor?project=<id>` (signed-in users only); clicking a project on Home or creating a new one opens it there, and the editor's Home button returns to `/`.

The build is not committed (`public/editor/` is in `.gitignore`). To get it locally, check out Metal next to this repository and run:

```bash
pnpm vendor:editor                 # builds ../Elevate-Studio-Metal and copies it to public/editor/
pnpm vendor:editor --metal <path>  # Metal checkout elsewhere (or set METAL_DIR)
pnpm vendor:editor --allow-dirty   # build uncommitted Metal changes
```

The Metal commit the build came from is written to `public/editor/build.json`.

Deployments build the editor from the Metal commit pinned in [`editor.json`](editor.json): `pnpm vendor:editor --from-git` fetches that commit, installs its dependencies and builds it. To ship a newer editor, change `commit` there in a pull request. The fetch uses `METAL_DEPLOY_KEY`, the private half of a read-only deploy key on the Metal repository; without it, git uses your own credentials.

## Scripts

| Script                                                | What it does                                                                                                                                                         |
| ----------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `pnpm dev` / `build` / `start`                        | Next.js dev server / production build / production server                                                                                                            |
| `pnpm lint` · `typecheck` · `test`                    | ESLint · TypeScript · Vitest                                                                                                                                         |
| `pnpm format` · `format:check`                        | Prettier                                                                                                                                                             |
| `pnpm db:up` · `db:down`                              | start / stop local PostgreSQL and file storage (Docker)                                                                                                              |
| `pnpm db:migrate`                                     | create and apply a migration after editing `prisma/schema.prisma`                                                                                                    |
| `pnpm db:deploy`                                      | apply existing migrations (CI, production)                                                                                                                           |
| `pnpm db:studio`                                      | browse the database                                                                                                                                                  |
| `pnpm vendor:editor`                                  | build the editor from Metal into `public/editor/`                                                                                                                    |
| `pnpm auth:generate`                                  | regenerate Better Auth models in the Prisma schema after changing `server/auth.ts`                                                                                   |
| `pnpm access:grant` · `access:revoke` · `access:list` | give, take back or list free access without a subscription (`database.md` §8.6)                                                                                      |
| `pnpm whop:setup`                                     | create the Whop product, the twelve plans (with and without a trial) and the three one-time usage resets, print their ids for `WHOP_PLAN_*` (`architecture.md` §7.3) |

Tests need `pnpm db:up`. They run against a separate `<database>_test` database (created and migrated automatically from `DATABASE_URL`) and wipe it between tests, and against a separate `<bucket>-test` bucket, so your development data is never touched.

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

## Deployment

Two Vercel projects deploy this repository: staging (production branch `develop`) and production (production branch `main`). Each has its own Neon database branch, R2 bucket and media worker. Only production deployments of each project are built (Settings → Build and Deployment → Ignored Build Step: "Only build production" in each project); other branches get CI only.

The build (`scripts/vercel-build.sh`) builds the editor from `editor.json`, runs `next build`, then applies migrations with `pnpm db:deploy`. Functions run in `pdx1`, next to the database.

Environment variables on Vercel, besides the ones in `.env.example`:

| Variable                | Value                                                                 |
| ----------------------- | --------------------------------------------------------------------- |
| `DATABASE_URL`          | Neon connection string with pooling (`-pooler` host), used by the app |
| `DATABASE_URL_UNPOOLED` | Neon connection string without pooling, used by migrations            |
| `METAL_DEPLOY_KEY`      | private key of the Metal deploy key, for building the editor          |
| `MEDIA_WORKER_URL`      | the media worker of the same environment (`…-staging` for staging)    |
| `WHOP_*`                | Whop sandbox on staging, the live business on production              |
