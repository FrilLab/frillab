import { Button } from "./ui/button";
import { copy, type Locale } from "../content";

export function Hero({locale}:{locale:Locale}) {
  const t=copy[locale];
  return <section id="hero" className="hero border-b border-border">
    <div className="hero-stage">
      <h1 aria-label="Free. Frictionless. Lab." className="hero-heading">
        <span data-hero-primary aria-hidden="true" className="hero-layer">
          <span className="hero-line"><span data-hero-word className="hero-word hero-word-fril">Free.</span>{" "}<span data-hero-word className="hero-word hero-word-fril">Frictionless.</span></span>
          <span className="hero-line"><span data-hero-word className="hero-word hero-word-lab">Lab.</span></span>
        </span>
        <span data-hero-secondary aria-hidden="true" className="hero-layer hero-alternate">
          <span className="hero-line"><span data-hero-word className="hero-word hero-word-fril">Build.</span>{" "}<span data-hero-word className="hero-word hero-word-fril">Experiment.</span></span>
          <span className="hero-line"><span data-hero-word className="hero-word hero-word-lab">Evolve.</span></span>
        </span>
      </h1>
      <p data-hero-intro className="mt-7 text-lg leading-relaxed text-muted-foreground sm:text-xl">{t.hero}</p>
      <div data-hero-intro className="mt-7">
        <Button asChild variant="outline" className="hero-cta"><a href="#ecosystem">{t.browse}<svg aria-hidden="true" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6"><path d="M12 4v15m-6-6 6 6 6-6"/></svg></a></Button>
      </div>
    </div>
  </section>;
}
