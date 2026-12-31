# Patchwork

A modular synthesiser that runs in the browser. Drag modules onto a rack, patch them together with cables, play the result, and save patches to a database.

**Stack:** TypeScript everywhere · React 19 + Vite (client) · Web Audio API + AudioWorklet (sound) · Node.js + Express 5 (REST API) · PostgreSQL (patch storage) · Zustand (state) · Zod (validation) · Vitest.

## Quick start

```powershell
npm install
npm run dev
```

Open http://localhost:5173, press **Audio off** (browsers require a click before they will play sound), then play the keyboard with `A W S E D F T G Y H U J K O L P` (`Z`/`X` shift octave).

`npm run dev` starts three things:

| Process | What | Port |
| --- | --- | --- |
| `db` | A real PostgreSQL server (via the `embedded-postgres` package), data kept in `server/.pgdata` | 54320 |
| `api` | Express REST API, runs migrations and seeds the factory presets on boot | 3001 |
| `web` | Vite dev server, proxies `/api` to the API | 5173 |

**Already have Postgres, or prefer Docker?** Skip the embedded one: `docker compose up -d db` (or point `DATABASE_URL` at your own server), then run `npm run dev:server` and `npm run dev:client` in two terminals. Copy `.env.example` to `server/.env` to change settings.

## Using it

- **Add modules:** click or drag from the palette on the left.
- **Patch:** drag from any jack to a jack of the opposite type. Cables are coloured by signal: amber = audio, blue = CV, pink = gate. Square jacks are outputs, round jacks are inputs.
- **Unplug:** right-click a jack, or click a cable and press `Delete` (double-click a cable also removes it).
- **Knobs:** drag vertically, `Shift` for fine control, double-click to reset, mouse wheel and arrow keys also work.
- **Accounts:** `Sign up` / `Sign in` in the top bar. Anyone can build and play; saving needs an account. Click `Save` while signed out and you are asked to sign in, then the save completes by itself.
- **Save / open:** `Save` (`Ctrl+S`) writes to PostgreSQL. `Library` lists your own patches and four read-only factory presets. Your patches are private to you.

### Signal conventions

Like a hardware modular, every cable carries a plain signal; the colours are just hints.

- **Pitch CV is 1 volt per octave**, with 0 = C4. A keyboard or sequencer pitch output into an oscillator's *Pitch* input tracks exactly (verified to within a fraction of a hertz).
- **Gate** is 0 or 1. The ADSR watches a gate and shapes an envelope.
- A **VCA with nothing in its CV jack passes audio at unity**; patch a CV in and the CV alone sets the gain.
- Inputs accept several cables (they sum). Feedback loops are blocked unless they pass through a **Delay**, because Web Audio mutes any loop that does not.

### Modules

| Category | Modules |
| --- | --- |
| Controllers | Keyboard (mono, glide), 8-step Sequencer |
| Sources | Oscillator (sine/tri/saw/square, FM input), Noise (white/pink) |
| Modulators | LFO, ADSR (AudioWorklet) |
| Processors | Filter (LP/HP/BP/Notch, CV cutoff), VCA, 4-ch Mixer, Attenuverter |
| Effects | Delay (feedback + tone), Reverb, Distortion |
| Utility | Scope, Output (with a safety limiter) |

## Project layout

```
shared/   Types and rules used by both sides: module catalog, patch schema (Zod),
          cycle detection, factory presets
server/   Express API, auth, SQL migrations, repository layer, embedded-Postgres dev script
client/   React app, Zustand store, audio engine (src/audio), module UIs
infra/    AWS CDK stack (CloudFront, load balancer, Fargate, RDS). Separate npm project
Dockerfile  One image that serves the API and the built client
```

The **module catalog** (`shared/src/catalog.ts`) is the single source of truth for each module's ports and parameters. The client builds knobs and jacks from it, the audio engine implements each type, and the server validates saved patches against it, so a patch the API accepts is always one the client can load.

### Audio engine

`client/src/audio/engine.ts` mirrors the patch document into live Web Audio nodes. `sync(patch)` is diff-based: it adds/removes modules and cables and updates changed params, so the React store stays the only source of truth. Each module is a small factory in `audio/modules.ts` returning `{ inputs, outputs, setParam, dispose }`. CV inputs are `AudioParam`s (or gain nodes feeding them), so modulation runs at audio rate. The envelope generator is an AudioWorklet in `client/public/worklets/processors.js`; the sequencer schedules notes ahead on the audio clock.

### Adding a module

1. Add its type to `MODULE_TYPES` and a definition to `MODULE_DEFS` in `shared/src/catalog.ts`.
2. Add a factory to `client/src/audio/modules.ts` (TypeScript will refuse to compile until the type is covered).
3. That's it for a knobs-and-jacks module. Give it a custom panel in `client/src/bodies/` and a case in `ModuleView.tsx` if it needs one.

## REST API

All bodies are JSON. Errors look like `{ "error": { "code", "message", "details?" } }`.

| Method | Path | Notes |
| --- | --- | --- |
| `GET` | `/api/health` | Liveness only (no database), used by the load balancer |
| `GET` | `/api/health/db` | Also checks the database connection |
| `GET` | `/api/modules` | The module catalog |
| `GET` | `/api/auth/me` | `{ user }`, or `{ user: null }` when signed out (always `200`) |
| `POST` | `/api/auth/signup` | `{ email, password, displayName }` → `201` and signs in. `409` if the email is taken |
| `POST` | `/api/auth/login` | `{ email, password }` → `200`. `401` with one generic message for any bad credentials |
| `POST` | `/api/auth/logout` | `204`. Revokes the session on the server |
| `GET` | `/api/patches?q=&limit=&offset=` | Factory presets, plus your own when signed in. Summaries only, `{ items, total }` |
| `GET` | `/api/patches/:id` | Full patch. Someone else's patch is `404`, not `403` |
| `POST` | `/api/patches` | Sign-in required. `{ name, description?, data }` → `201`. `data` is validated against the catalog |
| `PUT` | `/api/patches/:id` | Sign-in required, owner only. `403` for factory presets |
| `DELETE` | `/api/patches/:id` | Sign-in required, owner only. `204`. `403` for factory presets |

Patches are stored in a `patches` table with the graph as `jsonb`; users and sessions live in `users` and `sessions` (`server/migrations/`). Migrations are plain `.sql` files applied in order on startup.

## Authentication

Email and password, built in (no third-party identity service), so it runs and is tested entirely offline.

- **Passwords** are hashed with scrypt (N=2^15, per-user random salt) and are never logged or returned. 10 to 128 characters; no composition rules, since length is what matters.
- **Sessions** are random 32-byte tokens in an `httpOnly`, `SameSite=Lax` cookie (`__Host-` prefixed and `Secure` in production). Only a SHA-256 of the token is stored, so a database leak does not yield usable sessions. They last 30 days, sliding, and **sign-out revokes them server-side**, so a copied cookie stops working.
- **Sign-in** answers the same way for an unknown email and a wrong password, and does equal work in both cases, so response timing does not reveal which emails have accounts.
- **CSRF:** cookies are `SameSite=Lax`, and state-changing requests whose `Origin` header is not the app's own are rejected (`403`).
- **Rate limiting:** failed sign-ins and sign-ups are throttled per IP (default 20 per 15 minutes, `AUTH_RATE_LIMIT`).
- **Ownership:** every patch query is scoped to the signed-in user in SQL, not just in the UI.

**Not built yet:** email verification and password reset (both need an email service such as SES), account deletion, change password, "sign out everywhere", and two-factor. Sign-up also reveals whether an email is already registered (it has to say so to be usable).

## Deploying to AWS

Infrastructure is code, in `infra/` (AWS CDK, TypeScript). It is its own npm project, separate from the app workspaces.

```
browser ──HTTPS──▶ CloudFront ──▶ Application Load Balancer ──▶ Fargate task ──TLS──▶ RDS PostgreSQL
                   (*.cloudfront.net)   (header-gated)          (API + client)        (private subnet)
```

One container serves both the API and the built client, so the app has a single origin: no CORS, and the session cookie never crosses sites. The database sits in a subnet with no route to the internet and accepts connections only from the app. Database credentials are generated by AWS Secrets Manager and injected into the container at start; they never appear in the repo or the CloudFormation template.

**You will need:** an AWS account and credentials configured locally (`aws configure` or SSO), Node 22+, and **Docker running** (CDK builds the image on your machine).

```powershell
cd infra
npm install
npx cdk bootstrap          # once per account and region
npx cdk diff               # see exactly what will be created
npx cdk deploy             # prints SiteUrl when done (takes ~15 minutes, mostly CloudFront and RDS)
```

Open the `SiteUrl` output. The app runs migrations and seeds the factory presets on first boot.

| Setting | How | Default |
| --- | --- | --- |
| Number of tasks | `-c desiredCount=2` | 1 |
| Delete the database with the stack | `-c retainData=false` | off: the database is **kept** by `cdk destroy` and has deletion protection |

**Updating:** `npx cdk deploy` again. It builds a new image and does a rolling replace; if the new version fails its health check, ECS rolls back by itself.

**Tearing down:** by default `cdk destroy` leaves the database (and its data) behind on purpose. To delete everything, deploy once with `-c retainData=false`, then `npx cdk destroy -c retainData=false`.

**Cost (rough, check the AWS pricing pages):** roughly $40 to $60 a month running continuously, mostly the load balancer, the Fargate task and the database instance, plus a few dollars for storage and logs. There is no NAT gateway, which is the usual hidden cost. `cdk destroy` stops it.

**Run the production build locally** (no Docker needed): `npm run build`, then
`NODE_ENV=production COOKIE_SECURE=false PORT=8081 STATIC_DIR=client/dist APP_ORIGIN=http://localhost:8081 npm run start:prod`, then open http://localhost:8081 (it uses the same local database as `npm run dev`).

### What is and is not verified

- Verified here: the production bundle runs and serves the app (headers, caching, SPA fallback, sign-in, audio under the strict CSP); a clean `npm ci && npm run build` works; the CDK stack synthesises and 14 assertions on its security properties pass; the Docker build context is clean.
- **Not verified: an actual deployment, and the Dockerfile itself.** The machine this was built on has no AWS credentials and no Docker. The first `cdk deploy` is the real test, so watch it and expect to fix small things.

### Known limits of the AWS setup

- **No custom domain**, so the site is at a `*.cloudfront.net` address. CloudFront ignores the minimum-TLS-version setting on that default certificate; add a domain and an ACM certificate to enforce TLS 1.2+.
- **CloudFront to the load balancer is plain HTTP** (a certificate cannot be issued for the load balancer's own hostname). Requests are only honoured if they carry a secret header that CloudFront adds, so the load balancer cannot be used directly, but the hop itself is unencrypted inside AWS's network. A custom domain would let you make this HTTPS too.
- The load balancer's security group is open on port 80 and relies on that secret header. Restricting it to CloudFront's managed prefix list is a worthwhile hardening step.
- The rate limiter is in memory per task, so with several tasks the effective limit is multiplied.
- One database instance, not Multi-AZ. Fine for a first deployment; set `multiAz: true` in `infra/lib/patchwork-stack.ts` when it matters.

## Scripts

| Command | Does |
| --- | --- |
| `npm run dev` | Database + API + client together |
| `npm test` | All tests (shared logic, store, API and auth against a throwaway real Postgres) |
| `npm run typecheck` | Type-check all workspaces |
| `npm run build` | Production build: client into `client/dist`, server into a single `server/dist/index.mjs` |
| `npm run start:prod` | Run the production server (set `STATIC_DIR=client/dist` to serve the client too) |
| `npm test` in `infra/` | Tests for the AWS stack (separate project) |

## Known limits / next steps

- Accounts are basic: no email verification, password reset, or 2FA (see *Authentication*).
- Patches that were saved before accounts existed have no owner and are no longer listed (they are not deleted from the database).
- The sequencer clock runs on a timer, so browsers throttle it when the tab is in the background.
- No MIDI input yet (the keyboard module has `noteOn`/`noteOff`, so Web MIDI is a small addition).
- Patches are not versioned: saving overwrites.
