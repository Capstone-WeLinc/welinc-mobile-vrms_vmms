export type InspectionRemark =
  | "Verified"
  | "Rejected"
  | "For Repair"
  | "Returned"
  | "Unverified";

type InspectionStatus = "pass" | "fail" | "notChecked" | "pending";

export const getAutomaticInspectionRemark = (
  inspectionItems: readonly { status: InspectionStatus }[],
): InspectionRemark => {
  if (
    inspectionItems.length === 0 ||
    inspectionItems.some((item) => item.status === "pending")
  ) {
    return "Unverified";
  }

  if (inspectionItems.some((item) => item.status === "notChecked")) {
    return "Returned";
  }

  if (inspectionItems.some((item) => item.status === "fail")) {
    return "For Repair";
  }
  return "Verified";
};
