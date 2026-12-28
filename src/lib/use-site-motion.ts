import { useEffect, type RefObject } from 'react';

export function useSiteMotion(root: RefObject<HTMLElement | null>) {
  useEffect(() => {
    const scope = root.current;

    if (!scope || typeof window.matchMedia !== 'function') {
      return;
    }

    let disposed = false;
    let cleanup: (() => void) | undefined;

    async function initializeMotion(scope: HTMLElement) {
      const [{ gsap }, { ScrollTrigger }] = await Promise.all([
        import('gsap'),
        import('gsap/ScrollTrigger'),
      ]);

      if (disposed) return;

      gsap.registerPlugin(ScrollTrigger);

      const media = gsap.matchMedia(scope);

      // The latest news arrive after the first measurement and move everything below them.
      const size = new ResizeObserver(() => ScrollTrigger.refresh(true));
      size.observe(scope);

      cleanup = () => {
        size.disconnect();
        media.revert();
      };

      media.add('(prefers-reduced-motion: no-preference)', () => {
        const hero = scope.querySelector<HTMLElement>('#hero');

        let cleanupBrand: (() => void) | undefined;

        if (hero) {
          const brand = hero.querySelector('[data-brand-title]');

          const words = Array.from(
            hero.querySelectorAll<HTMLElement>('[data-brand-word]'),
          );

          const suffix = hero.querySelector<HTMLElement>('.hero-brand-suffix');

          const toggle = hero.querySelector<HTMLButtonElement>(
            '[data-brand-toggle]',
          );

          const primary = hero.querySelector<HTMLElement>(
            '[data-hero-primary]',
          );

          const alternate = hero.querySelector<HTMLElement>(
            '[data-hero-secondary]',
          );

          // 1. Initial entrance

          if (brand && window.scrollY < 60) {
            gsap.fromTo(
              brand,
              { y: 65, opacity: 0 },
              {
                y: 0,
                opacity: 1,
                duration: 1.1,
                ease: 'power4.out',
                clearProps: 'transform,opacity',
              },
            );

            gsap.fromTo(
              hero.querySelectorAll('[data-hero-intro]'),
              { y: 30, opacity: 0 },
              {
                y: 0,
                opacity: 1,
                duration: 0.7,
                delay: 0.3,
                stagger: 0.12,
                ease: 'power3.out',
                clearProps: 'transform,opacity',
              },
            );
          }

          // 2. Brand suffix rotation

          if (suffix && words.length > 1) {
            // Measure each word in em units so that widths
            // remain proportional to the responsive font size.
            const fontSize = parseFloat(getComputedStyle(suffix).fontSize);

            const widths = words.map(
              (word) => `${word.getBoundingClientRect().width / fontSize}em`,
            );

            gsap.set(suffix, {
              width: widths[0],
            });

            gsap.set(words.slice(1), {
              autoAlpha: 0,
              yPercent: 110,
            });

            const brandTimeline = gsap.timeline({
              repeat: -1,
              paused: true,
            });

            const holdDuration = 1.4;
            const transitionDuration = 1.35;

            words.forEach((current, index) => {
              const nextIndex = (index + 1) % words.length;
              const next = words[nextIndex];

              const position =
                index * (holdDuration + transitionDuration) + holdDuration;

              const exitDuration = transitionDuration * 0.4;
              const revealDuration = transitionDuration * 0.6;
              const revealPosition = position + exitDuration;

              brandTimeline
                .fromTo(
                  current,
                  { yPercent: 0, autoAlpha: 1 },
                  {
                    yPercent: -110,
                    autoAlpha: 0,
                    duration: exitDuration,
                    ease: 'power2.in',
                    immediateRender: false,
                  },
                  position,
                )
                .to(
                  suffix,
                  {
                    width: widths[nextIndex],
                    duration: revealDuration,
                    ease: 'power3.out',
                  },
                  revealPosition,
                )
                .fromTo(
                  next,
                  { yPercent: 110, autoAlpha: 0 },
                  {
                    yPercent: 0,
                    autoAlpha: 1,
                    duration: revealDuration,
                    ease: 'power3.out',
                    immediateRender: false,
                  },
                  revealPosition,
                );
            });

            let manuallyPaused = false;
            let inView = false;

            function syncPlayback() {
              brandTimeline.paused(
                manuallyPaused || !inView || document.hidden,
              );
            }

            const visibilityTrigger = ScrollTrigger.create({
              trigger: hero,
              start: 'top bottom',
              end: 'bottom 45%',
              onToggle: (self) => {
                inView = self.isActive;
                syncPlayback();
              },
            });

            inView = visibilityTrigger.isActive;

            function togglePlayback() {
              manuallyPaused = !manuallyPaused;

              toggle?.setAttribute('aria-pressed', String(manuallyPaused));

              if (manuallyPaused) {
                // Snap to the next complete word, not a partially clipped transition.
                const cycle = holdDuration + transitionDuration;
                const time = brandTimeline.time();
                const phase = time % cycle;
                if (phase > holdDuration) {
                  brandTimeline.time(Math.min(Math.ceil(time / cycle) * cycle, brandTimeline.duration()));
                }
              }
              syncPlayback();
            }

            if (toggle) {
              toggle.hidden = false;
              toggle.addEventListener('click', togglePlayback);
            }

            document.addEventListener('visibilitychange', syncPlayback);

            syncPlayback();

            cleanupBrand = () => {
              document.removeEventListener('visibilitychange', syncPlayback);

              toggle?.removeEventListener('click', togglePlayback);

              if (toggle) {
                toggle.hidden = true;
                toggle.setAttribute('aria-pressed', 'false');
              }
            };
          }

          // 3. Scroll-driven slogan

          if (primary && alternate) {
            gsap.set(alternate, {
              autoAlpha: 0,
              yPercent: 110,
            });

            gsap
              .timeline({
                defaults: { ease: 'none' },

                scrollTrigger: {
                  trigger: hero,
                  start: 'top top',
                  end: () =>
                    '+=' + Math.round(Math.min(window.innerHeight * 0.35, 300)),
                  scrub: 0.35,
                  invalidateOnRefresh: true,
                },
              })
              .to(
                primary,
                {
                  yPercent: -110,
                  autoAlpha: 0,
                  duration: 0.6,
                },
                0,
              )
              .to(
                alternate,
                {
                  yPercent: 0,
                  autoAlpha: 1,
                  duration: 0.7,
                },
                0.2,
              );
          }
        }

        // 4. Section entrance animations

        scope
          .querySelectorAll<HTMLElement>('[data-scroll-reveal]')
          .forEach((element) => {
            if (element.getBoundingClientRect().top < window.innerHeight) {
              return;
            }

            const targets = element.matches('.project-row,.workflow-row')
              ? Array.from(element.children)
              : [element];

            gsap.fromTo(
              targets,
              {
                y: 40,
                opacity: 0.22,
              },
              {
                y: 0,
                opacity: 1,
                duration: 0.72,
                ease: 'power3.out',
                stagger: 0.055,
                immediateRender: false,
                clearProps: 'transform,opacity',

                scrollTrigger: {
                  trigger: element,
                  start: 'top 96%',
                  once: true,
                },
              },
            );
          });

        // 5. Section mark animations

        scope
          .querySelectorAll<SVGSVGElement>('.section-mark')
          .forEach((mark) => {
            const shape = mark.querySelector('[data-mark-motion]');

            if (!shape) return;

            const gear = shape.classList.contains('gear-mark');

            gsap.fromTo(
              shape,
              {
                rotation: gear ? -70 : -12,
                x: gear ? 0 : 32,
              },
              {
                rotation: gear ? 100 : 0,
                x: 0,
                svgOrigin: '72 44',
                ease: 'none',

                scrollTrigger: {
                  trigger: mark,
                  start: 'top bottom',
                  end: 'bottom 28%',
                  scrub: 0.5,
                },
              },
            );
          });

        return cleanupBrand;
      });
    }

    void initializeMotion(scope).catch(() => {
      cleanup?.();
      cleanup = undefined;
    });

    return () => {
      disposed = true;
      cleanup?.();
    };
  }, [root]);
}
