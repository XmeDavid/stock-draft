import { afterEach, expect, it, vi } from "vitest";
import { getIntradayHistory } from "@/lib/intraday";
import { emptyActionLog } from "@/lib/corporateActions";
import { clearQuoteCaches } from "@/lib/quoteCache";

const settlement = Date.parse("2027-02-10T14:00:00Z");
const hour = 3_600_000;
const fixture = { preDealSnapshot: true, longOnly: false };
const participants = () => [{ id: 1, side: "long" }, ...fixture.longOnly ? [] : [{ id: 2, side: "short" }]];

vi.mock("@/lib/race", () => ({ getRace: async () => ({ status: "running", currency: "USD", startedAt: new Date(0) }) }));
vi.mock("@/lib/applyCorporateActions", () => ({ readActionLogOrReport: async () => ({ ...emptyActionLog(),
  effectiveAtByPosition: { 1: settlement / 1000, 2: settlement / 1000 } }) }));
vi.mock("@/lib/data", () => ({
  getPlayersWithPositions: async () => participants().map(({ id, side }) => ({ id, positions: [{
    id, side, assetId: 7, asset: { priceSource: "none", sourceId: "" },
    isMvp: false, allocation: 1000, quantity: 1500, startPrice: 100 / 150,
  }] })),
  getSnapshotsWithPlayers: async () => (fixture.preDealSnapshot ? [-2, -1, 0, 1] : [0, 1]).flatMap((offset) =>
    participants().map(({ id, side }) => ({ snapshot: { playerId: id, capturedAt: new Date(settlement + offset * hour),
      breakdown: [{ positionId: id, assetId: 7, side, quantity: offset < 0 ? 10 : 1500, price: offset < 0 ? (offset === -1 ? 90 : 70) : 1 }],
    } }))),
}));

afterEach(() => { fixture.longOnly = false; clearQuoteCaches(); vi.useRealTimers(); });

it("keeps master's flat cash history for a long-only race", async () => {
  fixture.longOnly = true;
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(settlement + hour);
  const { history } = await getIntradayHistory("1w");
  expect(history.every(row => row[1] === 1500)).toBe(true);
});

it.each([true, false])("keeps pre-buyout long and short marks separate from settlement (snapshot: %s)", async (preDealSnapshot) => {
  fixture.preDealSnapshot = preDealSnapshot;
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(settlement + hour);
  const { history } = await getIntradayHistory("1w");
  const at = (offset: number) => history.find(({ date }) => date === new Date(settlement + offset * hour).toISOString());
  expect(at(-1)).toMatchObject({ 1: preDealSnapshot ? 900 : 1000, 2: preDealSnapshot ? 100 : 0 });
  expect(at(0)).toMatchObject({ 1: 1500, 2: -500 });
  expect(at(1)).toMatchObject({ 1: 1500, 2: -500 });
});
