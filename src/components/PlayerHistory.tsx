"use client";
import type { Player } from "@/components/Leaderboard";
import ProfileChart from "@/components/ProfileChart";
import { profileSeriesKey } from "@/lib/profileHistory";

/** One player's return history, per holding, inside their expanded leaderboard row. */
export default function PlayerHistory({ player }: { player: Player }) {
  return (
    <ProfileChart
      history={player.profileHistory}
      symbols={player.positions.filter((position) => position.pickIndex === undefined ? position.symbol !== "CASH" : position.pickIndex !== null || position.side === "short").map(profileSeriesKey)}
      playerColor={player.color}
    />
  );
}
