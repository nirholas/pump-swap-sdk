# AGENTS.md

Operating notes for AI coding agents (Claude Code, Codex, Cursor, Copilot and others) working in this repository. Everything here is derived from the files actually in the tree, so trust it over guesses, and update it when the facts change.

## What this repository is

TypeScript SDK for PumpSwap, the pump.fun AMM on Solana: quotes and instruction builders that return `TransactionInstruction[]`

- Source: https://github.com/nirholas/pump-swap-sdk
- Primary language: TypeScript
- License: MIT License (see the LICENSE file)

## Repository layout

- `src/`: the SDK (`sdk/` builders and pricing, `idl/pump_amm.json`, `types/`) and its specs in `src/__tests__/`
- `docs/`: the static documentation site deployed to Cloudflare Pages (see `docs/DEPLOYMENT.md`), plus `getting-started.md` and `examples.md`
- `plugins/pumpswap-sdk/`: a Claude Code skill plugin, listed in `.claude-plugin/marketplace.json`
- `README.md`, `llms.txt`, `llms-full.txt`: `llms-full.txt` (and `docs/llms-full.txt`) inline the README, regenerate with `npm run build:llms`
- `LICENSE`, `package.json`

## Setup

```bash
npm install
```

## Commands

| Task | Command |
|---|---|
| build | `npm run build` |
| test | `npm test` |
| lint | `npm run lint` |
| typecheck | `npm run typecheck` |
| format | `npm run format` |
| regenerate llms-full.txt | `npm run build:llms` |

Node `^22.20.0 || >=24.5.0` (see `engines`). `npm test` passes offline: the local-validator suite skips itself when `127.0.0.1:8899` does not answer. Run the test and lint commands above before you consider a change finished. If a command fails on code you did not touch, say so in your report instead of silently skipping it.

## Conventions

- TypeScript runs in strict mode; do not loosen `tsconfig.json` to make an error go away.
- `.env` files are gitignored; never commit credentials, and read configuration from environment variables.
- Commit messages follow Conventional Commits (`type(scope): summary`), matching the existing history.
- Read the surrounding code before adding to it, and match its naming, file organisation and error-handling style.
- Keep `README.md` accurate: if a change alters behaviour, commands or configuration, update the docs in the same commit.
- Do not leave TODO comments, stub functions, placeholder data or commented-out code behind. Finish what you start or leave it out.
- Small, focused commits with a subject line that describes the change, not the act of committing.

## Where to raise things

- Bugs and feature requests: https://github.com/nirholas/pump-swap-sdk/issues
- Questions and ideas: https://github.com/nirholas/pump-swap-sdk/discussions
- Security issues: report privately at https://github.com/nirholas/pump-swap-sdk/security/advisories/new, never in a public issue.
