# Ecosystem portal

The homepage is an entry point, not a second provider registry. Products consume compatible resources independently.

## Project responsibilities

These are ownership boundaries, not claims about what each project has already released.

| Project | Responsibility |
|---|---|
| FrilAssets | Resource production, asset metadata, quality verification, provenance, licensing, public catalog, and resource publication |
| FrilAdd | Resource discovery, verified file installation, dependency resolution, exact version management, integrity verification, update, removal, and restoration. The primary resource distribution mechanism |
| FrilRegistry | Provider discovery, registration, reviewed revisions, and public directory management. Validate its contracts carefully before broader provider activation or production integrations |
| FrilCraft | Reusable components, animations, interactions, and demonstrations |
| FrilRemotion | Reusable video production engine: structured project validation, motion, audio, subtitles, and rendering. No security-news-specific editorial logic |
| FrilStudio | End-user content creation and event service |
| FrilLab | Public organization website: project discovery, technical articles, news, video showcases, and educational content |

FrilLab publishes and presents content. It does not implement a resource package manager, asset production system, video renderer, or news automation CLI. Its News platform accepts drafts from such tools through a [documented contract](NEWS_CONTENT.md#contract-for-ai-and-other-tools) and requires a person to approve them.

## Independent-first development policy

1. Each project must be independently usable.
2. Stabilize existing contracts before expanding their public adoption.
3. Validate Registry Manifest compatibility in isolated consumers.
4. Preserve stable provider IDs, resource IDs, exact versions, and integrity guarantees.
5. Avoid unnecessary cross-project runtime dependencies.
6. Distribute resources through FrilAdd instead of bespoke installers.
7. Use small integration fixtures to expose contract defects before full product integration.
8. Introduce production automation only after the participating projects are sufficiently stable.
9. Do not add databases, background services, or orchestration infrastructure without a demonstrated requirement.
10. Maintain backward compatibility for published contracts.

## Website boundaries

The organization homepage groups projects by responsibility, not publication status:

- Ecosystem: FrilAssets, FrilAdd, FrilCraft, FrilRegistry, FrilRemotion.
- COPC: Adapter, Tiles, Tiles Validate, independent spatial-data libraries.
- Tools: FrilLens, FrilSub, FrilVault, DustFril, Frilume.
- Products: FrilStudio, FrilDay.
- Engineering: shared standards and organization policies.

Resource catalogs and asset previews belong to FrilAssets; component catalogs and interactive component previews belong to FrilCraft; provider discovery belongs to FrilRegistry; CLI examples and install guidance belong to FrilAdd. FrilLab links to their public repositories and does not mirror manifests, resource counts, or individual entries. The public project allowlist remains the single source of navigation metadata.

## Service destination contract

`src/projects.ts` is the reviewed public project and repository allowlist. Publish verified public GitHub repositories and explicitly verified store listings (such as Chrome Web Store destinations for FrilLens and FrilSub, the VS Code Marketplace destination for FrilVault, and the npm packages of FrilAdd and the COPC libraries). FrilStudio remains listed without a link; never link its private repository. Do not publish speculative subdomains or placeholder links. Existing GitHub short-path redirects remain; /studio is not redirected until its public destination is verified. The canonical suffix for future service addresses is `frillab.com` (two l characters).

Add a service website or store listing individually only after its deployment and reachability have been verified. Update the allowlist when repository visibility changes. Do not auto-list all repositories from an authenticated API.
