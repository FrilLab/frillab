# FrilLab Design Principles

FrilLab follows functional minimalism. Design supports functionality, communication and the user experience. Simplicity comes from intentional choices, not removal of necessary functionality.

- Function first: every element has a purpose; remove redundant controls, not necessary features.
- Visual restraint: neutral surfaces, type, alignment, spacing and contrast instead of nested cards, gradients or ornamental shadows.
- Contextual interaction: controls near what they affect, meaningful links, no duplicate actions.
- Consistency: shared UI patterns and components, equivalent light and dark hierarchy, accessible controls.
- Adaptability: responsive layouts, keyboard navigation, readable Korean and English, reduced motion.

## Website

Brand: Free. Frictionless. Lab. / Build. Experiment. Evolve.

The landing page is a public directory, not a dashboard. Use a large editorial headline, six distinct sections (News, Ecosystem, COPC projects, Tools, Products, Engineering), bordered rows, and one primary action, with a quieter link to News below it. The News section says what News covers and lists the five latest articles, with a dash for each one missing and the languages each can be read in, loaded from the CMS and kept in the browser for five minutes. System colors and fonts avoid third-party font requests. No unverified claims, customer counts, private repository links or fabricated contact details.

The organization homepage explains project responsibilities and links to verified public repositories; add service websites only after launch. Do not duplicate resource catalogs, component previews, installation commands, or a combined project directory. COPC libraries and independent tools have separate sections.

## Interactive navigation

Interactive design is a requirement, not ornament. The ecosystem explorer updates project details on selection, while all project destinations remain available. Other sections use simple grouped project rows with clear links. Use source-owned shadcn/ui controls and neutral semantic tokens. The selected ecosystem row uses a full-width neutral active background and a row-wide keyboard-accessible selection button; its GitHub link remains an independent anchor. Publish GitHub links only until service websites are verified and explicitly added; retain FrilStudio as a non-linked product row. Use short state transitions, no scroll hijacking, autoplay outside the hero brand loop, pointer-only actions or unnecessary animation runtimes. Respect reduced motion and preserve keyboard access and a useful initial prerendered directory.

## Motion and footer

GSAP and ScrollTrigger are the sole JavaScript motion runtime. The hero centers the Fril wordmark and rotates Lab, Assets, Add, Craft, Registry, Remotion, Studio. Width follows the active suffix. The loop can be paused, stops outside the hero or hidden tab, and is disabled for reduced motion. The smaller slogan below the CTA exchanges Free. Frictionless. Lab. with Build. Experiment. Evolve. as the visitor scrolls; accessible text stays stable. Section headings and project rows use short, one-time entrance transitions. Keep native scrolling, no pinning, neutral colors, and all content readable without animation. Respect prefers-reduced-motion and avoid layout shifts. The footer contains only FrilLab, support@frillab.com, and the current build version from package.json. The organization GitHub link stays in the header, not the footer.

## Brand stage and section marks

Fril = `#1186CE`; Lab = `#FFCD49`. Use these exact identity colors for the text wordmark and restrained interactive accents. Keep hover and selection surfaces neutral; never fill rows or buttons with brand colors. On hover, focus, or selection, use blue for project names and ordinal numbers, yellow for arrow icons; external link text remains neutral until that specific link is hovered or keyboard-focused, when its text and arrow both turn yellow. Apply the same wordmark colors in the header and footer, and the yellow link hover to the support email. Use #1677B8 and #EAB308 for the light-mode display wordmark; use a darker gold for small interactive text to retain contrast. The hero is centrally aligned with large typography and a substantial reversible slogan scroll exchange; no scroll hijacking. Compact section spacing and project rows prioritize information density. Each section has a small local vector mark related to its purpose (network, point cloud, code, windows, gear); marks are decorative and never obstruct links. They can be replaced by reviewed local assets later. Keep the existing three-item footer and project link policy.

## News and its admin

News uses the same header, footer, tokens and bordered rows. The whole row opens the article, and category filters are plain links. Show one image per row and one cover per article, no cards, badges or decoration. Article text is at most 44rem wide. Brand colors stay in the wordmark, status marks and links.

The admin shows one primary action, the next step of the article. Everything secondary is an icon with a label for assistive technology or sits under Details. Status is always written out, never shown by color alone. Panels open in the page; only irreversible actions ask for confirmation. Interface text lives in `src/news/copy.ts` and `admin/app/copy.ts` in English, Korean and Japanese.

## Not found

The 404 page is a standalone static document using the local brand GIF and the Lost in the Lab message. Keep noindex, the real 404 routing configuration, external same-origin CSS under CSP, the home link and support email. Provide a way to hide the decorative GIF and respect reduced motion without relying on JavaScript.
