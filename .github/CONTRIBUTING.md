# Contributing to Logixlysia

Thank you for your interest in contributing! Logixlysia is an open-source project, and contributions are welcome! Whether you want to improve the documentation, add new features, or contribute code, here's how you can get involved.

## Source Code

Logixlysia's source code is hosted on GitHub at [PunGrumpy/logixlysia](https://github.com/PunGrumpy/logixlysia). The repository contains all source code, build scripts, and documentation.

## Monorepo Structure

Logixlysia is a monorepo managed with bun workspaces and Turbo:

- `packages/logixlysia` - The main Logixlysia package
  - `src/` - Core logger implementation for Elysia
  - `__tests__/` - Unit and integration tests
- `packages/bench` - Benchmarks (vitest)
- `packages/video` - Video assets
- `packages/typescript-config` - Shared TypeScript configs
- `apps/docs` - Documentation website built with Blume
- `apps/elysia` - Playground demo (Bun + TypeScript + Swagger)

## Getting Started

1. Fork the repository on GitHub
2. Clone your fork: `git clone https://github.com/<your-username>/logixlysia.git`
3. Install dependencies: `bun install`
4. Create a new branch for your feature or bug fix: `git checkout -b feature/your-feature-name`
5. Make your changes
6. Run the checks in [Verify your work](#verify-your-work)
7. Add a changeset if you changed what the package ships (see [Changesets](#changesets))
8. Commit your changes with a Conventional Commit message, for example `fix(output): handle empty log paths`
9. Push to your fork
10. Submit a Pull Request

### Testing Your Changes Locally

To test your local version of Logixlysia on a sample project:

1. Build the package: `cd packages/logixlysia && bun run build`
2. Link it locally: `bun link --global` (from `packages/logixlysia`)
3. In your test project: `bun link --global logixlysia`
4. Import and use Logixlysia in your Elysia app to test your changes
5. Alternatively, use `npm pack` to create a tarball and install it in your test project

### Editing Documentation

To work on the documentation site:

```bash
cd apps/docs
bun install
bun dev
```

This will start the Blume app on [http://localhost:3000](http://localhost:3000). Documentation content is in `apps/docs/content/`.

## Verify your work

Run `bun run check` from the repository root before you open a pull request. It runs the lint and format check, the changeset check, the check that `bun.lock` lists the version each workspace `package.json` has, the typecheck, the build and the tests. CI runs the same commands and adds [a few more checks](#what-ci-adds). `bun run format` fixes formatting. CI runs the Bun version pinned in `packageManager` in the root `package.json`, and a local run on another version can differ, so `bun run check` warns when yours is not the pinned one. Tests live in `packages/logixlysia/__tests__/<area>/*.test.ts`.

To run the package's tests on their own, build first, because the API tests read `dist/`: `cd packages/logixlysia && bun run build && bun test`.

Public API changes must update the API snapshot: `cd packages/logixlysia && bun test --update-snapshots __tests__/api`.

Also check that your change works with different log levels and configurations, and think about backward compatibility for existing users. For manual QA, run `bun run dev --filter elysia-example` from the repository root (Swagger at `/swagger`).

### What CI adds

A pull request can pass `bun run check` and still fail one of these. Run the one your change could affect, from the repository root.

**Elysia 2.** CI runs the package's tests on Elysia `next` and `rc`. The install edits `packages/logixlysia/package.json` and `bun.lock`, so commit your own changes to those two files first:

```bash
cd packages/logixlysia
bun add --dev elysia@next "exact-mirror@^1.2.7"
bun run build && bun run test
```

Use `elysia@rc` for the other run. It needs Bun 1.4.4 or later, because older versions fail the WebSocket tests. There is no typecheck here, because the package's types are written against Elysia 1.4. To go back to the Elysia version the repository uses, remove the package's own `node_modules` too, because `bun install` leaves Elysia 2 in it:

```bash
git restore package.json ../../bun.lock
rm -rf node_modules
bun install
```

**Bun 1.3 and 1.5.** CI also runs the package's tests on Bun 1.3.14, because the package works around bugs that Bun fixed in 1.4, and on Bun 1.5.0, which answers with other statuses for files:

```bash
cd packages/logixlysia
bunx bun@1.3.14 run build && bunx bun@1.3.14 run test
```

**Node 22.** CI serves requests through the built package on Node 22, the oldest version the package supports. The script uses the `node` on your `PATH` and prints its version:

```bash
cd packages/logixlysia
bun run build && bun run test:node
```

**Container.** CI packs the package, installs the tarball with Elysia in an `oven/bun` slim image of the Bun in the root `packageManager` field, and serves a request. It then opens an event stream and runs `docker stop`. The run passes when the container exits 0 within Docker's 10-second grace period, every stdout line is a JSON object, and the transport delivered the lines of both requests. It needs Docker and removes its container, image and temporary directory:

```bash
cd packages/logixlysia
bun run build && bun run test:container
```

**Playground.** CI starts `apps/elysia` and calls two of its routes. Build the package and start the playground:

```bash
bun run build --filter logixlysia
cd apps/elysia && PORT=3001 bun run src/index.ts
```

Then, in another terminal:

```bash
curl -sf http://localhost:3001/checkout
curl -sf -X POST http://localhost:3001/chat
```

**Terminal recording.** When a pull request changes `apps/elysia` or `packages/logixlysia`, CI records the playground with [VHS](https://github.com/charmbracelet/vhs) and fails if an expected log line does not appear. You need VHS 0.11.0, `ttyd` and `ffmpeg`:

```bash
bun run build --filter logixlysia
mkdir -p artifacts && vhs apps/elysia/demo.tape
```

**CodeQL and dependency review.** Both run on GitHub and have no command in this repository. Their results appear on the pull request.

## Changesets

We use [Changesets](https://github.com/changesets/changesets) to manage versions and changelogs. A change to what the package ships needs a changeset. That covers `src/` and `bunup.config.ts` in `packages/logixlysia`, and every field of its `package.json` except `version`, `devDependencies` and `scripts`. A changeset is a file named `.changeset/<slug>.md` with `'logixlysia': patch` or `'logixlysia': minor` in its front matter. `bun run lint` fails without one.

1. Run `bun changeset` in the root directory, or write the file by hand
2. Select `logixlysia` and choose the version bump
3. Write a clear description of your changes (this will appear in the changelog)
4. Commit the generated file in `.changeset/` with your changes

Commit messages follow [Conventional Commits](https://www.conventionalcommits.org), for example `fix(output): handle empty log paths`.

## Pull Request Guidelines

- Ensure your PR addresses a specific issue or adds value to the project
- Include a clear description of the changes and rationale
  - Example: "Add support for custom log formatters"
  - Example: "Fix issue with request ID logging in production"
- Keep changes focused and atomic
- Follow existing code style and conventions
- Include tests if applicable
- **Add a changeset if you changed what the package ships** (see [Changesets](#changesets))
- Update documentation as needed
- Ensure the checks in [Verify your work](#verify-your-work) pass
- Use Conventional Commit messages
- Keep consistency with the project's coding style

## Working in the Monorepo

### Running Commands

From the root directory:

- `bun run test` - Run all tests through Turborepo (builds first)
- `bun run build` - Build all packages
- `bun run check` - Run the lint, typecheck, build and tests. CI adds [more checks](#what-ci-adds)
- `bun run lint` - Run the linter, the format check, the changeset check and the lockfile version check
- `bun run format` - Auto-fix linting and formatting issues
- `bun dev` - Start all development servers
- `bun run typecheck` - Run TypeScript type checking

From a specific package (e.g., `packages/logixlysia`):

- `bun test` - Run tests for that package only, or one file or folder of them (build first). `bun run test` runs them with the coverage gate CI applies.
- `bun run test:node` - Serve requests through the built package on Node (build first)
- `bun run test:container` - Stop the packed package in a Docker container with a stream open (build first)
- `bun run build` - Build that package only
- `bun dev` - Start development server for that package

### Package Dependencies

- Use `bun add <package>` to add dependencies to the root
- Use `bun add <package> --filter logixlysia` to add to the main package
- Use `bun add <package> --filter docs` to add to the docs site

## Code Style

- Run `bun run format` before committing to auto-format your code
- Write clear, self-documenting code
- Add comments only when necessary to explain complex logic
- Use meaningful variable and function names
- Follow TypeScript best practices (the linter will guide you)

## Reporting Issues and Discussions

### Bugs and Issues

Use the GitHub [issue tracker](https://github.com/PunGrumpy/logixlysia/issues) to report bugs:

- Check if the issue already exists before creating a new one
- Provide a clear description with examples
- Include steps to reproduce if applicable
- Add relevant labels

### Feature Requests and Discussions

For potential changes, feature requests, or general discussions (e.g., "Logixlysia should support...", or "It would be great if..."), please open a [discussion](https://github.com/PunGrumpy/logixlysia/discussions).

### Questions or Need Help?

Feel free to open an issue for questions or join our discussions. We're here to help!

## Code of Conduct

Please note that this project follows a Code of Conduct. By participating, you are expected to uphold this code.

Thank you for contributing!
