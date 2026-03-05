# Contributing to Context Router CE

Thanks for your interest in contributing! Here's how to get started.

## Development Setup

```bash
# Clone and install
git clone https://github.com/your-org/context-router-ce.git
cd context-router-ce
bun install

# Start local Postgres with pgvector
docker compose up db -d

# Apply schema
bun run db:push

# Run in dev mode
bun run dev
```

## Making Changes

1. Fork the repo and create a feature branch from `main`
2. Make your changes
3. Run tests: `bun test`
4. Submit a PR with a clear description

## Code Style

- TypeScript strict mode
- Use the Zod-validated `env` object (never raw `process.env`)
- Use the structured `logger` (never bare `console.log` in src/)
- Error handling: graceful degradation over throwing

## What to Contribute

- Bug fixes and performance improvements
- New embedding provider integrations (`src/lib/embeddings/`)
- Documentation improvements
- Test coverage

## License

By contributing, you agree that your contributions will be licensed under the [FSL 1.1](./LICENSE) with automatic Apache 2.0 conversion after 2 years.
