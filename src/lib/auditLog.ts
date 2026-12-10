import type { Prisma } from '@prisma/client';
import { prisma } from './prisma.js';

export interface AppendAuditInput {
  actorId?: string | null;
  actorRole: string;
  action: string;
  entityType: string;
  entityId?: string | null;
  details?: Record<string, unknown>;
  ipAddress?: string | null;
}

/**
 * Append-only audit logger. Intentionally exposes only create + read operations;
 * no update or delete helpers exist for AuditLog.
 */
export async function appendAuditLog(
  input: AppendAuditInput,
  tx?: Prisma.TransactionClient
): Promise<void> {
  const client = tx ?? prisma;
  if (!client.auditLog?.create) return;

  await client.auditLog.create({
    data: {
      actorId: input.actorId ?? null,
      actorRole: input.actorRole,
      action: input.action,
      entityType: input.entityType,
      entityId: input.entityId ?? null,
      detailsJson: input.details ? JSON.stringify(input.details) : null,
      ipAddress: input.ipAddress ?? null,
    },
  });
}

export async function listAuditLogs(params: {
  page: number;
  limit: number;
  action?: string;
  entityType?: string;
}) {
  const { page, limit, action, entityType } = params;
  const where: Prisma.AuditLogWhereInput = {
    ...(action ? { action: { contains: action, mode: 'insensitive' } } : {}),
    ...(entityType ? { entityType: { equals: entityType, mode: 'insensitive' } } : {}),
  };

  const [items, total] = await Promise.all([
    prisma.auditLog.findMany({
      where,
      orderBy: { createdAt: 'desc' },
      skip: (page - 1) * limit,
      take: limit,
    }),
    prisma.auditLog.count({ where }),
  ]);

  return {
    data: items,
    total,
    page,
    limit,
    totalPages: Math.max(1, Math.ceil(total / limit)),
  };
}
