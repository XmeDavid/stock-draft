import { DraftTimeline, type Action } from "./draftClockOracle";
import { draft, pause, pick, poll, resume } from "./draftClockScenarios";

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
  const input = draft(order, integer(1, 10), seed % 11 === 0 ? null : integer(4, 120),
    integer(12, 40), integer(2, 8), 1_800_000_000_000 + seed);
  const model = new DraftTimeline(input);
  const actions: Action[] = [];
  let now = input.now;
  const send = (action: Action) => {
    const observed = action.type === "pick" ? action.commitAt ?? action.at : action.at;
    if (observed < now) throw Error(`Script went back in time at action ${actions.length}`);
    model.act(action);
    actions.push(action);
    now = observed;
  };

  const quota = order.length * input.picksPerPlayer;
  for (let attempt = 0; model.turn && attempt < 2 * quota; attempt++) {
    const owner = model.turn.playerId;
    let end = model.deadline();
    if (end !== null && now > end) {
      send(poll(end + input.config.graceMs));
      continue;
    }
    if (random() < 0.16) {
      const beforePause = end === null ? integer(0, 7) : integer(0, Math.min(7, end - now));
      send(pause(now + beforePause));
      send(poll(now + integer(0, 200)));
      send(pick(owner, now));
      send(resume(now + integer(0, 50)));
      end = model.deadline();
    }
    if (model.issued > 1 && random() < 0.23) send(pick(owner, now, { stale: true }));
    if (random() < 0.10) send(pick(order[(order.indexOf(owner) + 1) % order.length], now));
    const choice = random();
    if (end !== null && choice < 0.16) {
      send(poll(end + input.config.graceMs + integer(0, 3 * input.config.overtimeShotMs)));
    } else if (end !== null && choice < 0.27) {
      send(pick(owner, end + 1));
      send(poll(end + input.config.graceMs));
    } else if (end !== null && choice < 0.40 && seed % 2 === 1) {
      const commitAt = end + integer(1, input.config.graceMs - 1);
      send(poll(commitAt));
      send(pick(owner, end, { commitAt }));
    } else {
      const at = choice < 0.55 && end !== null ? end
        : choice < 0.70 ? now : now + integer(0, end === null ? 10_000 : end - now);
      send(pick(owner, at));
    }
  }

  for (let attempt = 0; model.turn && attempt < quota + order.length + 2; attempt++) {
    const end = model.deadline();
    if (end !== null && now > end) send(poll(end + input.config.graceMs));
    else send(pick(model.turn.playerId, now));
  }
  if (model.turn) throw Error(`Seed ${seed}: draft did not terminate with willing pickers`);
  return { input, actions };
}
