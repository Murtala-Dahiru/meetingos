import { NextResponse } from "next/server";
import type { SecurityResult } from "./security";

const STATUS = { invalid: 400, forbidden: 403, "not-found": 404, conflict: 409, "rate-limited": 429, unavailable: 503 } as const;
export const answer = (result: SecurityResult) => NextResponse.json(result, { status: result.ok ? 200 : STATUS[result.code], headers: { "Cache-Control": "private, no-store" } });
