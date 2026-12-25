import { DraftTimeline, type Action } from "./draftClockOracle";
import { draft, pause, pick, poll, release, reserve, resume, undo } from "./draftClockScenarios";

export const draftSeeds = Array.from({ length: 500 }, (_, index) => 20_271_202 + index);

function mulberry32(seed: number) {
  return () => {
    seed = (seed + 0x6d2b79f5) | 0;
    let bits = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    bits = (bits + Math.imul(bits ^ (bits >>> 7), 61 | bits)) ^ bits;
    return ((bits ^ (bits >>> 14)) >>> 0) / 0x100000000;
  };
}

/** `undos` mixes undo events in from their own random stream, so scripts without them stay as they were. */
export function scriptedDraft(seed: number, { undos = false } = {}) {
  const random = mulberry32(seed);
  const undoRandom = mulberry32(~seed);
  const integer = (min: number, max: number) => min + Math.floor(random() * (max - min + 1));
  const seats = random() < 0.5 ? integer(1, 2) : integer(3, 8);
  const order = Array.from({ length: seats }, (_, seat) => 101 + seat * 17);
  for (let seat = order.length - 1; seat > 0; seat--) {
    const other = integer(0, seat);
    [order[seat], order[other]] = [order[other], order[seat]];
  }
  const omitGrace = random() < 0.2;
  const grace = omitGrace ? 1000 : random() < 0.5 ? 0 : integer(1, 8);
  const bankBucket = integer(0, 5);
  const bankMs = bankBucket === 0 ? null : bankBucket === 1 ? 0 : integer(1, 120);
  const overtimeShotMs = integer(12, 40);
  const input = draft(order, integer(1, 10), bankMs, overtimeShotMs, grace, 1_800_000_000_000 + seed);
  const clockInput = omitGrace ? { ...input, config: { bankMs, overtimeShotMs } } : input;
  const model = new DraftTimeline(input);
  const actions: Action[] = [];
  let now = input.now;
  const send = (action: Action) => {
    if (action.at < now) throw Error(`Seed ${seed}: script went back in time at action ${actions.length}`);
    model.act(action);
    actions.push(action);
    now = action.at;
  };

  const quota = order.length * input.picksPerPlayer;
  const undoSome = () => {
    const wait = () => Math.floor(undoRandom() * 40);
    if (model.turn) {
      if (undoRandom() < 0.3) send(undo(now));
      const end = model.deadline();
      if (undoRandom() < 0.3 && (end === null || now <= end)) {
        send(reserve(model.turn.playerId, now, 25));
        send(pause(now));
        send(undo(now + 24));
        send(undoRandom() < 0.5 ? release(now) : poll(now + 1));
      } else send(pause(now + wait()));
    }
    // Mostly one mistake; sometimes everything back to the first pick, and one more.
    const times = undoRandom() < 0.8 ? 1 + Math.floor(undoRandom() * 3) : quota + 1;
    for (let time = 0; time < times && (time === 0 || model.pickLog().length > 0 || undoRandom() < 0.5); time++) {
      const owner = model.turn?.playerId;
      send(undo(now + wait()));
      if (owner !== undefined && owner === model.turn?.playerId) send(pick(owner, now, { stale: true }));
    }
  };
  for (let attempt = 0; model.turn && attempt < 2 * quota; attempt++) {
    if (model.pausedAt !== null) send(resume(now + integer(1, 50)));
    const owner = model.turn.playerId;
    const end = model.deadline();
    if (end !== null && now > end) {
      const settle = random() < 0.5 ? pause : poll;
      send(settle(Math.max(now, end + grace)));
      continue;
    }
    if (undos && undoRandom() < 0.12) {
      undoSome();
      continue;
    }
    if (model.issued > 1 && random() < 0.16) {
      const receivedAt = model.turn.issuedAt - integer(1, 30);
      send(random() < 0.5 ? pick(owner, now, { receivedAt }) : reserve(owner, now, 25, { receivedAt }));
    }
    if (random() < 0.12) {
      send(pause(now));
      const pausedOwner = model.turn.playerId;
      const receivedAt = now;
      send(poll(now + integer(0, 200)));
      send(pick(pausedOwner, now));
      send(resume(now + integer(1, 50)));
      send(random() < 0.5 ? pick(pausedOwner, now, { receivedAt }) : reserve(pausedOwner, now, 25, { receivedAt }));
      continue;
    }
    if (model.issued > 1 && random() < 0.23) {
      send(random() < 0.5 ? pick(owner, now, { stale: true }) : reserve(owner, now, 25, { stale: true }));
    }
    if (seats > 1 && random() < 0.10) send(pick(order[(order.indexOf(owner) + 1) % seats], now));
    const choice = random();
    if (end !== null && choice < 0.27) {
      const settle = random() < 0.5 ? pause : poll;
      const offset = [-1, 0, integer(1000, 10_000)][integer(0, 2)];
      send(settle(Math.max(now, end + grace + offset)));
    } else if (end !== null && choice < 0.32) {
      send(pick(owner, end + 1));
      send(poll(Math.max(now, end + grace)));
    } else if (choice < 0.68) {
      const receivedAt = now + integer(0, end === null ? 50 : end - now);
      const lockAt = receivedAt + integer(0, Math.max(0, grace - 1));
      const due = end === null ? lockAt + 50 : end + grace;
      const expiresAt = Math.max(due, lockAt) + integer(5, 45);
      send(reserve(owner, lockAt, expiresAt - lockAt, { receivedAt }));
      if (random() < 0.25) send(reserve(owner, now, 100, { receivedAt }));
      if (random() < 0.20) send(release(now, true));
      const lookup = random();
      if (lookup < 0.24) {
        send(release(now + integer(0, 30)));
      } else if (end !== null && lookup < 0.52) {
        send(poll(expiresAt - 1));
        send(random() < 0.5 ? poll(expiresAt) : pause(expiresAt + integer(0, 30)));
        // Wrong owner plus stale sequence has no specified error precedence.
        if (model.turn?.playerId === owner) send(pick(owner, now, { stale: true, receivedAt }));
        else send(release(now, true));
      } else {
        if (lookup > 0.75) send(pause(expiresAt - 1));
        send(poll(expiresAt - 1));
        send(pick(owner, now, { receivedAt }));
      }
    } else {
      const at = choice < 0.85 && end !== null ? end
        : choice < 0.89 ? now : now + integer(0, end === null ? 10_000 : end - now);
      send(pick(owner, at));
    }
  }

  const finish = () => {
    for (let attempt = 0; model.turn && attempt < quota + order.length + 2; attempt++) {
      if (model.pausedAt !== null) send(resume(now));
      const end = model.deadline();
      if (end !== null && now > end) send(poll(Math.max(now, end + grace)));
      else send(pick(model.turn.playerId, now));
    }
  };
  finish();
  if (undos && !model.turn) {
    undoSome();
    finish();
  }
  if (model.turn) throw Error(`Seed ${seed}: draft did not terminate with willing pickers`);
  return { input, clockInput, actions };
}
