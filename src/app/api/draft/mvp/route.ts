import { lockOwnRoute } from "@/lib/lockOwnRoute";
import { chooseMvp } from "@/lib/mvp";

export const POST = lockOwnRoute("MVP", chooseMvp);
