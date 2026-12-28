import { Button } from './ui/button';
import { copy, newsHref, type Locale } from '../content';

const BRAND_SUFFIXES = [
  'Lab',
  'Assets',
  'Add',
  'Craft',
  'Registry',
  'Remotion',
  'Studio',
] as const;

export function Hero({ locale }: { locale: Locale }) {
  const t = copy[locale];

  return (
    <section id="hero" className="hero border-b border-border">
      <div className="hero-stage">
        {/* Main brand typography */}
        <h1 aria-label="FrilLab" className="hero-brand-title" data-brand-title>
          <span className="hero-brand-prefix" aria-hidden="true">
            Fril
          </span>

          <span className="hero-brand-suffix" aria-hidden="true">
            {BRAND_SUFFIXES.map((suffix) => (
              <span key={suffix} data-brand-word className="hero-brand-word">
                {suffix}
              </span>
            ))}
          </span>
        </h1>

        {/* Description */}
        <p
          data-hero-intro
          className="mt-5 text-lg leading-relaxed text-muted-foreground sm:text-xl">
          {t.hero}
        </p>

        {/* Primary action, then the way to News */}
        <div data-hero-intro className="mt-7 flex flex-col items-center gap-2">
          <Button asChild variant="outline" className="hero-cta">
            <a href="#ecosystem">
              {t.browse}

              <svg
                aria-hidden="true"
                width="18"
                height="18"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="1.6">
                <path d="M12 4v15m-6-6 6 6 6-6" />
              </svg>
            </a>
          </Button>
          <Button asChild variant="ghost">
            <a href={newsHref(locale)}>
              {t.readNews}

              <svg
                aria-hidden="true"
                width="18"
                height="18"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="1.6">
                <path d="M5 12h14m-6-6 6 6-6 6" />
              </svg>
            </a>
          </Button>
        </div>

        {/* Scroll-driven slogan */}
        <h2
          className="hero-slogan"
          aria-label="Free. Frictionless. Lab. Build. Experiment. Evolve.">
          <span data-hero-primary aria-hidden="true" className="hero-layer">
            <span className="hero-word hero-word-fril">Free.</span>{' '}
            <span className="hero-word hero-word-fril">Frictionless.</span>{' '}
            <span className="hero-word hero-word-lab">Lab.</span>
          </span>

          <span
            data-hero-secondary
            aria-hidden="true"
            className="hero-layer hero-alternate">
            <span className="hero-word hero-word-fril">Build.</span>{' '}
            <span className="hero-word hero-word-fril">Experiment.</span>{' '}
            <span className="hero-word hero-word-lab">Evolve.</span>
          </span>
        </h2>

        {/* Accessible animation control */}
        <button
          type="button"
          hidden
          data-brand-toggle
          aria-pressed={false}
          aria-label={
            locale === 'ko'
              ? '브랜드 애니메이션 일시 정지'
              : 'Pause brand animation'
          }
          className="hero-motion-toggle">
          <svg
            aria-hidden="true"
            width="14"
            height="14"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.6">
            <path className="motion-pause" d="M9 5v14M15 5v14" />
            <path className="motion-play" d="m8 5 11 7-11 7z" />
          </svg>
        </button>
      </div>
    </section>
  );
}
