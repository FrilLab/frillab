# Ecosystem portal

The homepage is an entry point, not a second provider registry. FrilAssets owns asset production and release metadata; FrilCraft owns component implementations; FrilRegistry owns the reviewed provider directory; FrilAdd owns file distribution and verification. Products consume compatible resources independently.

## Public snapshot

The homepage uses a curated, bilingual snapshot in `src/ecosystem.ts`. No remote requests run in the browser or during the build. Evidence is linked at immutable Git revisions; the live directory is a separate link. A snapshot is not a guarantee of current deployment, admission or availability.

As of 2026-12-01:
- FrilAssets' public assets.json contains zero released assets. Do not present development GLB files as released CC0 assets.
- The directory lists one active official provider, FrilCraft, at reviewed revision a5e57a4cda0a12c4dcce906ea98d20a94f1346a5. Its reviewed manifest lists envelope-reveal only.
- FrilCraft main's registry also lists wedding-journey; it is source-only in the snapshot, not directory-approved.
- FrilAdd v0.2.3 is available as a GitHub release. The example assumes the CLI is already installed and uses qualified item IDs.

## Refresh procedure

1. Inspect the public asset catalog and public provider directory at exact commits. Distinguish reviewed directory manifests from provider main.
2. Verify item IDs and license/provenance from their owning project. Keep unreleased assets and private implementation out of the site.
3. Update evidence links, date, counts and bilingual resource entries in one change. Verify CLI examples against the release contract.
4. Run npm run check and inspect both locales and filters. Do not merge a broken snapshot.

Future automation should consume explicit public contracts at build time, validate bounded schemas and HTTPS origins, verify pinned manifest digests, and fail closed on invalid data. Do not scrape arbitrary repositories, execute provider code, add credentials, or fetch arbitrary URLs from the browser. An expanded asset catalog and registry explorer should remain owned by their respective projects; link them from this portal rather than duplicate their authority.

## Service destination contract

`src/projects.ts` is the reviewed service and public repository allowlist. The canonical suffix is `frillab.com` (two l characters). Core destinations are assets, add, craft, registry, remotion, studio, lens, and sub. Other public projects have reserved, proposed service destinations in the same file. The domain links are navigation targets only; this change does not provision DNS, deploy services or verify reachability. Planned links can fail until provisioned. Keep a visible status and a separate public GitHub link. Studio's existing product address is retained without linking its private repository. The registry JSON endpoint remains separate from the planned registry UI. Existing short-path redirects retain their current GitHub destinations until each service is verified; do not silently change a working redirect to a planned host.

Update the allowlist when a repository changes visibility. Set a site's status to configured only after verifying the target and deployment; an endpoint is not proof of a complete website. Do not auto-list all repositories from an authenticated API.
