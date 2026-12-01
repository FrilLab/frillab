import { useEffect, type RefObject } from "react";

/** Browser-only enhancement. The prerendered page never depends on animation. */
export function useSiteMotion(root:RefObject<HTMLElement|null>) {
  useEffect(()=>{
    const scope=root.current;
    if(!scope || typeof window.matchMedia!=="function") return;
    let disposed=false;
    let cleanup:(()=>void)|undefined;

    void Promise.all([import("gsap"),import("gsap/ScrollTrigger")]).then(([{gsap},{ScrollTrigger}])=>{
      if(disposed) return;
      gsap.registerPlugin(ScrollTrigger);
      const media=gsap.matchMedia(scope);
      cleanup=()=>media.revert();

      media.add("(prefers-reduced-motion: no-preference)",()=>{
        const hero=scope.querySelector<HTMLElement>("#hero");
        const primary=hero?.querySelector<HTMLElement>("[data-hero-primary]");
        const alternate=hero?.querySelector<HTMLElement>("[data-hero-secondary]");
        if(hero && primary && alternate){
          // Transform individual words once on entry, then exchange the brand phrases
          // with native scrolling. No autoplay, pinning or intercepted scroll events.
          gsap.fromTo(primary.querySelectorAll("[data-hero-word]"),{y:18,opacity:0.72},{y:0,opacity:1,duration:0.65,stagger:0.08,ease:"power3.out"});
          gsap.fromTo(hero.querySelectorAll("[data-hero-intro]"),{y:8,opacity:0.78},{y:0,opacity:1,duration:0.5,stagger:0.06,ease:"power2.out"});
          gsap.set(alternate,{autoAlpha:0,y:18});
          gsap.timeline({
            defaults:{ease:"none"},
            scrollTrigger:{trigger:hero,start:"top 12%",end:"+=170",scrub:true},
          }).to(primary,{autoAlpha:0,y:-18,duration:0.48},0)
            .to(alternate,{autoAlpha:1,y:0,duration:0.58},0.42);
        }

        // All content remains visible without JS, or if a section is already on screen
        // (e.g. an anchor link). Only below-the-fold elements receive entrance motion.
        const elements=scope.querySelectorAll<HTMLElement>("[data-scroll-reveal]");
        elements.forEach(el=>{
          if(el.getBoundingClientRect().top<window.innerHeight) return;
          gsap.fromTo(el,{y:14,opacity:0.72},{
            y:0,opacity:1,duration:0.55,ease:"power2.out",immediateRender:false,
            scrollTrigger:{trigger:el,start:"top 92%",once:true},
          });
        });
      });
    }).catch(()=>{
      // Motion is optional. Leave the static page intact if loading fails.
      cleanup?.();
      cleanup=undefined;
    });

    return ()=>{disposed=true;cleanup?.();};
  },[root]);
}
