import { z } from "zod";
import { withAuth, json, parseBody, ApiError } from "@/lib/api";
import { prisma } from "@/lib/prisma";
import { ALL_PERMISSIONS } from "@/lib/permissions";
import { audit } from "@/lib/audit";
import { assertCanGrant, isOwner, rolePermissions } from "@/lib/roleGuard";

/** Editing and deleting a custom role. Creating one needs users.manage (see ../route.ts);
 *  changing a role people already hold is the Owner's call, and a system role (Owner, Admin,
 *  Cashier…) is never edited or deleted here. Nobody may put a permission they do not hold
 *  into a role, so an edit can never widen access past the editor's own. */

async function customRole(businessId: string, id: string) {
  const role = await prisma.role.findFirst({
    where: { id, businessId },
    include: { _count: { select: { users: true } } },
  });
  if (!role) throw new ApiError(404, "Role not found");
  if (role.isSystem) throw new ApiError(422, "စနစ်ပါ အခန်းကဏ္ဍကို ပြင်/ဖျက်၍ မရပါ");
  return role;
}

const schema = z.object({
  name: z.string().min(1),
  description: z.string().optional(),
  permissions: z.array(z.string()).min(1),
});

export const PATCH = withAuth("users.manage", async ({ req, user, params }) => {
  if (!isOwner(user)) throw new ApiError(403, "Only an Owner can edit a custom role");
  const body = await parseBody(req, schema);
  const invalid = body.permissions.filter((p) => !(ALL_PERMISSIONS as readonly string[]).includes(p));
  if (invalid.length) throw new ApiError(422, `Unknown permissions: ${invalid.join(", ")}`);
  assertCanGrant(user, body.permissions);
  const before = await customRole(user.businessId, params.id);

  const role = await prisma.$transaction(async (tx) => {
    const r = await tx.role.update({
      where: { id: before.id },
      data: {
        name: body.name,
        description: body.description,
        permissions: JSON.stringify(body.permissions),
      },
    });
    await audit(tx, {
      businessId: user.businessId, userId: user.id,
      action: "PERMISSION_CHANGE", module: "users", resourceType: "Role", resourceId: r.id,
      before: { name: before.name, permissions: rolePermissions(before) },
      after: { name: body.name, permissions: body.permissions },
    });
    return r;
  });
  return json({ ...role, permissions: JSON.parse(role.permissions) });
});

export const DELETE = withAuth("users.manage", async ({ user, params }) => {
  if (!isOwner(user)) throw new ApiError(403, "Only an Owner can delete a custom role");
  const role = await customRole(user.businessId, params.id);
  if (role._count.users > 0) {
    throw new ApiError(422, "ဤအခန်းကဏ္ဍကို အသုံးပြုနေသူ ရှိသေးသည် — အရင် အခြား အခန်းကဏ္ဍ ပြောင်းပေးပါ");
  }
  await prisma.$transaction(async (tx) => {
    await tx.role.delete({ where: { id: role.id } });
    await audit(tx, {
      businessId: user.businessId, userId: user.id,
      action: "PERMISSION_CHANGE", module: "users", resourceType: "Role", resourceId: role.id,
      before: { name: role.name, permissions: rolePermissions(role) },
    });
  });
  return json({ ok: true });
});
