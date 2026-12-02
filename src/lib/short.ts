import { lockSelection, type DraftSelection } from "@/lib/draftSelection";

export function chooseShort(input: DraftSelection) {
  return lockSelection("short", input);
}
