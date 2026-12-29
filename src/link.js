import { FramePace } from '@lowtolerance/taf/term/frame-pace';

// Pacing skips obsolete presentations without coarsening the next picture.
export class Pace extends FramePace {
  quality = 1;
}
