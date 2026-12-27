# Ecosystem portal

The homepage is an entry point, not a second provider registry. FrilAssets owns asset production and release metadata; FrilCraft owns component implementations; FrilRegistry owns the reviewed provider directory; FrilAdd owns file distribution and verification. Products consume compatible resources independently.

## Website boundaries

The organization homepage groups projects by responsibility, not publication status:

- Ecosystem: FrilAssets, FrilAdd, FrilCraft, FrilRegistry, FrilRemotion.
- COPC: Adapter, Tiles, Tiles Validate, independent spatial-data libraries.
- Tools: FrilLens, FrilSub, FrilVault, DustFril, Frilume.
- Products: FrilStudio, FrilDay.
- Engineering: shared standards and organization policies.

Resource catalogs and asset previews belong to FrilAssets; component catalogs and interactive component previews belong to FrilCraft; provider discovery belongs to FrilRegistry; CLI examples and install guidance belong to FrilAdd. FrilLab links to their public repositories and does not mirror manifests, resource counts, or individual entries. The public project allowlist remains the single source of navigation metadata.

## Service destination contract

`src/projects.ts` is the reviewed public project and repository allowlist. Publish verified public GitHub repositories and explicitly verified store listings (such as Chrome Web Store destinations for FrilLens and FrilSub, and the VS Code Marketplace destination for FrilVault). FrilStudio remains listed without a link; never link its private repository. Do not publish speculative subdomains or placeholder links. Existing GitHub short-path redirects remain; /studio is not redirected until its public destination is verified. The canonical suffix for future service addresses is `frillab.com` (two l characters).

Add a service website or store listing individually only after its deployment and reachability have been verified. Update the allowlist when repository visibility changes. Do not auto-list all repositories from an authenticated API.
