# FrilLab Design Principles

FrilLab follows functional minimalism. Design supports functionality, communication and the user experience. Simplicity comes from intentional choices, not removal of necessary functionality.

- Function first: every element has a purpose; remove redundant controls, not necessary features.
- Visual restraint: neutral surfaces, type, alignment, spacing and contrast instead of nested cards, gradients or ornamental shadows.
- Contextual interaction: controls near what they affect, meaningful links, no duplicate actions.
- Consistency: shared UI patterns and components, equivalent light and dark hierarchy, accessible controls.
- Adaptability: responsive layouts, keyboard navigation, readable Korean and English, reduced motion.

## Website

Brand: Free. Frictionless. Lab. / Build. Experiment. Evolve.

The landing page is a public directory, not a dashboard. Use a large editorial headline, five simple sections (Ecosystem, Resources, Products, Developer tools, Engineering), bordered rows, and one primary action. System colors and fonts avoid third-party font requests. No unverified claims, customer counts, private repository links or fabricated contact details.

Show the creation workflow and provider discovery separately. Resource filters must affect visible content; use plain bordered rows, explicit publication evidence and honest empty states rather than decorative cards or invented previews.

## Interactive navigation

Interactive design is a requirement, not ornament. The workflow explorer updates project details on selection; the directory responds to search and category filters; the install example copies real commands with feedback. Use source-owned shadcn/ui controls and neutral semantic tokens. Keep destinations as normal anchors; a planned domain is visibly marked, and public GitHub links are independent. Use short state transitions, no scroll hijacking, autoplay, pointer-only actions or unnecessary animation runtimes. Respect reduced motion and preserve keyboard access and a useful initial prerendered directory.
