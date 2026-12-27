# FrilLab

**Free. Frictionless. Lab.**

Build. Experiment. Evolve.

The official website for [FrilLab](https://github.com/FrilLab). Production target: https://frillab.com.

## Stack

React 19, TypeScript 7, Oxlint, Vite, Tailwind CSS 4, shadcn/ui (New York, neutral), Node.js 24, npm, Cloudflare Workers Static Assets.

The public website has no runtime server, database, tracking SDK or application secrets. Pages are prerendered at build time. News is written in a separate, authenticated [admin](docs/NEWS.md) that publishes through pull requests; it has not been deployed yet.

## Development

```sh
npm ci
npm run dev
npm run check
npm run preview
npm run admin      # write and publish News locally
npm run test:e2e   # the same in Chrome
```

Use `npm run check` before submitting a pull request. It runs Oxlint lint (including React Hooks checks), TypeScript 7 type checking, both builds and all tests. Formatting is separate from lint. Type checking remains mandatory; type-aware linting can be evaluated separately.

## Deployment

See [deployment](docs/DEPLOYMENT.md). The production domain is a target, not a claim that deployment is already active.

## Documentation

- [Design principles](DESIGN.md)
- [Architecture](docs/ARCHITECTURE.md)
- [Ecosystem portal and project boundaries](docs/ECOSYSTEM.md)
- [Roadmap](docs/ROADMAP.md)
- [Deployment](docs/DEPLOYMENT.md)
- [News operations](docs/NEWS.md), [content format and AI contract](docs/NEWS_CONTENT.md), [Cloudflare setup](docs/NEWS_CLOUDFLARE.md)
- [Contribution policy](https://github.com/FrilLab/.github/blob/main/CONTRIBUTING.md)
- [Security policy](SECURITY.md)
- [Security operations and repository settings](docs/SECURITY.md)

The website source is publicly visible; no open-source license is implied for the website's original code. Linked projects have independent licenses.

The footer shows the website version from `package.json` and the support address `support@frillab.com`. GSAP motion is an optional browser enhancement. Keep reduced-motion behavior and static prerendered output intact.
