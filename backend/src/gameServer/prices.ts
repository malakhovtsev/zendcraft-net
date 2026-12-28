// What a game server machine costs per started hour: Hetzner's gross hourly
// prices (December 2026), plus an estimate for the IPv4 address each one
// gets. No dependencies: the API loads it.
export const HOURLY: Record<string, number> = {
  cx23: 0.0104, // 2 CPUs, 4 GB, Germany
  cx33: 0.016, // 4 CPUs, 8 GB, Germany
  cpx21: 0.0601, // 3 CPUs, 4 GB, US East
  cpx31: 0.1178, // 4 CPUs, 8 GB, US East
};
const IPV4 = 0.001;
// A type missing above is counted at the dearest we'd ever use.
const UNKNOWN = 0.12;

export const hourlyCost = (type: string) => (HOURLY[type] ?? UNKNOWN) + IPV4;

// The default monthly budget for wakes, in dollars (admins change it with /budget).
export const DEFAULT_BUDGET = 3;

// "2026-12" for a time, in UTC (Hetzner bills by calendar month).
export const monthOf = (at: string | Date) => new Date(at).toISOString().slice(0, 7);
