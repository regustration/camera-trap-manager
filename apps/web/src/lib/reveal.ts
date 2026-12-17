import type { Directive } from "vue";

/**
 * v-reveal: when a message (error / saved notice) appears, bring it into view if it is off screen.
 * Panels put their messages below long forms, so without this a failed save looks like nothing happened.
 * Never steals focus; `nearest` leaves the page alone when the message is already visible.
 */
export const vReveal: Directive<HTMLElement> = {
  mounted(el) {
    el.scrollIntoView?.({ block: "nearest" });
  },
};
