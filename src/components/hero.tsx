import { Button } from "./ui/button";
import { copy, type Locale } from "../content";

export function Hero({locale}:{locale:Locale}) {
  const t=copy[locale];
  return <section id="hero" className="hero border-b border-border py-16 sm:py-24 lg:py-28">
    <p data-hero-intro className="mb-6 text-xs font-semibold tracking-[0.18em] text-muted-foreground uppercase">Build. Experiment. Evolve.</p>
    <h1 aria-label="Free. Frictionless. Lab." className="hero-heading max-w-5xl text-[clamp(2.75rem,8.4vw,7.5rem)] font-semibold leading-[1.02] tracking-[-0.065em]">
      <span data-hero-primary aria-hidden="true" className="hero-layer"><span className="hero-line"><span data-hero-word>Free.</span>{" "}<span data-hero-word>Frictionless.</span></span><span className="hero-line" data-hero-word>Lab.</span></span>
      <span data-hero-secondary aria-hidden="true" className="hero-layer hero-alternate"><span className="hero-line">Build. Experiment.</span><span className="hero-line">Evolve.</span></span>
    </h1>
    <p data-hero-intro className="mt-8 max-w-2xl text-lg leading-relaxed text-muted-foreground sm:text-xl">{t.hero}</p>
    <div data-hero-intro className="mt-8"><Button asChild><a href="#ecosystem">{t.browse}</a></Button></div>
  </section>;
}
