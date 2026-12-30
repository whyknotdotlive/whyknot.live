# WhyKnot.live

WhyKnot is a directory for finding web products through curated collections, categories and search.

<img src="frontend/public/images/logo-192.png" width="110" height="110" alt="WhyKnot's green interlocking knot">

[Browse WhyKnot](https://www.whyknot.live) · [Discovery pages](frontend/src/pages/discover) · [Collections](frontend/src/pages/collections)

## Run the public site

Use Bun 1.4.4 and Node 26 on a development machine. Run each block from the repository root. Parentheses keep the working directory unchanged afterwards.

```sh
(cd frontend && bun install --frozen-lockfile && bun run dev)
```

The [frontend](frontend/README.md) contains the Astro pages and static discovery content. Account and submission flows that call the API need a separately configured [backend](backend/README.md). Starting the frontend alone does not enable mail delivery, charges or refunds.

```sh
(cd backend && bun install --frozen-lockfile && bun run dev)
```

[Admin](admin/README.md) is a separate interface; [mail-worker](mail-worker) handles email work. Use test integrations and synthetic records for development.

## Check a change

```sh
(cd frontend && bun run typecheck && bun run lint && bun run build)
(cd backend && bun run typecheck && bun run lint && bun run test)
```

[Contributing](CONTRIBUTING.md) · [Security policy](SECURITY.md) · [Changelog](CHANGELOG.md) · [MIT License](LICENSE)
