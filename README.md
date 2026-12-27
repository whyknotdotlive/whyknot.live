# WhyKnot.live

Product discovery platform for browsing, searching, and reviewing web tools and launches.

Live site: [whyknot.live](https://www.whyknot.live)

## What is in this repo

- `frontend/`: public Astro 7 + React 19 site with static search (`astro-pagefind`), discovery pages, categories, collections, alternatives, editors' picks, badges, blog, and account views.
- `backend/`: Hono 4 API backed by MongoDB, Redis, Razorpay, and Resend.
- `admin/`: administration frontend.
- `mail-worker/`: email worker service.
- `scripts/` and `docs/`: repository tooling and documentation.

## Run locally

Requires [Bun](https://bun.sh) 1.4.4+ and [Node](https://nodejs.org) 26.

```bash
# Frontend
cd frontend && bun install --frozen-lockfile && bun run dev

# Backend (configure env vars first)
cd backend && bun install --frozen-lockfile && bun run dev
```

## Checks

```bash
# Frontend
cd frontend && bun run typecheck && bun run lint && bun run build

# Backend
cd backend && bun run typecheck && bun run lint && bun run test
```

Both packages use `oxlint` for linting and `bun test` for tests.

## Contributing & security

- Contributions: see [CONTRIBUTING.md](CONTRIBUTING.md).
- Security reports: see [SECURITY.md](SECURITY.md) (report privately via GitHub Security Advisories).
- Code of conduct: see [CODE_OF_CONDUCT.md](CODE_OF_CONDUCT.md).
- Changelog: see [CHANGELOG.md](CHANGELOG.md).

## License

This project is licensed under the **MIT License** - see the [LICENSE](LICENSE) file for details.

```
MIT License

Copyright (c) 2025 Jay Patel

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction...
```

Proof that a clean change passes the checks.
