import type { SQL } from "drizzle-orm";
import { PgDialect } from "drizzle-orm/pg-core";
import { afterEach, expect, it, vi } from "vitest";
import { positions, races } from "@db/schema";
import { POST } from "@/app/api/admin/draft/undo/route";
import { undoLastPick } from "@/lib/draft";
import { applyPick, createClock, pauseClock, reservePick, type DraftClock } from "@/lib/draftClock";

const { getDb } = vi.hoisted(() => ({ getDb: vi.fn() }));
vi.mock("@/lib/db", () => ({ getDb }));
afterEach(() => vi.restoreAllMocks());

const start = (picksPerPlayer: number) =>
  createClock({ order: [1, 2], picksPerPlayer, now: 0, config: { bankMs: 1000, overtimeShotMs: 500 } });
const pickAt = (clock: DraftClock, now: number) => applyPick(clock, { ...clock.turn!, receivedAt: now, now });
const twoPicks = [40, 100].reduce(pickAt, start(2));

/** Transactions queue on the race row, as they do on its FOR UPDATE lock. `where` conditions are recorded, not applied. */
function openDraft(patch: { status?: string; draftClock?: DraftClock | null; currentPickIndex?: number } = {},
  { locks = [] as object[], matches = 1 } = {}) {
  vi.spyOn(Date, "now").mockReturnValue(300);
  const race = { status: "drafting", currentPickIndex: 2, draftOrder: [1, 2], picksPerPlayer: 2, overtimeShotSeconds: 90,
    draftClock: pauseClock(twoPicks, 150) as DraftClock | null, perPickAmount: 1000, ...patch };
  const deletes: { sql: string; params: unknown[] }[] = [];
  const updates: object[] = [];
  let queue: Promise<unknown> = Promise.resolve();
  const transaction = <T>(work: (tx: object) => Promise<T>) => {
    const run = queue.then(() => work({
      select: () => ({ from: (table: unknown) => table === races
        ? { where: () => ({ for: async () => [structuredClone(race)] }) }
        : { where: () => ({ limit: async () => locks }) } }),
      delete: (table: unknown) => ({ where: (condition: SQL) => ({ returning: async () => {
        expect(table).toBe(positions);
        const { sql, params } = new PgDialect().sqlToQuery(condition);
        deletes.push({ sql, params });
        return Array.from({ length: matches }, (_, id) => ({ id }));
      } }) }),
      update: () => ({ set: (change: Partial<typeof race>) => ({ where: async () => { updates.push(change); Object.assign(race, change); } }) }),
    }));
    queue = run.catch(() => {});
    return run;
  };
  getDb.mockReturnValue({ transaction });
  return { race, deletes, updates };
}

const post = (body: unknown) => POST(new Request("http://localhost/api/admin/draft/undo", { method: "POST", body: JSON.stringify(body) }));

it("deletes exactly that long position and puts its player back on a paused clock", async () => {
  const { race, deletes } = openDraft();
  const response = await post({ pickIndex: 1, pickId: 12 });
  expect(response.status).toBe(200);
  expect(await response.json()).toEqual({ pickIndex: 1, playerId: 2 });
  expect(deletes).toEqual([{ sql: '("positions"."id" = $1 and "positions"."pick_index" = $2 and "positions"."side" = $3 and "positions"."player_id" = $4)',
    params: [12, 1, "long", 2] }]);
  expect(race).toMatchObject({ status: "drafting", currentPickIndex: 1 });
  expect(race.draftClock).toMatchObject({ pausedAt: 300, slot: 1, bankMs: { 1: 960, 2: 1000 }, picksMade: { 1: 1, 2: 0 },
    turn: { playerId: 2, seq: twoPicks.seq + 1, issuedAt: 240 } });
});

it("reopens a drafted race, paused", async () => {
  const { race } = openDraft({ status: "drafted", draftClock: [40, 100].reduce(pickAt, start(1)) });
  await undoLastPick(1, 12);
  expect(race).toMatchObject({ status: "drafting", currentPickIndex: 1 });
  expect(race.draftClock).toMatchObject({ phase: "main", pausedAt: 300, turn: { playerId: 2 } });
});

it("undoes a pick once when two admins press the button together", async () => {
  const { race, deletes } = openDraft();
  const results = await Promise.all([post({ pickIndex: 1, pickId: 12 }), post({ pickIndex: 1, pickId: 12 })]);
  expect(results.map(({ status }) => status)).toEqual([200, 409]);
  expect(deletes).toHaveLength(1);
  expect(race.currentPickIndex).toBe(1);
});

const pausedClock = pauseClock(twoPicks, 150);
it.each([
  ["the draft is not paused", { draftClock: twoPicks }, {}, /Pause the draft/],
  ["a pick is being checked", { draftClock: pauseClock(reservePick(twoPicks, { ...twoPicks.turn!, receivedAt: 120, now: 120, holdMs: 15_000 }), 150) }, {}, /already being checked/],
  ["another pick is now the last one", { currentPickIndex: 3 }, {}, /no longer the last pick/],
  ["the pick was already undone", { currentPickIndex: 1 }, {}, /no longer the last pick/],
  ["someone locked an MVP or a short", { status: "drafted" }, { locks: [{ id: 9 }] }, /locked an MVP or a short/],
  ["the race is running", { status: "running" }, {}, /cannot be undone now/],
  ["the race has finished", { status: "finished" }, {}, /cannot be undone now/],
  ["the draft has not started", { status: "registration" }, {}, /cannot be undone now/],
  ["the pick predates the undo record", { draftClock: { ...pausedClock, history: undefined } }, {}, /kept no record/],
  ["a drafted race never had a clock", { status: "drafted", draftClock: null }, {}, /kept no record/],
  ["another pick has taken its place", {}, { matches: 0 }, /no longer the last pick/],
])("refuses with 409 and leaves the race alone when %s", async (_reason, patch, book, message) => {
  const { updates } = openDraft(patch, book);
  const response = await post({ pickIndex: 1, pickId: 12 });
  expect(response.status).toBe(409);
  expect((await response.json()).error).toMatch(message);
  expect(updates).toEqual([]);
});

it.each([null, {}, { pickIndex: "1", pickId: 12 }, { pickIndex: -1, pickId: 12 }, { pickIndex: 1.5, pickId: 12 }, { pickIndex: 1 }, { pickIndex: 1, pickId: "12" }])("rejects %j without touching the race", async body => {
  const { updates, deletes } = openDraft();
  expect((await post(body)).status).toBe(400);
  expect([...updates, ...deletes]).toEqual([]);
});
