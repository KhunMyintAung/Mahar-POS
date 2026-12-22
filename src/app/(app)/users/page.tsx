"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { Plus } from "lucide-react";
import { api } from "@/lib/client";
import { matchesWords } from "@/lib/searchWords";
import { Button, Card, Input, Select, Modal, Spinner, Table, Empty, ConfirmDialog, cn, useToast } from "@/components/ui";
import { Pager, usePaged } from "@/components/Pager";
import { useAuth } from "@/components/AppShell";
import { useNewModal } from "@/lib/useNewModal";
import { PageHeader } from "@/components/PageHeader";

interface User {
  id: string; name: string; username: string; phone?: string; active: boolean;
  allBranches: boolean; commissionRate: string;
  role: { id: string; name: string };
  branches: { branch: { id: string; name: string } }[];
}
interface Role { id: string; name: string; description?: string; permissions: string[]; isSystem: boolean; _count: { users: number } }

/** The built-in roles keep their English names in the data; the Burmese beside them is what
 *  the owner reads. A custom role shows just its own name. */
const ROLE_GLOSS: Record<string, string> = {
  Owner: "ဆိုင်ရှင်",
  Admin: "စီမံသူ",
  Cashier: "ငွေကိုင်",
  Accountant: "စာရင်းကိုင်",
  "Service Tech": "ပြင်ဆရာ",
  HR: "ဝန်ထမ်းရေးရာ",
  Viewer: "ကြည့်ရှုသူ",
};
const ROLE_DESCRIPTION_GLOSS: Record<string, string> = {
  "Full system access": "စနစ်တစ်ခုလုံး သုံးခွင့်ရှိသည်",
  "Daily operations management": "နေ့စဉ်လုပ်ငန်း စီမံခန့်ခွဲသည်",
  "Cash and wallet operations": "ငွေသားနှင့် ငွေစာရင်း ကိုင်တွယ်သည်",
  "Accounting and reports": "စာရင်းနှင့် အစီရင်ခံစာ ကိုင်တွယ်သည်",
  "Repairs and their parts, no money": "ပြုပြင်မှုနှင့် ပစ္စည်းသာ၊ ငွေမကိုင်ရ",
  "Staff, attendance and salaries": "ဝန်ထမ်း၊ တက်ရောက်မှုနှင့် လစာ",
  "Read-only access": "ကြည့်ရှုခွင့်သာ ရှိသည်",
};
const roleLabel = (name: string) => (ROLE_GLOSS[name] ? `${name} · ${ROLE_GLOSS[name]}` : name);

/** Permission keys grouped by the part of the shop they open, each with a Burmese label, so
 *  picking a role's permissions is not reading forty raw keys like "wallet.adjust". The keys
 *  themselves stay the API's; a key the API sends that is not listed here still shows, under
 *  "အခြား", with its raw name. */
const PERM_GROUPS: { heading: string; perms: [string, string][] }[] = [
  { heading: "ပင်မစာမျက်နှာ", perms: [["dashboard.view", "ပင်မစာမျက်နှာ ကြည့်မည်"]] },
  {
    heading: "အရောင်း",
    perms: [
      ["sale.view", "အရောင်းစာရင်း ကြည့်မည်"],
      ["sale.create", "ရောင်းမည်"],
      ["sale.cancel", "အရောင်း ပယ်ဖျက်မည်"],
    ],
  },
  {
    heading: "အဝယ်",
    perms: [
      ["purchase.view", "အဝယ်စာရင်း ကြည့်မည်"],
      ["purchase.create", "ဝယ်မည်"],
      ["purchase.cancel", "အဝယ် ပယ်ဖျက်မည်"],
    ],
  },
  {
    heading: "ပစ္စည်းနှင့် ကုန်လက်ကျန်",
    perms: [
      ["item.view", "ပစ္စည်း ကြည့်မည်"],
      ["item.manage", "ပစ္စည်း စီမံမည်"],
      ["stock.view", "ကုန်လက်ကျန် ကြည့်မည်"],
      ["stock.adjust", "ကုန်လက်ကျန် ပြင်မည်"],
    ],
  },
  {
    heading: "ပြုပြင်မှု",
    perms: [
      ["repair.view", "ပြုပြင်မှု ကြည့်မည်"],
      ["repair.create", "ပြုပြင်မှု လက်ခံမည်"],
      ["repair.update", "ပြုပြင်မှု ပြင်မည်"],
    ],
  },
  { heading: "အပေါင်", perms: [["pawn.manage", "အပေါင် စီမံမည်"]] },
  {
    heading: "Biller",
    perms: [
      ["biller.view", "Biller ကြည့်မည်"],
      ["biller.trade", "Biller အရောင်းအဝယ် လုပ်မည်"],
      ["biller.manage", "Biller စီမံမည်"],
    ],
  },
  {
    heading: "ဝယ်သူ",
    perms: [
      ["customer.view", "ဝယ်သူ ကြည့်မည်"],
      ["customer.manage", "ဝယ်သူ စီမံမည်"],
    ],
  },
  {
    heading: "ငွေစာရင်း",
    perms: [
      ["wallet.view", "ငွေစာရင်း ကြည့်မည်"],
      ["wallet.create", "ငွေစာရင်း အသစ်ဖွင့်မည်"],
      ["wallet.adjust", "လက်ကျန် ပြင်ဆင်မည်"],
      ["wallet.transfer", "ငွေ လွှဲမည်"],
      ["wallet.withdraw", "ငွေ ထုတ်မည်"],
      ["wallet.reconcile", "လက်ကျန် တိုက်စစ်မည်"],
      ["wallet.reverse", "ငွေသွင်း/ထုတ် ပြန်ဖျက်မည်"],
    ],
  },
  {
    heading: "အကြွေးနှင့် ပေးရန်ငွေ",
    perms: [
      ["credit.view", "အကြွေး ကြည့်မည်"],
      ["credit.create", "အကြွေး ပေးမည်"],
      ["credit.collect", "အကြွေး ကောက်ခံမည်"],
      ["payable.view", "ပေးရန်ငွေ ကြည့်မည်"],
      ["payable.create", "ပေးရန်ငွေ မှတ်မည်"],
      ["payable.pay", "ပေးရန်ငွေ ပေးချေမည်"],
    ],
  },
  {
    heading: "ဝင်ငွေ / ထွက်ငွေ",
    perms: [
      ["income_expense.view", "ဝင်ငွေ/ထွက်ငွေ ကြည့်မည်"],
      ["income_expense.create", "ဝင်ငွေ/ထွက်ငွေ မှတ်မည်"],
    ],
  },
  {
    heading: "အစီရင်ခံစာနှင့် နေ့ပိတ်",
    perms: [
      ["report.view", "အစီရင်ခံစာ ကြည့်မည်"],
      ["report.export", "အစီရင်ခံစာ ထုတ်ယူမည်"],
      ["daily_close.view", "နေ့ပိတ်စာရင်း ကြည့်မည်"],
      ["daily_close.create", "နေ့ပိတ်မည်"],
      ["daily_close.approve", "နေ့ပိတ် အတည်ပြုမည်"],
      ["daily_close.reopen", "နေ့ပိတ် ပြန်ဖွင့်မည်"],
    ],
  },
  {
    heading: "စီမံခန့်ခွဲမှု",
    perms: [
      ["settings.manage", "ဆက်တင်များ စီမံမည်"],
      ["users.manage", "အသုံးပြုသူနှင့် အခန်းကဏ္ဍ စီမံမည်"],
      ["staff.manage", "ဝန်ထမ်း၊ တက်ရောက်မှုနှင့် လစာ စီမံမည်"],
      ["audit.view", "လုပ်ဆောင်ချက် မှတ်တမ်း ကြည့်မည်"],
    ],
  },
];
const PERM_LABEL = new Map(PERM_GROUPS.flatMap((g) => g.perms));
const permLabel = (key: string) => PERM_LABEL.get(key) ?? key;

/** The given permission keys in their groups, in group order; unknown keys last, as "အခြား". */
function groupedPerms(keys: string[]) {
  const wanted = new Set(keys);
  const groups = PERM_GROUPS
    .map((g) => ({ heading: g.heading, perms: g.perms.filter(([key]) => wanted.has(key)) }))
    .filter((g) => g.perms.length > 0);
  const known = new Set(PERM_GROUPS.flatMap((g) => g.perms.map(([key]) => key)));
  const rest = keys.filter((key) => !known.has(key));
  if (rest.length > 0) groups.push({ heading: "အခြား", perms: rest.map((key) => [key, key] as [string, string]) });
  return groups;
}

const searchInputClass =
  "min-h-9! px-2.5 py-1 text-[13px]! max-md:focus:text-[16px]! [&::-webkit-search-cancel-button]:hidden";

export default function UsersPage() {
  const [users, setUsers] = useState<User[] | null>(null);
  const [roles, setRoles] = useState<Role[]>([]);
  const [allPerms, setAllPerms] = useState<string[]>([]);
  const [tab, setTab] = useState<"users" | "roles">("users");
  const [showNewUser, setShowNewUser] = useNewModal();
  const [editUser, setEditUser] = useState<User | null>(null);
  const [showNewRole, setShowNewRole] = useState(false);
  const [editRole, setEditRole] = useState<Role | null>(null);
  const [confirmDeleteRole, setConfirmDeleteRole] = useState<Role | null>(null);
  const [busy, setBusy] = useState(false);
  const [busyUserId, setBusyUserId] = useState<string | null>(null);
  const [query, setQuery] = useState("");
  const [statusFilter, setStatusFilter] = useState<"all" | "active" | "disabled">("all");
  const [roleFilter, setRoleFilter] = useState("");
  const [roleQuery, setRoleQuery] = useState("");
  const [permQuery, setPermQuery] = useState("");
  const [expandedRoles, setExpandedRoles] = useState<string[]>([]);
  const [confirmDisable, setConfirmDisable] = useState<User | null>(null);
  const [pendingRole, setPendingRole] = useState<{ user: User; roleId: string } | null>(null);
  // A page of the list that fits the screen: fewer on a phone, more on a wide monitor.
  const [pageSize, setPageSize] = useState(20);
  useEffect(() => {
    const fit = () => setPageSize(window.innerWidth < 640 ? 10 : window.innerWidth < 1024 ? 20 : window.innerWidth < 1440 ? 30 : 50);
    fit();
    window.addEventListener("resize", fit);
    return () => window.removeEventListener("resize", fit);
  }, []);
  const { push } = useToast();
  const { branches, me } = useAuth();
  const isOwner = me?.user.roleName === "Owner";

  const emptyUser = { name: "", username: "", password: "", roleId: "", allBranches: false, branchIds: [] as string[], commissionRate: "0", phone: "" };
  const [uform, setUform] = useState(emptyUser);
  const [rform, setRform] = useState({ name: "", description: "", permissions: [] as string[] });

  const load = useCallback(() => {
    api<User[]>("/api/v1/users").then(setUsers).catch((e) => push(e.message, "error"));
    api<{ roles: Role[]; allPermissions: string[] }>("/api/v1/roles")
      .then((d) => {
        setRoles(d.roles);
        setAllPerms(d.allPermissions);
        // "Add a Service Tech" in Repairs lands on ?new=1&role=Service Tech: that role comes picked.
        const wanted = new URLSearchParams(window.location.search).get("role");
        const role = wanted && d.roles.find((r) => r.name === wanted);
        if (role) setUform((f) => (f.roleId ? f : { ...f, roleId: role.id }));
      })
      .catch(() => {});
  }, [push]);
  useEffect(load, [load]);

  const activeCount = (users ?? []).filter((u) => u.active).length;
  const filteredUsers = useMemo(() => {
    const list = (users ?? []).filter((u) =>
      (statusFilter === "all" || (statusFilter === "active") === u.active) &&
      (!roleFilter || u.role.id === roleFilter) &&
      matchesWords(query, u.name, u.username, u.phone, u.role.name, ROLE_GLOSS[u.role.name],
        u.allBranches ? "ဆိုင်ခွဲအားလုံး" : u.branches.map((b) => b.branch.name).join(" "))
    );
    // Who can sign in first, then by name; switched-off users sink to the bottom.
    return list.sort((a, b) => Number(b.active) - Number(a.active) || a.name.localeCompare(b.name));
  }, [users, query, statusFilter, roleFilter]);
  const pagedUsers = usePaged(filteredUsers, [query, statusFilter, roleFilter, pageSize], pageSize);

  const filteredRoles = useMemo(() => {
    const list = roles.filter((r) =>
      matchesWords(roleQuery, r.name, ROLE_GLOSS[r.name], r.description,
        r.permissions.map((p) => `${p} ${permLabel(p)}`).join(" "))
    );
    return list.sort((a, b) =>
      Number(b.isSystem) - Number(a.isSystem) || b._count.users - a._count.users || a.name.localeCompare(b.name));
  }, [roles, roleQuery]);
  const pagedRoles = usePaged(filteredRoles, [roleQuery, pageSize], pageSize);

  async function createUser() {
    setBusy(true);
    try {
      await api("/api/v1/users", { method: "POST", body: uform });
      push("User created");
      setShowNewUser(false);
      setUform(emptyUser);
      load();
    } catch (e) {
      push(e instanceof Error ? e.message : "Failed", "error");
    } finally {
      setBusy(false);
    }
  }

  async function saveUser() {
    if (!editUser) return;
    setBusy(true);
    try {
      await api(`/api/v1/users/${editUser.id}`, {
        method: "PATCH",
        body: {
          name: uform.name,
          phone: uform.phone || undefined,
          roleId: uform.roleId || undefined,
          allBranches: uform.allBranches,
          branchIds: uform.branchIds,
          commissionRate: uform.commissionRate,
          ...(uform.password ? { password: uform.password } : {}),
        },
      });
      push("User updated");
      setEditUser(null);
      load();
    } catch (e) {
      push(e instanceof Error ? e.message : "Failed", "error");
    } finally {
      setBusy(false);
    }
  }

  async function toggleActive(u: User) {
    setBusyUserId(u.id);
    try {
      await api(`/api/v1/users/${u.id}`, { method: "PATCH", body: { active: !u.active } });
      push(u.active ? `${u.name} ကို ပိတ်ပြီး` : `${u.name} ကို ပြန်ဖွင့်ပြီး`);
      load();
    } catch (e) {
      push(e instanceof Error ? e.message : "Failed", "error");
    } finally {
      setBusyUserId(null);
    }
  }

  async function changeRole(u: User, roleId: string) {
    setBusyUserId(u.id);
    try {
      await api(`/api/v1/users/${u.id}`, { method: "PATCH", body: { roleId } });
      const role = roles.find((r) => r.id === roleId);
      push(`${u.name} ၏ အခန်းကဏ္ဍကို ${role ? roleLabel(role.name) : ""} သို့ ပြောင်းပြီး`);
      load();
    } catch (e) {
      push(e instanceof Error ? e.message : "Failed", "error");
    } finally {
      setBusyUserId(null);
    }
  }

  async function createRole() {
    setBusy(true);
    try {
      if (editRole) {
        await api(`/api/v1/roles/${editRole.id}`, { method: "PATCH", body: rform });
        push("အခန်းကဏ္ဍ ပြင်ပြီး");
        setEditRole(null);
      } else {
        await api("/api/v1/roles", { method: "POST", body: rform });
        push("Role created");
        setShowNewRole(false);
      }
      setRform({ name: "", description: "", permissions: [] });
      setPermQuery("");
      load();
    } catch (e) {
      push(e instanceof Error ? e.message : "Failed", "error");
    } finally {
      setBusy(false);
    }
  }

  const openEditRole = (r: Role) => {
    setRform({ name: r.name, description: r.description ?? "", permissions: [...r.permissions] });
    setPermQuery("");
    setEditRole(r);
  };

  async function deleteRole() {
    if (!confirmDeleteRole) return;
    setBusy(true);
    try {
      await api(`/api/v1/roles/${confirmDeleteRole.id}`, { method: "DELETE" });
      push("အခန်းကဏ္ဍ ဖျက်ပြီး");
      setConfirmDeleteRole(null);
      load();
    } catch (e) {
      push(e instanceof Error ? e.message : "Failed", "error");
    } finally {
      setBusy(false);
    }
  }

  if (!users) return <Spinner />;

  const openEdit = (u: User) => {
    setUform({
      name: u.name, username: u.username, password: "", roleId: u.role.id,
      allBranches: u.allBranches, branchIds: u.branches.map((b) => b.branch.id),
      commissionRate: u.commissionRate, phone: u.phone ?? "",
    });
    setEditUser(u);
  };

  const branchText = (u: User) =>
    u.allBranches ? "ဆိုင်ခွဲအားလုံး" : u.branches.map((b) => b.branch.name).join(", ");

  const statusBadge = (u: User) => (
    <span className={cn("inline-flex shrink-0 items-center whitespace-nowrap rounded-full px-2 py-0.5 text-xs font-medium leading-tight [word-break:keep-all]", u.active ? "bg-brand-100 text-brand-700 dark:bg-brand-500/10 dark:text-brand-300" : "bg-gray-100 text-gray-500 dark:bg-night-800 dark:text-zinc-400")}>
      {u.active ? "Active" : "ပိတ်ထား"}
    </span>
  );

  // Changing a role from the list asks first: one stray tap on a phone select must not
  // quietly hand somebody the Owner permissions.
  const roleSelect = (u: User, className?: string) => (
    <select
      aria-label={`${u.name} ၏ အခန်းကဏ္ဍ`}
      value={u.role.id}
      disabled={busyUserId === u.id}
      onChange={(e) => { if (e.target.value !== u.role.id) setPendingRole({ user: u, roleId: e.target.value }); }}
      className={cn("min-h-9 max-w-full cursor-pointer truncate rounded-lg border border-gray-200 bg-transparent px-1.5 py-0.5 text-[13px] outline-none focus:border-brand-500 focus:ring-2 focus:ring-brand-500/20 disabled:opacity-50 dark:border-night-700 dark:bg-night-800 dark:text-zinc-100", className)}
    >
      {roles.map((r) => <option key={r.id} value={r.id}>{roleLabel(r.name)}</option>)}
    </select>
  );

  const userActions = (u: User, className?: string) => (
    <div className={cn("flex gap-1", className)}>
      <Button size="sm" variant="secondary" className="min-h-9 flex-1 sm:flex-none" onClick={() => openEdit(u)}>Edit</Button>
      {u.active ? (
        <Button size="sm" variant="ghost" className="min-h-9 flex-1 text-red-600 hover:bg-red-50 dark:text-red-400 dark:hover:bg-red-500/10 sm:flex-none"
          disabled={busyUserId === u.id} onClick={() => setConfirmDisable(u)}>Disable</Button>
      ) : (
        <Button size="sm" variant="ghost" className="min-h-9 flex-1 text-brand-700 hover:bg-brand-50 dark:text-brand-300 dark:hover:bg-brand-500/10 sm:flex-none"
          disabled={busyUserId === u.id} onClick={() => toggleActive(u)}>ပြန်ဖွင့်မည်</Button>
      )}
    </div>
  );

  const pickedRole = roles.find((r) => r.id === uform.roleId);
  const userForm = (isEdit: boolean) => (
    <div className="space-y-3">
      <div className="space-y-2.5">
        <h3 className="text-xs font-semibold uppercase tracking-wide text-gray-500 dark:text-zinc-400">အခြေခံအချက်အလက်</h3>
        <Input label="Full name" value={uform.name} onChange={(e) => setUform({ ...uform, name: e.target.value })} />
        <div className="grid gap-2.5 sm:grid-cols-2">
          {!isEdit && (
            <div>
              <Input label="Username" autoCapitalize="none" autoCorrect="off" value={uform.username} onChange={(e) => setUform({ ...uform, username: e.target.value })} />
              <p className="mt-1 text-xs text-gray-500 dark:text-zinc-400">ဝင်ရန်အမည် — အင်္ဂလိပ်စာလုံး၊ ဂဏန်း၊ . - _ သာ သုံးပါ</p>
            </div>
          )}
          <Input label="Phone" type="tel" inputMode="tel" value={uform.phone} onChange={(e) => setUform({ ...uform, phone: e.target.value })} />
        </div>
        {isEdit && <p className="text-xs text-gray-500 dark:text-zinc-400">ဝင်ရန်အမည် (username) ကို ပြောင်းလို့မရပါ — {uform.username}</p>}
      </div>
      <div className="space-y-2.5">
        <h3 className="text-xs font-semibold uppercase tracking-wide text-gray-500 dark:text-zinc-400">ဝင်ခွင့်နှင့် အခန်းကဏ္ဍ</h3>
        <div>
          <Select label="Role" value={uform.roleId} onChange={(e) => setUform({ ...uform, roleId: e.target.value })}>
            <option value="">Select…</option>
            {roles.map((r) => <option key={r.id} value={r.id}>{roleLabel(r.name)}</option>)}
          </Select>
          {pickedRole && (
            <p className="mt-1 text-xs text-gray-500 dark:text-zinc-400">
              ခွင့်ပြုချက် {pickedRole.permissions.length} ခု — {groupedPerms(pickedRole.permissions).map((g) => g.heading).join("၊ ")}
            </p>
          )}
        </div>
        <Input label={isEdit ? "စကားဝှက်အသစ် (မပြောင်းလိုက ဗလာထားပါ)" : "စကားဝှက် (အနည်းဆုံး ၈ လုံး)"} type="password" value={uform.password} onChange={(e) => setUform({ ...uform, password: e.target.value })} />
        {!isEdit && uform.password.length > 0 && uform.password.length < 8 && (
          <p className="-mt-2 text-xs text-amber-600 dark:text-amber-400">စကားဝှက် အနည်းဆုံး ၈ လုံး ရှိရပါမည်</p>
        )}
      </div>
      <div className="space-y-2">
        <h3 className="text-xs font-semibold uppercase tracking-wide text-gray-500 dark:text-zinc-400">ဆိုင်ခွဲ ဝင်ခွင့်</h3>
        <label className="flex min-h-9 cursor-pointer items-center gap-2 text-sm">
          <input type="checkbox" className="size-5 shrink-0 sm:size-4" checked={uform.allBranches} onChange={(e) => setUform({ ...uform, allBranches: e.target.checked })} />
          ဆိုင်ခွဲအားလုံး ဝင်ခွင့်ရမည်
        </label>
        {!uform.allBranches && (
          <>
            <div className="grid grid-cols-1 gap-1.5 min-[420px]:grid-cols-2">
              {branches.map((b) => {
                const checked = uform.branchIds.includes(b.id);
                return (
                  <label key={b.id} className={cn("flex min-h-9 cursor-pointer items-center gap-2 rounded-lg border px-2.5 py-1.5 text-sm", checked ? "border-brand-300 bg-brand-50 dark:border-brand-500/30 dark:bg-brand-500/10" : "border-gray-200 dark:border-night-750")}>
                    <input
                      type="checkbox"
                      className="size-5 shrink-0 sm:size-4"
                      checked={checked}
                      onChange={(e) =>
                        setUform({
                          ...uform,
                          branchIds: e.target.checked
                            ? [...uform.branchIds, b.id]
                            : uform.branchIds.filter((x) => x !== b.id),
                        })
                      }
                    />
                    <span className="min-w-0 truncate">{b.name}</span>
                  </label>
                );
              })}
            </div>
            {uform.branchIds.length === 0 && (
              <p className="rounded-lg bg-amber-50 px-2.5 py-2 text-xs text-amber-700 dark:bg-amber-500/10 dark:text-amber-300">
                ဆိုင်ခွဲတစ်ခုမှ မရွေးထားပါ — ဒီအသုံးပြုသူ ဘယ်ဆိုင်ခွဲမှာမှ အလုပ်လုပ်လို့ ရမှာ မဟုတ်ပါ။
              </p>
            )}
          </>
        )}
      </div>
    </div>
  );

  // The table's own CSV button sits inside the desktop table, which a phone never sees;
  // this one exports every filtered user (not just the page shown) from either layout.
  const exportUsersCsv = () => {
    const cell = (v: string) => (/[",\r\n]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v);
    const lines = [
      ["Name", "Username", "Phone", "Role", "Branches", "Status"].join(","),
      ...filteredUsers.map((u) =>
        [u.name, u.username, u.phone ?? "", u.role.name, branchText(u), u.active ? "Active" : "Disabled"].map(cell).join(",")),
    ];
    const url = URL.createObjectURL(new Blob(["﻿" + lines.join("\r\n") + "\r\n"], { type: "text/csv;charset=utf-8" }));
    const a = document.createElement("a");
    a.href = url;
    a.download = `users-${new Date().toISOString().slice(0, 10)}.csv`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  };

  const filtersActive = query.trim() !== "" || statusFilter !== "all" || roleFilter !== "";
  const clearFilters = () => { setQuery(""); setStatusFilter("all"); setRoleFilter(""); };

  const permGroups = groupedPerms(allPerms)
    .map((g) => ({
      ...g,
      perms: g.perms.filter(([key, label]) => matchesWords(permQuery, key, label, g.heading)),
    }))
    .filter((g) => g.perms.length > 0);

  const toggleGroup = (keys: string[], on: boolean) =>
    setRform((f) => ({
      ...f,
      permissions: on
        ? [...new Set([...f.permissions, ...keys])]
        : f.permissions.filter((p) => !keys.includes(p)),
    }));

  return (
    <div className="mx-auto max-w-5xl space-y-2">
      <PageHeader
        title={<>Users & Roles</>}
        lead={
          <div className="flex max-w-full gap-1 overflow-x-auto rounded-lg bg-gray-100 p-0.5 dark:bg-night-800" role="tablist" aria-label="အသုံးပြုသူနှင့် အခန်းကဏ္ဍ">
            {([
              ["users", "အသုံးပြုသူများ", users.length],
              ["roles", "အခန်းကဏ္ဍများ", roles.length],
            ] as const).map(([t, label, count]) => (
              <button key={t} role="tab" aria-selected={tab === t} onClick={() => setTab(t)}
                className={cn("min-h-9 shrink-0 whitespace-nowrap rounded-md px-2.5 py-1 text-[13px] font-medium sm:px-3 sm:text-sm", tab === t ? "bg-white text-brand-700 shadow dark:bg-night-700 dark:text-brand-300" : "text-gray-500 dark:text-zinc-400")}>
                {label} <span className="tabular-nums text-xs text-gray-400">{count}</span>
              </button>
            ))}
          </div>
        }
      >
        {tab === "users" ? (
          <Button onClick={() => { setUform(emptyUser); setShowNewUser(true); }}><Plus size={16} className="mr-1 inline" />New user</Button>
        ) : (
          <Button onClick={() => setShowNewRole(true)}><Plus size={16} className="mr-1 inline" />New role</Button>
        )}
        {tab === "users" && filteredUsers.length > 0 && <Button size="sm" variant="secondary" className="min-h-9 shrink-0 px-2.5 py-1 text-xs" onClick={exportUsersCsv}>Export CSV</Button>}
      </PageHeader>

      <p className="text-xs text-gray-600 dark:text-zinc-300">
        အသုံးပြုသူ <b className="tabular-nums text-gray-900 dark:text-zinc-100">{users.length}</b> ဦး
        {" · "}အသုံးပြုနေ <b className="tabular-nums text-brand-700 dark:text-brand-300">{activeCount}</b>
        {" · "}ပိတ်ထား <b className="tabular-nums">{users.length - activeCount}</b>
        {" · "}အခန်းကဏ္ဍ <b className="tabular-nums text-gray-900 dark:text-zinc-100">{roles.length}</b> ခု
      </p>

      {tab === "users" ? (
        <>
          {users.length > 0 && (
            <div className="flex flex-wrap items-center gap-1.5">
              <div className="min-w-0 flex-1 basis-full sm:basis-auto">
                <Input type="search" aria-label="Search" placeholder="အမည်၊ username၊ ဖုန်း၊ အခန်းကဏ္ဍ ရှာရန်"
                  value={query} onChange={(e) => setQuery(e.target.value)} className={searchInputClass} />
              </div>
              <Select aria-label="အခန်းကဏ္ဍ စစ်ထုတ်ရန်" value={roleFilter} onChange={(e) => setRoleFilter(e.target.value)}
                className="min-h-9! max-w-44 px-2 py-0.5 text-[13px]">
                <option value="">အခန်းကဏ္ဍ အားလုံး</option>
                {roles.map((r) => <option key={r.id} value={r.id}>{roleLabel(r.name)}</option>)}
              </Select>
              <div className="-mx-1 flex max-w-full items-center gap-1 overflow-x-auto px-1 pb-0.5 sm:mx-0 sm:overflow-visible sm:px-0 sm:pb-0">
                {([
                  ["all", "အားလုံး", users.length],
                  ["active", "အသုံးပြုနေ", activeCount],
                  ["disabled", "ပိတ်ထား", users.length - activeCount],
                ] as const).map(([value, label, count]) => (
                  <button key={value} type="button" aria-pressed={statusFilter === value} onClick={() => setStatusFilter(value)}
                    className={cn("min-h-9 shrink-0 whitespace-nowrap rounded-full border px-3 text-xs font-medium",
                      statusFilter === value
                        ? "border-brand-600 bg-brand-600 text-white"
                        : "border-gray-200 text-gray-600 hover:bg-gray-50 dark:border-night-750 dark:text-zinc-300 dark:hover:bg-night-800")}>
                    {label} <span className="tabular-nums opacity-75">{count}</span>
                  </button>
                ))}
                {filtersActive && (
                  <Button size="sm" variant="ghost" className="min-h-9 shrink-0 whitespace-nowrap px-2 py-1 text-xs" onClick={clearFilters}>
                    စစ်ထားတာ ဖျက်မည်
                  </Button>
                )}
              </div>
            </div>
          )}

          {users.length === 0 ? (
            <Card>
              <Empty message="အသုံးပြုသူ မရှိသေးပါ။ ဝန်ထမ်းတွေ ဝင်သုံးနိုင်အောင် ပထမဆုံး အသုံးပြုသူ ထည့်ပါ။"
                actionLabel="New user" onAction={() => { setUform(emptyUser); setShowNewUser(true); }} />
            </Card>
          ) : filteredUsers.length === 0 ? (
            <Card>
              <Empty message="ရှာထားတဲ့ စာသားနဲ့ ကိုက်ညီတဲ့ အသုံးပြုသူ မတွေ့ပါ။"
                actionLabel="စစ်ထားတာ ဖျက်မည်" onAction={clearFilters} />
            </Card>
          ) : (
            <>
              {/* Phone: one card per user, so nothing scrolls sideways or gets clipped. */}
              <div className="space-y-2 sm:hidden">
                {pagedUsers.rows.map((u) => (
                  <div key={u.id} className="rounded-xl border border-gray-200 bg-white p-2.5 dark:border-night-750 dark:bg-night-850">
                    <div className={cn("flex items-start justify-between gap-2", !u.active && "opacity-60")}>
                      <div className="min-w-0">
                        <p className="truncate text-sm font-semibold">{u.name}</p>
                        <p className="truncate text-xs text-gray-500 dark:text-zinc-400">
                          <span className="tabular-nums">{u.username}{u.phone ? ` · ${u.phone}` : ""}</span>
                        </p>
                        <p className={cn("truncate text-xs", branchText(u) ? "text-gray-500 dark:text-zinc-400" : "font-medium text-amber-600 dark:text-amber-400")}>
                          {branchText(u) || "ဆိုင်ခွဲ မသတ်မှတ်ရသေး"}
                        </p>
                      </div>
                      {statusBadge(u)}
                    </div>
                    <div className="mt-2 flex flex-wrap items-center gap-1.5">
                      {roleSelect(u, "min-w-28 flex-1")}
                      {userActions(u, "shrink-0")}
                    </div>
                  </div>
                ))}
              </div>
              <div className="hidden sm:block">
                <Table csv={false} headers={["Name", "Username", "Role", "Branches", "Status", ""]}>
                  {pagedUsers.rows.map((u) => (
                    <tr key={u.id} className={cn(!u.active && "opacity-60")}>
                      <td className="px-2.5 py-1.5 font-medium">{u.name}</td>
                      <td className="px-2.5 py-1.5 text-xs tabular-nums">
                        {u.username}
                        {u.phone && <span className="block text-gray-500 dark:text-zinc-400">{u.phone}</span>}
                      </td>
                      <td className="px-2.5 py-1.5">{roleSelect(u, "max-w-48")}</td>
                      <td className={cn("px-2.5 py-1.5 text-xs", !branchText(u) && "font-medium text-amber-600 dark:text-amber-400")}>
                        {branchText(u) || "ဆိုင်ခွဲ မသတ်မှတ်ရသေး"}
                      </td>
                      <td className="min-w-28 whitespace-nowrap px-2.5 py-1.5">{statusBadge(u)}</td>
                      <td className="px-2.5 py-1.5">{userActions(u, "justify-end")}</td>
                    </tr>
                  ))}
                </Table>
              </div>
              <Pager paged={pagedUsers} />
            </>
          )}
        </>
      ) : (
        <>
          {roles.length > 0 && (
            <div className="flex flex-wrap items-center gap-1.5">
              <div className="min-w-0 flex-1 basis-full sm:max-w-sm sm:basis-auto">
                <Input type="search" aria-label="Search" placeholder="အခန်းကဏ္ဍအမည်၊ ခွင့်ပြုချက် ရှာရန်"
                  value={roleQuery} onChange={(e) => setRoleQuery(e.target.value)} className={searchInputClass} />
              </div>
              {roleQuery && (
                <Button size="sm" variant="ghost" className="min-h-9 px-2 py-1 text-xs" onClick={() => setRoleQuery("")}>
                  ရှာထားတာ ဖျက်မည်
                </Button>
              )}
            </div>
          )}
          {roles.length === 0 ? (
            <Card>
              <Empty message="အခန်းကဏ္ဍ မရှိသေးပါ။" actionLabel="New role" onAction={() => setShowNewRole(true)} />
            </Card>
          ) : filteredRoles.length === 0 ? (
            <Card>
              <Empty message="ရှာထားတဲ့ စာသားနဲ့ ကိုက်ညီတဲ့ အခန်းကဏ္ဍ မတွေ့ပါ။"
                actionLabel="ရှာထားတာ ဖျက်မည်" onAction={() => setRoleQuery("")} />
            </Card>
          ) : (
            <>
              <div className="grid gap-2 lg:grid-cols-2">
                {pagedRoles.rows.map((r) => {
                  const expanded = expandedRoles.includes(r.id);
                  const shown = expanded ? r.permissions : r.permissions.slice(0, 8);
                  return (
                    <Card key={r.id} className="p-3">
                      <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                        <h3 className="min-w-0 break-words text-sm font-semibold leading-snug">{roleLabel(r.name)}</h3>
                        <span className={cn("inline-flex shrink-0 items-center whitespace-nowrap rounded-full px-2 py-0.5 text-[11px] font-medium leading-tight [word-break:keep-all]",
                          r.isSystem
                            ? "bg-gray-100 text-gray-600 dark:bg-night-800 dark:text-zinc-300"
                            : "bg-brand-50 text-brand-700 dark:bg-brand-500/10 dark:text-brand-300")}>
                          {r.isSystem ? "စနစ်ပါ အခန်းကဏ္ဍ" : "ကိုယ်ပိုင် အခန်းကဏ္ဍ"}
                        </span>
                        <span className="ml-auto whitespace-nowrap text-xs text-gray-500 dark:text-zinc-400">
                          အသုံးပြုသူ <b className="tabular-nums">{r._count.users}</b> ဦး
                        </span>
                        {isOwner && !r.isSystem && (
                          <span className="flex shrink-0 gap-1">
                            <Button size="sm" variant="secondary" className="min-h-9 px-2 py-1 text-xs" onClick={() => openEditRole(r)}>ပြင်မည်</Button>
                            <Button size="sm" variant="ghost" className="min-h-9 px-2 py-1 text-xs text-red-600 dark:text-red-400"
                              disabled={r._count.users > 0} title={r._count.users > 0 ? "အသုံးပြုနေသူ ရှိသေးသည်" : undefined}
                              onClick={() => setConfirmDeleteRole(r)}>ဖျက်မည်</Button>
                          </span>
                        )}
                      </div>
                      {(r.description || ROLE_DESCRIPTION_GLOSS[r.name]) && (
                        <p className="mt-1 text-xs text-gray-500 dark:text-zinc-400">
                          {(r.description && ROLE_DESCRIPTION_GLOSS[r.description]) || r.description}
                        </p>
                      )}
                      <p className="mt-2 text-xs font-medium tabular-nums text-gray-600 dark:text-zinc-300">
                        ခွင့်ပြုချက် {r.permissions.length} ခု
                      </p>
                      {expanded ? (
                        <div className="mt-1 space-y-2">
                          {groupedPerms(r.permissions).map((g) => (
                            <div key={g.heading}>
                              <p className="text-[11px] font-semibold text-gray-500 dark:text-zinc-400">{g.heading}</p>
                              <div className="mt-0.5 flex flex-wrap gap-1">
                                {g.perms.map(([key, label]) => (
                                  <span key={key} title={key} className="max-w-full break-words rounded bg-gray-100 px-1.5 py-0.5 text-[11px] leading-snug text-gray-700 dark:bg-night-800 dark:text-zinc-200">{label}</span>
                                ))}
                              </div>
                            </div>
                          ))}
                        </div>
                      ) : (
                        <div className="mt-1 flex flex-wrap gap-1">
                          {shown.map((p) => (
                            <span key={p} title={p} className="max-w-full break-words rounded bg-gray-100 px-1.5 py-0.5 text-[11px] leading-snug text-gray-700 dark:bg-night-800 dark:text-zinc-200">{permLabel(p)}</span>
                          ))}
                        </div>
                      )}
                      {r.permissions.length > 8 && (
                        <button type="button"
                          onClick={() => setExpandedRoles((list) => expanded ? list.filter((id) => id !== r.id) : [...list, r.id])}
                          className="mt-1 flex min-h-9 items-center text-xs font-medium text-brand-600 hover:underline dark:text-brand-300">
                          {expanded ? "ခေါက်သိမ်းမည်" : `နောက်ထပ် ${r.permissions.length - 8} ခု ကြည့်မည်`}
                        </button>
                      )}
                    </Card>
                  );
                })}
              </div>
              <Pager paged={pagedRoles} />
            </>
          )}
        </>
      )}

      <Modal open={showNewUser} onClose={() => setShowNewUser(false)} title="New user"
        footer={<>
          <Button variant="secondary" onClick={() => setShowNewUser(false)}>Cancel</Button>
          <Button onClick={createUser} disabled={busy || !uform.name || !uform.username || uform.password.length < 8 || !uform.roleId}>Create user</Button>
        </>}>
        {userForm(false)}
      </Modal>

      <Modal open={!!editUser} onClose={() => setEditUser(null)} title={`${editUser?.name ?? ""} ကို ပြင်မည်`}
        footer={<>
          <Button variant="secondary" onClick={() => setEditUser(null)}>Cancel</Button>
          <Button onClick={saveUser} disabled={busy || !uform.name}>Save changes</Button>
        </>}>
        {userForm(true)}
      </Modal>

      <Modal open={showNewRole || !!editRole} onClose={() => { setShowNewRole(false); setEditRole(null); }} title={editRole ? "အခန်းကဏ္ဍ ပြင်မည်" : "New custom role"} wide
        footer={<>
          <Button variant="secondary" onClick={() => { setShowNewRole(false); setEditRole(null); }}>Cancel</Button>
          <Button onClick={createRole} disabled={busy || !rform.name || rform.permissions.length === 0}>{editRole ? "သိမ်းမည်" : "Create role"}</Button>
        </>}>
        <div className="space-y-3">
          <div className="grid gap-2.5 sm:grid-cols-2">
            <Input label="Role name" value={rform.name} onChange={(e) => setRform({ ...rform, name: e.target.value })} />
            <Input label="Description" value={rform.description} onChange={(e) => setRform({ ...rform, description: e.target.value })} />
          </div>
          <Select label="ရှိပြီးသား အခန်းကဏ္ဍကနေ ခွင့်ပြုချက်များ ကူးမည်" value=""
            onChange={(e) => {
              const from = roles.find((r) => r.id === e.target.value);
              if (from) setRform((f) => ({ ...f, permissions: [...from.permissions] }));
            }}>
            <option value="">ကူးစရာ ရွေးပါ (မဖြစ်မနေ မဟုတ်ပါ)…</option>
            {roles.map((r) => <option key={r.id} value={r.id}>{roleLabel(r.name)} — ခွင့်ပြုချက် {r.permissions.length} ခု</option>)}
          </Select>
          <div>
            <div className="mb-1.5 flex flex-wrap items-center gap-1.5">
              <span className="text-sm font-medium leading-snug">ခွင့်ပြုချက်များ — ရွေးထား <b className="tabular-nums">{rform.permissions.length}</b> / {allPerms.length} ခု</span>
              {rform.permissions.length > 0 && (
                <Button size="sm" variant="ghost" className="min-h-9 px-2 py-1 text-xs"
                  onClick={() => setRform({ ...rform, permissions: [] })}>ရွေးထားတာ အားလုံး ဖြုတ်မည်</Button>
              )}
              <div className="min-w-0 flex-1 basis-full sm:ml-auto sm:max-w-56 sm:basis-auto">
                <Input type="search" aria-label="Search" placeholder="ခွင့်ပြုချက် ရှာရန်"
                  value={permQuery} onChange={(e) => setPermQuery(e.target.value)} className={searchInputClass} />
              </div>
            </div>
            <div className="max-h-[50dvh] space-y-2.5 overflow-y-auto rounded-lg border border-gray-200 p-2.5 dark:border-night-750 sm:max-h-80">
              {permGroups.length === 0 && (
                <p className="py-3 text-center text-xs text-gray-500 dark:text-zinc-400">ရှာထားတဲ့ စာသားနဲ့ ကိုက်ညီတဲ့ ခွင့်ပြုချက် မတွေ့ပါ။</p>
              )}
              {permGroups.map((g) => {
                const keys = g.perms.map(([key]) => key);
                const picked = keys.filter((key) => rform.permissions.includes(key)).length;
                const allPicked = picked === keys.length;
                return (
                  <div key={g.heading}>
                    <div className="flex items-center gap-2">
                      <h4 className="text-xs font-semibold text-gray-700 dark:text-zinc-200">{g.heading}</h4>
                      <span className="text-[11px] tabular-nums text-gray-400">{picked}/{keys.length}</span>
                      <button type="button" onClick={() => toggleGroup(keys, !allPicked)}
                        className="ml-auto flex min-h-9 items-center px-1 text-xs font-medium text-brand-600 hover:underline dark:text-brand-300">
                        {allPicked ? "ဒီအုပ်စု ဖြုတ်မည်" : "ဒီအုပ်စု အားလုံးရွေးမည်"}
                      </button>
                    </div>
                    <div className="mt-1 grid grid-cols-1 gap-1.5 min-[420px]:grid-cols-2 sm:grid-cols-3">
                      {g.perms.map(([key, label]) => {
                        const checked = rform.permissions.includes(key);
                        return (
                          <label key={key} title={key}
                            className={cn("flex min-h-9 cursor-pointer items-center gap-2 rounded-lg border px-2 py-1.5 text-[13px] leading-snug",
                              checked ? "border-brand-300 bg-brand-50 dark:border-brand-500/30 dark:bg-brand-500/10" : "border-gray-200 dark:border-night-750")}>
                            <input
                              type="checkbox"
                              className="size-5 shrink-0 sm:size-4"
                              checked={checked}
                              onChange={(e) =>
                                setRform({
                                  ...rform,
                                  permissions: e.target.checked
                                    ? [...rform.permissions, key]
                                    : rform.permissions.filter((x) => x !== key),
                                })
                              }
                            />
                            <span className="min-w-0">
                              {label}
                              <span className="hidden text-[10px] text-gray-400 sm:block">{key}</span>
                            </span>
                          </label>
                        );
                      })}
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        </div>
      </Modal>

      <ConfirmDialog
        open={!!confirmDisable}
        onClose={() => setConfirmDisable(null)}
        onConfirm={() => { if (confirmDisable) toggleActive(confirmDisable); }}
        title="အသုံးပြုသူ ပိတ်မည်"
        message={confirmDisable && (
          <>
            <b>{confirmDisable.name}</b> ({confirmDisable.username}) ကို ပိတ်လိုက်ရင် ဒီအကောင့်နဲ့ ဝင်လို့ မရတော့ပါ။
            မှတ်တမ်းတွေ မပျက်ပါ — နောက်မှ ပြန်ဖွင့်ပေးလို့ ရပါတယ်။
          </>
        )}
        confirmLabel="ပိတ်မည်"
        danger
      />

      <ConfirmDialog
        open={!!pendingRole}
        onClose={() => setPendingRole(null)}
        onConfirm={() => { if (pendingRole) changeRole(pendingRole.user, pendingRole.roleId); }}
        title="အခန်းကဏ္ဍ ပြောင်းမည်"
        message={pendingRole && (
          <>
            <b>{pendingRole.user.name}</b> ၏ အခန်းကဏ္ဍကို {roleLabel(pendingRole.user.role.name)} ကနေ{" "}
            <b>{roleLabel(roles.find((r) => r.id === pendingRole.roleId)?.name ?? "")}</b> သို့ ပြောင်းမည်။
            ခွင့်ပြုချက်များ ချက်ချင်း ပြောင်းသွားပါမည်။
          </>
        )}
        confirmLabel="ပြောင်းမည်"
      />

      <ConfirmDialog
        open={!!confirmDeleteRole}
        onClose={() => setConfirmDeleteRole(null)}
        onConfirm={deleteRole}
        title="အခန်းကဏ္ဍ ဖျက်မည်"
        message={confirmDeleteRole && (
          <>
            <b>{confirmDeleteRole.name}</b> အခန်းကဏ္ဍကို ဖျက်မည်။ အသုံးပြုသူ မရှိသော
            ကိုယ်ပိုင် အခန်းကဏ္ဍကိုသာ ဖျက်နိုင်ပါသည်။
          </>
        )}
        confirmLabel="ဖျက်မည်"
        danger
      />
    </div>
  );
}
