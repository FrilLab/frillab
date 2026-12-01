# Ecosystem portal

The homepage is an entry point, not a second provider registry. FrilAssets owns asset production and release metadata; FrilCraft owns component implementations; FrilRegistry owns the reviewed provider directory; FrilAdd owns file distribution and verification. Products consume compatible resources independently.

## Website boundaries

The organization homepage groups projects by responsibility, not publication status:

- Ecosystem: FrilAssets, FrilAdd, FrilCraft, FrilRegistry, FrilRemotion.
- COPC: Adapter, Tiles, Tiles Validate, independent spatial-data libraries.
- Tools: FrilLens, FrilSub, FrilVault, DustFril, Frilume.
- Products: FrilStudio, FrilDay, Sisyphus Academy.
- Engineering: shared standards and organization policies.

Resource catalogs and asset previews belong to FrilAssets; component catalogs and interactive component previews belong to FrilCraft; provider discovery belongs to FrilRegistry; CLI examples and install guidance belong to FrilAdd. FrilLab links to those services and does not mirror manifests, resource counts, or individual entries. The public project allowlist remains the single source of navigation metadata.

## Service destination contract

`src/projects.ts` is the reviewed service and public repository allowlist. The canonical suffix is `frillab.com` (two l characters). Only ecosystem projects reserve new website destinations: assets, add, craft, registry, and remotion. The existing studio product address is retained. COPC, Tools, other Products, and Engineering projects use public GitHub links only; do not generate or reserve additional website addresses. The domain links are navigation targets only; this change does not provision DNS, deploy services or verify reachability. Planned links can fail until provisioned. Keep a visible status and a separate public GitHub link. Studio's existing product address is retained without linking its private repository. The registry JSON endpoint remains separate from the planned registry UI. Existing short-path redirects retain their current GitHub destinations until each service is verified; do not silently change a working redirect to a planned host.

Update the allowlist when a repository changes visibility. Set a site's status to configured only after verifying the target and deployment; an endpoint is not proof of a complete website. Do not auto-list all repositories from an authenticated API.
