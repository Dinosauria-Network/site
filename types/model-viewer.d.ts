import type { DetailedHTMLProps, HTMLAttributes } from "react";

/**
 * `<model-viewer>` is a web component registered at runtime by
 * @google/model-viewer. React 19 renders unknown elements as-is, but TypeScript
 * still needs the intrinsic tag declared.
 */
declare module "react" {
  namespace JSX {
    interface IntrinsicElements {
      "model-viewer": DetailedHTMLProps<HTMLAttributes<HTMLElement>, HTMLElement> & {
        src?: string;
        poster?: string;
        alt?: string;
        "camera-controls"?: string;
        "camera-orbit"?: string;
        "auto-rotate"?: string;
        "auto-rotate-delay"?: string | number;
        "rotation-per-second"?: string;
        "interaction-prompt"?: string;
        "touch-action"?: string;
        // Numbers, not strings: React assigns numeric JSX values to the
        // element's IDL property, and model-viewer only honours `exposure`
        // when it is a real number (a string silently falls back to 1.0).
        "shadow-intensity"?: string | number;
        "shadow-softness"?: string | number;
        exposure?: string | number;
        "environment-image"?: string;
        loading?: "auto" | "lazy" | "eager";
        reveal?: "auto" | "interaction" | "manual";
      };
    }
  }
}
