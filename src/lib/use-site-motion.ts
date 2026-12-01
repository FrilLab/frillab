import { useEffect, type RefObject } from "react";

/** Browser-only enhancement. The prerendered page never depends on animation. */
export function useSiteMotion(root:RefObject<HTMLElement|null>) {
  useEffect(()=>{
    const scope=root.current;
    if(!scope || typeof window.matchMedia!=="function") return;
    let disposed=false;
    let cleanup:(()=>void)|undefined;

    async function initializeMotion(scope: HTMLElement) {
      const [{gsap},{ScrollTrigger}]=await Promise.all([import("gsap"),import("gsap/ScrollTrigger")]);
      if(disposed) return;
      gsap.registerPlugin(ScrollTrigger);
      const media=gsap.matchMedia(scope);
      cleanup=()=>media.revert();

      media.add("(prefers-reduced-motion: no-preference)",()=>{
        const hero=scope.querySelector<HTMLElement>("#hero");
        const primary=hero?.querySelector<HTMLElement>("[data-hero-primary]");
        const alternate=hero?.querySelector<HTMLElement>("[data-hero-secondary]");
        if(hero && primary && alternate){
          // Large typographic motion; native scroll, no pinning or autoplay.
          const words=primary.querySelectorAll("[data-hero-word]");
          const intro=hero.querySelectorAll("[data-hero-intro]");
          if(window.scrollY<60){
            gsap.fromTo(words,{yPercent:105,opacity:0},{yPercent:0,opacity:1,duration:0.95,stagger:0.12,ease:"power4.out",clearProps:"transform,opacity"});
            gsap.fromTo(intro,{y:36,opacity:0},{y:0,opacity:1,duration:0.7,delay:0.35,stagger:0.10,ease:"power3.out",clearProps:"transform,opacity"});
          }
          gsap.set(alternate,{autoAlpha:0,yPercent:65});
          gsap.timeline({
            defaults:{ease:"none"},
            scrollTrigger:{trigger:hero,start:"top top",end:()=>"+="+Math.round(Math.min(window.innerHeight*.36,300)),scrub:0.25,invalidateOnRefresh:true},
          }).to(primary,{autoAlpha:0,yPercent:-65,duration:0.55},0)
            .to(alternate,{autoAlpha:1,yPercent:0,duration:0.65},0.28);
        }

        // Animate the non-interactive headings and visible row contents, not hit areas.
        // No element is hidden before its trigger; anchor and keyboard navigation stay usable.
        scope.querySelectorAll<HTMLElement>("[data-scroll-reveal]").forEach(el=>{
          if(el.getBoundingClientRect().top<window.innerHeight) return;
          const targets=el.matches(".project-row,.workflow-row")?Array.from(el.children):[el];
          gsap.fromTo(targets,{y:40,opacity:0.22},{
            y:0,opacity:1,duration:0.72,ease:"power3.out",immediateRender:false,stagger:0.055,clearProps:"transform,opacity",
            scrollTrigger:{trigger:el,start:"top 96%",once:true},
          });
        });
        scope.querySelectorAll<SVGSVGElement>(".section-mark").forEach(mark=>{
          const shape=mark.querySelector("[data-mark-motion]");
          if(!shape) return;
          const gear=shape.classList.contains("gear-mark");
          gsap.fromTo(shape,{rotation:gear?-70:-12,x:gear?0:32},{rotation:gear?100:0,x:0,svgOrigin:"72 44",ease:"none",scrollTrigger:{trigger:mark,start:"top bottom",end:"bottom 28%",scrub:0.5}});
        });
      });
    }
    void initializeMotion(scope).catch(()=>{
      cleanup?.();
      cleanup=undefined;
    });
    return ()=>{disposed=true;cleanup?.();};
  },[root]);
}
