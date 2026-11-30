import "server-only";
import type { Prisma } from "@/generated/prisma/client";
import type { CriterionResult } from "@/config/review-criteria";
import type { MissingItem } from "@/lib/completeness";
import { enumParam, firstParam, pageWindow, parseListParams, type Page, type SearchParams } from "@/lib/list-params";
import {
  EDITABLE_STATUS_KEYS,
  OPEN_STATUS_KEYS,
  parseCustomValues,
  parseRequirementSnapshot,
  type RequirementSpec,
  recommendationDecision,
  type Decision,
  groupByProgram,
} from "@/lib/requests";
import { statusTone, SYSTEM_STATUS_KEYS, type SystemStatusKey } from "@/lib/workflow";
import type { StatusTone } from "@/components/ui/surface";
import { can } from "@/server/authz/permissions";
import { ROLE_LABELS, type Role } from "@/server/authz/roles";
import { scopeComments, scopeRequests, type Actor } from "@/server/authz/scope";
import { db } from "@/server/db";
import { PAGE_SIZE, assertCan, containsAny } from "@/server/services/admin/common";
import { audit } from "@/server/services/audit";
import { statusMap } from "./common";
import { managerMayDecide } from "./decisions";
import { canChangeScope } from "./review";

// Request read paths (Phase 3). Every query starts from `scopeRequests` (drafts only for their own
// association, D-079) and comments from `scopeComments` (internal notes never for officers). The
// detail is shaped per role: the officer's version is built without any internal data.

/** A system status, or «بعد التعديل»: what the unit sees for a resubmitted request under review (D-130). */
export type StatusKey = SystemStatusKey | "RESUBMITTED";
export type StatusView = { key: StatusKey; name: string; tone: StatusTone };
const statusView = (s: { key: string; name: string; colorToken: string }): StatusView => ({ key: s.key as SystemStatusKey, name: s.name, tone: statusTone(s.colorToken) });

export const RESUBMITTED_STATUS: StatusView = { key: "RESUBMITTED", name: "بعد التعديل", tone: "info" };
/** Staff see a request the association sent back after edits as «بعد التعديل» while it is under review. */
function unitStatus(actor: Actor, s: { key: string; name: string; colorToken: string }, resubmittedAt: Date | null): StatusView {
  return actor.role !== "ASSOCIATION_OFFICER" && s.key === "UNDER_REVIEW" && resubmittedAt ? RESUBMITTED_STATUS : statusView(s);
}

// ---------------------------------------------------------------------------
// Lists
// ---------------------------------------------------------------------------

/** Open statuses the unit is responsible for; only these can be overdue against the review deadline. */
const SLA_STATUS_KEYS = ["SUBMITTED", "COMPLETENESS_CHECK", "UNDER_REVIEW"] as const;
const HIDDEN_HISTORY_KEYS = ["DRAFT", "COMPLETENESS_CHECK"] as const;

export const REQUEST_SORTS = ["submittedAt", "updatedAt", "slaDueAt", "title", "referenceNo"] as const;
export type RequestSort = (typeof REQUEST_SORTS)[number];

/** mine = the officer's association; queue = assigned to the supervisor and open; scope = everything the actor may read. */
export type RequestListView = "mine" | "queue" | "scope";

export function parseRequestListParams(params: SearchParams, view: RequestListView) {
  const supervisor = firstParam(params, "supervisor");
  const track = firstParam(params, "track");
  const program = firstParam(params, "program");
  const association = firstParam(params, "association");
  return {
    ...parseListParams(params, REQUEST_SORTS, { sort: view === "mine" ? "updatedAt" : "submittedAt", dir: "desc" }),
    status: enumParam(params, "status", [...SYSTEM_STATUS_KEYS, "RESUBMITTED"] as const),
    track: track && /^[a-z0-9]{8,40}$/.test(track) ? track : undefined,
    /** Classified requests only (D-123): the dashboards link here. */
    program: program && /^[a-z0-9]{8,40}$/.test(program) ? program : undefined,
    supervisor: supervisor === "none" || (supervisor && /^[a-z0-9]{8,40}$/.test(supervisor)) ? supervisor : undefined,
    association: association && /^[a-z0-9]{8,40}$/.test(association) ? association : undefined,
    /** Only requests past their review deadline in a status the unit is responsible for. */
    overdue: firstParam(params, "overdue") === "1",
    /** «ذات أولوية» (D-127): returned to the association, or past the review deadline. */
    priority: firstParam(params, "priority") === "1",
    /** Assigned to the viewer and not yet opened by them (D-127). */
    unopened: firstParam(params, "unopened") === "1",
    /** Under review and waiting for the unit manager after the supervisor's evaluation (D-116). */
    stage: enumParam(params, "stage", ["manager", "supervisor"] as const),
  };
}
export type RequestListParams = ReturnType<typeof parseRequestListParams>;

async function baseWhere(actor: Actor, view: RequestListView): Promise<Prisma.RequestWhereInput> {
  assertCan(actor, "requests.read");
  const scope = scopeRequests(actor);
  if (view === "mine") return actor.role === "ASSOCIATION_OFFICER" ? scope : { id: { in: [] } };
  if (view === "queue") {
    const statuses = await statusMap();
    return { AND: [scope, { assignedSupervisorId: actor.id, statusId: { in: OPEN_STATUS_KEYS.map((k) => statuses[k].id) } }] };
  }
  return scope;
}

const listSelect = {
  id: true,
  referenceNo: true,
  title: true,
  submittedAt: true,
  updatedAt: true,
  slaDueAt: true,
  decidedAt: true,
  assignedSupervisorId: true,
  reviewStage: true,
  status: { select: { key: true, name: true, colorToken: true } },
  track: { select: { id: true, number: true, name: true, supervisors: { where: { user: { isActive: true, role: "SUPERVISOR" } }, take: 1, select: { userId: true } } } },
  requestType: { select: { name: true } },
  program: { select: { id: true, number: true, name: true } },
  initiative: { select: { number: true, name: true } },
  association: { select: { name: true } },
  assignedSupervisor: { select: { name: true, isActive: true } },
  evaluations: { orderBy: { createdAt: "desc" }, take: 1, select: { recommendation: true } },
  resubmittedAt: true,
  lastActivityAt: true,
} satisfies Prisma.RequestSelect;

export type RequestRow = {
  id: string;
  referenceNo: string | null;
  title: string;
  status: StatusView;
  /** Chosen by the association (D-123). */
  track: { id: string; number: number; name: string } | null;
  requestType: string | null;
  /** Set only when the supervisor classified the request (D-123). */
  program: { id: string; number: number; name: string } | null;
  initiative: { number: number; name: string } | null;
  association: string;
  supervisor: { name: string; isActive: boolean } | null;
  submittedAt: Date | null;
  updatedAt: Date;
  slaDueAt: Date | null;
  overdue: boolean;
  /** The viewer may return or reject it now (and approve it, when `approvable`, D-139, D-145). */
  decidable: boolean;
  /** The unit manager may give the final approval: the supervisor has evaluated it (D-116). */
  approvable: boolean;
  /** Staff only: under review and with the unit manager (D-116). */
  withManager: boolean;
  /** Staff only, while it is with the unit manager: what the supervisor recommended (D-139). */
  recommendation: Decision | null;
  /** Something happened on it since the viewer last opened it: the row shows «جديد» (D-130). */
  isNew: boolean;
};

export async function listRequests(actor: Actor, params: RequestListParams, view: RequestListView, now: Date = new Date()): Promise<Page<RequestRow>> {
  const base = await baseWhere(actor, view);
  const and: Prisma.RequestWhereInput[] = [base];
  const staff = actor.role !== "ASSOCIATION_OFFICER";
  if (params.status === "RESUBMITTED") and.push(staff ? { status: { key: "UNDER_REVIEW" }, resubmittedAt: { not: null } } : { id: { in: [] } });
  else if (params.status === "UNDER_REVIEW" && staff) and.push({ status: { key: "UNDER_REVIEW" }, resubmittedAt: null });
  else if (params.status) and.push({ status: { key: params.status } });
  if (params.track) and.push({ trackId: params.track });
  if (params.program) and.push({ OR: [{ programId: params.program }, { initiatives: { some: { initiative: { programId: params.program } } } }] });
  if (params.association) and.push({ associationId: params.association });
  // «غير مسند» counts open requests only, as the dashboards do (D-128).
  if (params.supervisor === "none") and.push({ assignedSupervisorId: null, status: { key: { in: [...OPEN_STATUS_KEYS] } } });
  else if (params.supervisor) and.push({ assignedSupervisorId: params.supervisor });
  if (params.q) and.push({ OR: [...containsAny(params.q, ["title", "referenceNo"] as const), { association: { name: { contains: params.q } } }] });
  const overdueWhere: Prisma.RequestWhereInput = { status: { key: { in: [...SLA_STATUS_KEYS] } }, slaDueAt: { lt: now } };
  if (params.overdue) and.push(overdueWhere);
  if (params.priority) and.push({ OR: [{ status: { key: "RETURNED" } }, overdueWhere] });
  if (params.unopened) and.push({ assignedSupervisorId: actor.id, reviewerOpenedAt: null });
  if (params.stage && actor.role !== "ASSOCIATION_OFFICER") and.push({ status: { key: "UNDER_REVIEW" }, reviewStage: params.stage === "manager" ? "MANAGER" : "SUPERVISOR" });
  const where: Prisma.RequestWhereInput = { AND: and };

  const total = await db.request.count({ where });
  const win = pageWindow(total, params.page, PAGE_SIZE);
  const orderBy: Prisma.RequestOrderByWithRelationInput[] = [
    params.sort === "submittedAt" || params.sort === "slaDueAt" || params.sort === "referenceNo"
      ? { [params.sort]: { sort: params.dir, nulls: "last" } }
      : { [params.sort]: params.dir },
    { id: "asc" },
  ];
  const rows = await db.request.findMany({ where, orderBy, skip: win.skip, take: win.take, select: listSelect });
  const seen = await seenMap(actor.id, rows.map((r) => r.id));
  const slaKeys: readonly string[] = SLA_STATUS_KEYS;
  const items = rows.map((r) => ({
    id: r.id,
    referenceNo: r.referenceNo,
    title: r.title,
    status: unitStatus(actor, r.status, r.resubmittedAt),
    track: r.track && { id: r.track.id, number: r.track.number, name: r.track.name },
    requestType: r.requestType?.name ?? null,
    program: r.program,
    initiative: r.initiative,
    association: r.association.name,
    supervisor: r.assignedSupervisor,
    submittedAt: r.submittedAt,
    updatedAt: r.updatedAt,
    slaDueAt: r.slaDueAt,
    overdue: Boolean(r.slaDueAt && slaKeys.includes(r.status.key) && r.slaDueAt < now),
    decidable: r.status.key === "UNDER_REVIEW" && (actor.role === "UNIT_MANAGER" ? managerMayDecide(r.reviewStage, r.track) : actor.role === "SUPERVISOR" && r.reviewStage === "SUPERVISOR" && actor.trackIds.includes(r.track?.id ?? "")),
    approvable: r.status.key === "UNDER_REVIEW" && actor.role === "UNIT_MANAGER" && r.reviewStage === "MANAGER",
    withManager: actor.role !== "ASSOCIATION_OFFICER" && r.status.key === "UNDER_REVIEW" && r.reviewStage === "MANAGER",
    recommendation: actor.role !== "ASSOCIATION_OFFICER" && r.status.key === "UNDER_REVIEW" && r.reviewStage === "MANAGER" && r.evaluations[0] ? recommendationDecision(r.evaluations[0].recommendation) : null,
    isNew: isNewTo(seen, r),
  }));
  return { items, total, page: win.page, pageSize: PAGE_SIZE, pageCount: win.pageCount };
}

/** The viewer's last opening of each listed request (D-130). */
async function seenMap(userId: string, requestIds: string[]): Promise<Map<string, Date>> {
  if (requestIds.length === 0) return new Map();
  const rows = await db.requestSeen.findMany({ where: { userId, requestId: { in: requestIds } }, select: { requestId: true, seenAt: true } });
  return new Map(rows.map((r) => [r.requestId, r.seenAt]));
}

/** «جديد»: never opened by the viewer, or acted on since; a draft is the officer's own work. */
function isNewTo(seen: Map<string, Date>, r: { id: string; lastActivityAt: Date; status: { key: string } }): boolean {
  if (r.status.key === "DRAFT") return false;
  const at = seen.get(r.id);
  return !at || at < r.lastActivityAt;
}

/** Counts per status for the big status numbers (all statuses in order, zeros included). */
export async function requestStatusCounts(actor: Actor, view: RequestListView): Promise<(StatusView & { count: number })[]> {
  const base = await baseWhere(actor, view);
  const staff = actor.role !== "ASSOCIATION_OFFICER";
  const [statuses, grouped, resubmitted] = await Promise.all([
    db.requestStatus.findMany({ orderBy: { sortOrder: "asc" }, select: { id: true, key: true, name: true, colorToken: true } }),
    db.request.groupBy({ by: ["statusId"], where: base, _count: { _all: true } }),
    staff ? db.request.count({ where: { AND: [base, { status: { key: "UNDER_REVIEW" }, resubmittedAt: { not: null } }] } }) : Promise.resolve(0),
  ]);
  const showDrafts = view === "mine";
  return statuses
    .filter((s) => (showDrafts || s.key !== "DRAFT") && s.key !== "COMPLETENESS_CHECK")
    .filter((s) => view !== "queue" || (OPEN_STATUS_KEYS as readonly string[]).includes(s.key))
    .flatMap((s) => {
      const count = grouped.find((g) => g.statusId === s.id)?._count._all ?? 0;
      // The unit's own figure for requests sent back after edits, beside «قيد المراجعة» (D-130).
      if (staff && s.key === "UNDER_REVIEW") return [{ ...statusView(s), count: count - resubmitted }, { ...RESUBMITTED_STATUS, count: resubmitted }];
      return [{ ...statusView(s), count }];
    });
}

/** Tracks and supervisors offered in the list filters, limited to the actor's scope. */
export async function requestFilterOptions(actor: Actor) {
  assertCan(actor, "requests.read");
  const trackWhere: Prisma.TrackWhereInput = actor.role === "SUPERVISOR" ? { id: { in: [...actor.trackIds] } } : {};
  const [tracks, supervisors] = await Promise.all([
    db.track.findMany({ where: trackWhere, orderBy: [{ sortOrder: "asc" }, { number: "asc" }], select: { id: true, number: true, name: true } }),
    actor.role === "UNIT_MANAGER" || actor.role === "SUPER_ADMIN"
      ? db.user.findMany({ where: { role: "SUPERVISOR" }, orderBy: { name: "asc" }, select: { id: true, name: true, isActive: true } })
      : Promise.resolve([]),
  ]);
  return { tracks, supervisors };
}

// ---------------------------------------------------------------------------
// Detail
// ---------------------------------------------------------------------------

export type VersionView = { id: string; versionNo: number; fileName: string; size: number; createdAt: Date; uploadedBy: string };
export type FileView = { attachmentId: string; title: string; current: VersionView | null; versions: VersionView[] };
export type RequirementRowView = RequirementSpec & { value: string | null; files: FileView[] };

// `programs`: every chosen programme, recorded since a request may cover several (2026-11-12); older
// snapshots have the main programme only.
export type ScopeSnapshotView = { program: { number: number; name: string } | null; programs?: { number: number; name: string }[]; initiatives: { number: number; name: string }[] };

/** Staff only (D-116): who acts next, the supervisor's signed evaluations and scope changes. */
export type ReviewView = {
  stage: "SUPERVISOR" | "MANAGER";
  evaluations: {
    id: string;
    reviewer: string;
    criteria: CriterionResult[];
    note: string | null;
    /** What the supervisor recommended, and why when returning or rejecting (D-139). */
    recommendation: Decision;
    reason: string | null;
    /** The electronic seal of the supervisor's signing (D-122). */
    seal: SealView | null;
    createdAt: Date;
    /** The unit manager's last change to the criteria or the note (D-120). */
    edited: { by: string; at: Date } | null;
  }[];
  /** The unit manager's signed final approvals (D-117). */
  approvals: { id: string; manager: string; seal: (SealView & { verifyCode: string | null }) | null; createdAt: Date }[];
  scopeChanges: { id: string; actor: string; actorRole: string; before: ScopeSnapshotView; after: ScopeSnapshotView; note: string | null; createdAt: Date }[];
  /** Who held the request and when it moved (D-146). A null actor is the automatic assignment. */
  assignments: { id: string; from: string | null; to: string | null; actor: string | null; reason: string | null; createdAt: Date }[];
};

export type SealView = { serial: string };

/**
 * The approved document's electronic seals and verification code (D-122), for every reader of an
 * approved request, the association included: the printed copy carries them.
 */
export type CertificateView = {
  verifyCode: string;
  signers: { kind: "EVALUATION" | "APPROVAL"; name: string; serial: string; signedAt: Date }[];
};

export type TimelineEntry = { id: string; from: StatusView | null; to: StatusView; actor: string | null; /** Staff only (D-146). */ actorRole: Role | null; note: string | null; createdAt: Date };

export type CommentView = {
  id: string;
  author: { name: string; role: string; isStaff: boolean };
  body: string;
  isInternal: boolean;
  isReply: boolean;
  createdAt: Date;
  files: FileView[];
};

export type RequestCapabilities = {
  canEdit: boolean;
  canDiscard: boolean;
  /** The formal document: staff always; the association only once the request is approved (D-114). */
  canPrint: boolean;
  /** Return or reject: a supervisor of the track before evaluating (D-145); the unit manager after the recommendation or with no active supervisor (D-139). */
  canDecide: boolean;
  /** The evaluation and recommendation: any supervisor of the track, at the supervisor stage (D-116, D-139, D-144). */
  canEvaluate: boolean;
  /** The unit manager waits for the supervisor's recommendation (D-139). */
  awaitsSupervisor: boolean;
  /** Final approval: the unit manager, once the supervisor has evaluated and signed (D-116). */
  canApprove: boolean;
  /** Change the programme and initiatives, never the content (D-116). */
  canChangeScope: boolean;
  /** The unit manager changes the supervisor's evaluation before deciding (D-120). */
  canEditEvaluation: boolean;
  canReassign: boolean;
  canComment: boolean;
  canWriteInternal: boolean;
  canUploadToComment: boolean;
  /** Staff viewing a returned request: the association may still be changing it (D-078). */
  returnedNotice: boolean;
};

const versionSelect = { id: true, versionNo: true, fileName: true, size: true, createdAt: true, uploadedBy: { select: { name: true } } } satisfies Prisma.AttachmentVersionSelect;

type AttachmentRow = {
  id: string;
  title: string;
  currentVersionId: string | null;
  attachmentType?: { key: string } | null;
  versions: { id: string; versionNo: number; fileName: string; size: number; createdAt: Date; uploadedBy: { name: string } }[];
};

function fileView(a: AttachmentRow): FileView {
  const versions = [...a.versions]
    .sort((x, y) => y.versionNo - x.versionNo)
    .map((v) => ({ id: v.id, versionNo: v.versionNo, fileName: v.fileName, size: v.size, createdAt: v.createdAt, uploadedBy: v.uploadedBy.name }));
  return { attachmentId: a.id, title: a.title, current: versions.find((v) => v.id === a.currentVersionId) ?? versions[0] ?? null, versions };
}

/** The latest approval's seal and the supervisor's seal it approved (D-122). */
async function requestCertificate(requestId: string): Promise<CertificateView | null> {
  const approval = await db.requestApproval.findFirst({
    where: { requestId },
    orderBy: { createdAt: "desc" },
    select: { seal: { select: { serial: true, verifyCode: true, payload: true, createdAt: true, signer: { select: { name: true } } } } },
  });
  const seal = approval?.seal;
  if (!seal?.verifyCode) return null;
  const { evaluationSeal } = JSON.parse(seal.payload) as { evaluationSeal?: string };
  const evaluation = evaluationSeal
    ? await db.requestSeal.findUnique({ where: { serial: evaluationSeal }, select: { serial: true, createdAt: true, signer: { select: { name: true } } } })
    : null;
  return {
    verifyCode: seal.verifyCode,
    signers: [
      ...(evaluation ? [{ kind: "EVALUATION" as const, name: evaluation.signer.name, serial: evaluation.serial, signedAt: evaluation.createdAt }] : []),
      { kind: "APPROVAL" as const, name: seal.signer.name, serial: seal.serial, signedAt: seal.createdAt },
    ],
  };
}

/**
 * The request page for any role, or null when the actor may not read it (drafts of other
 * associations and every draft for staff included). Opening a submitted request as super admin is
 * audited (D-071).
 */
export async function getRequestDetail(actor: Actor, id: string) {
  if (!can(actor.role, "requests.read")) return null;
  const request = await db.request.findFirst({
    where: { AND: [scopeRequests(actor), { id }] },
    include: {
      status: { select: { key: true, name: true, colorToken: true } },
      track: {
        select: {
          id: true,
          number: true,
          name: true,
          supervisors: { where: { user: { isActive: true, role: "SUPERVISOR" } }, take: 1, select: { userId: true } },
          programs: { orderBy: { program: { number: "asc" } }, select: { program: { select: { id: true, number: true, name: true, archivedAt: true } } } },
        },
      },
      requestType: { select: { id: true, name: true, requiresDetail: true } },
      program: { select: { id: true, number: true, name: true, isActive: true, archivedAt: true } },
      initiative: { select: { id: true, number: true, name: true, isActive: true, archivedAt: true } },
      initiatives: { orderBy: [{ sortOrder: "asc" }, { initiativeId: "asc" }], select: { initiative: { select: { id: true, number: true, name: true, program: { select: { id: true, number: true, name: true } } } } } },
      association: { select: { id: true, name: true, isActive: true } },
      createdBy: { select: { name: true } },
      assignedSupervisor: { select: { id: true, name: true, username: true, isActive: true } },
      attachments: {
        where: { ownerType: "REQUEST" },
        orderBy: { createdAt: "asc" },
        select: { id: true, title: true, currentVersionId: true, attachmentType: { select: { key: true } }, versions: { select: versionSelect } },
      },
    },
  });
  if (!request) return null;
  const isOfficer = actor.role === "ASSOCIATION_OFFICER";
  const statusKey = request.status.key as SystemStatusKey;
  const editable = (EDITABLE_STATUS_KEYS as readonly string[]).includes(statusKey);

  // Initiative requirements no longer apply to new requests (D-123); those submitted before keep
  // the requirements recorded at their submission.
  const specs = (!editable && parseRequirementSnapshot(request.requirementsSnapshot)) || [];
  const custom = parseCustomValues(request.customFields);
  const files = request.attachments.map((a) => ({ typeKey: a.attachmentType?.key ?? null, view: fileView(a) }));
  const attachmentKeys = new Set(specs.filter((s) => s.kind === "ATTACHMENT").map((s) => s.attachmentType?.key ?? s.key));
  const requirements: RequirementRowView[] = specs.map((s) => ({
    ...s,
    value: s.kind === "FIELD" ? (custom[s.key] ?? null) : null,
    files: s.kind === "ATTACHMENT" ? files.filter((f) => f.typeKey === (s.attachmentType?.key ?? s.key)).map((f) => f.view) : [],
  }));
  const fieldKeys = new Set(specs.filter((s) => s.kind === "FIELD").map((s) => s.key));
  const otherValues = Object.entries(custom).filter(([k, v]) => !fieldKeys.has(k) && v.trim()).map(([key, value]) => ({ key, value }));
  const otherFiles = files.filter((f) => !f.typeKey || !attachmentKeys.has(f.typeKey)).map((f) => f.view);

  const [history, check, comments] = await Promise.all([
    db.requestStatusHistory.findMany({
      where: { requestId: id },
      orderBy: [{ createdAt: "asc" }, { id: "asc" }],
      select: {
        id: true,
        note: true,
        createdAt: true,
        fromStatus: { select: { key: true, name: true, colorToken: true } },
        toStatus: { select: { key: true, name: true, colorToken: true } },
        actor: { select: { name: true, role: true } },
      },
    }),
    db.completenessCheck.findFirst({ where: { requestId: id }, orderBy: [{ createdAt: "desc" }, { id: "desc" }], select: { passed: true, missing: true, ranBy: true, createdAt: true } }),
    db.comment.findMany({
      where: { AND: [scopeComments(actor), { requestId: id }] },
      orderBy: [{ createdAt: "asc" }, { id: "asc" }],
      select: {
        id: true,
        body: true,
        isInternal: true,
        parentId: true,
        createdAt: true,
        author: { select: { name: true, role: true } },
        attachments: { orderBy: { createdAt: "asc" }, select: { id: true, title: true, currentVersionId: true, versions: { select: versionSelect } } },
      },
    }),
  ]);

  // The draft and the completeness check (which passes within the submission) are not shown (D-127).
  const timeline: TimelineEntry[] = history.filter((h) => !(HIDDEN_HISTORY_KEYS as readonly string[]).includes(h.toStatus.key)).map((h) => ({
    id: h.id,
    from: h.fromStatus ? statusView(h.fromStatus) : null,
    to: statusView(h.toStatus),
    actor: h.actor?.name ?? null,
    actorRole: isOfficer ? null : ((h.actor?.role as Role | undefined) ?? null),
    note: h.note,
    createdAt: h.createdAt,
  }));

  const commentViews: CommentView[] = comments.map((c) => ({
    id: c.id,
    author: { name: c.author.name, role: ROLE_LABELS[c.author.role as Role] ?? "", isStaff: c.author.role !== "ASSOCIATION_OFFICER" },
    body: c.body,
    // Officers never receive internal rows (scopeComments); the flag is still false for them.
    isInternal: isOfficer ? false : c.isInternal,
    isReply: Boolean(c.parentId),
    createdAt: c.createdAt,
    files: c.attachments.map(fileView),
  }));

  const open = (OPEN_STATUS_KEYS as readonly string[]).includes(statusKey);
  const submitted = request.referenceNo !== null;
  const capabilities: RequestCapabilities = {
    canEdit: isOfficer && editable && request.association.isActive && can(actor.role, "requests.editDraft"),
    canDiscard: isOfficer && statusKey === "DRAFT" && !submitted,
    canPrint: !isOfficer || statusKey === "APPROVED",
    canDecide:
      statusKey === "UNDER_REVIEW" &&
      can(actor.role, "requests.review") &&
      (actor.role === "UNIT_MANAGER" ? managerMayDecide(request.reviewStage, request.track) : actor.role === "SUPERVISOR" && request.reviewStage === "SUPERVISOR" && actor.trackIds.includes(request.track?.id ?? "")),
    awaitsSupervisor: statusKey === "UNDER_REVIEW" && actor.role === "UNIT_MANAGER" && !managerMayDecide(request.reviewStage, request.track),
    canEvaluate: statusKey === "UNDER_REVIEW" && actor.role === "SUPERVISOR" && can(actor.role, "requests.review") && actor.trackIds.includes(request.track?.id ?? "") && request.reviewStage === "SUPERVISOR",
    canApprove: statusKey === "UNDER_REVIEW" && actor.role === "UNIT_MANAGER" && can(actor.role, "requests.review") && request.reviewStage === "MANAGER",
    canChangeScope: canChangeScope(actor, { statusKey, reviewStage: request.reviewStage, trackId: request.track?.id ?? null }),
    // The evaluation exists exactly when the request waits for the manager (D-116).
    canEditEvaluation: statusKey === "UNDER_REVIEW" && actor.role === "UNIT_MANAGER" && can(actor.role, "requests.review") && request.reviewStage === "MANAGER",
    canReassign: open && submitted && can(actor.role, "requests.assign"),
    canComment: submitted && can(actor.role, "comments.write"),
    canWriteInternal: submitted && can(actor.role, "comments.writeInternal"),
    canUploadToComment: submitted && can(actor.role, "comments.write") && can(actor.role, "attachments.upload"),
    returnedNotice: !isOfficer && statusKey === "RETURNED",
  };

  // The two-step review is the unit's own business: none of it reaches the association (D-116).
  let review: ReviewView | null = null;
  if (!isOfficer) {
    const [evaluations, approvals, scopeChanges, assignments] = await Promise.all([
      db.requestEvaluation.findMany({
        where: { requestId: id },
        orderBy: { createdAt: "asc" },
        select: { id: true, criteria: true, note: true, recommendation: true, reason: true, seal: { select: { serial: true } }, createdAt: true, editedAt: true, reviewer: { select: { name: true } }, editedBy: { select: { name: true } } },
      }),
      db.requestApproval.findMany({
        where: { requestId: id },
        orderBy: { createdAt: "asc" },
        select: { id: true, seal: { select: { serial: true, verifyCode: true } }, createdAt: true, manager: { select: { name: true } } },
      }),
      db.requestScopeChange.findMany({
        where: { requestId: id },
        orderBy: { createdAt: "asc" },
        select: { id: true, before: true, after: true, note: true, createdAt: true, actor: { select: { name: true, role: true } } },
      }),
      db.assignmentHistory.findMany({
        where: { requestId: id },
        orderBy: { createdAt: "asc" },
        select: { id: true, reason: true, createdAt: true, fromUser: { select: { name: true } }, toUser: { select: { name: true } }, actor: { select: { name: true } } },
      }),
    ]);
    review = {
      stage: request.reviewStage,
      evaluations: evaluations.map((e) => ({
        id: e.id,
        reviewer: e.reviewer.name,
        criteria: (Array.isArray(e.criteria) ? e.criteria : []) as CriterionResult[],
        note: e.note,
        recommendation: recommendationDecision(e.recommendation),
        reason: e.reason,
        seal: e.seal,
        createdAt: e.createdAt,
        edited: e.editedAt && e.editedBy ? { by: e.editedBy.name, at: e.editedAt } : null,
      })),
      approvals: approvals.map((a) => ({ id: a.id, manager: a.manager.name, seal: a.seal, createdAt: a.createdAt })),
      scopeChanges: scopeChanges.map((c) => ({
        id: c.id,
        actor: c.actor.name,
        actorRole: ROLE_LABELS[c.actor.role as Role] ?? "",
        before: c.before as ScopeSnapshotView,
        after: c.after as ScopeSnapshotView,
        note: c.note,
        createdAt: c.createdAt,
      })),
      assignments: assignments.map((a) => ({ id: a.id, from: a.fromUser?.name ?? null, to: a.toUser?.name ?? null, actor: a.actor?.name ?? null, reason: a.reason, createdAt: a.createdAt })),
    };
  }

  // The association is told when the unit placed its decided request under other programmes or
  // initiatives than it chose (owner's review, 2026-11-12): what it chose and what was decided, by
  // name only (the staff's reasons stay internal). Changes made during the last review only.
  let scopeAdjustment: { before: ScopeSnapshotView; after: ScopeSnapshotView } | null = null;
  if (isOfficer && (statusKey === "APPROVED" || statusKey === "REJECTED" || statusKey === "RETURNED")) {
    const since = request.resubmittedAt ?? request.submittedAt;
    const changes = since
      ? await db.requestScopeChange.findMany({ where: { requestId: id, createdAt: { gte: since } }, orderBy: { createdAt: "asc" }, select: { before: true, after: true } })
      : [];
    if (changes.length) {
      const before = changes[0].before as ScopeSnapshotView;
      const after = changes.at(-1)!.after as ScopeSnapshotView;
      const key = (v: ScopeSnapshotView) => JSON.stringify([(v.programs ?? (v.program ? [v.program] : [])).map((p) => p.number), v.initiatives.map((i) => i.number)]);
      if (key(before) !== key(after)) scopeAdjustment = { before, after };
    }
  }

  // Staff see who holds the request; requests are not reassigned by hand (D-130).
  const assignment = isOfficer
    ? null
    : { supervisor: request.assignedSupervisor ? { id: request.assignedSupervisor.id, name: request.assignedSupervisor.name, isActive: request.assignedSupervisor.isActive } : null };

  const certificate = statusKey === "APPROVED" ? await requestCertificate(id) : null;

  // The assigned supervisor's first look clears the request from their «new» banner (D-127).
  if (actor.role === "SUPERVISOR" && request.assignedSupervisorId === actor.id && !request.reviewerOpenedAt) {
    await db.request.update({ where: { id }, data: { reviewerOpenedAt: new Date() } });
  }
  if (actor.role === "SUPER_ADMIN") {
    await audit({ actorId: actor.id, action: "request.viewed_by_admin", entityType: "Request", entityId: id, after: { referenceNo: request.referenceNo, title: request.title } });
  }

  return {
    id: request.id,
    referenceNo: request.referenceNo,
    title: request.title,
    description: request.description,
    targetAudience: request.targetAudience,
    goals: request.goals,
    location: request.location,
    startDate: request.startDate,
    endDate: request.endDate,
    expectedBeneficiaries: request.expectedBeneficiaries,
    estimatedBudget: request.estimatedBudget,
    kpis: request.kpis,
    partners: request.partners,
    status: unitStatus(actor, request.status, request.resubmittedAt),
    track: request.track ? { id: request.track.id, number: request.track.number, name: request.track.name } : null,
    requestType: request.requestType,
    /** What the association wrote for a type that asks for it, such as «أخرى» (D-151). */
    requestTypeDetail: request.requestTypeDetail,
    /** The programmes the track covers, for the staff to see where the request belongs (D-123). */
    trackPrograms: isOfficer ? [] : (request.track?.programs ?? []).map((l) => l.program).filter((p) => !p.archivedAt).map((p) => ({ id: p.id, number: p.number, name: p.name })),
    program: request.program ? { id: request.program.id, number: request.program.number, name: request.program.name } : null,
    initiative: request.initiative ? { id: request.initiative.id, number: request.initiative.number, name: request.initiative.name } : null,
    /** Every chosen initiative, the main one first (D-115). */
    initiatives: request.initiatives.map(({ initiative: { program: p, ...i } }) => ({ ...i, programId: p.id })),
    /** Every chosen programme with its chosen initiatives, the main one first (owner's review, 2026-11-12). */
    programs: groupByProgram(
      request.program,
      request.initiatives.map((l) => l.initiative),
    ),
    association: { name: request.association.name },
    createdBy: request.createdBy.name,
    createdAt: request.createdAt,
    submittedAt: request.submittedAt,
    decidedAt: request.decidedAt,
    slaDueAt: request.slaDueAt,
    updatedAt: request.updatedAt,
    requirements,
    otherValues,
    otherFiles,
    completeness: check ? { passed: check.passed, missing: (Array.isArray(check.missing) ? check.missing : []) as MissingItem[], ranBy: check.ranBy, createdAt: check.createdAt } : null,
    timeline,
    comments: commentViews,
    assignment,
    review,
    scopeAdjustment,
    certificate,
    capabilities,
  };
}

export type RequestDetail = NonNullable<Awaited<ReturnType<typeof getRequestDetail>>>;
