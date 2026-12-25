import { lockOwnRoute } from "@/lib/lockOwnRoute";
import { chooseShort } from "@/lib/short";

export const POST = lockOwnRoute("short", chooseShort);
