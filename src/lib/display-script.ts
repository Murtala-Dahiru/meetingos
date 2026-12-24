import { DISPLAY_STORAGE_KEY, THEME_STORAGE_KEY } from "@/lib/theme-key";

/** Applies the stored look before the first paint, so nothing flashes or jumps. */
export const DISPLAY_SCRIPT = `(function(){try{var r=document.documentElement,t=localStorage.getItem(${JSON.stringify(THEME_STORAGE_KEY)})||"system";r.classList.toggle("dark",t==="dark"||(t==="system"&&matchMedia("(prefers-color-scheme: dark)").matches));var d=JSON.parse(localStorage.getItem(${JSON.stringify(DISPLAY_STORAGE_KEY)})||"{}");if(d.contrast)r.dataset.contrast=d.contrast;if(d.textSize)r.dataset.textSize=d.textSize;if(d.motion)r.dataset.motion=d.motion;}catch(e){}})();`;
