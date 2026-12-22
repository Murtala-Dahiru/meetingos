import { prisma } from "@/lib/server/db";

/**
 * Privacy-aware audit trail (Part 8). Events record action names, targets,
 * and outcomes — never message bodies, subject lines, or credential
 * material. Keep every call site inside this rule.
 */

export interface AuditInput {
  userId?: string | null;
  action: string;
  targetType?: string;
  targetId?: string;
  outcome?: "success" | "denied" | "error";
  metadata?: Record<string, unknown>;
  /** Set for organization-administrative events (shown in the org audit log). */
  organizationId?: string | null;
}

export async function writeAudit(input: AuditInput): Promise<void> {
  try {
    let metadata = "{}";
    if (input.metadata) {
      metadata = JSON.stringify(input.metadata).slice(0, 2000);
    }
    await prisma.auditEvent.create({
      data: {
        userId: input.userId ?? null,
        action: input.action,
        targetType: input.targetType ?? null,
        targetId: input.targetId ?? null,
        outcome: input.outcome ?? "success",
        metadata,
        organizationId: input.organizationId ?? null,
      },
    });
  } catch (error) {
    // Auditing must never break the user-facing operation; log server-side only.
    console.error("[audit] write failed", input.action, error instanceof Error ? error.message : error);
  }
}
