import { NextResponse } from "next/server";
import { and, eq, inArray } from "drizzle-orm";
import { races } from "@db/schema";
import { getDb } from "@/lib/db";
import { getRace } from "@/lib/race";

const editableStatuses = ["registration", "drafting", "drafted", "running"];

export async function GET() {
  const race = await getRace();
  return NextResponse.json({
    name: race.name,
    currency: race.currency,
    inviteCode: race.inviteCode,
    status: race.status,
    endAt: race.endAt?.toISOString() ?? null,
    picksPerPlayer: race.picksPerPlayer,
    draftBankSeconds: race.draftBankSeconds,
    overtimeShotSeconds: race.overtimeShotSeconds,
  });
}

export async function PUT(req: Request) {
  try {
    const body: unknown = await req.json().catch(() => null);
    if (!body || typeof body !== "object" || Array.isArray(body)) {
      return NextResponse.json({ error: "Expected a settings object" }, { status: 400 });
    }
    const { inviteCode, name, currency, endAt, picksPerPlayer, draftBankSeconds, overtimeShotSeconds } = body as Record<string, unknown>;
    const data: {
      inviteCode?: string;
      name?: string;
      currency?: string;
      endAt?: Date;
      picksPerPlayer?: number;
      startingCapital?: number;
      draftBankSeconds?: number;
      overtimeShotSeconds?: number;
    } = {};

    const registrationOnly = [inviteCode, name, currency, picksPerPlayer, draftBankSeconds, overtimeShotSeconds]
      .some(value => value !== undefined);
    if (!registrationOnly && endAt === undefined) return NextResponse.json({ error: "No recognized settings" }, { status: 400 });
    const current = await getRace();
    if (current.status !== "registration" && registrationOnly) {
      return NextResponse.json(
        { error: "Registration settings lock when the draft starts" },
        { status: 409 }
      );
    }
    if (!editableStatuses.includes(current.status)) {
      return NextResponse.json({ error: `Race settings are locked (status: ${current.status})` }, { status: 409 });
    }

    if (inviteCode !== undefined) {
      if (typeof inviteCode !== "string")
        return NextResponse.json({ error: "inviteCode must be a string" }, { status: 400 });
      data.inviteCode = inviteCode.trim();
    }
    if (name !== undefined) {
      if (typeof name !== "string" || !name.trim())
        return NextResponse.json({ error: "name must be a non-empty string" }, { status: 400 });
      data.name = name.trim();
    }
    if (currency !== undefined) {
      const code = typeof currency === "string" ? currency.trim().toUpperCase() : "";
      if (!/^[A-Z]{3}$/.test(code))
        return NextResponse.json({ error: "currency must be a 3-letter code" }, { status: 400 });
      data.currency = code;
    }
    if (picksPerPlayer !== undefined) {
      if (!Number.isInteger(picksPerPlayer) || (picksPerPlayer as number) < 1 || (picksPerPlayer as number) > 100) {
        return NextResponse.json(
          { error: "picksPerPlayer must be a whole number from 1 to 100" },
          { status: 400 }
        );
      }
      data.picksPerPlayer = picksPerPlayer as number;
      data.startingCapital = (picksPerPlayer as number) * Number(current.perPickAmount);
    }
    if (endAt !== undefined) {
      if (typeof endAt !== "string") {
        return NextResponse.json({ error: "endAt must be a date string" }, { status: 400 });
      }
      const date = new Date(endAt);
      if (Number.isNaN(date.getTime()) || date.getTime() <= Date.now()) {
        return NextResponse.json({ error: "End date must be in the future" }, { status: 400 });
      }
      data.endAt = date;
    }
    if (draftBankSeconds !== undefined) {
      if (typeof draftBankSeconds !== "number" || !Number.isInteger(draftBankSeconds) || draftBankSeconds < 0 || draftBankSeconds > 3600)
        return NextResponse.json({ error: "Draft bank must be an integer from 0 to 3600 seconds" }, { status: 400 });
      data.draftBankSeconds = draftBankSeconds;
    }
    if (overtimeShotSeconds !== undefined) {
      if (typeof overtimeShotSeconds !== "number" || !Number.isInteger(overtimeShotSeconds) || overtimeShotSeconds < 10 || overtimeShotSeconds > 600)
        return NextResponse.json({ error: "Overtime shot clock must be an integer from 10 to 600 seconds" }, { status: 400 });
      data.overtimeShotSeconds = overtimeShotSeconds;
    }

    const [race] = await getDb().update(races).set(data).where(and(eq(races.id, 1),
      registrationOnly ? eq(races.status, "registration") : inArray(races.status, editableStatuses))).returning();
    if (!race) return NextResponse.json({ error: "Race settings are no longer editable" }, { status: 409 });
    return NextResponse.json({
      name: race.name,
      currency: race.currency,
      inviteCode: race.inviteCode,
      status: race.status,
      endAt: race.endAt?.toISOString() ?? null,
      picksPerPlayer: race.picksPerPlayer,
      draftBankSeconds: race.draftBankSeconds,
      overtimeShotSeconds: race.overtimeShotSeconds,
    });
  } catch (e) {
    const status = (e as { status?: number }).status ?? 500;
    return NextResponse.json({ error: (e as Error).message }, { status });
  }
}
