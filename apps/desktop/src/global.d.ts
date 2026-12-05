import type { StudioApi } from "@nosql-studio/shared-types";
declare global {
  interface Window { studio?: StudioApi }
}
export {};
