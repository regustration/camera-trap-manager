/**
 * What a deployment is called: its site. The camera is not part of the name (it can be swapped between SD cards), and
 * stands in only when no site was filled in.
 */
export const siteName = (d: { cameraName: string; locationName?: string | null }) => d.locationName?.trim() || d.cameraName;
