import { partnerOps } from "./assistPartners.ts";
import { studioOps } from "./assistStudio.ts";
import { ownerOps } from "./assistOwner.ts";
import { guestOps } from "./assistGuest.ts";
import { reportOps } from "./assistReports.ts";
import { liveOps } from "./assistLive.ts";
import { authorOps } from "./assistAuthor.ts";
import { storeOps } from "./assistStore.ts";

export const operations = {
  ...ownerOps,
  ...partnerOps,
  ...studioOps,
  ...guestOps,
  ...reportOps,
  ...liveOps,
  ...authorOps,
  ...storeOps,
};
export function operationFor(name: string) {
  if (!Object.hasOwn(operations, name))
    throw Error(
      "This action isn’t supported by your studio. Please update Fanfold.",
    );
  return operations[name as keyof typeof operations];
}
