import "server-only";
import { db } from "@/lib/db";
import { BUILT_IN_ROLES } from "@/lib/permissions";
import { hasPermission, type CurrentUser } from "@/lib/auth";
import { docTypesOn } from "@/lib/modules";
import type { ApprovalDocType, Prisma } from "@/generated/prisma/client";

// Roles added after a workspace was created (Manager, Director, Legal) are added the first time they are needed.
export async function ensureBuiltInRoles(tenantId: string) {
  await db.role.createMany({
    data: BUILT_IN_ROLES.map((r) => ({ tenantId, key: r.key, name: r.name, permissions: r.permissions, isBuiltIn: true })),
    skipDuplicates: true,
  });
}

export type ChainStep = { stepNo: number; label: string; roleId: string | null; userId: string | null };

// Works out who must approve: every active rule that matches adds its steps, lowest amount tier first.
// With no matching rule, any user who may approve decides. Expenses and trips go to the own manager,
// then to Finance; those of a Manager or Director go to Finance only.
// A request from the catalog goes to the own manager only: the PO made from it follows the rules for POs.
// For requests, expenses and trips, `submitter` is the person whose money it is: their own manager can be a step, and
// a step that only they could decide goes to the company admin instead.
export async function buildChain(opts: {
  companyId: string; docType: ApprovalDocType; amount: number | null; categoryIds: string[]; departmentId: string | null;
  submitter?: { id: string; managerId: string | null };
}): Promise<ChainStep[]> {
  const docType = opts.docType === "EXPENSE_TRIP" ? "EXPENSE" : opts.docType; // trips follow the rules for expenses
  const rules = await db.approvalRule.findMany({
    where: { companyId: opts.companyId, docType, isActive: true },
    include: { steps: { orderBy: { stepNo: "asc" } } },
    orderBy: [{ minAmount: "asc" }, { sortOrder: "asc" }],
  });
  // Unknown amount (no exchange rate): apply every amount tier, to be safe.
  const matching = rules.filter((r) =>
    (opts.amount === null || (opts.amount > Number(r.minAmount) && (r.maxAmount === null || opts.amount <= Number(r.maxAmount)))) &&
    (!r.categoryId || opts.categoryIds.includes(r.categoryId)) &&
    (!r.departmentId || r.departmentId === opts.departmentId),
  );
  const [roles, users] = await Promise.all([
    db.role.findMany({ where: { id: { in: matching.flatMap((r) => r.steps.map((s) => s.roleId)).filter((x): x is string => !!x) } } }),
    db.user.findMany({ where: { id: { in: matching.flatMap((r) => r.steps.map((s) => s.userId)).filter((x): x is string => !!x) } } }),
  ]);
  const chain: ChainStep[] = [];
  const seen = new Set<string>();
  const self = opts.submitter?.id;
  const builtInRole = async (key: string) => {
    const company = await db.company.findUniqueOrThrow({ where: { id: opts.companyId }, select: { tenantId: true } });
    return db.role.findFirst({ where: { tenantId: company.tenantId, key } });
  };
  const toAdmin = async (stepNo: number, why: string) => {
    if (seen.has("admin")) return;
    seen.add("admin");
    const admin = await builtInRole("admin");
    chain.push({ stepNo, label: `Company admin (${why})`, roleId: admin?.id ?? null, userId: null });
  };
  const toManager = async (stepNo: number) => {
    if (!opts.submitter) return void chain.push({ stepNo, label: "Own manager of the employee", roleId: null, userId: null });
    const id = opts.submitter.managerId;
    const manager = id && id !== self ? await db.membership.findFirst({ where: { companyId: opts.companyId, userId: id, user: { isActive: true } }, include: { user: true } }) : null;
    if (!manager) return toAdmin(stepNo, "no own manager is set");
    if (seen.has(`u:${manager.userId}`)) return;
    seen.add(`u:${manager.userId}`);
    chain.push({ stepNo, label: `${manager.user.name} (own manager)`, roleId: null, userId: manager.userId });
  };
  if (docType === "PURCHASE_REQUEST") { await toManager(1); return chain; }
  for (const rule of matching) {
    for (const s of rule.steps) {
      const stepNo = chain.length ? chain[chain.length - 1].stepNo + 1 : 1;
      if (s.approverType === "MANAGER") await toManager(stepNo);
      else if (s.approverType === "USER" && s.userId && s.userId === self) await toAdmin(stepNo, "nobody approves their own expenses");
      else if (s.approverType === "USER" && s.userId) {
        if (seen.has(`u:${s.userId}`)) continue;
        seen.add(`u:${s.userId}`);
        chain.push({ stepNo, label: users.find((u) => u.id === s.userId)?.name ?? "Approver", roleId: null, userId: s.userId });
      } else if (s.roleId) {
        if (seen.has(`r:${s.roleId}:${s.mode}`)) continue;
        seen.add(`r:${s.roleId}:${s.mode}`);
        const roleName = roles.find((r) => r.id === s.roleId)?.name ?? "Approver";
        const members = await db.membership.findMany({ where: { companyId: opts.companyId, roleId: s.roleId, user: { isActive: true } }, include: { user: true } });
        if (self && members.length && members.every((m) => m.userId === self)) await toAdmin(stepNo, `nobody else has the ${roleName} role`);
        else if (!members.length) {
          // Nobody has this role: the company admin decides instead, so the document never gets stuck.
          const admin = await db.role.findFirst({ where: { tenantId: rules[0].tenantId, key: "admin" } });
          chain.push({ stepNo, label: `Company admin (nobody has the ${roleName} role)`, roleId: admin?.id ?? null, userId: null });
        } else if (s.mode === "ALL") {
          for (const m of members) if (m.userId !== self) chain.push({ stepNo, label: `${m.user.name} (${roleName})`, roleId: null, userId: m.userId });
        } else {
          chain.push({ stepNo, label: `Any ${roleName}`, roleId: s.roleId, userId: null });
        }
      }
    }
  }
  if (!chain.length && docType === "EXPENSE") {
    const own = self ? await db.membership.findFirst({ where: { companyId: opts.companyId, userId: self }, select: { role: { select: { key: true } } } }) : null;
    const key = own?.role.key ?? "";
    // A company admin without an own manager goes to Finance as well, instead of to themselves.
    if (!["manager", "director"].includes(key) && !(key === "admin" && !opts.submitter?.managerId)) await toManager(1);
    const next = chain.length + 1, finance = await builtInRole("finance"), first = chain[0]?.userId;
    const members = finance ? await db.membership.findMany({ where: { companyId: opts.companyId, roleId: finance.id, user: { isActive: true } }, select: { userId: true } }) : [];
    const others = members.filter((m) => m.userId !== self);
    if (others.length || !opts.submitter) {
      // A manager who works in Finance does not have to approve twice.
      if (!first || !members.some((m) => m.userId === first)) chain.push({ stepNo: next, label: "Any Finance", roleId: finance?.id ?? null, userId: null });
    } else {
      // Finance has nobody else: the company admin decides, unless the manager who already decides is the admin.
      const managerIsAdmin = first && (await db.membership.count({ where: { companyId: opts.companyId, userId: first, role: { key: "admin" } } })) > 0;
      if (!managerIsAdmin) await toAdmin(next, members.length ? "nobody else has the Finance role" : "nobody has the Finance role");
    }
  }
  return chain.length ? chain : [{ stepNo: 1, label: "Any approver (no workflow rule matches)", roleId: null, userId: null }];
}

export async function startApproval(tx: Prisma.TransactionClient, doc: { tenantId: string; companyId: string; docType: ApprovalDocType; docId: string }, chain: ChainStep[]) {
  const last = await tx.approvalTask.findFirst({ where: { docType: doc.docType, docId: doc.docId }, orderBy: { round: "desc" } });
  const round = (last?.round ?? 0) + 1;
  await tx.approvalTask.createMany({ data: chain.map((c) => ({ ...doc, ...c, round })) });
  return round;
}

export async function cancelOpenTasks(docType: ApprovalDocType, docId: string) {
  await db.approvalTask.updateMany({ where: { docType, docId, status: "PENDING" }, data: { status: "SKIPPED" } });
}

type Task = { id: string; companyId: string; roleId: string | null; userId: string | null; stepNo: number; status: string };

export function canDecide(user: CurrentUser, t: Task) {
  if (t.userId) return t.userId === user.id;
  if (t.roleId) return user.memberships.some((m) => m.companyId === t.companyId && m.roleId === t.roleId);
  return hasPermission(user, "approval.decide", t.companyId);
}

// Tasks of the step that is waiting now (the lowest step with something still open).
export function activeStep<T extends Task>(tasks: T[]) {
  const open = tasks.filter((t) => t.status === "PENDING");
  if (!open.length) return [];
  const step = Math.min(...open.map((t) => t.stepNo));
  return open.filter((t) => t.stepNo === step);
}

export async function latestRound(docType: ApprovalDocType, docId: string) {
  const last = await db.approvalTask.findFirst({ where: { docType, docId }, orderBy: { round: "desc" } });
  if (!last) return [];
  return db.approvalTask.findMany({ where: { docType, docId, round: last.round }, orderBy: [{ stepNo: "asc" }, { createdAt: "asc" }] });
}

// How many active users, other than `exceptUserId`, could decide this task.
export async function otherDeciders(t: Task, exceptUserId: string) {
  if (t.userId) return t.userId === exceptUserId ? 0 : 1;
  return db.membership.count({
    where: {
      companyId: t.companyId, userId: { not: exceptUserId }, user: { isActive: true },
      ...(t.roleId ? { roleId: t.roleId } : { role: { permissions: { has: "approval.decide" } } }),
    },
  });
}

// Records a decision. Returns the document's outcome: still waiting, fully approved or rejected.
export async function decide(user: CurrentUser, docType: ApprovalDocType, docId: string, createdById: string, approve: boolean, comment: string | null) {
  if (!docTypesOn(user.tenant).includes(docType)) return { error: "This module is switched off for your company." } as const;
  const tasks = await latestRound(docType, docId);
  const task = activeStep(tasks).find((t) => canDecide(user, t));
  if (!task) return { error: "There is nothing for you to approve on this document right now." } as const;
  if (createdById === user.id && (await otherDeciders(task, user.id)) > 0) {
    return { error: "You created this document, so someone else in this approval step must decide." } as const;
  }
  await db.approvalTask.update({ where: { id: task.id }, data: { status: approve ? "APPROVED" : "REJECTED", decidedById: user.id, decidedAt: new Date(), comment } });
  if (!approve) {
    await db.approvalTask.updateMany({ where: { docType, docId, round: task.round, status: "PENDING" }, data: { status: "SKIPPED" } });
    return { outcome: "REJECTED" as const, label: task.label, stepNo: task.stepNo };
  }
  const left = await db.approvalTask.count({ where: { docType, docId, round: task.round, status: "PENDING" } });
  return { outcome: left ? ("WAITING" as const) : ("APPROVED" as const), label: task.label, stepNo: task.stepNo };
}

// Open approvals the user can decide now, across documents.
export async function myPendingTasks(user: CurrentUser) {
  const companyIds = [...new Set(user.memberships.map((m) => m.companyId))];
  const open = await db.approvalTask.findMany({ where: { tenantId: user.tenantId, companyId: { in: companyIds }, status: "PENDING", docType: { in: docTypesOn(user.tenant) } } });
  const byDoc = new Map<string, typeof open>();
  for (const t of open) byDoc.set(`${t.docType}:${t.docId}:${t.round}`, [...(byDoc.get(`${t.docType}:${t.docId}:${t.round}`) ?? []), t]);
  return [...byDoc.values()].flatMap((ts) => activeStep(ts).filter((t) => canDecide(user, t)));
}

// People who can decide the step that is waiting now, for notification emails.
// The document's creator is left out when someone else can decide.
export async function activeDeciders(docType: ApprovalDocType, docId: string, creatorId: string) {
  const active = activeStep(await latestRound(docType, docId));
  if (!active.length) return { stepNo: null, label: "", users: [] as { id: string; name: string; email: string }[] };
  const found = new Map<string, { id: string; name: string; email: string }>();
  for (const t of active) {
    const users = t.userId
      ? await db.user.findMany({ where: { id: t.userId, isActive: true }, select: { id: true, name: true, email: true } })
      : (await db.membership.findMany({
        where: { companyId: t.companyId, user: { isActive: true }, ...(t.roleId ? { roleId: t.roleId } : { role: { permissions: { has: "approval.decide" } } }) },
        select: { user: { select: { id: true, name: true, email: true } } },
      })).map((m) => m.user);
    for (const u of users) found.set(u.id, u);
  }
  let users = [...found.values()];
  if (users.some((u) => u.id !== creatorId)) users = users.filter((u) => u.id !== creatorId);
  return { stepNo: active[0].stepNo, label: [...new Set(active.map((t) => t.label))].join(", "), users };
}

// Latest approval round of several documents, by document id.
export async function latestRoundsFor(docs: { docType: ApprovalDocType; docId: string }[]) {
  const out = new Map<string, Awaited<ReturnType<typeof latestRound>>>();
  await Promise.all(docs.map(async (d) => out.set(d.docId, await latestRound(d.docType, d.docId))));
  return out;
}
