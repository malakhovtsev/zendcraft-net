export type GameEvent =
  | { type: 'join'; player: string; at: string }
  | { type: 'leave'; player: string; at: string; reason?: string }
  // Minecraft stopped (sleep, restart, crash noticed): everyone is gone.
  | { type: 'stop'; at: string };

export interface Session {
  player: string;
  start: string; // ISO 8601, UTC
  end: string;
  seconds: number;
  reason?: string;
}

export interface OnlinePlayer {
  player: string;
  since: string;
}
