import { lockSelection, type DraftSelection } from "@/lib/draftSelection";

export function chooseMvp(input: DraftSelection) {
  return lockSelection("MVP", input);
}
