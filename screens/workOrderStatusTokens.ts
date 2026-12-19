/** VMMS work-order lifecycle tokens; separate from the shared VRMS repair palette. */
export const vmmsWorkOrderStatus = {
  hot: { backgroundColor: "#b42318", color: "#ffffff" },
  upcoming: { backgroundColor: "#f1f3f6", color: "#334155" },
  due: { backgroundColor: "#fdf0d5", color: "#8a3b0c" },
  inProgress: { backgroundColor: "#e2f3f5", color: "#0e5761" },
  awaitingReview: { backgroundColor: "#f1edfd", color: "#5b21b6" },
  completed: { backgroundColor: "#e3f5ec", color: "#05603a" },
  overdue: { backgroundColor: "#fef3f2", color: "#b42318" },
  cancelled: { backgroundColor: "#f1f3f6", color: "#475569" },
  returned: { backgroundColor: "#fef3f2", color: "#b42318" },
  forRepair: { backgroundColor: "#fdf0d5", color: "#8a3b0c" },
} as const;
