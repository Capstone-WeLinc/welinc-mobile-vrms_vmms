import {
  getChecklistSubmissionError,
  getRequiredPhotoSubmissionError,
  calculatePartLineTotal,
  mergeUploadedAttachments,
  normalizePartDetailEntries,
  type PartDetailEntry,
} from "./workOrderSubmission";
import { isWorkOrderStartDateReached } from "./workOrderStartDate";
import {
  canOpenWorkOrder,
  isAwaitingChiefReview,
} from "./workOrderReview";
import {
  wasInProgressBeforeOverdue,
} from "./workOrderDashboardFilter";
import {
  findActiveWorkOrderBlockers,
  formatQueueBlockerSummary,
  isStartBlockedByVehicleRepair,
  isStartBlockedByWorkOrderQueue,
} from "./workOrderQueue";
import { formatWorkOrderDate as formatReadableDate } from "../services/workOrderDates";
import { buildWorkOrderPdfHtml } from "./workOrderPdf";
import {
  getAutomaticInspectionRemark,
  type InspectionRemark,
} from "./inspectionRemark";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { haptic, showToast } from "../vrms/ui/feedback";
import { Camera, ChevronLeft, CircleX, FileDown, Image as ImageIcon, MoreHorizontal } from "lucide-react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { Sheet, type SheetHandle } from "../vrms/ui/Sheet";
import { Button, Card, ErrorLine, IconButton, Plate, SkeletonRows, Tracker, UnderlineTabs } from "../vrms/ui/primitives";
import { TOUCH, radius, type, ui } from "../vrms/ui/tokens";
import { WORK_ORDER_TRACKER, checklistCount, displayedWorkOrderStatus, statusText, workOrderTrack } from "./workOrderLook";
import { WorkOrderStatusTag } from "./WorkOrderStatusTag";
import {
  ActivityIndicator,
  Image,
  Keyboard,
  KeyboardAvoidingView,
  Linking,
  Platform,
  Pressable,
  RefreshControl,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from "react-native";
import * as ImagePicker from "expo-image-picker";
import * as DocumentPicker from "expo-document-picker";
import * as Print from "expo-print";
import * as FileSystemLegacy from "expo-file-system/legacy";
import * as SecureStore from "expo-secure-store";
import { File, Paths } from "expo-file-system";
import { attachmentCacheDirectory } from "../services/userData";
import { PartPhotoViewer } from "../components/PartPhotoViewer";
import { ConfirmSheet } from "../components/ConfirmSheet";
import { LaborCostInput } from "../components/LaborCostInput";
import { REMOVE_AFTER_MS, UNDO_MS, cancelPhotoRemoval, queuePhotoRemoval, queuedPhotoRemovals, sendPhotoRemovals, withoutPhotos } from "../services/photoRemovals";

import type {
  CreatedMaintenanceScheduleExtension,
  MaintenanceScheduleExtensionHistory,
  MaintenanceScheduleExtensionRequest,
} from "../services/AuthService";
import { API_BASE_URL, AuthService } from "../services/AuthService";
import { getDatabase } from "../database/database";
import { ChecklistRepository } from "../repositories/ChecklistRepository";
import { MaintenanceRepository } from "../repositories/MaintenanceRepository";

import { useWorkOrderDeps, type WorkOrderRouteParams } from "./workOrderDeps";
import {
  calculateWorkOrderPartsCost,
  formatPeso,
  repairReferralStatusLabel,
  repairReferralSubmissionMessage,
  formatRepairStatus,
  getApiErrorMessage,
  formatManilaTimestamp,
  parseWorkOrderProgress,
  createDefaultPartDetailEntry,
  buildExecutionItems,
  reconcileExecutionItems,
  buildInspectionItems,
  reconcileInspectionItems,
  resolveChecklistTemplate,
  loadWorkOrdersFromCache,
  WORK_ORDER_PDF_DIRECTORY_KEY,
  type ExecutionItem,
  type InspectionItem,
  type StepKey,
  type PdfExportModalState,
  type WorkOrder,
} from "./workOrderModel";
import { notify } from "../components/notify";

type Props = {
  route: { params: WorkOrderRouteParams };
  navigation: { goBack: () => void };
};

type Attachment = PartDetailEntry["attachments"][number];

function normalizeNumericEntry(value: string, decimalPlaces = 0): string {
  const normalized = value.replace(/[^0-9.]/g, "");
  const [whole = "", ...fractionParts] = normalized.split(".");
  if (decimalPlaces === 0) return whole;
  const fraction = fractionParts.join("").slice(0, decimalPlaces);
  return fractionParts.length > 0 ? `${whole}.${fraction}` : whole;
}

function isImageAttachment(attachment: Attachment): boolean {
  return attachment.contentType?.startsWith("image/") === true ||
    /\.(avif|gif|jpe?g|png|webp)$/i.test(attachment.name);
}

function PhotoPreview({
  scheduleId,
  attachment,
  onPress,
}: {
  scheduleId: string;
  attachment: Attachment;
  onPress: () => void;
}) {
  const [uri, setUri] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    let current = true;
    const load = async () => {
      if (!attachment.storageName) {
        setFailed(true);
        return;
      }
      const extension = attachment.name.match(/\.[a-z0-9]+$/i)?.[0] ?? ".jpg";
      const file = new File(attachmentCacheDirectory(), attachment.id + extension);
      try {
        if (file.exists && file.size > 0) {
          if (current) setUri(file.uri);
          return;
        }
        const bytes = await new AuthService(API_BASE_URL)
          .downloadMaintenanceAttachment(scheduleId, attachment.id);
        file.create({ intermediates: true, overwrite: true });
        file.write(bytes);
        if (current) setUri(file.uri);
      } catch {
        if (current) setFailed(true);
      }
    };
    void load();
    return () => { current = false; };
  }, [scheduleId, attachment.id, attachment.name, attachment.storageName]);

  return (
    <Pressable
      onPress={uri ? onPress : undefined}
      disabled={!uri}
      accessibilityRole="imagebutton"
      accessibilityLabel={"Open photo " + attachment.name}
      style={styles.photoPreview}
    >
      {uri ? (
        <Image source={{ uri }} style={styles.photoPreviewImage} resizeMode="cover" onError={() => { setUri(null); setFailed(true); }} />
      ) : (
        <View style={styles.photoPreviewFallback}>
          {failed ? <Text style={styles.rowHint}>Photo unavailable</Text> : <ActivityIndicator color={ui.navy} />}
        </View>
      )}
    </Pressable>
  );
}

// VRMS spec 0035 child 0002, row 76 (qa 2): the work order is a real stack screen. It takes the
// work order id as a route param, so Android back and Back return to where it was opened
// (the Maintenance list, the Dashboard or the Inbox), and the list keeps its place.
export function WorkOrderDetailScreen({ route, navigation }: Props) {
  const { accessRole, user, syncService } = useWorkOrderDeps();
  const selectedOrderId = route.params.workOrderId;
  const saveQueue = useRef<Promise<unknown>>(Promise.resolve());
  const localSaveQueue = useRef<Promise<unknown>>(Promise.resolve());
  const syncWarningShown = useRef(false);
  const progressRevision = useRef(new Map<string, number>());
  const actionInFlight = useRef(false);
  const [savingAction, setSavingAction] = useState(false);
  const [isExportingPDF, setIsExportingPDF] = useState(false);
  // PDF export feedback is a toast now (AC-5's look); the menu row shows the busy state
  const setPdfExportModal = (state: PdfExportModalState) => {
    if (state.status === "preparing") notify({ kind: "info", title: "Preparing the PDF" });
    else if (state.status === "success") notify({ kind: "ok", title: "PDF saved", sub: state.message });
    else if (state.status === "error") notify({ kind: "err", title: "Couldn't export the PDF", sub: state.message });
    else if (state.status === "cancelled") notify({ kind: "info", title: "Export cancelled", sub: "No PDF was saved. Try again and choose a folder." });
    else if (state.status === "print") notify({ kind: "info", title: "Print dialog opened", sub: "Choose Save as PDF to finish." });
  };
  const [workOrders, setWorkOrders] = useState<WorkOrder[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [pullRefreshing, setPullRefreshing] = useState(false);
  const [reloadVersion, setReloadVersion] = useState(0);
  const [activeStep, setActiveStep] = useState<StepKey>("details");
  const [checklistRequiredError, setChecklistRequiredError] = useState<string | null>(null);
  const [checklistValidationOrderId, setChecklistValidationOrderId] = useState<string | null>(null);
  const [inspectionValidationOrderId, setInspectionValidationOrderId] = useState<string | null>(null);
  const detailScrollRef = useRef<ScrollView | null>(null);
  const detailViewportHeightRef = useRef(0);
  const executionDetailCardTopRef = useRef(0);
  const focusedExecutionCardLayoutRef = useRef<{ y: number; height: number } | null>(null);
  const executionCardLayoutsRef = useRef(new Map<string, { y: number; height: number }>());
  const maintenanceRemarksLayoutRef = useRef<{ y: number; height: number } | null>(null);
  const keyboardVisibleRef = useRef(false);
  const [detailViewportHeight, setDetailViewportHeight] = useState(0);
  const [keyboardVisible, setKeyboardVisible] = useState(false);
  const [extensionPanelOpen, setExtensionPanelOpen] = useState(false);
  const [extensionHistory, setExtensionHistory] =
    useState<MaintenanceScheduleExtensionHistory | null>(null);
  const [extensionHistoryLoading, setExtensionHistoryLoading] = useState(false);
  const [extensionHistoryError, setExtensionHistoryError] = useState<string | null>(null);
  const [extensionReason, setExtensionReason] = useState("");
  const [extensionSubmitting, setExtensionSubmitting] = useState(false);
  const [extensionSuccessMessage, setExtensionSuccessMessage] = useState<string | null>(null);
  const [extensionCancellationTarget, setExtensionCancellationTarget] = useState<{
    scheduleId: string;
    request: MaintenanceScheduleExtensionRequest;
  } | null>(null);
  const [activePartSuggestionItemId, setActivePartSuggestionItemId] = useState<string | null>(null);
  const [preview, setPreview] = useState<{ uri: string; onRemove?: () => void } | null>(null);
  const extensionHistoryRequestId = useRef(0);
  const insets = useSafeAreaInsets();
  const menuSheet = useRef<SheetHandle>(null);
  const startSheet = useRef<SheetHandle>(null);
  const repairSheet = useRef<SheetHandle>(null);
  const checklistSheet = useRef<SheetHandle>(null);
  const attachSheet = useRef<SheetHandle>(null);
  const extensionCancelSheet = useRef<SheetHandle>(null);
  const attachTarget = useRef<{ orderId: string; itemId: string } | null>(null);
  const openAttachSheet = (orderId: string, itemId: string) => {
    attachTarget.current = { orderId, itemId };
    attachSheet.current?.open();
  };
  useEffect(() => {
    if (checklistRequiredError) checklistSheet.current?.open();
  }, [checklistRequiredError]);

  const hasAttemptedChecklistSubmission = checklistValidationOrderId === selectedOrderId;
  const hasAttemptedInspectionReview = inspectionValidationOrderId === selectedOrderId;

  const centerFocusedExecutionCard = useCallback(() => {
    const scroll = detailScrollRef.current;
    const layout = focusedExecutionCardLayoutRef.current;
    const viewportHeight = detailViewportHeightRef.current;
    if (!scroll || !layout || viewportHeight <= 0) return;

    scroll.scrollTo({
      y: Math.max(
        0,
        executionDetailCardTopRef.current + layout.y + (layout.height - viewportHeight) / 2,
      ),
      animated: true,
    });
  }, []);

  const focusExecutionCard = useCallback(
    (layout: { y: number; height: number } | null) => {
      focusedExecutionCardLayoutRef.current = layout;
      if (layout && keyboardVisibleRef.current) {
        requestAnimationFrame(() => centerFocusedExecutionCard());
      }
    },
    [centerFocusedExecutionCard],
  );

  useEffect(() => {
    const keyboardDidShow = Keyboard.addListener("keyboardDidShow", () => {
      keyboardVisibleRef.current = true;
      setKeyboardVisible(true);
      requestAnimationFrame(() => centerFocusedExecutionCard());
    });
    const keyboardDidHide = Keyboard.addListener("keyboardDidHide", () => {
      keyboardVisibleRef.current = false;
      focusedExecutionCardLayoutRef.current = null;
      setKeyboardVisible(false);
    });

    return () => {
      keyboardDidShow.remove();
      keyboardDidHide.remove();
    };
  }, [centerFocusedExecutionCard]);

  const closeOrder = () => navigation.goBack();

  const refreshWorkOrders = () => {
    if (isLoading || pullRefreshing) return;
    setPullRefreshing(true);
    const reloadFromCache = () => setReloadVersion((version) => version + 1);
    if (syncService) {
      void syncService.sync()
        .then(result => {
          if (result.status === "offline") notify({ kind: "queued", title: "You're offline", sub: "Showing the copy saved on this phone." });
        })
        .catch(() => notify({ kind: "err", title: "Couldn't refresh", sub: "Showing the copy saved on this phone. Pull down to try again." }))
        .finally(reloadFromCache);
    } else {
      reloadFromCache();
    }
  };

  const refreshControl = <RefreshControl refreshing={pullRefreshing} onRefresh={refreshWorkOrders} colors={[ui.navy]} tintColor={ui.navy} />;

  useEffect(() => {
    let mounted = true;

    async function loadWorkOrders(): Promise<void> {
      setIsLoading(true);
      try {
        // The list already synced; the work order reads the cache (pull down syncs again).
        const cached = await loadWorkOrdersFromCache();
        const removed = await queuedPhotoRemovals(await getDatabase());
        const converted = removed.size ? cached.map((order) => ({ ...order, partDetails: withoutPhotos(order.partDetails, removed) })) : cached;
        if (!mounted) return;
        setWorkOrders(converted);
        const target = converted.find(
          (order) => order.id === selectedOrderId && canOpenWorkOrder(order, accessRole, user.id),
        );
        if (!target && reloadVersion === 0) {
          notify({ kind: "refused", title: "Work order unavailable", sub: "It may have been removed or reassigned. Refresh your work orders and try again." });
          navigation.goBack();
        }
      } catch (error) {
        console.error("[WorkOrderDetailScreen] Failed to load the work order", error);
        if (mounted && reloadVersion === 0) {
          notify({ kind: "err", title: "Couldn't open the work order", sub: "Check your connection and try again." });
          navigation.goBack();
        }
      } finally {
        if (mounted) {
          setIsLoading(false);
          setPullRefreshing(false);
        }
      }
    }

    void loadWorkOrders();
    return () => {
      mounted = false;
    };
    // navigation is stable for the screen's life; the id never changes for one screen
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [accessRole, user.id, reloadVersion]);

  const checklistOrder = workOrders.find(
    (order) => order.id === selectedOrderId,
  );

  useEffect(() => {
    if (!selectedOrderId) {
      return;
    }

    let mounted = true;

    async function loadExecutionItemsForSelectedOrder(): Promise<void> {
      try {
        const db = await getDatabase();
        const checklistRepo = new ChecklistRepository(db);
        const currentOrder = checklistOrder;

        if (!currentOrder) {
          return;
        }

        const resolvedTemplate = await resolveChecklistTemplate(
          checklistRepo,
          currentOrder.checklistTemplateId,
          currentOrder.checklistTemplateId ? currentOrder.maintenanceType : null,
        );

        if (!mounted) {
          return;
        }

        const assignedExecutionItems = buildExecutionItems(
          resolvedTemplate.templateItems,
        );
        const savedProgress = parseWorkOrderProgress(
          currentOrder.workOrderProgress,
          assignedExecutionItems,
        );
        const returnedItemIds = Array.isArray(
          savedProgress.mechanicReturnedItemIds,
        )
          ? new Set(savedProgress.mechanicReturnedItemIds)
          : null;
        const executionItems = returnedItemIds
          ? assignedExecutionItems.filter((item) => returnedItemIds.has(item.id))
          : assignedExecutionItems;

        setWorkOrders((current) =>
          current.map((order) => {
            if (order.id !== selectedOrderId) {
              return order;
            }

            const savedPartDetails = normalizePartDetailEntries(order.partDetails);
            const partDetails = executionItems.reduce<
              Record<string, PartDetailEntry>
            >(
              (accumulator, item) => ({
                ...accumulator,
                [item.id]:
                  returnedItemIds
                    ? createDefaultPartDetailEntry()
                    : savedPartDetails[item.id] ?? createDefaultPartDetailEntry(),
              }),
              {},
            );

            return {
              ...order,
              executionItems: reconcileExecutionItems(
                executionItems,
                savedProgress.executionItems,
              ),
              partDetails,
              inspectionItems: reconcileInspectionItems(
                reconcileExecutionItems(executionItems, savedProgress.executionItems),
                savedProgress.inspectionItems,
              ),
              workOrderProgress: currentOrder.workOrderProgress,
            };
          }),
        );
      } catch (error) {
        console.error(
          "[WorkOrderScreen] Failed to load checklist items for selected work order",
          error,
        );
      }
    }

    loadExecutionItemsForSelectedOrder();

    return () => {
      mounted = false;
    };
    // Depend on the order data used to build the checklist, not the full order
    // list; applying the loaded checklist also updates workOrders.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [
    selectedOrderId,
    checklistOrder?.workOrderProgress,
    checklistOrder?.checklistTemplateId,
    checklistOrder?.maintenanceType,
  ]);

  const selectedOrderRecord =
    workOrders.find((order) => order.id === selectedOrderId) ?? null;
  // Older/offline work-order progress may not contain collections added in a
  // newer app version. Normalize at the selection boundary before rendering.
  const selectedOrder = selectedOrderRecord
    ? {
        ...selectedOrderRecord,
        executionItems: Array.isArray(selectedOrderRecord.executionItems)
          ? selectedOrderRecord.executionItems
          : [],
        partDetails: normalizePartDetailEntries(selectedOrderRecord.partDetails),
        inspectionItems: Array.isArray(selectedOrderRecord.inspectionItems)
          ? selectedOrderRecord.inspectionItems
          : [],
        scheduleDetails: Array.isArray(selectedOrderRecord.scheduleDetails)
          ? selectedOrderRecord.scheduleDetails
          : [],
      }
    : null;

  const partNameSuggestions = useMemo(() => {
    const names = new Set<string>();
    workOrders.forEach((order) => {
      if (order.id === selectedOrderId) return;
      Object.values(order.partDetails).forEach((entry) => {
        const name = entry.partsUsed.trim();
        if (name) names.add(name);
      });
    });
    return [...names].sort((left, right) => left.localeCompare(right));
  }, [selectedOrderId, workOrders]);

  /** Deletes on the server what was removed here; a refused one comes back. */
  const sendRemovals = async (orderId?: string) => {
    const refused = await sendPhotoRemovals(await getDatabase(), (id, photo) => new AuthService(API_BASE_URL).deleteMaintenanceAttachment(id, photo), { orderId });
    if (!refused.length) return;
    notify({ kind: "refused", title: "Photo not removed", sub: "This work order no longer takes changes to its photos." });
    setReloadVersion((version) => version + 1);
  };

  const persistWorkOrder = (order: WorkOrder, _status?: string, action = "SAVE") => {
    const partDetails = normalizePartDetailEntries(order.partDetails);
    const partsCost = calculateWorkOrderPartsCost({ ...order, partDetails });
    const laborCost = Number(order.laborCost);
    const totalCost = Number.isFinite(laborCost) && laborCost >= 0
      ? Math.round((partsCost + laborCost + Number.EPSILON) * 100) / 100
      : null;
    const progress = {
      executionItems: Array.isArray(order.executionItems) ? order.executionItems : [], partDetails,
      inspectionItems: Array.isArray(order.inspectionItems) ? order.inspectionItems : [], chiefMechanic: order.chiefMechanic,
      maintenanceRemarks: order.maintenanceRemarks, inspectorRemarks: order.inspectorRemarks,
      maintenanceClass: order.maintenanceClass,
      serviceOdometerReading: order.serviceOdometerReading,
      laborCost: order.laborCost,
      rejectionRemarks: order.rejectionRemarks, approvalStatus: order.approvalStatus,
      mechanicSubmitted: order.mechanicSubmitted, workflowStatus: order.status, action,
      ...(order.mechanicReturnedItemIds !== undefined
        ? { mechanicReturnedItemIds: order.mechanicReturnedItemIds }
        : {}),
      partsCost,
      totalCost,
    };
    const revision = (progressRevision.current.get(order.id) ?? 0) + 1;
    progressRevision.current.set(order.id, revision);
    const pendingProgress = {
      ...progress,
      _syncPending: true,
      _localRevision: revision,
    };
    const pendingProgressJson = JSON.stringify(pendingProgress);
    // Keep the in-memory work-order snapshot in step with its local save. The
    // checklist reload on re-entry reads this field to restore item statuses.
    setWorkOrders((current) =>
      current.map((item) =>
        item.id === order.id
          ? { ...item, partsCost, totalCost, workOrderProgress: pendingProgressJson }
          : item,
      ),
    );
    const localSave = localSaveQueue.current.catch(() => undefined).then(async () => {
      const db = await getDatabase();
      await new MaintenanceRepository(db).updateWorkOrderProgress(
        order.id,
        pendingProgressJson,
      );
    });
    localSaveQueue.current = localSave;
    const pending = saveQueue.current.catch(() => undefined).then(async () => {
      await localSave;
      // A submit closes the photos, so the ones just removed go first
      if (action !== "SAVE") await sendRemovals(order.id).catch(() => undefined);
      const result = await new AuthService(API_BASE_URL).updateMaintenanceProgress(order.id, progress);
      const repairReferralSnapshot =
        result.repairReferral === undefined
          ? undefined
          : result.repairReferral === null
            ? null
            : JSON.stringify(result.repairReferral);
      const db = await getDatabase();
      if (progressRevision.current.get(order.id) === revision) {
        await new MaintenanceRepository(db).updateWorkOrderProgress(
          order.id,
          JSON.stringify({ ...result.workOrderProgress, _syncPending: false }),
          result.status,
          repairReferralSnapshot,
        );
        if (result.repairReferral !== undefined) {
          setWorkOrders((current) =>
            current.map((item) =>
              item.id === order.id
                ? { ...item, repairReferral: result.repairReferral ?? null }
                : item,
            ),
          );
        }
      }
      syncWarningShown.current = false;
      return result;
    });
    saveQueue.current = pending;
    if (action === "SAVE") void pending.catch(() => {
      if (syncWarningShown.current) return;
      syncWarningShown.current = true;
      notify({ kind: "queued", title: "Saved on this phone", sub: "It syncs when you're back online." });
    });
    return pending;
  };

  const performWorkflowAction = async (action: string) => {
    if (!selectedOrder || actionInFlight.current) return;
    if (action === "APPROVE") {
      const laborCost = selectedOrder.laborCost;
      if (laborCost == null || !Number.isFinite(Number(laborCost)) || Number(laborCost) < 0) {
        setActiveStep("inspection");
        haptic.warning();
        showToast("Labor cost required", {
          description: "The Chief Mechanic must enter a valid labor cost before completing this work order.",
        });
        return;
      }
    }
    if (action === "START" && !isWorkOrderStartDateReached(selectedOrder.startDate)) {
      haptic.warning();
      notify({ kind: "refused", title: "Not ready to start", sub: selectedOrder.startDate
          ? `It can be started on ${formatReadableDate(selectedOrder.startDate)}.`
          : "It has no scheduled start date. Ask Operations to update its schedule." });
      return;
    }
    if (
      action === "START" &&
      selectedOrder.scheduleTriggerType === "ODOMETER" &&
      (selectedOrder.currentVehicleOdometer == null ||
        selectedOrder.scheduleDueOdometer == null ||
        selectedOrder.currentVehicleOdometer < selectedOrder.scheduleDueOdometer)
    ) {
      const current = selectedOrder.currentVehicleOdometer;
      const due = selectedOrder.scheduleDueOdometer;
      haptic.warning();
      notify({
        kind: "refused",
        title: "Odometer threshold not reached",
        sub: current == null || due == null
          ? "Current and due odometer readings are required before this work order can start. Refresh the schedule or ask Operations to update the readings."
          : `This work order stays queued until ${due.toLocaleString()} km. Current odometer: ${current.toLocaleString()} km.`,
      });
      return;
    }
    if (
      action === "SUBMIT" &&
      (!Number.isSafeInteger(selectedOrder.serviceOdometerReading) ||
        selectedOrder.serviceOdometerReading == null ||
        selectedOrder.serviceOdometerReading <= 0)
    ) {
      setChecklistValidationOrderId(selectedOrder.id);
      setActiveStep("details");
      haptic.warning();
      notify({
        kind: "refused",
        title: "Service odometer required",
        sub: "Enter a positive whole-number reading before sending this work order for review.",
      });
      return;
    }
    if (
      action === "SUBMIT" &&
      selectedOrder.currentVehicleOdometer != null &&
      selectedOrder.serviceOdometerReading! < selectedOrder.currentVehicleOdometer
    ) {
      setChecklistValidationOrderId(selectedOrder.id);
      setActiveStep("details");
      haptic.warning();
      notify({
        kind: "refused",
        title: "Reading below current odometer",
        sub: `Enter at least ${selectedOrder.currentVehicleOdometer.toLocaleString()} km, the vehicle's current odometer reading.`,
      });
      return;
    }
    if (action === "START" || action === "SUBMIT") {
      const error =
        action === "START"
          ? selectedOrder.executionItems.length === 0
            ? "No assigned checklist items are available. Refresh the work order or ask Operations to assign a checklist."
            : null
          : getChecklistSubmissionError(selectedOrder.executionItems);
      const evidenceError = action === "SUBMIT"
        ? getRequiredPhotoSubmissionError(
            selectedOrder.executionItems,
            Object.fromEntries(Object.entries(selectedOrder.partDetails).map(([id, entry]) => [id, {
              attachments: entry.attachments,
            }])),
          )
        : null;
      if (error || evidenceError) {
        setChecklistValidationOrderId(selectedOrder.id);
        setActivePartSuggestionItemId(null);
        setActiveStep(evidenceError ? "parts" : "execution");
        setChecklistRequiredError(error ?? evidenceError);
        return;
      }
    }
    actionInFlight.current = true;
    setSavingAction(true);
    try {
      const result = action === "RESUME"
        ? await new AuthService(API_BASE_URL).updateMaintenanceProgress(
            selectedOrder.id,
            { action: "RESUME", workOrderProgress: {} },
          )
        : await persistWorkOrder(selectedOrder, undefined, action);
      const saved = parseWorkOrderProgress(
        JSON.stringify(result.workOrderProgress),
        selectedOrder.executionItems,
      );
      setWorkOrders((orders) => orders.map((order) => order.id === selectedOrder.id ? {
        ...order, ...saved, status: saved.status ?? order.status,
        mechanicSubmitted: saved.mechanicSubmitted ?? order.mechanicSubmitted,
        approvalStatus: saved.approvalStatus ?? order.approvalStatus,
        repairReferral: result.repairReferral === undefined
          ? order.repairReferral
          : result.repairReferral,
      } : order));
      if (action === "REPAIR") {
        const referral = result.repairReferral;
        if (referral?.status === "FAILED") haptic.warning();
        else haptic.success();
        notify({ kind: (referral?.status === "FAILED" ? "err" : "ok"), title: referral?.status === "FAILED" ? "Couldn't reach VRMS" : "Repair referral updated", sub: repairReferralSubmissionMessage(referral) });
      } else if (action === "RESUME") {
        haptic.success();
        notify({ kind: "ok", title: "Work resumed", sub: "Your saved maintenance progress is ready to continue." });
      } else if (action === "START") {
        haptic.success();
        notify({ kind: "ok", title: "Work started" });
      } else {
        haptic.success();
        notify({ kind: "ok", title: action === "SUBMIT" ? "Sent to the chief for review" : action === "APPROVE" ? "Work order completed" : "Returned to the mechanic", sub: action === "SUBMIT" ? "It waits for the chief mechanic's approval." : undefined });
      }
      if (action !== "START" && action !== "REPAIR" && action !== "RESUME") {
        closeOrder();
      }
    } catch (error) {
      const response = (error as { response?: { data?: { message?: string | string[] } } }).response;
      const message = response?.data?.message;
      const detail = Array.isArray(message)
        ? message.join("\n")
        : message || "Check your connection, refresh the work order and try again.";
      const vehicleRepairConflict = (action === "START" || action === "RESUME") && /VRMS repair|marked Under Repair|repair is open/i.test(detail);
      haptic.warning();
      notify({
        kind: "refused",
        title: vehicleRepairConflict ? "Vehicle under repair" : "Status not updated",
        sub: detail,
      });
    } finally {
      actionInFlight.current = false;
      setSavingAction(false);
    }
  };

  const updateWorkOrder = (
    orderId: string,
    update: (order: WorkOrder) => WorkOrder,
  ) => {
    const order = workOrders.find((item) => item.id === orderId);
    if (!order) return;
    if (
      accessRole === "mechanic" &&
      (order.mechanicSubmitted ||
        order.approvalStatus === "Verified" ||
        order.status === "Done" || order.status === "Completed") &&
      order.approvalStatus !== "Rejected"
    ) {
      return;
    }
    if (savingAction || (isMechanicRole && order.status !== "In Progress")) return;
    const normalizedOrder = {
      ...order,
      executionItems: Array.isArray(order.executionItems) ? order.executionItems : [],
      partDetails: normalizePartDetailEntries(order.partDetails),
      inspectionItems: Array.isArray(order.inspectionItems) ? order.inspectionItems : [],
      scheduleDetails: Array.isArray(order.scheduleDetails) ? order.scheduleDetails : [],
    };
    const updatedOrder = update(normalizedOrder);
    setWorkOrders((current) =>
      current.map((item) => (item.id === orderId ? updatedOrder : item)),
    );
    persistWorkOrder(
      updatedOrder,
      updatedOrder.status === "Done"
        ? "COMPLETED"
        : updatedOrder.status === "For Verification"
          ? "IN_PROGRESS"
          : undefined,
    );
  };

  useEffect(() => {
    if (!selectedOrderId) return;
    detailScrollRef.current?.scrollTo({ y: 0, animated: false });
  }, [activeStep, selectedOrderId]);

  const updateExecutionStatus = (
    orderId: string,
    itemId: string,
    status: ExecutionItem["status"],
  ) => {
    updateWorkOrder(orderId, (order) => ({
      ...order,
      executionItems: order.executionItems.map((item) =>
        item.id === itemId ? { ...item, status } : item,
      ),
      inspectionItems: order.inspectionItems.length
        ? order.inspectionItems
        : buildInspectionItems(order.executionItems),
    }));
  };

  const updateExecutionNote = (
    orderId: string,
    itemId: string,
    note: string,
  ) => {
    updateWorkOrder(orderId, (order) => ({
      ...order,
      executionItems: order.executionItems.map((item) =>
        item.id === itemId ? { ...item, note } : item,
      ),
    }));
  };

  const updateExecutionMeasurement = (orderId: string, itemId: string, measurementValue: string) => {
    updateWorkOrder(orderId, (order) => ({
      ...order,
      executionItems: order.executionItems.map((item) =>
        item.id === itemId ? { ...item, measurementValue } : item,
      ),
    }));
  };

  const updateInspectionStatus = (
    orderId: string,
    itemId: string,
    status: InspectionItem["status"],
  ) => {
    updateWorkOrder(orderId, (order) => {
      const inspectionItems = order.inspectionItems.map((item) =>
        item.id === itemId ? { ...item, status } : item,
      );
      return {
        ...order,
        inspectionItems,
        approvalStatus: getAutomaticInspectionRemark(inspectionItems),
        maintenanceClass: inspectionItems.some((item) => item.status === "fail")
          ? "REPAIR"
          : "PREVENTIVE",
      };
    });
  };

  const updateInspectionNote = (
    orderId: string,
    itemId: string,
    note: string,
  ) => {
    updateWorkOrder(orderId, (order) => ({
      ...order,
      inspectionItems: order.inspectionItems.map((item) =>
        item.id === itemId ? { ...item, note } : item,
      ),
    }));
  };

  const updateInspectorRemarks = (orderId: string, remarks: string) => {
    updateWorkOrder(orderId, (order) => ({
      ...order,
      inspectorRemarks: remarks,
    }));
  };

  const updateMaintenanceRemarks = (orderId: string, remarks: string) => {
    updateWorkOrder(orderId, (order) => ({
      ...order,
      maintenanceRemarks: remarks,
    }));
  };

  const updateLaborCost = (orderId: string, rawValue: string) => {
    const normalized = normalizeNumericEntry(rawValue, 2);
    const parsed = normalized.trim() === "" || normalized === "." ? null : Number(normalized);
    updateWorkOrder(orderId, (order) => ({
      ...order,
      laborCost: parsed !== null && Number.isFinite(parsed) && parsed >= 0 ? parsed : null,
    }));
  };

  const updateServiceOdometer = (orderId: string, rawValue: string) => {
    const normalized = normalizeNumericEntry(rawValue);
    const parsed = normalized.trim() === "" ? null : Number(normalized);
    updateWorkOrder(orderId, (order) => ({
      ...order,
      serviceOdometerReading: parsed !== null && Number.isSafeInteger(parsed) && parsed > 0 ? parsed : null,
    }));
  };

  const updatePartDetailField = (
    orderId: string,
    itemId: string,
    field: keyof PartDetailEntry,
    value: string,
  ) => {
    if (
      !isChiefMechanicRole ||
      !selectedOrder ||
      selectedOrder.id !== orderId ||
      selectedOrder.chiefMechanicId !== user.id ||
      !selectedOrder.mechanicSubmitted
    ) return;
    updateWorkOrder(orderId, (order) => ({
      ...order,
      partDetails: {
        ...order.partDetails,
        [itemId]: {
          ...order.partDetails[itemId],
          [field]: value,
        },
      },
    }));
  };

  const appendAttachmentsToItem = async (
    orderId: string,
    itemId: string,
    attachments: PartDetailEntry["attachments"],
  ) => {
    const order = workOrders.find((item) => item.id === orderId);
    if (!order || attachments.length === 0) return;
    const existing = normalizePartDetailEntries({ [itemId]: order.partDetails[itemId] })[itemId] ?? createDefaultPartDetailEntry();
    const updatedOrder = {
      ...order,
      partDetails: {
        ...order.partDetails,
        [itemId]: {
          ...existing,
          attachments: attachments.reduce(
            (current, attachment) => mergeUploadedAttachments(current, attachment),
            existing.attachments,
          ),
          attachmentName: "",
        },
      },
    };
    setWorkOrders((current) => current.map((item) => item.id === orderId ? updatedOrder : item));
    // Save the server-returned attachment IDs and storage names into the work-order
    // progress before the mechanic can submit it for web review.
    await persistWorkOrder(updatedOrder);
  };

  const viewAttachment = async (orderId: string, attachment: PartDetailEntry["attachments"][number], onRemove?: () => void) => {
    try {
      const extension = attachment.name.match(/\.[a-z0-9]+$/i)?.[0] ?? "";
      const localFile = new File(attachmentCacheDirectory(), `${attachment.id}${extension}`);
      // Opened before: the copy on the phone also works offline
      if (!localFile.exists) {
        const fileBytes = await new AuthService(API_BASE_URL).downloadMaintenanceAttachment(orderId, attachment.id);
        localFile.create({ intermediates: true, overwrite: true });
        localFile.write(fileBytes);
      }
      const isImage = attachment.contentType?.startsWith("image/") ||
        /\.(avif|gif|jpe?g|png|webp)$/i.test(attachment.name);
      if (isImage) {
        setPreview({ uri: localFile.uri, onRemove });
        return;
      }
      // Android external viewers cannot access an app-private file:// URI.
      const openUri = Platform.OS === "android" ? localFile.contentUri : localFile.uri;
      await Linking.openURL(openUri);
    } catch (error) {
      notify({ kind: "err", title: "Couldn't open the photo", sub: error instanceof Error ? error.message : undefined });
    }
  };

  // B5: gone at once, with Undo; the server's delete waits until Undo has passed
  const removeAttachment = async (orderId: string, itemId: string, attachment: PartDetailEntry["attachments"][number]) => {
    setPreview(null);
    const setPhotos = (change: (photos: PartDetailEntry["attachments"]) => PartDetailEntry["attachments"]) =>
      setWorkOrders((orders) => orders.map((order) => {
        const entry = order.id === orderId ? order.partDetails[itemId] : undefined;
        return entry ? { ...order, partDetails: { ...order.partDetails, [itemId]: { ...entry, attachments: change(entry.attachments) } } } : order;
      }));
    try {
      const db = await getDatabase();
      await queuePhotoRemoval(db, orderId, attachment.id);
      setPhotos((photos) => photos.filter((file) => file.id !== attachment.id));
      const timer = setTimeout(() => void sendRemovals().catch(() => undefined), REMOVE_AFTER_MS);
      notify({
        kind: "ok",
        title: "Photo removed",
        duration: UNDO_MS,
        action: {
          label: "Undo",
          onPress: () => {
            clearTimeout(timer);
            void cancelPhotoRemoval(db, attachment.id)
              .then((kept) => {
                // A submit sent the delete before the Undo
                if (!kept) return void notify({ kind: "refused", title: "The photo is already removed" });
                setPhotos((photos) => (photos.some((file) => file.id === attachment.id) ? photos : [...photos, attachment]));
              })
              .catch(() => notify({ kind: "err", title: "Couldn't undo" }));
          },
        },
      });
    } catch {
      notify({ kind: "err", title: "Couldn't remove the photo", sub: "Try again." });
    }
  };

  const addAttachmentToItem = async (orderId: string, itemId: string, source: "gallery" | "camera" | "files") => {
    const order = workOrders.find((item) => item.id === orderId);
    if (!order) return;

    const currentEntry = normalizePartDetailEntries({ [itemId]: order.partDetails[itemId] })[itemId] ?? {
      partsUsed: "",
      quantity: "",
      materialCost: "",
      attachments: [],
      attachmentName: "",
    };

    if (currentEntry.attachments.length >= 5) {
      notify({ kind: "refused", title: "Photo limit reached", sub: "You can add up to 5 photos per item." });
      return;
    }

    const pickMedia = async () => {
      const permissionResult =
        await ImagePicker.requestMediaLibraryPermissionsAsync();
      if (!permissionResult.granted) {
        notify({ kind: "refused", title: "Photos are blocked", sub: "Allow access to your photos in the phone's settings." });
        return null;
      }

      return ImagePicker.launchImageLibraryAsync({
        mediaTypes: ["images"],
        allowsEditing: false,
        allowsMultipleSelection: true,
        selectionLimit: Math.max(1, 5 - currentEntry.attachments.length),
        quality: 0.8,
      });
    };

    const takePhoto = async () => {
      const permissionResult =
        await ImagePicker.requestCameraPermissionsAsync();
      if (!permissionResult.granted) {
        notify({ kind: "refused", title: "The camera is blocked", sub: "Allow camera access in the phone's settings." });
        return null;
      }

      return ImagePicker.launchCameraAsync({
        allowsEditing: false,
        quality: 0.8,
      });
    };

    const pickFile = async () => {
      const result = await DocumentPicker.getDocumentAsync({
        type: ["image/jpeg", "image/png"],
        copyToCacheDirectory: true,
        multiple: true,
      });

      if ("canceled" in result && result.canceled) {
        return null;
      }

      return result;
    };

    const uploadFile = async (
      uri: string,
      name: string,
      type: string,
    ): Promise<PartDetailEntry["attachments"][number] | null> => {
      try {
        await saveQueue.current.catch(() => undefined);
        const uploaded = await new AuthService(API_BASE_URL).uploadMaintenanceAttachment(
          orderId, itemId, { uri, name, type },
        );
        if (!uploaded.id || !uploaded.storageName) {
          throw new Error("The server did not confirm that it stored this attachment.");
        }
        return uploaded;
      } catch (error) {
        notify({
          kind: "err",
          title: "Couldn't upload the photo",
          sub: getApiErrorMessage(error, "Try again when you're online."),
        });
        return null;
      }
    };

    const uploadPickedFiles = async (
      files: { uri: string; name: string; type: string; size?: number }[],
    ) => {
      const remainingSlots = 5 - currentEntry.attachments.length;
      if (files.length > remainingSlots) {
        notify({ kind: "refused", title: "Photo limit reached", sub: `Pick up to ${remainingSlots} more for this item.` });
        return;
      }

      const uploadedAttachments: PartDetailEntry["attachments"] = [];
      for (const file of files) {
        const extension = file.name.split(".").pop()?.toLowerCase();
        const mimeType = file.type.toLowerCase().split(";")[0].trim();
        const supportedMimeType = mimeType === "image/jpeg" || mimeType === "image/jpg"
          ? "image/jpeg"
          : mimeType === "image/png"
            ? "image/png"
            : null;
        const supportedExtension = extension === "jpg" || extension === "jpeg"
          ? "image/jpeg"
          : extension === "png"
            ? "image/png"
            : null;
        const normalizedType = supportedMimeType ?? (mimeType === "" || mimeType === "application/octet-stream" ? supportedExtension : null);
        if (!normalizedType) {
          notify({ kind: "refused", title: "Skipped a file", sub: `${file.name} isn't a JPG or PNG image.` });
          continue;
        }
        if (file.size !== undefined && file.size > 5 * 1024 * 1024) {
          notify({ kind: "refused", title: "Skipped a file", sub: `${file.name} is larger than 5 MB.` });
          continue;
        }
        const uploaded = await uploadFile(file.uri, file.name, normalizedType);
        if (uploaded) uploadedAttachments.push(uploaded);
      }
      if (uploadedAttachments.length > 0) {
        try {
          await appendAttachmentsToItem(orderId, itemId, uploadedAttachments);
          showToast("Photo saved", {
            description: uploadedAttachments.length === 1
              ? "The photo is stored with this work order and available for web review."
              : "The photos are stored with this work order and available for web review.",
          });
        } catch (error) {
          showToast("Photo uploaded; work order sync pending", {
            description: error instanceof Error ? error.message : "The server attachment is saved, and its work-order reference will retry from this phone.",
          });
        }
      }
    };

    if (source === "gallery") {
      const result = await pickMedia();
      if (!result || result.canceled) return;
      await uploadPickedFiles((result.assets ?? []).map((asset, index) => ({
        uri: asset.uri,
        name: asset.fileName ?? `Gallery attachment ${index + 1}.jpg`,
        type: asset.mimeType ?? "image/jpeg",
        size: asset.fileSize,
      })));
    } else if (source === "camera") {
      const result = await takePhoto();
      if (!result || result.canceled) return;
      const asset = result.assets?.[0];
      if (!asset) return;
      const fileSizeMb = (asset.fileSize ?? 0) / (1024 * 1024);
      if (fileSizeMb > 5) {
        notify({ kind: "refused", title: "That photo is too big", sub: "Each photo must be 5 MB or less." });
        return;
      }
      await uploadPickedFiles([{
        uri: asset.uri,
        name: asset.fileName ?? "Camera photo.jpg",
        type: asset.mimeType ?? "image/jpeg",
        size: asset.fileSize,
      }]);
    } else {
      const result = await pickFile();
      if (!result) return;
      await uploadPickedFiles((result.assets ?? []).map((asset) => ({
        uri: asset.uri,
        name: asset.name,
        type: asset.mimeType ?? "application/octet-stream",
        size: asset.size,
      })));
    }
  };

  const isMechanicRole = accessRole === "mechanic";
  const isChiefMechanicRole = accessRole === "chiefMechanic";

  const loadExtensionHistory = async (scheduleId: string) => {
    const requestId = ++extensionHistoryRequestId.current;
    setExtensionHistoryLoading(true);
    setExtensionHistoryError(null);
    setExtensionSuccessMessage(null);
    try {
      const history = await new AuthService(API_BASE_URL)
        .getMaintenanceScheduleExtensionHistory(scheduleId);
      if (requestId === extensionHistoryRequestId.current) {
        setExtensionHistory(history);
      }
    } catch (error) {
      if (requestId === extensionHistoryRequestId.current) {
        setExtensionHistoryError(
          getApiErrorMessage(error, "Unable to load extension history."),
        );
      }
    } finally {
      if (requestId === extensionHistoryRequestId.current) {
        setExtensionHistoryLoading(false);
      }
    }
  };

  const toggleExtensionPanel = () => {
    if (extensionPanelOpen) {
      setExtensionPanelOpen(false);
      return;
    }
    setExtensionPanelOpen(true);
    if (selectedOrder && !extensionHistory && !extensionHistoryLoading) {
      void loadExtensionHistory(selectedOrder.id);
    }
  };

  const submitExtensionRequest = async () => {
    if (!selectedOrder || !extensionHistory) return;
    const reason = extensionReason.trim();
    if (!reason || reason.length > 2000) {
      setExtensionHistoryError("Enter a request reason of 1 to 2000 characters.");
      return;
    }
    if (
      extensionHistory.requests.length >= 2 ||
      extensionHistory.requests.some((request) => request.reviewStatus === "PENDING")
    ) {
      setExtensionHistoryError("This schedule has no extension requests available.");
      return;
    }

    const requestId = extensionHistoryRequestId.current;
    setExtensionSubmitting(true);
    setExtensionHistoryError(null);
    setExtensionSuccessMessage(null);
    try {
      const created: CreatedMaintenanceScheduleExtension =
        await new AuthService(API_BASE_URL).requestMaintenanceScheduleExtension(
          selectedOrder.id,
          { reason },
        );
      if (requestId !== extensionHistoryRequestId.current) return;
      const newRequest: MaintenanceScheduleExtensionRequest = {
        ...created,
        reviewedByName: null,
        reviewReason: null,
        reviewedAt: null,
      };
      setExtensionHistory((current) =>
        current
          ? { ...current, requests: [newRequest, ...current.requests] }
          : current,
      );
      setExtensionReason("");
      setExtensionSuccessMessage("Request sent to Operations for review.");
    } catch (error) {
      if (requestId === extensionHistoryRequestId.current) {
        setExtensionHistoryError(
          getApiErrorMessage(error, "Unable to submit the extension request."),
        );
      }
    } finally {
      if (requestId === extensionHistoryRequestId.current) {
        setExtensionSubmitting(false);
      }
    }
  };

  const confirmExtensionCancellation = async () => {
    const target = extensionCancellationTarget;
    if (!target) return;
    setExtensionSubmitting(true);
    setExtensionHistoryError(null);
    setExtensionSuccessMessage(null);
    try {
      const cancelled = await new AuthService(API_BASE_URL)
        .cancelMaintenanceScheduleExtension(target.scheduleId, target.request.id);
      setExtensionHistory((current) => current
        ? {
            ...current,
            requests: current.requests.map((request) =>
              request.id === cancelled.id ? { ...request, ...cancelled } : request,
            ),
          }
        : current);
      setExtensionSuccessMessage("Extension request cancelled.");
      setExtensionCancellationTarget(null);
      extensionCancelSheet.current?.close();
    } catch (error) {
      setExtensionHistoryError(
        getApiErrorMessage(error, "Unable to cancel the extension request."),
      );
      setExtensionCancellationTarget(null);
      extensionCancelSheet.current?.close();
    } finally {
      setExtensionSubmitting(false);
    }
  };

  const canChiefReviewSelectedOrder = Boolean(isChiefMechanicRole && selectedOrder &&
    selectedOrder.chiefMechanicId === user.id && selectedOrder.mechanicSubmitted &&
    isAwaitingChiefReview(selectedOrder, user.id));
  const visibleSteps = [
    { key: "details" as StepKey, label: "Details" },
    ...(isMechanicRole
      ? [{ key: "execution" as StepKey, label: "Checklist" }]
      : selectedOrder
        ? [
            { key: "execution" as StepKey, label: "Progress" },
            ...(canChiefReviewSelectedOrder
              ? [{ key: "inspection" as StepKey, label: "Inspection" }]
              : []),
          ]
        : []),
  ];

  const exportPDF = async () => {
    if (!selectedOrder || isExportingPDF) return;
    setIsExportingPDF(true);
    setPdfExportModal({ status: "preparing" });
    try {
      const html = buildWorkOrderPdfHtml({
        number: selectedOrder.number,
        plate: selectedOrder.plate,
        maintenanceType: selectedOrder.maintenanceType,
        maintenanceClass: selectedOrder.maintenanceClass,
        status: selectedOrder.status,
        mechanic: selectedOrder.mechanic,
        template: selectedOrder.template,
        dateCreated: selectedOrder.dateCreated,
        startDate: selectedOrder.startDate
          ? formatReadableDate(selectedOrder.startDate)
          : null,
        serviceOdometerReading: selectedOrder.serviceOdometerReading,
        summary: selectedOrder.summary,
        partsCost: isMechanicRole ? null : calculateWorkOrderPartsCost(selectedOrder),
        laborCost: isMechanicRole ? null : selectedOrder.laborCost,
        totalCost: isMechanicRole
          ? null
          : Math.round((calculateWorkOrderPartsCost(selectedOrder) + (Number(selectedOrder.laborCost) || 0) + Number.EPSILON) * 100) / 100,
        showPartCostDetails: !isMechanicRole,
        scheduleDetails: selectedOrder.scheduleDetails,
        maintenanceRemarks: selectedOrder.maintenanceRemarks,
        rejectionRemarks: isMechanicRole ? selectedOrder.rejectionRemarks : "",
        executionItems: selectedOrder.executionItems,
        partDetails: isMechanicRole
          ? Object.fromEntries(Object.entries(selectedOrder.partDetails).map(([itemId, entry]) => [
              itemId,
              { attachments: entry.attachments },
            ]))
          : selectedOrder.partDetails,
      });

      if (Platform.OS === "web") {
        await Print.printAsync({ html });
        setPdfExportModal({ status: "print" });
        return;
      }

      const { base64, uri: generatedPdfUri } = await Print.printToFileAsync({
        html,
        base64: true,
      });
      if (!base64) {
        throw new Error("The work-order PDF could not be read after it was generated.");
      }

      const safeOrderNumber =
        selectedOrder.number.replace(/[^a-z0-9_-]/gi, "-") || "export";
      const generatedPdfId = new File(generatedPdfUri).name.replace(
        /\.pdf$/i,
        "",
      );
      const fileName = `work-order-${safeOrderNumber}-${generatedPdfId}.pdf`;

      if (Platform.OS === "android") {
        const storage = FileSystemLegacy.StorageAccessFramework;
        const saveToDirectory = async (directoryUri: string) => {
          const fileUri = await storage.createFileAsync(
            directoryUri,
            fileName.replace(/\.pdf$/i, ""),
            "application/pdf",
          );
          await storage.writeAsStringAsync(fileUri, base64, {
            encoding: FileSystemLegacy.EncodingType.Base64,
          });
        };

        let directoryUri = await SecureStore.getItemAsync(
          WORK_ORDER_PDF_DIRECTORY_KEY,
        );
        if (directoryUri) {
          try {
            await saveToDirectory(directoryUri);
          } catch (error) {
            console.warn(
              "[WorkOrderScreen] Saved PDF folder is no longer available; requesting access again",
              error,
            );
            await SecureStore.deleteItemAsync(WORK_ORDER_PDF_DIRECTORY_KEY);
            directoryUri = null;
          }
        }

        if (!directoryUri) {
          const permission =
            await storage.requestDirectoryPermissionsAsync(
              storage.getUriForDirectoryInRoot("Download"),
            );
          if (!permission.granted) {
              setPdfExportModal({ status: "cancelled" });
            return;
          }

          directoryUri = permission.directoryUri;
          await SecureStore.setItemAsync(
            WORK_ORDER_PDF_DIRECTORY_KEY,
            directoryUri,
          );
          await saveToDirectory(directoryUri);
        }
      } else {
        const savedPdf = new File(Paths.document, fileName);
        savedPdf.create({ intermediates: true });
        savedPdf.write(base64, { encoding: "base64" });
        if (!savedPdf.exists || savedPdf.size === 0) {
          throw new Error("The work-order PDF was not saved to device storage.");
        }
      }

      setPdfExportModal({
        status: "success",
        message:
          Platform.OS === "android"
            ? `Work order ${selectedOrder.number} was saved to the selected folder. Details and Execution are included.`
            : `Work order ${selectedOrder.number} was saved to this app's Documents folder, available in the Files app. Details and Execution are included.`,
      });
    } catch (error) {
      console.error("[WorkOrderScreen] Failed to export work-order PDF", error);
      setPdfExportModal({
        status: "error",
        message: getApiErrorMessage(
          error,
          "The work-order PDF could not be created. Please try again.",
        ),
      });
    } finally {
      setIsExportingPDF(false);
    }
  };

  const handleCompleteOrder = () => {
    if (isMechanicRole) void performWorkflowAction("SUBMIT");
  };

  const getInspectionActionLabel = (remark: InspectionRemark): string => {
    switch (remark) {
      case "Verified":
        return "Mark as completed";
      case "Rejected":
      case "Returned":
        return "Return to the mechanic";
      case "For Repair":
        return "Send to repair";
      default:
        return "Review inspection items";
    }
  };

  const handleInspectionAction = () => {
    if (!selectedOrder || !isChiefMechanicRole) return;
    const remark = getAutomaticInspectionRemark(selectedOrder.inspectionItems);
    if (remark === "Unverified") {
      setInspectionValidationOrderId(selectedOrder.id);
      haptic.warning();
      notify({
        kind: "refused",
        title: "Inspection incomplete",
        sub: selectedOrder.inspectionItems.length
          ? "Choose Pass, Failed, or Not Checked for every inspection item."
          : "There are no inspection items to review.",
      });
      return;
    }
    if (remark === "Verified") {
      if (selectedOrder.laborCost == null || !Number.isFinite(selectedOrder.laborCost) || selectedOrder.laborCost < 0) {
        setInspectionValidationOrderId(selectedOrder.id);
        haptic.warning();
        notify({
          kind: "refused",
          title: "Labor cost required",
          sub: "Enter a labor cost of zero or more before completing this work order.",
        });
        return;
      }
      const missingParts = selectedOrder.executionItems.filter((item) => {
        if (item.status !== "changed") return false;
        const entry = selectedOrder.partDetails[item.id];
        const unitPrice = Number(entry?.materialCost);
        const quantity = Number(entry?.quantity);
        return !entry?.partsUsed.trim() || !Number.isFinite(quantity) || quantity <= 0 ||
          !Number.isFinite(unitPrice) || unitPrice < 0;
      });
      if (missingParts.length) {
        setInspectionValidationOrderId(selectedOrder.id);
        haptic.warning();
        notify({
          kind: "refused",
          title: "Parts details incomplete",
          sub: `Enter the part, quantity, and unit price for: ${missingParts.map((item) => item.label).join(", ")}.`,
        });
        return;
      }
    }
    if (
      ["Rejected", "For Repair", "Returned"].includes(remark) &&
      !selectedOrder.inspectorRemarks.trim()
    ) {
      setInspectionValidationOrderId(selectedOrder.id);
      haptic.warning();
      notify({ kind: "refused", title: "Add remarks first", sub: "Say what needs fixing before it goes back to the mechanic." });
      return;
    }
    void performWorkflowAction(
      remark === "Verified"
        ? "APPROVE"
        : remark === "Returned"
          ? "RETURN"
          : remark === "Rejected"
            ? "REJECT"
            : "REPAIR",
    );
  };

  const inspectionDecisionLabel = (remark: InspectionRemark): string => {
    if (remark === "Verified") return "Inspection approved";
    if (remark === "Rejected" || remark === "For Repair" || remark === "Returned") {
      return "Inspection not approved";
    }
    return "";
  };

  const inspectionResultLabel = (remark: InspectionRemark): string => {
    const decision = inspectionDecisionLabel(remark);
    return decision ? `${remark} - ${decision}` : remark;
  };

  if (selectedOrder) {
    const canManuallyStart = ["Upcoming", "Due", "Overdue", "Rejected", "Returned", "For Repair"].includes(selectedOrder.status) &&
      !selectedOrder.mechanicSubmitted;
    const activeBlockers = findActiveWorkOrderBlockers(selectedOrder, workOrders);
    const queueBlocked = isStartBlockedByWorkOrderQueue({
      isMechanic: isMechanicRole,
      canStart: canManuallyStart,
      blockers: activeBlockers,
    });
    const repairHoldBlocked = selectedOrder.maintenanceRepairHold?.state === "BLOCKED";
    const repairHoldReady = selectedOrder.maintenanceRepairHold?.state === "READY_TO_RESUME";
    const repairStartBlocked = isStartBlockedByVehicleRepair({
      isMechanic: isMechanicRole,
      canStart: canManuallyStart,
      vehicleStatus: selectedOrder.vehicleStatus,
    });
    const repairBlocked = repairStartBlocked || repairHoldBlocked;
    const blockerSummary = formatQueueBlockerSummary(activeBlockers);
    const remainingBlockers = activeBlockers.length - Math.min(activeBlockers.length, 2);
    const startDateReached = isWorkOrderStartDateReached(selectedOrder.startDate);
    const dueOdometer = selectedOrder.scheduleDueOdometer;
    const currentOdometer = selectedOrder.currentVehicleOdometer;
    const odometerStartReady = selectedOrder.scheduleTriggerType !== "ODOMETER" ||
      (currentOdometer != null && dueOdometer != null && currentOdometer >= dueOdometer);
    const odometerStartBlockMessage = currentOdometer == null || dueOdometer == null
      ? "Current and due odometer readings are required before this work order can start. Refresh the schedule or ask Operations to update the readings."
      : `This work order stays queued until ${dueOdometer.toLocaleString()} km. Current odometer: ${currentOdometer.toLocaleString()} km.`;
    const mechanicOrderLocked =
      isMechanicRole &&
      (selectedOrder.status === "Cancelled" || (
        (selectedOrder.mechanicSubmitted ||
          selectedOrder.approvalStatus === "Verified" ||
          selectedOrder.status !== "In Progress") &&
        selectedOrder.approvalStatus !== "Rejected" &&
        !(selectedOrder.approvalStatus === "For Repair" && !selectedOrder.mechanicSubmitted)
      ));
    const repairHoldLocked = repairHoldBlocked || repairHoldReady;
    const canRemovePhotos = isMechanicRole && selectedOrder.assignedMechanicId === user.id && !mechanicOrderLocked && !repairHoldLocked;
    const executionReadOnly = isChiefMechanicRole || mechanicOrderLocked || repairHoldLocked;
    const canEditDetails = isMechanicRole && !selectedOrder.mechanicSubmitted && !mechanicOrderLocked && !repairHoldLocked;
    const recordedParts = selectedOrder.executionItems.flatMap((item) => {
      const entry = selectedOrder.partDetails[item.id];
      const hasPartDetails = (!isMechanicRole && item.status === "changed" && (
        (typeof entry?.partsUsed === "string" && entry.partsUsed.trim()) ||
        Boolean(entry?.attachments?.length)
      )) ||
        Boolean(entry?.attachments?.length);
      return hasPartDetails
        ? [{ item, entry }]
        : [];
    });
    const isAssignedMechanic =
      isMechanicRole && selectedOrder.assignedMechanicId === user.id;
    const canRequestExtension = isAssignedMechanic && (
      selectedOrder.status === "In Progress" ||
      (selectedOrder.status === "Overdue" &&
        wasInProgressBeforeOverdue(selectedOrder.workOrderProgress))
    ) && !repairHoldLocked;
    const hasPendingExtension = extensionHistory?.requests.some(
      (request) => request.reviewStatus === "PENDING",
    ) ?? false;
    const extensionLimitReached = (extensionHistory?.requests.length ?? 0) >= 2;
    const canSubmitExtension = Boolean(
      canRequestExtension &&
        extensionHistory?.currentTargetDueDate &&
        !hasPendingExtension &&
        !extensionLimitReached &&
        extensionReason.trim().length > 0 &&
        !extensionSubmitting,
    );

    const from = route.params.from ?? "Maintenance";
    const displayStatus = displayedWorkOrderStatus(selectedOrder);
    const track = workOrderTrack({ ...selectedOrder, status: displayStatus });
    const count = checklistCount(selectedOrder);
    const inspectionRemark = getAutomaticInspectionRemark(selectedOrder.inspectionItems);
    const inspectionRemarksRequired = ["Rejected", "For Repair", "Returned"].includes(inspectionRemark);
    const inspectionRemarksInvalid = hasAttemptedInspectionReview &&
      inspectionRemarksRequired && !selectedOrder.inspectorRemarks.trim();
    const laborCostInvalid = hasAttemptedInspectionReview && inspectionRemark === "Verified" &&
      (selectedOrder.laborCost == null || !Number.isFinite(selectedOrder.laborCost) || selectedOrder.laborCost < 0);
    const serviceOdometerInvalid = hasAttemptedChecklistSubmission && (
      !Number.isSafeInteger(selectedOrder.serviceOdometerReading) ||
      selectedOrder.serviceOdometerReading == null ||
      selectedOrder.serviceOdometerReading <= 0 ||
      (selectedOrder.currentVehicleOdometer != null &&
        selectedOrder.serviceOdometerReading < selectedOrder.currentVehicleOdometer)
    );
    const finished = selectedOrder.status === "Completed" || selectedOrder.approvalStatus === "Verified";
    const startsWork = isMechanicRole && canManuallyStart;
    const showAction = !isChiefMechanicRole || (canChiefReviewSelectedOrder && activeStep === "inspection");
    const actionDisabled = savingAction || selectedOrder.status === "Completed" || selectedOrder.status === "Cancelled" ||
      (isChiefMechanicRole && !selectedOrder.mechanicSubmitted) ||
      (isMechanicRole && selectedOrder.mechanicSubmitted) || queueBlocked || repairBlocked ||
      (repairHoldReady && !isAssignedMechanic) ||
      (isMechanicRole && canManuallyStart && !repairHoldReady && (!startDateReached || !odometerStartReady));
    const actionLabel = savingAction
      ? "Saving…"
      : repairHoldBlocked
        ? "Paused for repair"
        : repairHoldReady
          ? "Resume work"
          : isMechanicRole
        ? finished
          ? "Completed"
          : selectedOrder.mechanicSubmitted
            ? "Waiting for the chief"
            : startsWork
              ? "Start work"
              : "Mark done and send"
        : getInspectionActionLabel(inspectionRemark);
    const actionTone = repairHoldReady
      ? "gold" as const
      : isChiefMechanicRole
      ? inspectionRemark === "For Repair" ? "danger" as const : "gold" as const
      : "navy" as const;
    const runAction = () => {
      if (isMechanicRole) {
        if (repairHoldReady) void performWorkflowAction("RESUME");
        else if (repairHoldBlocked) return;
        else if (startsWork) startSheet.current?.open();
        else handleCompleteOrder();
      } else if (inspectionRemark === "For Repair") {
        if (!selectedOrder.inspectorRemarks.trim()) {
          setInspectionValidationOrderId(selectedOrder.id);
          haptic.warning();
          notify({ kind: "refused", title: "Add remarks first", sub: "Describe the repair required before sending this work order for repair." });
          return;
        }
        repairSheet.current?.open();
      } else {
        handleInspectionAction();
      }
    };
    const returnedItemIds = new Set(selectedOrder.mechanicReturnedItemIds ?? []);
    const changedPartItems = selectedOrder.executionItems.filter((item) => item.status === "changed");
    const hasCompleteParts = changedPartItems.every((item) => {
      const entry = selectedOrder.partDetails[item.id];
      const quantity = Number(entry?.quantity);
      const unitPrice = Number(entry?.materialCost);
      return Boolean(entry?.partsUsed.trim()) && Number.isFinite(quantity) && quantity > 0 &&
        Number.isFinite(unitPrice) && unitPrice >= 0;
    });
    const materials = changedPartItems.length && hasCompleteParts
      ? calculateWorkOrderPartsCost(selectedOrder)
      : null;
    const partsCostLabel = changedPartItems.length === 0
      ? "Not recorded"
      : materials == null ? "Incomplete" : formatPeso(materials);
    const partsQuantity = changedPartItems.reduce((total, item) => {
      const quantity = Number(selectedOrder.partDetails[item.id]?.quantity);
      return total + (Number.isFinite(quantity) && quantity > 0 ? quantity : 0);
    }, 0);
    const renderChecklistPhotos = (item: ExecutionItem, allowUpload: boolean, showRequiredError = false) => {
      const entry = selectedOrder.partDetails[item.id] ?? createDefaultPartDetailEntry();
      const canAttachToItem = item.status === "changed" || item.requiresPhoto;
      if (!entry.attachments.length && (!allowUpload || !canAttachToItem)) return null;
      return (
        <View
          style={[
            styles.checklistPhotos,
            showRequiredError && canAttachToItem && !entry.attachments.length && styles.checklistPhotosInvalid,
          ]}
        >
          <View style={styles.cardHead}>
            <Text style={[styles.label, styles.flex]}>
              Photos {entry.attachments.length}/5{item.requiresPhoto || item.status === "changed" ? " · Required" : ""}
            </Text>
            {allowUpload && canAttachToItem && !executionReadOnly ? (
              <Pressable
                onPress={() => openAttachSheet(selectedOrder.id, item.id)}
                style={styles.addPhoto}
                accessibilityRole="button"
                accessibilityLabel={`${entry.attachments.length > 0 ? "Add" : "Upload"} a photo for ${item.label}`}
              >
                <Camera size={18} color={ui.navy} />
                <Text style={styles.link}>{entry.attachments.length > 0 ? "Add photo" : "Upload photo"}</Text>
              </Pressable>
            ) : null}
          </View>
          {entry.attachments.length ? entry.attachments.map((attachment) => (
            <View key={attachment.id} style={styles.fileRow}>
              {attachment.storageName ? (
                isImageAttachment(attachment) ? (
                  <PhotoPreview
                    scheduleId={selectedOrder.id}
                    attachment={attachment}
                    onPress={() => void viewAttachment(
                      selectedOrder.id,
                      attachment,
                      canRemovePhotos ? () => void removeAttachment(selectedOrder.id, item.id, attachment) : undefined,
                    )}
                  />
                ) : (
                  <Pressable
                    onPress={() => void viewAttachment(
                      selectedOrder.id,
                      attachment,
                      canRemovePhotos ? () => void removeAttachment(selectedOrder.id, item.id, attachment) : undefined,
                    )}
                    style={styles.fileLink}
                    accessibilityRole="button"
                  >
                    <Text style={styles.link} numberOfLines={1}>{attachment.name}</Text>
                  </Pressable>
                )
              ) : (
                <Text style={[styles.rowHint, styles.flex]}>Upload “{attachment.name}” again to view it.</Text>
              )}
            </View>
          )) : (
            <Text style={styles.muted}>No photos yet.</Text>
          )}
          {showRequiredError && canAttachToItem && !entry.attachments.length ? (
            <Text accessibilityRole="alert" style={styles.errorText}>
              Upload a photo for this item before submitting.
            </Text>
          ) : null}
        </View>
      );
    };
    const checklistNoItems = checklistRequiredError?.startsWith("No ") ?? false;

    return (
      <View style={[styles.page, { paddingTop: insets.top }]}>
        <View style={styles.topbar}>
          <Pressable onPress={closeOrder} style={styles.back} accessibilityRole="button" accessibilityLabel={`Back to ${from}`}>
            <ChevronLeft size={24} color={ui.navy} />
            <Text style={styles.backText}>{from}</Text>
          </Pressable>
          <View style={styles.flex} />
          <IconButton icon={MoreHorizontal} label="More" tone="plain" onPress={() => menuSheet.current?.open()} />
        </View>
        <KeyboardAvoidingView style={styles.flex} behavior={Platform.OS === "ios" ? "padding" : "height"}>
          <ScrollView
            ref={detailScrollRef}
            style={styles.flex}
            stickyHeaderIndices={[1]}
            contentContainerStyle={[
              styles.scrollContent,
              activeStep === "execution" &&
                keyboardVisible && {
                  paddingBottom: Math.max(24, detailViewportHeight / 2),
                },
            ]}
            onLayout={(event) => {
              const height = event.nativeEvent.layout.height;
              detailViewportHeightRef.current = height;
              setDetailViewportHeight(height);
              if (keyboardVisibleRef.current && focusedExecutionCardLayoutRef.current) {
                requestAnimationFrame(() => centerFocusedExecutionCard());
              }
            }}
            keyboardShouldPersistTaps="handled"
            keyboardDismissMode={Platform.OS === "ios" ? "interactive" : "on-drag"}
            refreshControl={refreshControl}
          >
            <View style={styles.headerWrap}>
              <Card style={styles.header}>
                <View style={styles.headerTop}>
                  <Plate plate={selectedOrder.plate} size={24} />
                  {selectedOrder.priority === "HIGH" ? <Text style={styles.priorityText}>High priority</Text> : null}
                  <WorkOrderStatusTag status={displayStatus} dueAt={selectedOrder.scheduleDueAt} overdueAt={selectedOrder.scheduleOverdueAt} />
                  <View style={styles.flex} />
                </View>
                <Text style={styles.headerTitle}>{selectedOrder.maintenanceType}</Text>
                <Text style={styles.headerLine}>
                  <Text style={styles.mono}>{selectedOrder.number}</Text>
                </Text>
                {track.kind === "path" ? (
                  <Tracker
                    steps={WORK_ORDER_TRACKER}
                    current={track.current}
                    notes={track.current === 1 && count.total > 0 ? { 1: `${count.done}/${count.total} items` } : {}}
                  />
                ) : (
                  <Text style={styles.offPath}>{track.label}</Text>
                )}
                {repairHoldBlocked ? (
                  <View style={styles.queueNotice}>
                    <Text style={styles.queueTitle}>Paused while repair is open</Text>
                    <Text style={styles.queueBody}>
                      {selectedOrder.maintenanceRepairHold?.repairTickets.length
                        ? `Repair ${selectedOrder.maintenanceRepairHold.repairTickets.map((ticket) => ticket.number ?? ticket.id).join(", ")} is open. Your maintenance progress is saved; you can resume after all repairs close.`
                        : "A repair is open for this truck. Your maintenance progress is saved; you can resume after the repair closes."}
                    </Text>
                  </View>
                ) : repairHoldReady ? (
                  <View style={styles.queueNotice}>
                    <Text style={styles.queueTitle}>Repair closed — ready to resume</Text>
                    <Text style={styles.queueBody}>
                      Your maintenance progress is saved. Select Resume work when you are ready to continue.
                    </Text>
                  </View>
                ) : repairStartBlocked ? (
                  <View style={styles.queueNotice}>
                    <Text style={styles.queueTitle}>Waiting for repair to close</Text>
                    <Text style={styles.queueBody}>
                      This truck is Under Repair. This work order stays {statusText(displayStatus)} until the repair is closed. Pull down to refresh after the repair closes; it will not start automatically.
                    </Text>
                  </View>
                ) : queueBlocked ? (
                  <View style={styles.queueNotice}>
                    <Text style={styles.queueTitle}>Waiting for active work to close</Text>
                    <Text style={styles.queueBody}>
                      {blockerSummary || "Another work order"}{remainingBlockers > 0 ? `, and ${remainingBlockers} more` : ""} must be completed and reviewed first. This order stays {statusText(displayStatus)} with its due information unchanged. Pull down to refresh after the active work closes; it will not start automatically.
                    </Text>
                  </View>
                ) : isMechanicRole && canManuallyStart && !odometerStartReady ? (
                  <View style={styles.queueNotice}>
                    <Text style={styles.queueTitle}>Waiting for due odometer</Text>
                    <Text style={styles.queueBody}>{odometerStartBlockMessage}</Text>
                  </View>
                ) : null}
                {isMechanicRole && selectedOrder.rejectionRemarks.trim() ? (
                  <View style={styles.remark}>
                    <Text style={styles.remarkTitle}>Sent back by the chief</Text>
                    <Text style={styles.remarkText}>“{selectedOrder.rejectionRemarks}”</Text>
                  </View>
                ) : null}
              </Card>
            </View>
            <UnderlineTabs
              tabs={visibleSteps.map((step) => ({ key: step.key, label: step.label }))}
              current={activeStep}
              onChange={(key) => {
                setActivePartSuggestionItemId(null);
                setActiveStep(key);
              }}
            />

            {activeStep === "details" ? (
              <View style={styles.section}>
                <Card style={styles.card}>
                  <Text style={styles.label}>Type of work</Text>
                  <Text style={styles.rowBody}>
                    {selectedOrder.maintenanceClass === "REPAIR" ? "Repair" : "Preventive"}
                    {selectedOrder.maintenanceClass === "REPAIR"
                      ? " · Chief inspection failed"
                      : " · Scheduled maintenance"}
                  </Text>
                  <Text style={[styles.label, styles.labelGap]}>
                    Odometer at service (km) <Text style={styles.requiredMark}>*</Text>
                  </Text>
                  <TextInput
                    style={[styles.input, serviceOdometerInvalid && styles.inputInvalid, !canEditDetails && styles.inputReadOnly]}
                    editable={canEditDetails}
                    keyboardType="number-pad"
                    placeholder="Current reading"
                    placeholderTextColor={ui.faint}
                    value={selectedOrder.serviceOdometerReading == null ? "" : String(selectedOrder.serviceOdometerReading)}
                    onChangeText={(text) => updateServiceOdometer(selectedOrder.id, text)}
                  />
                  <Text style={styles.rowHint}>
                    {selectedOrder.currentVehicleOdometer != null
                      ? `Current vehicle odometer: ${selectedOrder.currentVehicleOdometer.toLocaleString()} km. Enter a positive reading at least this high.`
                      : "Enter the current vehicle odometer in km as a positive whole number. The service reading cannot be lower."}
                  </Text>
                  {serviceOdometerInvalid ? (
                    <Text accessibilityRole="alert" style={styles.errorText}>
                      {selectedOrder.serviceOdometerReading == null || selectedOrder.serviceOdometerReading <= 0
                        ? "Enter a positive whole-number service odometer reading."
                        : `Enter at least ${selectedOrder.currentVehicleOdometer?.toLocaleString()} km.`}
                    </Text>
                  ) : null}
                </Card>

                <Card style={styles.listCard}>
                  {isMechanicRole ? (
                    <View style={styles.infoRow} key="inspection-chief-mechanic">
                      <Text style={styles.infoLabel}>Chief Mechanic for inspection</Text>
                      <Text style={styles.infoValue}>
                        {selectedOrder.chiefMechanic.trim() ||
                          (selectedOrder.chiefMechanicId ? "Name unavailable" : "Not assigned")}
                      </Text>
                    </View>
                  ) : null}
                  {selectedOrder.scheduleDetails
                    .filter((detail) => detail.value.trim().toLowerCase() !== "n/a" ||
                      (detail.label === "Due odometer (km)" && selectedOrder.scheduleTriggerType === "ODOMETER") ||
                      (detail.label === "Due date" && selectedOrder.scheduleTriggerType === "TIME"))
                    .map((detail, idx) => (
                    <View key={idx} style={[styles.infoRow, idx > 0 && styles.line]}>
                      <Text style={styles.infoLabel}>{detail.label}</Text>
                      <Text style={[
                        styles.infoValue,
                        detail.label === "Priority" && (selectedOrder.priority === "HIGH" ? styles.priorityDetailHigh : styles.priorityDetailMuted),
                      ]}>
                        {detail.label === "Priority" ? priorityText(selectedOrder.priority) : detail.value}
                      </Text>
                    </View>
                    ))}
                </Card>

                {selectedOrder.maintenanceRemarks.trim() ? (
                  <Card style={styles.card}>
                    <Text style={styles.label}>Mechanic’s remarks</Text>
                    <Text style={styles.rowBody}>{selectedOrder.maintenanceRemarks}</Text>
                  </Card>
                ) : null}

                {selectedOrder.inspectionHistory.length > 0 ? (
                  <Card style={styles.card}>
                    <Text style={styles.label}>Inspection history</Text>
                    {selectedOrder.inspectionHistory.map((review, index) => (
                      <View key={`${review.reviewedAt}-${index}`} style={[styles.itemBlock, index > 0 && styles.line]}>
                        <Text style={styles.rowTitle}>
                          Review {index + 1} · {review.outcome === "NOT_CHECKED"
                            ? "Not Checked"
                            : review.outcome === "FAILED"
                              ? "Failed"
                              : review.outcome === "PASS"
                                ? "Pass"
                                : "Returned"}
                        </Text>
                        <Text style={styles.rowHint}>{formatManilaTimestamp(review.reviewedAt)}</Text>
                        <Text style={styles.rowBody}>{review.remarks}</Text>
                        {review.items.map((item) => (
                          <Text key={item.id} style={styles.rowHint}>
                            {item.label}: {item.status === "notChecked"
                              ? "Not Checked"
                              : item.status === "fail"
                                ? "Failed"
                                : "Pass"}{item.note ? ` · ${item.note}` : ""}
                          </Text>
                        ))}
                      </View>
                    ))}
                  </Card>
                ) : null}

                {selectedOrder.repairReferral ? (
                  <Card style={styles.card}>
                    <Text style={styles.label}>Repair handoff to VRMS</Text>
                    <Text style={styles.rowBody}>{repairReferralStatusLabel(selectedOrder.repairReferral.status)}</Text>
                    {selectedOrder.repairReferral.repairTicketNumber ? (
                      <Text style={styles.rowBody}>
                        Repair ticket <Text style={styles.mono}>{selectedOrder.repairReferral.repairTicketNumber}</Text>
                      </Text>
                    ) : null}
                    {selectedOrder.repairReferral.repairStatus ? (
                      <Text style={styles.rowBody}>Repair status: {formatRepairStatus(selectedOrder.repairReferral.repairStatus)}</Text>
                    ) : null}
                    {selectedOrder.repairReferral.outsideShopName ? (
                      <Text style={styles.rowBody}>Outside shop: {selectedOrder.repairReferral.outsideShopName}</Text>
                    ) : null}
                    {selectedOrder.repairReferral.outcomeReason ? (
                      <Text style={styles.rowBody}>
                        {selectedOrder.repairReferral.status === "REJECTED" ? "Why VRMS turned it down" : "VRMS update"}:{" "}
                        {selectedOrder.repairReferral.outcomeReason}
                      </Text>
                    ) : null}
                  </Card>
                ) : selectedOrder.approvalStatus === "For Repair" ? (
                  <Card style={styles.card}>
                    <Text style={styles.label}>Repair handoff to VRMS</Text>
                    <Text style={styles.rowBody}>Not known yet. Pull down to refresh after the next sync.</Text>
                  </Card>
                ) : null}

                {isAssignedMechanic ? (
                  <Card style={styles.card}>
                    <View style={styles.cardHead}>
                      <Text style={[type.h2, styles.flex]}>Schedule extension</Text>
                      <Pressable
                        accessibilityRole="button"
                        accessibilityState={{ expanded: extensionPanelOpen }}
                        onPress={toggleExtensionPanel}
                        style={styles.linkButton}
                      >
                        <Text style={styles.link}>{extensionPanelOpen ? "Hide" : "Ask for more time"}</Text>
                      </Pressable>
                    </View>
                    {extensionPanelOpen ? (
                      <View style={styles.extension}>
                        {extensionHistoryLoading ? (
                          <ActivityIndicator accessibilityLabel="Loading the extension history" color={ui.navy} />
                        ) : null}
                        {extensionHistoryError ? (
                          !extensionHistory ? (
                            <ErrorLine message={extensionHistoryError} onRetry={() => void loadExtensionHistory(selectedOrder.id)} />
                          ) : (
                            <Text accessibilityRole="alert" style={styles.errorText}>
                              {extensionHistoryError}
                            </Text>
                          )
                        ) : null}
                        {extensionSuccessMessage ? <Text style={styles.okText}>{extensionSuccessMessage}</Text> : null}
                        {extensionHistory ? (
                          <>
                            <View style={styles.infoRow}>
                              <Text style={styles.infoLabel}>Current due date</Text>
                              <Text style={[styles.infoValue, styles.mono]}>{extensionHistory.currentTargetDueDate ?? "Not recorded"}</Text>
                            </View>
                            {canRequestExtension && !extensionHistory.currentTargetDueDate ? (
                              <Text style={styles.rowHint}>
                                This schedule has no due date yet. Ask Operations to set one before asking for more time.
                              </Text>
                            ) : null}
                            {canRequestExtension &&
                            extensionHistory.currentTargetDueDate &&
                            !hasPendingExtension &&
                            !extensionLimitReached ? (
                              <View style={styles.extension}>
                                <Text style={styles.label}>Why it needs more time</Text>
                                <TextInput
                                  accessibilityLabel="Why it needs more time"
                                  style={[styles.input, styles.multiline]}
                                  value={extensionReason}
                                  onChangeText={(value) => {
                                    setExtensionReason(value);
                                    setExtensionHistoryError(null);
                                    setExtensionSuccessMessage(null);
                                  }}
                                  placeholder="For example, waiting for a part"
                                  placeholderTextColor={ui.faint}
                                  multiline
                                  maxLength={2000}
                                />
                                <Text style={styles.rowHint}>
                                  {2 - extensionHistory.requests.length} of 2 requests left. Operations sets the new due date if the request is approved.
                                </Text>
                                <Button
                                  label={extensionSubmitting ? "Sending…" : "Send request"}
                                  disabled={!canSubmitExtension}
                                  onPress={() => void submitExtensionRequest()}
                                />
                              </View>
                            ) : null}
                            {canRequestExtension && hasPendingExtension ? (
                              <Text style={styles.rowHint}>A request is waiting for Operations to review.</Text>
                            ) : null}
                            {canRequestExtension && extensionLimitReached ? (
                              <Text style={styles.rowHint}>This schedule has used both of its requests.</Text>
                            ) : null}
                            {!canRequestExtension ? (
                              <Text style={styles.rowHint}>
                                You can ask while the work is in progress, or when it became overdue while in progress.
                              </Text>
                            ) : null}
                            <Text style={[styles.label, styles.labelGap]}>Requests</Text>
                            {extensionHistory.requests.length === 0 ? (
                              <Text style={styles.muted}>None yet.</Text>
                            ) : extensionHistory.requests.map((request, index) => (
                              <View key={request.id} style={[styles.historyItem, index > 0 && styles.line]}>
                                <View style={styles.infoRow}>
                                  <Text style={styles.rowTitle}>{sentence(request.reviewStatus)}</Text>
                                  <Text style={styles.mono}>{request.approvedDueDate ?? request.requestedDueDate ?? (request.reviewStatus === "PENDING" ? "Date set by Operations if approved" : "No new date")}</Text>
                                </View>
                                <Text style={styles.rowHint}>
                                  Asked {formatManilaTimestamp(request.requestedAt)} by {request.actorName}
                                </Text>
                                <Text style={styles.rowBody}>{request.reason}</Text>
                                {isAssignedMechanic &&
                                (request.actorId
                                  ? request.actorId === user.id
                                  : request.actorName.trim().toLocaleLowerCase() === user.name.trim().toLocaleLowerCase()) &&
                                request.reviewStatus === "PENDING" ? (
                                  <Button
                                    label="Cancel request"
                                    tone="danger"
                                    disabled={extensionSubmitting}
                                    onPress={() => {
                                      setExtensionCancellationTarget({
                                        scheduleId: selectedOrder.id,
                                        request,
                                      });
                                      extensionCancelSheet.current?.open();
                                    }}
                                  />
                                ) : null}
                                {request.reviewStatus === "CANCELLED" && request.reviewedAt ? (
                                  <Text style={styles.rowHint}>
                                    Cancelled {formatManilaTimestamp(request.reviewedAt)} by {request.actorName}
                                  </Text>
                                ) : request.reviewedAt ? (
                                  <Text style={styles.rowHint}>
                                    Reviewed {formatManilaTimestamp(request.reviewedAt)}
                                    {request.reviewedByName ? ` by ${request.reviewedByName}` : ""}
                                  </Text>
                                ) : null}
                                {request.reviewReason ? <Text style={styles.rowBody}>“{request.reviewReason}”</Text> : null}
                              </View>
                            ))}
                            <Pressable
                              accessibilityRole="button"
                              disabled={extensionHistoryLoading || extensionSubmitting}
                              onPress={() => void loadExtensionHistory(selectedOrder.id)}
                              style={styles.linkButton}
                            >
                              <Text style={styles.link}>Refresh</Text>
                            </Pressable>
                          </>
                        ) : null}
                      </View>
                    ) : null}
                  </Card>
                ) : null}

                {!isMechanicRole ? <Card style={styles.card}>
                  <Text style={type.h2}>Parts and photos</Text>
                  {recordedParts.length === 0 ? (
                    <Text style={[styles.muted, styles.topGap]}>No parts recorded yet.</Text>
                  ) : (
                    recordedParts.map(({ item, entry }, index) => (
                      <View key={item.id} style={[styles.partBlock, index > 0 && styles.line]}>
                        <Text style={styles.rowTitle}>{item.label}</Text>
                        {item.status === "changed" && !isMechanicRole ? (
                          <>
                            <Text style={styles.rowBody}>
                              {entry.partsUsed || "No part name"} · {entry.quantity || "–"} ×{" "}
                              {formatPeso(Number.parseFloat(entry.materialCost || "0") || 0)}
                            </Text>
                            <Text style={styles.money}>{formatPeso(calculatePartLineTotal(entry.quantity, entry.materialCost))}</Text>
                          </>
                        ) : <Text style={styles.rowHint}>Photo evidence for checked item</Text>}
                        {Array.isArray(entry.attachments) && entry.attachments.length > 0
                          ? entry.attachments.map((file) => (
                              <View key={file.id} style={styles.fileRow}>
                                {file.storageName ? (
                                  isImageAttachment(file) ? (
                                    <PhotoPreview scheduleId={selectedOrder.id} attachment={file} onPress={() => void viewAttachment(selectedOrder.id, file, canRemovePhotos ? () => void removeAttachment(selectedOrder.id, item.id, file) : undefined)} />
                                  ) : (
                                    <Pressable onPress={() => void viewAttachment(selectedOrder.id, file, canRemovePhotos ? () => void removeAttachment(selectedOrder.id, item.id, file) : undefined)} style={styles.fileLink} accessibilityRole="button">
                                      <Text style={styles.link} numberOfLines={1}>View {file.name}</Text>
                                    </Pressable>
                                  )
                                ) : (
                                  <Text style={[styles.rowHint, styles.flex]}>Upload “{file.name}” again to view it.</Text>
                                )}
                              </View>
                            ))
                          : null}
                      </View>
                    ))
                  )}
                </Card> : null}
              </View>
            ) : null}

            {activeStep === "execution" ? (
              <View
                style={styles.section}
                onLayout={(event) => {
                  executionDetailCardTopRef.current = event.nativeEvent.layout.y;
                  if (keyboardVisibleRef.current && focusedExecutionCardLayoutRef.current) {
                    requestAnimationFrame(() => centerFocusedExecutionCard());
                  }
                }}
              >
                <Card style={styles.listCard}>
                  {isChiefMechanicRole ? (
                    <Text style={[styles.rowHint, styles.listNote]}>
                      The mechanic’s progress. Checked and Changed count as done.
                    </Text>
                  ) : null}
                  {selectedOrder.executionItems.length === 0 ? (
                    <Text style={[styles.muted, styles.listNote]}>No checklist items for this template yet.</Text>
                  ) : (
                    selectedOrder.executionItems.map((item, index) => (
                      <View
                        key={item.id}
                        style={[styles.itemBlock, (index > 0 || isChiefMechanicRole) && styles.line]}
                        onLayout={(event) => {
                          const { y, height } = event.nativeEvent.layout;
                          executionCardLayoutsRef.current.set(item.id, { y, height });
                        }}
                      >
                        <Text style={styles.rowTitle}>{item.label}</Text>
                        {item.instruction ? <Text style={styles.rowBody}>{item.instruction}</Text> : null}
                        {item.expectedResult ? <Text style={styles.rowBody}>Expected: {item.expectedResult}</Text> : null}
                        {item.requiresNote ? <Text style={styles.rowHint}>Needs a note<Text style={styles.requiredMark}> *</Text></Text> : null}
                        {item.measurementLabel ? (
                          <View style={styles.topGap}>
                            <Text style={styles.label}>{item.measurementLabel}{item.measurementUnit ? ` (${item.measurementUnit})` : ""}</Text>
                            {item.measurementMinimum != null || item.measurementMaximum != null ? <Text style={styles.rowHint}>Acceptable range: {item.measurementMinimum ?? "any"}–{item.measurementMaximum ?? "any"}</Text> : null}
                            <TextInput
                              accessibilityLabel={`${item.measurementLabel} for ${item.label}`}
                              style={[
                                styles.input,
                                hasAttemptedChecklistSubmission &&
                                  (!item.measurementValue?.trim() || !Number.isFinite(Number(item.measurementValue))) &&
                                  styles.inputInvalid,
                                executionReadOnly && styles.inputReadOnly,
                              ]}
                              editable={!executionReadOnly}
                              keyboardType="decimal-pad"
                              value={item.measurementValue ?? ""}
                              onChangeText={(text) => updateExecutionMeasurement(selectedOrder.id, item.id, text)}
                              placeholder="Enter measured value"
                              placeholderTextColor={ui.faint}
                            />
                            {hasAttemptedChecklistSubmission &&
                            (!item.measurementValue?.trim() || !Number.isFinite(Number(item.measurementValue))) ? (
                              <Text accessibilityRole="alert" style={styles.errorText}>
                                Enter a numeric {item.measurementLabel.toLowerCase()}.
                              </Text>
                            ) : null}
                            {item.measurementValue && ((item.measurementMinimum != null && Number(item.measurementValue) < item.measurementMinimum) || (item.measurementMaximum != null && Number(item.measurementValue) > item.measurementMaximum)) ? <Text style={styles.rowHint}>Outside range. Mark this inspection as failed and send it for repair.</Text> : null}
                          </View>
                        ) : null}
                        <View
                          style={[
                            styles.choices,
                            hasAttemptedChecklistSubmission &&
                              !executionReadOnly &&
                              item.status !== "checked" &&
                              item.status !== "changed" &&
                              styles.choicesInvalid,
                          ]}
                        >
                          {[
                            { key: "checked" as const, label: "Checked", tone: "success" as const },
                            { key: "changed" as const, label: "Changed", tone: "info" as const },
                          ].map((option) => (
                            <Choice
                              key={option.key}
                              label={option.label}
                              on={item.status === option.key}
                              tone={option.tone}
                              disabled={executionReadOnly}
                              onPress={() => {
                                haptic.tick();
                                updateExecutionStatus(selectedOrder.id, item.id, option.key);
                              }}
                            />
                          ))}
                        </View>
                        {hasAttemptedChecklistSubmission &&
                        !executionReadOnly &&
                        item.status !== "checked" &&
                        item.status !== "changed" ? (
                          <Text accessibilityRole="alert" style={styles.errorText}>
                            Choose Checked or Changed. This item is currently Not Checked.
                          </Text>
                        ) : null}
                        {executionReadOnly && item.status === "pending" ? <Text style={styles.rowHint}>Not marked yet</Text> : null}
                        {!executionReadOnly || item.note ? (
                          <TextInput
                            style={[
                              styles.input,
                              hasAttemptedChecklistSubmission && item.requiresNote && !item.note.trim() && styles.inputInvalid,
                              executionReadOnly && styles.inputReadOnly,
                            ]}
                            editable={!executionReadOnly}
                            placeholder={item.requiresNote ? "Note (needed)" : "Note"}
                            placeholderTextColor={ui.faint}
                            value={item.note}
                            onFocus={() => focusExecutionCard(executionCardLayoutsRef.current.get(item.id) ?? null)}
                            onChangeText={(text) => updateExecutionNote(selectedOrder.id, item.id, text)}
                          />
                        ) : null}
                        {hasAttemptedChecklistSubmission && item.requiresNote && !item.note.trim() ? (
                          <Text accessibilityRole="alert" style={styles.errorText}>
                            A note is required for this checklist item.
                          </Text>
                        ) : null}
                        {isMechanicRole ? renderChecklistPhotos(item, true, hasAttemptedChecklistSubmission) : null}
                      </View>
                    ))
                  )}
                </Card>
                <View
                  style={styles.card}
                  onLayout={(event) => {
                    const { y, height } = event.nativeEvent.layout;
                    maintenanceRemarksLayoutRef.current = { y, height };
                  }}
                >
                  <Text style={styles.label}>Work remarks</Text>
                  <TextInput
                    style={[styles.input, styles.multiline, executionReadOnly && styles.inputReadOnly]}
                    editable={!executionReadOnly}
                    placeholder="What was done, and anything the chief should know"
                    placeholderTextColor={ui.faint}
                    multiline
                    value={selectedOrder.maintenanceRemarks}
                    onFocus={() => focusExecutionCard(maintenanceRemarksLayoutRef.current)}
                    onChangeText={(text) => updateMaintenanceRemarks(selectedOrder.id, text)}
                  />
                </View>
              </View>
            ) : null}

            {activeStep === "parts" ? (
              <View style={styles.section}>
                {selectedOrder.executionItems.filter((item) =>
                  item.status === "changed" ||
                  returnedItemIds.has(item.id) ||
                  item.requiresPhoto,
                ).map((item) => {
                  const partEntry = selectedOrder.partDetails[item.id] ?? createDefaultPartDetailEntry();
                  const partsQuery = partEntry.partsUsed.trim().toLowerCase();
                  const requiredPhotoMissing = hasAttemptedChecklistSubmission &&
                    (item.requiresPhoto || item.status === "changed") && !partEntry.attachments.length;
                  const suggestions = partsQuery
                    ? partNameSuggestions.filter((name) => name.toLowerCase().includes(partsQuery)).slice(0, 5)
                    : [];
                  return (
                    <Card key={item.id} style={styles.card}>
                      <Text style={type.h2}>{item.label}</Text>
                      {item.requiresPhoto ? (
                        <Text style={styles.rowHint}>
                          Photo required - {partEntry.attachments.length}/5 uploaded
                        </Text>
                      ) : null}
                      {(item.status === "changed" || returnedItemIds.has(item.id)) &&
                      isChiefMechanicRole && canChiefReviewSelectedOrder ? (
                        <>
                          <Text style={[styles.label, styles.labelGap]}>
                            Part used{item.status === "changed" ? <Text style={styles.requiredMark}> *</Text> : null}
                          </Text>
                          <TextInput
                            accessibilityLabel={`Part used for ${item.label}`}
                            style={[styles.input, executionReadOnly && styles.inputReadOnly]}
                            editable={!executionReadOnly}
                            value={partEntry.partsUsed}
                            onChangeText={(text) => updatePartDetailField(selectedOrder.id, item.id, "partsUsed", text)}
                            placeholder="Part name"
                            placeholderTextColor={ui.faint}
                            onFocus={() => setActivePartSuggestionItemId(item.id)}
                          />
                          {activePartSuggestionItemId === item.id && !executionReadOnly && partsQuery ? (
                            <View style={styles.suggestions}>
                              {suggestions.length ? (
                                suggestions.map((name) => (
                                  <Pressable
                                    key={name}
                                    accessibilityRole="button"
                                    accessibilityLabel={`Use part name ${name}`}
                                    onPress={() => {
                                      updatePartDetailField(selectedOrder.id, item.id, "partsUsed", name);
                                      setActivePartSuggestionItemId(null);
                                    }}
                                    style={styles.suggestion}
                                  >
                                    <Text style={styles.rowBody}>{name}</Text>
                                  </Pressable>
                                ))
                              ) : (
                                <Text style={[styles.rowHint, styles.suggestionEmpty]}>No earlier part has this name. A new name is fine.</Text>
                              )}
                            </View>
                          ) : null}
                          <View style={styles.fieldRow}>
                            <View style={styles.flex}>
                              <Text style={styles.label}>
                                Quantity{item.status === "changed" ? <Text style={styles.requiredMark}> *</Text> : null}
                              </Text>
                              <TextInput
                                style={[styles.input, executionReadOnly && styles.inputReadOnly]}
                                editable={!executionReadOnly}
                                value={partEntry.quantity}
                                keyboardType="numeric"
                                onChangeText={(text) => updatePartDetailField(selectedOrder.id, item.id, "quantity", normalizeNumericEntry(text, 3))}
                                onFocus={() => setActivePartSuggestionItemId(null)}
                                placeholder="0"
                                placeholderTextColor={ui.faint}
                              />
                            </View>
                            <View style={styles.flex}>
                              <Text style={styles.label}>
                                Unit price (₱){item.status === "changed" ? <Text style={styles.requiredMark}> *</Text> : null}
                              </Text>
                              <TextInput
                                style={[styles.input, executionReadOnly && styles.inputReadOnly]}
                                editable={!executionReadOnly}
                                value={partEntry.materialCost}
                                keyboardType="decimal-pad"
                                onChangeText={(text) => updatePartDetailField(selectedOrder.id, item.id, "materialCost", normalizeNumericEntry(text, 2))}
                                onFocus={() => setActivePartSuggestionItemId(null)}
                                placeholder="0.00"
                                placeholderTextColor={ui.faint}
                              />
                            </View>
                          </View>
                          <Text style={styles.rowHint}>
                            Line total <Text style={styles.mono}>{formatPeso(calculatePartLineTotal(partEntry.quantity, partEntry.materialCost))}</Text>
                          </Text>
                        </>
                      ) : null}
                      <View style={[styles.photoRequiredGroup, requiredPhotoMissing && styles.checklistPhotosInvalid]}>
                        <View style={[styles.cardHead, styles.labelGap]}>
                          <Text style={[styles.label, styles.flex]}>
                            Photos {partEntry.attachments.length}/5{item.requiresPhoto || item.status === "changed" ? <Text style={styles.requiredMark}> · Required</Text> : null}
                          </Text>
                          {!executionReadOnly ? (
                            <Pressable
                              onPress={() => openAttachSheet(selectedOrder.id, item.id)}
                              style={styles.addPhoto}
                              accessibilityRole="button"
                              accessibilityLabel={`${partEntry.attachments.length > 0 ? "Add" : "Upload"} a photo for ${item.label}`}
                            >
                              <Camera size={18} color={ui.navy} />
                              <Text style={styles.link}>
                                {partEntry.attachments.length > 0 ? "Add photo" : "Upload photo"}
                              </Text>
                            </Pressable>
                          ) : null}
                        </View>
                        {partEntry.attachments.length === 0 ? (
                          <Text style={styles.muted}>No photos yet.</Text>
                        ) : (
                          partEntry.attachments.map((attachment) => (
                          <View key={attachment.id} style={styles.fileRow}>
                            {attachment.storageName ? (
                              isImageAttachment(attachment) ? (
                                <PhotoPreview scheduleId={selectedOrder.id} attachment={attachment} onPress={() => void viewAttachment(selectedOrder.id, attachment, canRemovePhotos ? () => void removeAttachment(selectedOrder.id, item.id, attachment) : undefined)} />
                              ) : (
                                <Pressable onPress={() => void viewAttachment(selectedOrder.id, attachment, canRemovePhotos ? () => void removeAttachment(selectedOrder.id, item.id, attachment) : undefined)} style={styles.fileLink} accessibilityRole="button">
                                  <Text style={styles.link} numberOfLines={1}>
                                    {attachment.name} <Text style={styles.rowHint}>{attachment.sizeMb} MB</Text>
                                  </Text>
                                </Pressable>
                              )
                            ) : (
                              <Text style={[styles.rowHint, styles.flex]}>Upload “{attachment.name}” again to view it.</Text>
                            )}
                          </View>
                          ))
                        )}
                        {requiredPhotoMissing ? (
                          <Text accessibilityRole="alert" style={styles.errorText}>
                            Upload a photo for this item before submitting.
                          </Text>
                        ) : null}
                      </View>
                    </Card>
                  );
                })}

                {selectedOrder.executionItems.every((item) =>
                  item.status !== "changed" && !item.requiresPhoto,
                ) ? (
                  <Text style={[styles.muted, styles.listNote]}>No changed items and no photos needed for this work order.</Text>
                ) : null}
              </View>
            ) : null}

            {activeStep === "inspection" && isChiefMechanicRole ? (
              <View style={styles.section}>
                <Text style={[styles.rowHint, styles.listNote]}>Check the work {selectedOrder.mechanic} sent.</Text>
                {canChiefReviewSelectedOrder ? (
                  <Card style={styles.card}>
                    <Text style={type.h2}>Labor and parts</Text>
                    <Text style={[styles.label, styles.labelGap]}>Labor cost (PHP)</Text>
                    <LaborCostInput
                      style={[styles.input, laborCostInvalid && styles.inputInvalid]}
                      keyboardType="decimal-pad"
                      placeholder="0.00"
                      placeholderTextColor={ui.faint}
                      value={selectedOrder.laborCost}
                      clean={(text) => normalizeNumericEntry(text, 2)}
                      onChangeText={(text) => updateLaborCost(selectedOrder.id, text)}
                      accessibilityLabel="Labor cost"
                    />
                    <Text style={styles.rowHint}>Required before completion.</Text>
                    {laborCostInvalid ? (
                      <Text accessibilityRole="alert" style={styles.errorText}>
                        Enter a labor cost of zero or more before completing this work order.
                      </Text>
                    ) : null}
                    <View style={styles.costMetrics}>
                      <View style={styles.costMetric}>
                        <Text style={styles.costMetricLabel}>Parts cost</Text>
                        <Text style={styles.costMetricValue} numberOfLines={1} adjustsFontSizeToFit>
                          {partsCostLabel}
                        </Text>
                      </View>
                      <View style={styles.costMetric}>
                        <Text style={styles.costMetricLabel}>Total parts quantity</Text>
                        <Text style={styles.costMetricValue} numberOfLines={1} adjustsFontSizeToFit>
                          {partsQuantity > 0 ? partsQuantity.toLocaleString("en-PH", { maximumFractionDigits: 3 }) : "Not recorded"}
                        </Text>
                      </View>
                    </View>
                    <View style={styles.partsDetails}>
                      <Text style={styles.partsHeading}>Parts details</Text>
                      {selectedOrder.executionItems.every((item) =>
                        item.status !== "changed" && !returnedItemIds.has(item.id),
                      ) ? (
                        <Text style={styles.muted}>No parts were recorded.</Text>
                      ) : selectedOrder.executionItems.filter((item) =>
                        item.status === "changed" || returnedItemIds.has(item.id),
                      ).map((item, index) => {
                        const entry = selectedOrder.partDetails[item.id] ?? createDefaultPartDetailEntry();
                        return (
                          <View key={item.id} style={[styles.partBlock, index > 0 && styles.line]}>
                            <Text style={styles.rowTitle}>{item.label}</Text>
                            <Text style={[styles.label, styles.labelGap]}>
                              Part used{item.status === "changed" ? <Text style={styles.requiredMark}> *</Text> : null}
                            </Text>
                            <TextInput
                              accessibilityLabel={`Part used for ${item.label}`}
                              style={[
                                styles.input,
                                hasAttemptedInspectionReview && inspectionRemark === "Verified" &&
                                  !entry.partsUsed.trim() && styles.inputInvalid,
                              ]}
                              value={entry.partsUsed}
                              onChangeText={(text) => updatePartDetailField(selectedOrder.id, item.id, "partsUsed", text)}
                              placeholder="Part name"
                              placeholderTextColor={ui.faint}
                            />
                            {hasAttemptedInspectionReview && inspectionRemark === "Verified" && !entry.partsUsed.trim() ? (
                              <Text accessibilityRole="alert" style={styles.errorText}>Enter the part used for this changed item.</Text>
                            ) : null}
                            <View style={styles.fieldRow}>
                              <View style={styles.flex}>
                                <Text style={styles.label}>
                                  Quantity{item.status === "changed" ? <Text style={styles.requiredMark}> *</Text> : null}
                                </Text>
                                <TextInput
                                  accessibilityLabel={`Part quantity for ${item.label}`}
                                  style={[
                                    styles.input,
                                    hasAttemptedInspectionReview && inspectionRemark === "Verified" &&
                                      (!Number.isFinite(Number(entry.quantity)) || Number(entry.quantity) <= 0) && styles.inputInvalid,
                                  ]}
                                  value={entry.quantity}
                                  keyboardType="numeric"
                                  onChangeText={(text) => updatePartDetailField(selectedOrder.id, item.id, "quantity", normalizeNumericEntry(text, 3))}
                                  placeholder="0"
                                  placeholderTextColor={ui.faint}
                                />
                                {hasAttemptedInspectionReview && inspectionRemark === "Verified" &&
                                (!Number.isFinite(Number(entry.quantity)) || Number(entry.quantity) <= 0) ? (
                                  <Text accessibilityRole="alert" style={styles.errorText}>Enter a quantity greater than zero.</Text>
                                ) : null}
                              </View>
                              <View style={styles.flex}>
                                <Text style={styles.label}>
                                  Unit price (PHP){item.status === "changed" ? <Text style={styles.requiredMark}> *</Text> : null}
                                </Text>
                                <TextInput
                                  accessibilityLabel={`Part unit price for ${item.label}`}
                                  style={[
                                    styles.input,
                                    hasAttemptedInspectionReview && inspectionRemark === "Verified" &&
                                      (!entry.materialCost.trim() || !Number.isFinite(Number(entry.materialCost)) || Number(entry.materialCost) < 0) && styles.inputInvalid,
                                  ]}
                                  value={entry.materialCost}
                                  keyboardType="decimal-pad"
                                  onChangeText={(text) => updatePartDetailField(selectedOrder.id, item.id, "materialCost", normalizeNumericEntry(text, 2))}
                                  placeholder="0.00"
                                  placeholderTextColor={ui.faint}
                                />
                                {hasAttemptedInspectionReview && inspectionRemark === "Verified" &&
                                (!entry.materialCost.trim() || !Number.isFinite(Number(entry.materialCost)) || Number(entry.materialCost) < 0) ? (
                                  <Text accessibilityRole="alert" style={styles.errorText}>Enter a unit price of zero or more.</Text>
                                ) : null}
                              </View>
                            </View>
                          </View>
                        );
                      })}
                    </View>
                  </Card>
                ) : null}
                <Card style={styles.listCard}>
                  {selectedOrder.inspectionItems.length === 0 ? (
                    <Text
                      accessibilityRole={hasAttemptedInspectionReview ? "alert" : undefined}
                      style={hasAttemptedInspectionReview ? [styles.errorText, styles.listNote] : [styles.muted, styles.listNote]}
                    >
                      No inspection items are available. Ask Operations to refresh the checklist.
                    </Text>
                  ) : null}
                  {selectedOrder.inspectionItems.map((item, index) => (
                    <View key={item.id} style={[styles.itemBlock, index > 0 && styles.line]}>
                      <Text style={styles.rowTitle}>{item.label}</Text>
                      <View
                        style={[
                          styles.choices,
                          hasAttemptedInspectionReview && item.status === "pending" && styles.choicesInvalid,
                        ]}
                      >
                        {[
                          { key: "pass" as const, label: "Pass", tone: "success" as const },
                          { key: "fail" as const, label: "Failed", tone: "fail" as const },
                          { key: "notChecked" as const, label: "Not Checked", tone: "neutral" as const },
                        ].map((option) => (
                          <Choice
                            key={option.key}
                            label={option.label}
                            on={item.status === option.key}
                            tone={option.tone}
                            onPress={() => {
                              haptic.tick();
                              updateInspectionStatus(selectedOrder.id, item.id, option.key);
                            }}
                          />
                        ))}
                      </View>
                      {hasAttemptedInspectionReview && item.status === "pending" ? (
                        <Text accessibilityRole="alert" style={styles.errorText}>
                          Choose Pass, Failed, or Not Checked for this inspection item.
                        </Text>
                      ) : null}
                      <TextInput
                        style={styles.input}
                        placeholder="Remark"
                        placeholderTextColor={ui.faint}
                        value={item.note}
                        onChangeText={(text) => updateInspectionNote(selectedOrder.id, item.id, text)}
                      />
                      {selectedOrder.executionItems.find((executionItem) => executionItem.id === item.id)
                        ? renderChecklistPhotos(
                            selectedOrder.executionItems.find((executionItem) => executionItem.id === item.id)!,
                            false,
                          )
                        : null}
                    </View>
                  ))}
                </Card>
                <Card style={styles.card}>
                  <View style={styles.infoRow}>
                    <Text style={styles.infoLabel}>Result</Text>
                    <Text style={styles.infoValue}>{inspectionResultLabel(inspectionRemark)}</Text>
                  </View>
                  <Text style={[styles.label, styles.labelGap]}>
                    Inspection remarks{inspectionRemarksRequired ? <Text style={styles.requiredMark}> *</Text> : null}
                  </Text>
                  <TextInput
                    style={[styles.input, styles.multiline, inspectionRemarksInvalid && styles.inputInvalid]}
                    placeholder="Needed when you return it"
                    placeholderTextColor={ui.faint}
                    multiline
                    value={selectedOrder.inspectorRemarks}
                    onChangeText={(text) => updateInspectorRemarks(selectedOrder.id, text)}
                  />
                  {inspectionRemarksInvalid ? (
                    <Text accessibilityRole="alert" style={styles.errorText}>
                      Add inspection remarks before returning or referring this work order for repair.
                    </Text>
                  ) : null}
                  {selectedOrder.rejectionRemarks.trim() ? (
                    <>
                      <Text style={[styles.label, styles.labelGap]}>Last time it was returned</Text>
                      <Text style={styles.rowBody}>“{selectedOrder.rejectionRemarks}”</Text>
                    </>
                  ) : null}
                </Card>
              </View>
            ) : null}
          </ScrollView>

          {showAction ? (
            <View style={[styles.bar, { paddingBottom: insets.bottom + 12 }]}>
              {isMechanicRole && canManuallyStart && !startDateReached ? (
                <Text style={styles.barNote}>
                  {selectedOrder.startDate
                    ? `Can start on ${formatReadableDate(selectedOrder.startDate)}`
                    : "Can start once Operations sets a start date"}
                </Text>
              ) : null}
              {isMechanicRole && canManuallyStart && startDateReached && !odometerStartReady ? (
                <Text style={styles.barNote}>{odometerStartBlockMessage}</Text>
              ) : null}
              <Button label={actionLabel} tone={actionTone} disabled={actionDisabled} onPress={runAction} />
            </View>
          ) : null}
        </KeyboardAvoidingView>

        <Sheet ref={menuSheet}>
          <Pressable
            onPress={() => {
              menuSheet.current?.close();
              void exportPDF();
            }}
            disabled={isExportingPDF}
            style={styles.menuRow}
            accessibilityRole="button"
            accessibilityLabel="Export the details and checklist to PDF"
          >
            <FileDown size={20} color={ui.inkSoft} />
            <Text style={type.body}>{isExportingPDF ? "Preparing the PDF…" : "Export to PDF"}</Text>
          </Pressable>
        </Sheet>

        <Sheet ref={startSheet} title="Start work?">
          <Text style={type.body}>{selectedOrder.plate} moves to In progress and you can mark the checklist.</Text>
          <View style={styles.sheetButtons}>
            <Button label="Not yet" tone="soft" style={styles.flex} onPress={() => startSheet.current?.close()} />
            <Button
              label="Start work"
              tone="gold"
              style={styles.flex}
              onPress={() => {
                startSheet.current?.close();
                void performWorkflowAction("START");
              }}
            />
          </View>
        </Sheet>

        <Sheet ref={repairSheet} title="Send this work order for repair?">
          <Text style={type.body}>
            At least one inspection item failed. This marks the maintenance type as Repair and sends the referral for repair review.
          </Text>
          <View style={styles.sheetButtons}>
            <Button label="Keep reviewing" tone="soft" style={styles.flex} onPress={() => repairSheet.current?.close()} />
            <Button
              label="Confirm repair referral"
              tone="danger"
              style={styles.flex}
              onPress={() => {
                repairSheet.current?.close();
                void performWorkflowAction("REPAIR");
              }}
            />
          </View>
        </Sheet>
        <Sheet
          ref={checklistSheet}
          title={checklistNoItems ? "No checklist yet" : "Finish the checklist first"}
          onClosed={() => setChecklistRequiredError(null)}
        >
          <Text style={type.body}>{checklistRequiredError?.split("\n")[0]}</Text>
          {checklistRequiredError
            ?.split("\n")
            .slice(1)
            .filter((line) => line.startsWith("- "))
            .map((line, index) => (
              <Text key={`${index}-${line}`} style={styles.rowBody}>
                • {line.slice(2)}
              </Text>
            ))}
          {checklistNoItems ? <Text style={styles.rowHint}>Ask Operations to assign or refresh the checklist.</Text> : null}
          <Button label="Got it" onPress={() => checklistSheet.current?.close()} />
        </Sheet>

        <Sheet ref={attachSheet} title="Add a photo">
          {([
            { source: "camera" as const, label: "Take a photo", icon: Camera },
            { source: "gallery" as const, label: "Choose from gallery", icon: ImageIcon },
            { source: "files" as const, label: "Choose a file", icon: FileDown },
          ]).map((option) => (
            <Pressable
              key={option.source}
              onPress={() => {
                attachSheet.current?.close();
                const target = attachTarget.current;
                if (target) void addAttachmentToItem(target.orderId, target.itemId, option.source);
              }}
              style={styles.menuRow}
              accessibilityRole="button"
            >
              <option.icon size={20} color={ui.inkSoft} />
              <Text style={type.body}>{option.label}</Text>
            </Pressable>
          ))}
        </Sheet>

        <ConfirmSheet
          ref={extensionCancelSheet}
          icon={CircleX}
          title="Cancel extension request?"
          body={
            extensionCancellationTarget
              ? "Your extension request will be cancelled. The request will remain in its history."
              : undefined
          }
          confirmLabel="Cancel request"
          tone="danger"
          busy={extensionSubmitting}
          onConfirm={() => void confirmExtensionCancellation()}
          onCancel={() => {
            extensionCancelSheet.current?.close();
            setExtensionCancellationTarget(null);
          }}
        />

        {preview ? (
          <PartPhotoViewer
            uri={preview.uri}
            onClose={() => setPreview(null)}
            onRemove={preview.onRemove}
            onError={() => {
              setPreview(null);
              notify({ kind: "err", title: "Couldn't show the photo", sub: "Upload it again." });
            }}
          />
        ) : null}
      </View>
    );
  }

  // Loading, or the work order left this person's list (the toast and Back already ran)
  return (
    <View style={[styles.page, { paddingTop: insets.top }]}>
      <View style={styles.topbar}>
        <Pressable onPress={closeOrder} style={styles.back} accessibilityRole="button" accessibilityLabel={`Back to ${route.params.from ?? "Maintenance"}`}>
          <ChevronLeft size={24} color={ui.navy} />
          <Text style={styles.backText}>{route.params.from ?? "Maintenance"}</Text>
        </Pressable>
      </View>
      <View style={styles.headerWrap}>
        <SkeletonRows count={3} />
      </View>
    </View>
  );
}

const PRIORITY_TEXT: Record<WorkOrder["priority"], string> = { HIGH: "High", MEDIUM: "Medium", LOW: "Low" };
const priorityText = (priority: WorkOrder["priority"]) => PRIORITY_TEXT[priority] ?? priority;
const sentence = (value: string) => value.charAt(0) + value.slice(1).toLowerCase();

/** Choice colors reinforce the text; they are never the only status cue. */
function Choice({ label, on, onPress, disabled = false, tone = "info" }: {
  label: string;
  on: boolean;
  onPress: () => void;
  disabled?: boolean;
  tone?: "success" | "info" | "fail" | "neutral";
}) {
  const toneColors = {
    success: { backgroundColor: ui.okBg, borderColor: ui.ok, color: ui.ok },
    info: { backgroundColor: ui.statusInfoBg, borderColor: ui.statusInfoFg, color: ui.statusInfoFg },
    fail: { backgroundColor: ui.statusErrorBg, borderColor: ui.statusErrorFg, color: ui.statusErrorFg },
    neutral: { backgroundColor: ui.soft, borderColor: ui.mutedStrong, color: ui.mutedStrong },
  }[tone];
  return (
    <Pressable
      onPress={onPress}
      disabled={disabled}
      accessibilityRole="radio"
      accessibilityState={{ selected: on, disabled }}
      style={({ pressed }) => [
        styles.choice,
        on && { backgroundColor: toneColors.backgroundColor, borderColor: toneColors.borderColor },
        disabled && !on && styles.choiceDisabled,
        pressed && !disabled && { opacity: 0.8 },
      ]}
    >
      <Text style={[styles.choiceText, on && { color: toneColors.color }]} maxFontSizeMultiplier={1.3}>
        {label}
      </Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  page: { flex: 1, backgroundColor: ui.page },
  flex: { flex: 1 },
  topbar: { flexDirection: "row", alignItems: "center", minHeight: 56, paddingHorizontal: 8, backgroundColor: ui.page },
  back: { flexDirection: "row", alignItems: "center", minHeight: TOUCH, paddingRight: 12 },
  backText: { color: ui.navy, fontWeight: "600", fontSize: 16 },
  scrollContent: { paddingBottom: 36 },
  headerWrap: { paddingHorizontal: 18, paddingTop: 6, paddingBottom: 18, gap: 12 },
  header: { padding: 18 },
  headerTop: { flexDirection: "row", alignItems: "center", gap: 12, flexWrap: "wrap" },
  priorityText: { fontSize: 13, fontWeight: "600", color: ui.ink },
  headerTitle: { fontSize: 24, lineHeight: 29, fontWeight: "600", color: ui.ink, marginTop: 8 },
  headerLine: { fontSize: 15, lineHeight: 22, color: ui.body, marginTop: 4 },
  mono: { fontFamily: "monospace", fontWeight: "500", color: ui.inkSoft },
  offPath: { marginTop: 12, alignSelf: "flex-start", fontSize: 13, fontWeight: "700", color: ui.body, backgroundColor: ui.soft, paddingHorizontal: 10, paddingVertical: 4, borderRadius: radius.pill, overflow: "hidden" },
  remark: { marginTop: 12, padding: 12, borderRadius: 12, backgroundColor: ui.backRow, borderWidth: 1, borderColor: ui.backRing },
  remarkTitle: { fontSize: 13, fontWeight: "700", color: ui.soonFg },
  remarkText: { fontSize: 15, color: ui.ink, marginTop: 2 },
  queueNotice: { marginTop: 12, padding: 12, borderRadius: 12, backgroundColor: ui.soonBg, borderWidth: 1, borderColor: ui.backRing, gap: 4 },
  queueTitle: { fontSize: 14, fontWeight: "700", color: ui.soonFg },
  queueBody: { fontSize: 14, lineHeight: 20, color: ui.ink },
  section: { paddingHorizontal: 18, paddingTop: 20, gap: 18 },
  card: { backgroundColor: ui.card, borderRadius: radius.card, padding: 20 },
  listCard: { paddingVertical: 8 },
  cardHead: { flexDirection: "row", alignItems: "center", gap: 10 },
  topGap: { marginTop: 12 },
  muted: { fontSize: 15, lineHeight: 22, color: ui.muted, marginTop: 6 },
  label: { fontSize: 14, fontWeight: "600", color: ui.mutedStrong, marginBottom: 8 },
  requiredMark: { color: "#dc2626" },
  labelGap: { marginTop: 18 },
  rowTitle: { fontSize: 16, fontWeight: "600", color: ui.ink },
  rowBody: { fontSize: 15, color: ui.body, marginTop: 4, lineHeight: 22 },
  rowHint: { fontSize: 14, color: ui.muted, marginTop: 6, lineHeight: 20 },
  line: { borderTopWidth: 1, borderTopColor: ui.hairline },
  listNote: { paddingHorizontal: 18, paddingVertical: 16 },
  infoRow: { flexDirection: "row", justifyContent: "space-between", alignItems: "flex-start", gap: 14, paddingVertical: 16, paddingHorizontal: 18 },
  infoLabel: { fontSize: 14, color: ui.muted, flexShrink: 0, maxWidth: "45%" },
  infoValue: { fontSize: 14, color: ui.ink, fontWeight: "500", flex: 1, textAlign: "right" },
  priorityDetailHigh: { fontWeight: "600", color: ui.ink },
  priorityDetailMuted: { fontWeight: "500", color: ui.muted },
  itemBlock: { paddingHorizontal: 18, paddingVertical: 18, gap: 8 },
  choices: { flexDirection: "row", flexWrap: "wrap", gap: 10, marginTop: 12 },
  choicesInvalid: { borderWidth: 1.5, borderColor: ui.statusErrorFg, borderRadius: radius.field, padding: 6 },
  choice: { minHeight: TOUCH, paddingHorizontal: 14, borderRadius: radius.pill, borderWidth: 1, borderColor: ui.trackerIdle, backgroundColor: ui.card, alignItems: "center", justifyContent: "center" },
  choiceDisabled: { opacity: 0.5 },
  choiceText: { fontSize: 14, fontWeight: "600", color: ui.inkSoft },
  choiceTextOn: { color: "#ffffff" },
  input: { minHeight: 52, borderRadius: radius.field, borderWidth: 1, borderColor: ui.tabLine, backgroundColor: ui.card, paddingHorizontal: 16, fontSize: 16, color: ui.ink, marginTop: 10 },
  inputInvalid: { borderColor: ui.statusErrorFg, borderWidth: 1.5 },
  inputReadOnly: { backgroundColor: ui.page, color: ui.body },
  multiline: { minHeight: 112, paddingTop: 14, textAlignVertical: "top" },
  fieldRow: { flexDirection: "row", gap: 12, marginTop: 18 },
  suggestions: { marginTop: 6, borderRadius: radius.field, borderWidth: 1, borderColor: ui.tabLine, overflow: "hidden" },
  suggestion: { minHeight: TOUCH, justifyContent: "center", paddingHorizontal: 14, borderTopWidth: 1, borderTopColor: ui.hairline },
  suggestionEmpty: { padding: 12, marginTop: 0 },
  addPhoto: { flexDirection: "row", alignItems: "center", gap: 6, minHeight: TOUCH, paddingHorizontal: 8 },
  fileRow: { flexDirection: "row", alignItems: "center", gap: 8, minHeight: TOUCH },
  photoRequiredGroup: { marginTop: 8, borderRadius: radius.field, padding: 2 },
  checklistPhotos: { marginTop: 8, gap: 4 },
  checklistPhotosInvalid: { borderWidth: 1.5, borderColor: ui.statusErrorFg, borderRadius: radius.field, padding: 8 },
  photoPreview: { width: 128, height: 88, borderRadius: radius.field, overflow: "hidden", backgroundColor: ui.soft, marginVertical: 4 },
  photoPreviewImage: { width: "100%", height: "100%" },
  photoPreviewFallback: { flex: 1, alignItems: "center", justifyContent: "center" },
  partBlock: { paddingVertical: 16, gap: 6 },
  costMetrics: { flexDirection: "row", gap: 10, marginTop: 16 },
  costMetric: { flex: 1, minWidth: 0, padding: 14, borderRadius: radius.field, backgroundColor: ui.page },
  costMetricLabel: { fontSize: 12, fontWeight: "600", color: ui.mutedStrong },
  costMetricValue: { fontSize: 16, fontWeight: "700", color: ui.ink, marginTop: 6 },
  partsDetails: { marginTop: 16, paddingTop: 14, borderTopWidth: 1, borderTopColor: ui.hairline },
  partsHeading: { fontSize: 14, fontWeight: "700", color: ui.ink, marginBottom: 4 },
  money: { fontFamily: "monospace", fontSize: 14, fontWeight: "500", color: ui.ink },
  fileLink: { flex: 1, minHeight: TOUCH, justifyContent: "center" },
  link: { color: ui.navy, fontWeight: "700", fontSize: 14 },
  linkButton: { minHeight: TOUCH, justifyContent: "center", paddingHorizontal: 6 },
  errorText: { fontSize: 14, color: ui.lateFg, fontWeight: "600", marginTop: 4 },
  okText: { fontSize: 14, color: ui.ok, fontWeight: "600", marginTop: 4 },
  extension: { gap: 4, marginTop: 8 },
  historyItem: { paddingVertical: 10 },
  bar: { paddingHorizontal: 18, paddingTop: 14, backgroundColor: ui.card, borderTopWidth: 1, borderTopColor: ui.chip, gap: 10 },
  barNote: { fontSize: 14, color: ui.body },
  menuRow: { flexDirection: "row", alignItems: "center", gap: 12, minHeight: 52 },
  sheetButtons: { flexDirection: "row", gap: 12 },
});
