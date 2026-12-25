import { NextRequest } from "next/server";
import { expect, it, vi } from "vitest";
import { GET } from "@/app/api/draft/route";
import { createClock } from "@/lib/draftClock";

const { advanceDraft } = vi.hoisted(() => ({ advanceDraft: vi.fn() }));
vi.mock("@/lib/draft", () => ({ advanceDraft }));
vi.mock("@/lib/raceClock", async original => ({ ...await original<typeof import("@/lib/raceClock")>(), advanceRaceClock: vi.fn() }));

const clock = (bankMs: number | null) =>
  createClock({ order: [1, 2], picksPerPlayer: 6, now: 0, config: { bankMs, overtimeShotMs: 45_000 } });

async function times(race: object) {
  advanceDraft.mockResolvedValue({ now: 0, snapshotAt: 0, playerRows: [], positionRows: [],
    race: { draftOrder: [1, 2], currentPickIndex: 0, perPickAmount: 1000, ...race } });
  const { draftBankSeconds, overtimeShotSeconds } = await (await GET(new NextRequest("http://localhost/api/draft"))).json();
  return [draftBankSeconds, overtimeShotSeconds];
}

it("reports the admin's settings before the draft", async () => {
  const race = { status: "registration", draftClock: null, overtimeShotSeconds: 45 };
  expect(await times({ ...race, draftBankSeconds: 420 })).toEqual([420, 45]);
  expect(await times({ ...race, draftBankSeconds: 0 })).toEqual([null, null]);
});

it.each(["drafting", "drafted", "running", "finished"])("reports the times the draft really used while %s", async status => {
  // The columns hold defaults that say nothing about a draft that ran on other times, or on none.
  const race = { status, draftBankSeconds: 600, overtimeShotSeconds: 90 };
  expect(await times({ ...race, draftClock: clock(420_000) })).toEqual([420, 45]);
  expect(await times({ ...race, draftClock: clock(null) })).toEqual([null, null]);
  expect(await times({ ...race, draftClock: null })).toEqual([null, null]);
});
