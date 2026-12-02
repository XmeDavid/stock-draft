import { NextResponse } from "next/server";
import { setDraftPaused } from "@/lib/draft";

export async function POST() {
  try {
    return NextResponse.json(await setDraftPaused(false));
  } catch (error) {
    const status = (error as { status?: number }).status ?? 500;
    return NextResponse.json({ error: (error as Error).message }, { status });
  }
}
