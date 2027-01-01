# Patchwork

[![CI](https://github.com/coxyDev/Patchwork/actions/workflows/ci.yml/badge.svg)](https://github.com/coxyDev/Patchwork/actions/workflows/ci.yml)

A modular synthesiser that runs in the browser. Drag modules onto a rack, patch them together with cables, play the result, and save patches to a database.

![The Patchwork editor with the Self-Playing Arp preset: oscillator, filter, VCA, delay, reverb and output, driven by a sequencer and an ADSR envelope](docs/images/editor.png)

*The "Self-Playing Arp" factory preset. Cables are coloured by signal type: amber is audio, blue is control voltage, pink is gate.*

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
- **Accounts:** `Sign in` in the top bar (Google, or an email code or password; see *Authentication*). Anyone can build and play; saving needs an account. Click `Save` while signed out and you are asked to sign in, then the save completes by itself, even though sign-in takes you to another page and back.
- **Save / open:** `Save` (`Ctrl+S`) writes to PostgreSQL. `Library` lists your own patches and the eleven read-only factory presets. Your patches are private to you.

![The patch library listing two saved patches and the factory presets](docs/images/library.png)

Patches can also carry modulation, not just notes. This one sweeps the filter with an LFO:

![The Wobble Bass preset, with an LFO and an ADSR envelope shaping a filtered saw oscillator](docs/images/editor-wobble-bass.png)

### Signal conventions

Like a hardware modular, every cable carries a plain signal; the colours are just hints.

- **Pitch CV is 1 volt per octave**, with 0 = C4. A keyboard or sequencer pitch output into an oscillator's *Pitch* input tracks exactly (verified to within a fraction of a hertz).
- **Gate** is 0 or 1. The ADSR watches a gate and shapes an envelope.
- A **VCA with nothing in its CV jack passes audio at unity**; patch a CV in and the CV alone sets the gain.
- Inputs accept several cables (they sum). Feedback loops are blocked unless they pass through a **Delay**, because Web Audio mutes any loop that does not.

### Modules

![The Euclid Groove preset: a clock driving a Euclid rhythm generator, a kick, a step sequencer and a plucked string, with the searchable module palette on the left](docs/images/editor-euclid-groove.png)

There are 45 modules. Every one is original (named for what it does, not copied from a commercial design), and every cable is the same kind of plain signal, so anything can patch into anything. That is where the odd patches come from: try a chaos signal into a sample & hold into a quantizer, or an audio signal into a clock input.

| Category | Modules |
| --- | --- |
| Controllers | Keyboard (mono, glide), Sequencer (own tempo), **Step Seq** (follows a patched clock, per-step chance), **Knob CV**, **Gate Switch** |
| Sources | Oscillator (sine/tri/saw/square, FM input), Noise (white/pink), **FM Op** (two-operator FM), **Pluck** (Karplus-Strong string), **Kick** (drum voice), **Swarm** (seven detuned oscillators) |
| Modulators | LFO, ADSR (AudioWorklet), **Function** (rise/fall, curve, cycles as an LFO, end-of-cycle gates), **Wander** (random, smooth and stepped), **Chaos** (Lorenz attractor), **Follower** (audio to CV) |
| Logic & Timing | **Clock** (with ÷2 ÷4 ÷8), **Divider** (four independent divisions), **Euclid** (Euclidean rhythms), **Logic** (AND/OR/XOR/NOT), **Chance** (random gate router), **Compare** (signal to gate) |
| Processors | Filter (LP/HP/BP/Notch, CV cutoff), VCA, 4-ch Mixer, Attenuverter, **Slew**, **Sample & Hold**, **Quantizer** (13 scales), **Low-Pass Gate**, **Wavefolder**, **Bit Crusher**, **Ring Mod**, **Crossfader**, **Vowel** (formant filter) |
| Effects | Delay (feedback + tone), Reverb, Distortion, **Chorus/Flanger**, **Phaser**, **Freq Shift** (Hilbert single-sideband), **Grains** (granular, with freeze) |
| Utility | Scope, Output (with a safety limiter) |

The palette has a search box that matches names and descriptions ("random", "fold", "drum"), and its groups fold away.

Factory presets that show the newer modules off: **Euclid Groove**, **Chaos Melody**, **Robot Choir**, **Generative Bells**, **Fold & Crush Bass**, **Grain Cloud** and **Polyrhythm Machine**. Open one from the Library, press the power button, and then start pulling cables out.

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

`client/src/audio/engine.ts` mirrors the patch document into live Web Audio nodes. `sync(patch)` is diff-based: it adds/removes modules and cables and updates changed params, so the React store stays the only source of truth. Each module is a small factory returning `{ inputs, outputs, setParam, dispose }`. The first fifteen are in `audio/modules.ts` and build Web Audio nodes directly: CV inputs are `AudioParam`s (or gain nodes feeding them), so modulation runs at audio rate, and the sequencer schedules notes ahead on the audio clock.

The rest (`audio/extraModules.ts`) are **AudioWorklet processors** in `client/public/worklets/`, one file per family (`logic.js`, `mod.js`, `voices.js`, `fx.js`, plus the ADSR in `processors.js`). Anything that needs per-sample logic, such as counting clock pulses, holding a value, folding a waveform or running a chaotic equation, cannot be built from stock nodes, so it runs as its own DSP code. `audio/worklet.ts` wraps a processor into a module: it gives each named jack a tiny gain node that forwards to the right numbered port, and tells the processor which inputs have a cable (so a Sample & Hold with nothing patched samples its own noise). The processors are plain JavaScript, so `audio/worklets.test.ts` loads them into a fake audio thread and checks their output numerically: tempo, the Euclidean pattern, quantizer notes, the frequency shifter landing exactly where it should, and so on.

### Adding a module

1. Define it in one of the family files in `shared/src/defs/` (ports and parameters; the object key is the type name). It joins the catalog automatically, and the server starts accepting it in saved patches.
2. If it needs per-sample logic, add a processor to a file in `client/public/worklets/` and register it. Then add a one-line `processor('type', 'name-processor', [inputs], [outputs])` entry in `client/src/audio/extraModules.ts`, with jack ids in the catalog's order. (A module built from stock Web Audio nodes can instead get a factory in `audio/modules.ts`.) TypeScript refuses to compile until every type has a factory, and `extraModules.test.ts` checks the jack ids match the catalog.
3. That's it for a knobs-and-jacks module, which gets its panel generated from the catalog. Give it a custom panel in `client/src/bodies/` and a case in `ModuleView.tsx` if it needs one (the Step Seq has one).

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
| `POST` | `/api/auth/logout` | `200 { logoutUrl }`. Revokes the session; `logoutUrl` is set only for Cognito users (visit it to end their Cognito session) |
| `GET` | `/api/auth/providers` | `{ cognito, google }`: which sign-in buttons to show |
| `GET` | `/api/auth/oidc/start`, `/callback` | Cognito sign-in (redirects; see Authentication) |
| `GET` | `/api/patches?q=&limit=&offset=` | Factory presets, plus your own when signed in. Summaries only, `{ items, total }` |
| `GET` | `/api/patches/:id` | Full patch. Someone else's patch is `404`, not `403` |
| `POST` | `/api/patches` | Sign-in required. `{ name, description?, data }` → `201`. `data` is validated against the catalog |
| `PUT` | `/api/patches/:id` | Sign-in required, owner only. `403` for factory presets |
| `DELETE` | `/api/patches/:id` | Sign-in required, owner only. `204`. `403` for factory presets |

Patches are stored in a `patches` table with the graph as `jsonb`; users and sessions live in `users` and `sessions` (`server/migrations/`). Migrations are plain `.sql` files applied in order on startup.

## Authentication

Two ways in, one session system.

![The Patchwork sign-in dialog offering Continue with Google and Continue with email](docs/images/sign-in.png)

**Amazon Cognito (production).** The sign-in page is Cognito's hosted "managed login": email one-time code, password, and Google. Patchwork never sees a password. The server does the whole OAuth exchange (a backend-for-frontend), so the browser never holds a Cognito token:

1. `GET /api/auth/oidc/start` makes a random `state`, `nonce` and PKCE verifier, stores them (hashed state, single use, 10 minutes), sets a short-lived flow cookie, and redirects to Cognito.
2. `GET /api/auth/oidc/callback` checks the flow cookie against `state`, swaps the code for tokens (confidential client, PKCE), verifies the ID token signature, audience, expiry and nonce with `aws-jwt-verify`, then issues **our own** session cookie and revokes the Cognito refresh token.
3. Accounts are matched by **verified email** (`user_identities` table), so Google and email-code sign-ins for the same address are one account. An email the provider has not verified is refused.
4. A legacy password account claimed this way loses its old password and sessions, so nobody who pre-registered someone else's email keeps access.
5. Sign-in finishes on the address it started from (custom domain or the CloudFront address); only configured addresses are accepted, and the return path must be a same-site path (no open redirect).

![Cognito's hosted sign-in page with a Google button and an email field](docs/images/hosted-login.png)

The page keeps an unsaved patch across the trip (`sessionStorage`) and finishes an interrupted save on return.

**Built-in email + password (local development, or any server without Cognito).** scrypt hashes (N=2^15, per-user salt), same-answer-for-unknown-email-or-wrong-password with equal work. This is what runs on a laptop with no AWS. **Where Cognito is configured these routes are not registered at all** (`/api/auth/signup` and `/login` answer `404`), so production has a single way in. The tests cover both modes, the Cognito one against a faked Cognito.

Both share:

- **Sessions** are random 32-byte tokens in an `httpOnly`, `SameSite=Lax` cookie (`__Host-` prefixed and `Secure` in production). Only a SHA-256 of the token is stored. They last 30 days, sliding, and **sign-out revokes them server-side**. For Cognito users, sign-out also ends their Cognito session.
- **CSRF:** state-changing requests whose `Origin` header is not one of the app's own (`APP_ORIGIN`, comma-separated) are rejected (`403`).
- **Rate limiting:** sign-in attempts are throttled per IP (default 20 per 15 minutes, `AUTH_RATE_LIMIT`).
- **Ownership:** every patch query is scoped to the signed-in user in SQL, not just in the UI.

Configure Cognito with `COGNITO_DOMAIN_URL`, `COGNITO_USER_POOL_ID`, `COGNITO_CLIENT_ID`, `COGNITO_CLIENT_SECRET` (all four or none) and `SIGNIN_GOOGLE=true`; the CDK stack sets these. `GET /api/auth/providers` tells the page which buttons to show.

**Not built yet:** Facebook and Apple sign-in, account deletion, "sign out everywhere". Cognito's built-in email sender is limited to about 50 messages a day; move to SES for more.

## Deploying to AWS

Infrastructure is code, in `infra/` (AWS CDK, TypeScript). It is its own npm project, separate from the app workspaces. This is deployed and running; the notes below are what it took to get there.

```
                                 ┌─────────────── Cognito user pool ──── Google
browser ──HTTPS──▶ CloudFront ───┤                 (hosted sign-in page)
   ▲  (custom domain via         └──▶ Application Load Balancer ──▶ Fargate task ──TLS──▶ RDS PostgreSQL
   │   a Cloudflare Tunnel)            (header-gated)               (API + client)         (private subnet)
```

One container serves both the API and the built client, so the app has a single origin: no CORS, and the session cookie never crosses sites. The database sits in a subnet with no route to the internet and accepts connections only from the app. Database credentials are generated by AWS Secrets Manager and injected into the container at start; they never appear in the repo or the CloudFormation template. The server talks to Cognito directly (see *Authentication*), so the browser never holds a Cognito token.

**You will need:** an AWS account and credentials configured locally (`aws login` or `aws configure`), Node 22+, and **Docker running** (CDK builds the image on your machine).

```powershell
cd infra
npm install
npx cdk bootstrap          # once per account and region
npx cdk diff               # see exactly what will be created
npx cdk deploy             # prints SiteUrl when done
```

The first deploy takes 15 to 20 minutes (CloudFront and RDS are slow); later ones take about 3 to 4 minutes. Open the `SiteUrl` output. The app runs migrations and seeds the factory presets on first boot.

### Settings

Set these in `infra/cdk.json` under `context`, or with `-c name=value`.

| Setting | What it does | Default |
| --- | --- | --- |
| `desiredCount` | Number of tasks | 1 |
| `retainData` | `false` deletes the database with the stack. Otherwise `cdk destroy` keeps it, and it has deletion protection | `true` |
| `backupDays`, `maxStorageGiB` | RDS backup retention and storage auto-growth. The Free plan allows only 1 day and no growth (`0`) | 7 and 100 |
| `customDomain` | Also serve (and allow sign-in from) `https://<domain>`. See below | none |
| `authDomainPrefix` | Turns on Cognito sign-in. Becomes `https://<prefix>.auth.<region>.amazoncognito.com`. Must be unique in the Region | none (no Cognito) |
| `googleClientId` | Turns on "Continue with Google". The client ID is not a secret | none |
| `googleSecretName` | Secrets Manager name holding the Google client secret | `patchwork/google-client-secret` |

### Turning on Google sign-in

1. In Google Cloud Console create an **OAuth client ID** (type: Web application). Add the Cognito domain, `https://<prefix>.auth.<region>.amazoncognito.com`, as an authorised JavaScript origin, and `https://<prefix>.auth.<region>.amazoncognito.com/oauth2/idpresponse` as an authorised redirect URI (the stack prints it as `GoogleRedirectUri`). Publish the consent screen; `openid`, `email` and `profile` are non-sensitive scopes.
2. Store the client secret **yourself**, so it never goes through a repo, a chat or a build log:
   ```powershell
   $s = Read-Host "Google client secret" -MaskInput
   aws secretsmanager create-secret --name patchwork/google-client-secret --secret-string $s; Remove-Variable s
   ```
3. Put the client ID in `googleClientId` and run `npx cdk deploy`. CloudFormation reads the secret at deploy time through a dynamic reference.

### Custom domain

The obvious route is an ACM certificate on CloudFront. On the AWS "project" (new experience) accounts this was **not possible**: a managed service control policy denies KMS, and `RequestCertificate` fails in every Region. The site therefore uses a **Cloudflare Tunnel** instead: a public hostname in the tunnel points at the `*.cloudfront.net` address, with *HTTP Host Header* and *Origin Server Name* both set to that CloudFront domain (CloudFront refuses a Host header it does not know). Set `customDomain` so the stack allows the extra origin and counts the extra proxy hop (`TRUST_PROXY=3`) for the per-IP rate limiter.

Trade-offs: the custom domain is only up while the machine running `cloudflared` is, and a client on the direct `cloudfront.net` address could spoof `X-Forwarded-For` to dodge the per-IP rate limit (the `cloudfront.net` address stays usable as a fallback). The same SCP also means Cognito cannot use a custom domain, so the sign-in page lives on an `amazoncognito.com` address.

### Updating and tearing down

**Updating:** `npx cdk deploy` again. It builds a new image and does a rolling replace; if the new version fails its health check, ECS rolls back by itself.

**Tearing down:** by default `cdk destroy` leaves the database (and its data) behind on purpose, and the user pool is protected against deletion. To delete everything, deploy once with `-c retainData=false`, then `npx cdk destroy -c retainData=false`.

**Cost (rough, check the AWS pricing pages):** roughly $40 to $60 a month running continuously, mostly the load balancer, the Fargate task and the database instance, plus a few dollars for storage and logs. There is no NAT gateway, which is the usual hidden cost. Cognito's Essentials plan includes 10,000 monthly active users at no charge. `cdk destroy` stops it. Set a billing budget alert in the AWS console so a mistake cannot run up a surprise.

**Run the production build locally** (no Docker needed): `npm run build`, then
`NODE_ENV=production COOKIE_SECURE=false PORT=8081 STATIC_DIR=client/dist APP_ORIGIN=http://localhost:8081 npm run start:prod`, then open http://localhost:8081 (it uses the same local database as `npm run dev`).

### What is verified

- A real deployment, with Google and email-code sign-in, saving and reloading patches, and sign-out, exercised end to end on the live site.
- The CDK stack synthesises, and 22 assertions cover its security properties (private database, header-gated load balancer, Cognito client settings, no Google provider without a client ID).
- The API, auth (both modes), the fake-Cognito flow, and the client's sign-in trip are covered by tests; see *Scripts*.

### Known limits of the AWS setup

- **CloudFront to the load balancer is plain HTTP** (a certificate cannot be issued for the load balancer's own hostname, and ACM is blocked on this account). Requests are only honoured if they carry a secret header that CloudFront adds, so the load balancer cannot be used directly, but the hop itself is unencrypted inside AWS's network.
- The default CloudFront certificate ignores the minimum-TLS-version setting, so TLS 1.2+ is not enforced on the `cloudfront.net` address.
- The load balancer's security group is open on port 80 and relies on that secret header. Restricting it to CloudFront's managed prefix list is a worthwhile hardening step.
- The rate limiter is in memory per task, so with several tasks the effective limit is multiplied.
- Cognito's built-in email sender is limited to about 50 messages a day. Past that, move to Amazon SES (new SES accounts start in a sandbox that only sends to verified addresses).
- The Cognito sign-in page uses Cognito's default look. It can be restyled with the managed-login branding designer.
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

The screenshots in `docs/images/` are real captures of the running app (the sign-in page is the live Cognito page, with nothing entered).

## Continuous integration

`.github/workflows/ci.yml` runs on every pull request and every push to `main`. It never touches AWS and needs no secrets. Four jobs run in parallel:

| Job | Runs |
| --- | --- |
| App | `npm ci`, typecheck, all tests (the server tests start their own throwaway PostgreSQL), production build |
| Infrastructure | in `infra/`: `npm ci`, typecheck, tests, and `cdk synth` (proves the stack still produces a valid template; needs no credentials) |
| Container image | `docker build` of the production image (nothing is pushed) |
| Dependency audit | `npm audit` on production dependencies, failing only on high or critical advisories |

Dependabot (`.github/dependabot.yml`) opens a weekly pull request for npm (app and infra), GitHub Actions and the base image. Minor and patch updates are grouped, and each pull request runs through the jobs above.

**Deployment is still manual** (`npx cdk deploy`, see *Deploying to AWS*). To make `main` safe, turn on branch protection in the repository settings and require the four CI jobs to pass before merging.

## Known limits / next steps

- Facebook/Apple sign-in and account deletion are not built (see *Authentication*).
- Patches that were saved before accounts existed have no owner and are no longer listed (they are not deleted from the database).
- The sequencer clock runs on a timer, so browsers throttle it when the tab is in the background.
- No MIDI input yet (the keyboard module has `noteOn`/`noteOff`, so Web MIDI is a small addition).
- Patches are not versioned: saving overwrites.
