# FrilLab Design Principles

FrilLab follows functional minimalism. Design supports functionality, communication and the user experience. Simplicity comes from intentional choices, not removal of necessary functionality.

- Function first: every element has a purpose; remove redundant controls, not necessary features.
- Visual restraint: neutral surfaces, type, alignment, spacing and contrast instead of nested cards, gradients or ornamental shadows.
- Contextual interaction: controls near what they affect, meaningful links, no duplicate actions.
- Consistency: shared UI patterns and components, equivalent light and dark hierarchy, accessible controls.
- Adaptability: responsive layouts, keyboard navigation, readable Korean and English, reduced motion.

## Website

Brand: Free. Frictionless. Lab. / Build. Experiment. Evolve.

The landing page is a public directory, not a dashboard. Use a large editorial headline, five distinct sections (Ecosystem, COPC projects, Tools, Products, Engineering), bordered rows, and one primary action. System colors and fonts avoid third-party font requests. No unverified claims, customer counts, private repository links or fabricated contact details.

The organization homepage explains project responsibilities and links to their own websites and public repositories. Do not duplicate resource catalogs, component previews, installation commands, or a combined project directory. COPC libraries and independent tools have separate sections.

## Interactive navigation

Interactive design is a requirement, not ornament. The ecosystem explorer updates project details on selection, while all project destinations remain available. Other sections use simple grouped project rows with clear links. Use source-owned shadcn/ui controls and neutral semantic tokens. The selected ecosystem row uses a full-width neutral active background and a row-wide keyboard-accessible selection button; its website and GitHub links remain independent anchors. Reserve new service destinations for Ecosystem only; retain the existing Studio product address and use GitHub alone for other projects. Use short state transitions, no scroll hijacking, autoplay, pointer-only actions or unnecessary animation runtimes. Respect reduced motion and preserve keyboard access and a useful initial prerendered directory.

## Motion and footer

GSAP and ScrollTrigger are the sole JavaScript motion runtime. The hero exchanges the original brand headline with Build. Experiment. Evolve. as the visitor scrolls; the accessible headline stays stable. Section headings and project rows use short, one-time entrance transitions. Keep native scrolling, no autoplay or pinning, neutral colors, and all content readable without animation. Respect prefers-reduced-motion and avoid layout shifts. The footer contains only FrilLab, support@frillab.com, and the current build version from package.json. The organization GitHub link stays in the header, not the footer.

## Brand stage and section marks

Fril = `#1186CE`; Lab = `#FFCD49`. Use these exact identity colors for the text wordmark and restrained interactive accents. Keep hover and selection surfaces neutral; never fill rows or buttons with brand colors. On hover, focus, or selection, use blue for project names and ordinal numbers, yellow for arrow icons; external link text remains neutral until that specific link is hovered or keyboard-focused, when its text and arrow both turn yellow. Apply the same wordmark colors in the header and footer, and the yellow link hover to the support email. Use darker accessible blue and ochre on light surfaces. The hero is centrally aligned with large typography and a substantial reversible scroll exchange; no scroll hijacking or autoplay. Compact section spacing and project rows prioritize information density. Each section has a small local vector mark related to its purpose (network, point cloud, code, windows, gear); marks are decorative and never obstruct links. They can be replaced by reviewed local assets later. Keep the existing three-item footer and project link policy.
