export type GameEvent =
  | { type: 'join'; player: string; at: string }
  // blocks: how far they travelled this session (overworld, sampled)
  | { type: 'leave'; player: string; at: string; reason?: string; blocks?: number }
  // Minecraft is up and answering (once per start)
  | { type: 'up'; at: string }
  // Once a minute while it's up: redraws the status message's timer
  // sleepsAt: while nobody's on, when its idle check will put it to sleep
  | { type: 'alive'; at: string; sleepsAt?: string }
  // The wake workflow gave up (the machine cleans itself up)
  | { type: 'wake-failed'; at: string }
  // Minecraft stopped (sleep, restart, crash noticed): everyone is gone.
  | { type: 'stop'; at: string; blocks?: Record<string, number> }
  // A death message in the log, e.g. cause "was slain by Zombie"
  | { type: 'death'; player: string; at: string; cause: string }
  // Minecraft's own all-time stats for a player (1.7+ servers), as of at
  | { type: 'stats'; player: string; at: string; stats: PlayerStats }
  // The machine is about to delete itself: the hours Hetzner bills for it
  | { type: 'billed'; at: string; machine: string; serverType: string; hours: number };

export interface PlayerStats {
  seconds: number; // play time
  blocks: number; // distance travelled
  deaths: number;
  mobKills: number;
  placed: number; // blocks placed
}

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
