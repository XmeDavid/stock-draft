import { DraftTimeline, type Action } from "./draftClockOracle";
import { draft, pause, pick, poll, release, reserve, resume } from "./draftClockScenarios";

export const draftSeeds = Array.from({ length: 500 }, (_, index) => 20_271_202 + index);

function mulberry32(seed: number) {
  return () => {
    seed = (seed + 0x6d2b79f5) | 0;
    let bits = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    bits = (bits + Math.imul(bits ^ (bits >>> 7), 61 | bits)) ^ bits;
    return ((bits ^ (bits >>> 14)) >>> 0) / 0x100000000;
  };
}

export function scriptedDraft(seed: number) {
  const random = mulberry32(seed);
  const integer = (min: number, max: number) => min + Math.floor(random() * (max - min + 1));
  const order = Array.from({ length: integer(2, 8) }, (_, seat) => 101 + seat * 17);
  for (let seat = order.length - 1; seat > 0; seat--) {
    const other = integer(0, seat);
    [order[seat], order[other]] = [order[other], order[seat]];
  }
  const omitGrace = random() < 0.2;
  const input = draft(order, integer(1, 10), seed % 11 === 0 ? null : integer(4, 120),
    integer(12, 40), omitGrace ? 1000 : integer(2, 8), 1_800_000_000_000 + seed);
  const { bankMs, overtimeShotMs } = input.config;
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
  for (let attempt = 0; model.turn && attempt < 2 * quota; attempt++) {
    if (model.pausedAt !== null) send(resume(now + integer(1, 50)));
    const owner = model.turn.playerId;
    let end = model.deadline();
    if (end !== null && now > end) {
      send(poll(Math.max(now, end + input.config.graceMs)));
      continue;
    }
    if (model.issued > 1 && random() < 0.16) {
      const receivedAt = model.turn.issuedAt - integer(1, 30);
      send(random() < 0.5 ? pick(owner, now, { receivedAt }) : reserve(owner, now, 25, { receivedAt }));
    }
    if (random() < 0.16) {
      const beforePause = end === null ? integer(0, 7) : integer(0, Math.min(7, end - now));
      send(pause(now + beforePause));
      const receivedAt = now;
      send(poll(now + integer(0, 200)));
      send(pick(owner, now));
      send(resume(now + integer(1, 50)));
      send(random() < 0.5 ? pick(owner, now, { receivedAt }) : reserve(owner, now, 25, { receivedAt }));
      end = model.deadline();
    }
    if (model.issued > 1 && random() < 0.23) {
      send(random() < 0.5 ? pick(owner, now, { stale: true }) : reserve(owner, now, 25, { stale: true }));
    }
    if (random() < 0.10) send(pick(order[(order.indexOf(owner) + 1) % order.length], now));
    const choice = random();
    if (end !== null && choice < 0.16) {
      send(poll(end + input.config.graceMs + integer(0, 3 * input.config.overtimeShotMs)));
    } else if (end !== null && choice < 0.27) {
      send(pick(owner, end + 1));
      send(poll(end + input.config.graceMs));
    } else if (choice < 0.68) {
      const receivedAt = now + integer(0, end === null ? 50 : end - now);
      const lockAt = receivedAt + integer(0, input.config.graceMs - 1);
      const due = end === null ? lockAt + 50 : end + input.config.graceMs;
      const expiresAt = Math.max(due, lockAt) + integer(5, 45);
      send(reserve(owner, lockAt, expiresAt - lockAt, { receivedAt }));
      if (random() < 0.25) send(reserve(owner, now, 100, { receivedAt }));
      if (random() < 0.20) send(release(now, true));
      const lookup = random();
      if (lookup < 0.24) {
        send(release(now + integer(0, 30)));
      } else if (end !== null && lookup < 0.48) {
        send(poll(expiresAt - 1));
        send(poll(expiresAt));
        // Wrong owner plus stale sequence has no specified error precedence.
        if (model.turn?.playerId === owner) send(pick(owner, now, { stale: true, receivedAt }));
        else send(release(now, true));
      } else {
        if (lookup > 0.77) send(pause(now + 1));
        send(poll(expiresAt - 1));
        send(pick(owner, now, { receivedAt }));
      }
    } else {
      const at = choice < 0.78 && end !== null ? end
        : choice < 0.85 ? now : now + integer(0, end === null ? 10_000 : end - now);
      send(pick(owner, at));
    }
  }

  for (let attempt = 0; model.turn && attempt < quota + order.length + 2; attempt++) {
    if (model.pausedAt !== null) send(resume(now));
    const end = model.deadline();
    if (end !== null && now > end) send(poll(Math.max(now, end + input.config.graceMs)));
    else send(pick(model.turn.playerId, now));
  }
  if (model.turn) throw Error(`Seed ${seed}: draft did not terminate with willing pickers`);
  return { input, clockInput, actions };
}
