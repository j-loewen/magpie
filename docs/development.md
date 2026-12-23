# Development

Magpie is developed with an AI coding assistant ([Claude Code](https://claude.com/claude-code)); commits written that way carry a `Co-Authored-By: Claude …` line. See [How Magpie is made](how-it-is-made.md). Hand-written contributions and reviews are just as welcome.

## Setup

Requires Node.js 22 or later. No Python or C++ build tools are needed: the native modules ship prebuilt binaries, and `.npmrc` turns off dependency install scripts so npm doesn't try to compile `better-sqlite3` from source.

```sh
npm install
npm run dev        # API on :3000 (tsx watch) + web app on :5173 (Vite, proxies /api)
```

Open http://localhost:5173. In development, data is stored in `apps/server/data/`. Without `ENCRYPTION_KEY` it is stored unencrypted and a warning is logged; set the key in your shell to work with an encrypted database.

## Commands

```sh
npm test                     # server tests (vitest)
npm run typecheck            # all workspaces
npm run build                # web -> apps/web/dist, server bundle -> apps/server/dist (includes the web build)
npm start -w @notes/server   # run the production bundle locally (needs npm run build first)
```

## Project layout

```
apps/server/          Fastify API, SQLite (Drizzle ORM); migrations in apps/server/drizzle
apps/web/             React + Mantine single-page app
packages/shared/      zod schemas and types shared by server and web
packages/note-types/  note types: definitions (shared), editors (web), hooks (server)
clients/connect/      the connect page both apps show on the first start (plain HTML, CSS and JS)
clients/desktop/      the Windows app (Tauri 2, Rust)
clients/android/      the Android app (Kotlin)
docker/               container entrypoint
docs/                 this documentation
```

Key places on the server:

| Path | What |
|---|---|
| `apps/server/src/app.ts` | Builds the Fastify app: routes, security headers, timers (hourly housekeeping; a check every minute for link previews to refresh) |
| `apps/server/src/config.ts` | All environment variables |
| `apps/server/src/db/` | Schema and database opening (encryption) |
| `apps/server/src/routes/` | HTTP endpoints, one file per area |
| `apps/server/src/services/` | Business logic: access checks, notes, sharing, privacy, trash, … |
| `apps/server/src/files/store.ts` | Stored files (encrypted on disk): files of File notes, link preview images |
| `apps/server/src/routes/files.ts` | Uploading files for File notes, and serving stored files (download, range requests for players) |
| `apps/server/src/links/` | Link previews: safe fetching, extraction, per-site handlers in `sites/` |
| `apps/server/src/live/` | Live updates over Server-Sent Events |

## Database

SQLite through [Drizzle ORM](https://orm.drizzle.team/). The SQLite library is `better-sqlite3-multiple-ciphers`, installed under the name `better-sqlite3` (an npm alias in `apps/server/package.json`): the same library with encryption built in, under the name Drizzle's driver loads. With a key, the database uses the SQLCipher 4 format; see [Encryption](encryption.md).

The schema is in `apps/server/src/db/schema.ts`. It starts with a single migration, `apps/server/drizzle/0000_init.sql`. The hand-written full-text search table (FTS5) and its triggers are at its end, since Drizzle doesn't know about virtual tables.

After changing the schema, create a migration:

```sh
npm run db:generate -w @notes/server -- --name <what-changed>
```

Check the generated SQL: drizzle-kit sometimes splits expression indexes like `ifnull("folder_id", '')` wrongly. Migrations run automatically on start-up.

## Tests

Server tests are in `apps/server/test` and run with vitest against an in-memory database: `npm test`. `test/helpers.ts` has `makeApp()` and a `client()` that behaves like a browser (session cookie, CSRF header). `locales.test.ts` checks the texts of the web app (see below). The apps have their own tests, see [below](#apps-for-windows-and-android).

## Apps for Windows and Android

The apps in `clients/` show the web app from the user's server in a WebView. They are outside the npm workspaces and the Docker image. What users see is described in [Apps](apps.md).

- **Web app ↔ app:** `packages/shared/src/shell.ts` describes how the two talk to each other. Old apps meet new servers and the other way round, so it may only grow: never change or remove a message.
- **Connect page:** `clients/connect/` is bundled by both apps and copies the look of the sign-in page. It must work without a server.
- **Address rules** are written twice, in `clients/desktop/src-tauri/src/server.rs` and `clients/android/…/Server.kt`. Both run the cases in `clients/address-cases.json`.
- **Server pages are not trusted.** They get no Tauri permissions, and on Android only the messages in `shell.ts`, only from the server's own address.
- **Shares on Android:** `Shares.kt` copies shared files to the app's cache and keeps them until the page says it has them. The page reads them from `/app-share/<id>/<n>`, which the app answers itself. Only `content://` addresses of other apps are accepted: otherwise another app could make Magpie upload its own private files.
- **Sign-in with a provider** happens in the system browser (`app: true` in `POST /api/auth/sso/:provider/start`). The callback keeps the result and sends the browser to `/app-sign-in`, which opens `magpie://signed-in?code=…`. The app then opens `/sso-finish`, and the page picks up the result with `POST /api/auth/sso/finish`. That needs the one-time code **and** a cookie that only the app which started the sign-in has, so the code alone is worth nothing.

### Windows

Requires [Rust](https://rustup.rs/) and the Visual Studio C++ build tools.

```sh
cd clients/desktop
npm ci
npm run dev        # opens the app
npm test
npm run build      # installer in src-tauri/target/release/bundle/msi
```

A release has the MSI installer and a ZIP file with just `Magpie.exe` and the license; `clients.yml` creates the ZIP. Windows recognises updates by the installer's upgrade code, which Tauri derives from `productName`: don't change that name. The MSI version has no suffix, so `0.7.0-beta.1` and `0.7.0` count as the same version and replace each other.

Tauri's own MSI template installs for all users and needs administrator rights. `src-tauri/installer/main.wxs` is a copy that installs for the current user only; compare it with Tauri's when updating the Tauri CLI. The installer's pictures are drawn from the logo by `images.mjs` next to it.

The installer registers `magpie://` addresses for sign-in. For the ZIP file, the app does it itself when a sign-in starts (`scheme.rs`).

WebView2 counts a plain HTTP server as secure because the app passes `--unsafely-treat-insecure-origin-as-secure` with exactly that address. Microsoft doesn't document this, so check it when updating Tauri: in the app's developer tools (debug builds), `isSecureContext` must be `true` over plain HTTP.

### Android

Requires JDK 21 and the Android SDK; Android Studio brings both.

```sh
cd clients/android
bash gradlew testDebugUnitTest   # in PowerShell: .\gradlew testDebugUnitTest
bash gradlew installDebug        # on the connected phone or emulator
```

A debug build is signed with a different key than a release: uninstall one before installing the other.

### The Android signing key

Android installs an update only if it is signed with the same key as the installed app. Releases are signed with a key that only the maintainer has. Create it once:

```powershell
# PowerShell; creates magpie.jks in your user folder and asks for a new password
& "C:\Program Files\Android\Android Studio\jbr\bin\keytool.exe" -genkeypair -keystore "$HOME\magpie.jks" -alias magpie -keyalg RSA -keysize 4096 -validity 10000 -dname "CN=Magpie"
```

`keytool` comes with Android Studio (the path above) and with every JDK, but usually isn't on the `PATH`. Then add two secrets to the repository, with the GitHub CLI:

```powershell
gh secret set ANDROID_KEYSTORE_BASE64 --repo j-loewen/magpie --body ([Convert]::ToBase64String([IO.File]::ReadAllBytes("$HOME\magpie.jks")))
gh secret set ANDROID_KEYSTORE_PASSWORD --repo j-loewen/magpie      # asks for the password
```

> [!CAUTION]
> Keep `magpie.jks` and its password in a safe place outside the repository, with a backup. GitHub doesn't show secrets again. If the key is lost, nobody can update the installed app; everyone has to uninstall it first.

Without the secrets, a release goes out without the Android app, with a warning in the workflow run.

## Translations

All text in the web app and the note types is in `apps/web/src/locales/en.json` (with [i18next](https://www.i18next.com/)). To add a language:

1. Copy the file to `<code>.json` (e.g. `de.json`, `pt-BR.json`) and translate the values. Keep the `{{…}}` placeholders; a `$` in `codeMirror` texts stands for a number.
2. Register it in `apps/web/src/i18n.ts` (`RESOURCES` and `LANGUAGE_NAMES`). It then shows up in **Settings**, and is used for browsers set to that language.

Texts missing in a language are shown in English. Some special cases:

- **Plurals** are separate keys ending in `_one` and `_other`. Languages with other forms add them, e.g. `_few` and `_many`. No other key may end like that.
- **Icons** (`icons`): the icon's name, then more words to find it by, separated by commas.
- **Errors** (`errors`): the server sends a code from `packages/shared/src/errors.ts`, with values for the text if needed, along with an English message. That message is shown when a code has no text.

In the code:

- Components use `useTranslation()`. Write keys out in full (`t('trash.restore')`, or `` t(`folder.sorts.${sort}`) ``), so the tests find missing and unused texts.
- Translate whole sentences with placeholders, never parts put together in code: the word order differs between languages.
- Format dates and numbers with the helpers in `apps/web/src/lib/format.ts`, or with `formatLocale()`.

## Docker image

The [Dockerfile](../Dockerfile) builds in stages: install and build, then install only the native modules the bundle leaves out (`better-sqlite3`, `@node-rs/argon2`, `sharp`), then a small runtime image on `node:24-alpine`. The container starts as root only to make `/data` writable, then runs as the `node` user.

## CI and releases

GitHub Actions in [`.github/workflows`](../.github/workflows):

| Workflow | When | What |
|---|---|---|
| `ci.yml` | Pull requests | Checks, and a Docker build (not pushed) |
| `ci.yml` | Pushes to `main` | Checks, then publishes `ghcr.io/j-loewen/magpie:dev` and `:sha-<commit>`, then cleans up old dev images |
| `clients.yml` | Pull requests that change `clients/` | Tests and builds the Windows and Android apps (unsigned) |
| `release.yml` | Version tags (`v*.*.*`) | Checks, and builds the apps; then publishes `:<version>`, `:<major>.<minor>` and `:latest`; then creates the GitHub release with the apps, their checksums and notes generated from the commits since the previous one |
| `cleanup-images.yml` | After each dev build, or by hand | Keeps the 10 newest `sha-*` images plus `dev`; deletes older ones and leftovers of failed builds. Never touches release images. Started by hand from the Actions tab, it is a dry run by default |

The reusable parts: `checks.yml` (typecheck, tests and build on Node 22 and 24), `clients.yml` (also called by the release) and `image.yml` (builds amd64 and arm64 natively on separate runners, then combines them into one image).

**One-time setup** after the first image is published, on the package page (repository sidebar → **Packages** → **magpie** → **Package settings**):

- **Change visibility** to **Public**, so the image can be pulled without signing in.
- Under **Manage Actions access**, give the `magpie` repository the **Admin** role. The cleanup job needs it to delete old images.

For the Android app, a release also needs [the signing key](#the-android-signing-key).

To release, tag `main` and push the tag:

```sh
git tag -a v0.2.0 -m "Magpie 0.2.0"
git push origin v0.2.0
```

The tag is the version; the `version` fields in the `package.json` files are not used. The apps get the same version. Tags with a suffix (`v0.2.0-beta.1`) become pre-releases and don't move the `latest` image tag. Edit the generated notes on GitHub afterwards if they need context.

## Adding a note type

See [Adding a note type](note-types.md).
