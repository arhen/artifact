import type { RelativePosition } from "yjs";

export interface Presence {
  id: string;
  name: string;
  status: string;
  until: number;
  target?: string;
  pointer?: {x: number; y: number};
  caret?: RelativePosition;
}
