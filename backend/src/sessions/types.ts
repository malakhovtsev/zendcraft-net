export type GameEvent =
  | { type: 'join'; player: string; at: string }
  // blocks: how far they travelled this session (overworld, sampled)
  | { type: 'leave'; player: string; at: string; reason?: string; blocks?: number }
  // Minecraft stopped (sleep, restart, crash noticed): everyone is gone.
  | { type: 'stop'; at: string; blocks?: Record<string, number> }
  // A death message in the log, e.g. cause "was slain by Zombie"
  | { type: 'death'; player: string; at: string; cause: string };

export interface Session {
  player: string;
  start: string; // ISO 8601, UTC
  end: string;
  seconds: number;
  reason?: string;
  blocks?: number; // distance travelled, recorded since 2026-12
}

export interface Death {
  player: string;
  at: string;
  cause: string;
}

export interface OnlinePlayer {
  player: string;
  since: string;
}
