// Built-in roles from the product spec. Admins can later copy and adjust them.
export const PERMISSIONS = [
  "request.create",
  "request.read.own",
  "request.read.all",
  "approval.decide",
  "po.manage",
  "goods.receive",
  "supplier.read",
  "supplier.manage",
  "contract.read",
  "contract.manage",
  "budget.manage",
  "finance.export",
  "report.read",
  "ticket.create",
  "ticket.manage",
  "admin.users",
  "admin.settings",
  "audit.read",
] as const;

export type Permission = (typeof PERMISSIONS)[number];

export const BUILT_IN_ROLES: { key: string; name: string; permissions: Permission[] }[] = [
  {
    key: "requester",
    name: "Requester",
    permissions: ["request.create", "request.read.own", "supplier.read", "ticket.create"],
  },
  {
    key: "approver",
    name: "Approver",
    permissions: ["request.create", "request.read.own", "approval.decide", "supplier.read", "report.read", "ticket.create"],
  },
  {
    key: "buyer",
    name: "Buyer",
    permissions: [
      "request.create", "request.read.all", "po.manage", "supplier.read", "supplier.manage",
      "contract.read", "contract.manage", "report.read", "ticket.create", "ticket.manage",
    ],
  },
  // Finance works with expenses. Purchase orders and contracts are only opened when an approval step sends one to Finance.
  { key: "finance", name: "Finance", permissions: ["supplier.read", "budget.manage", "finance.export", "report.read", "ticket.create", "audit.read"] },
  // Books what arrives, for every order. Sees no prices and no invoices.
  { key: "warehouse", name: "Warehouse", permissions: ["request.create", "request.read.own", "goods.receive", "ticket.create"] },
  { key: "admin", name: "Company admin", permissions: [...PERMISSIONS] },
  { key: "manager", name: "Manager", permissions: ["approval.decide", "supplier.read", "contract.read", "report.read", "ticket.create"] },
  { key: "director", name: "Director", permissions: ["approval.decide", "supplier.read", "contract.read", "report.read", "ticket.create"] },
  { key: "legal", name: "Legal", permissions: ["approval.decide", "supplier.read", "contract.read", "ticket.create"] },
  {
    key: "viewer",
    name: "Viewer / auditor",
    permissions: ["request.read.all", "supplier.read", "contract.read", "report.read", "audit.read"],
  },
];
