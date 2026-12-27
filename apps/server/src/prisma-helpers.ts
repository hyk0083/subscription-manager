import { Prisma } from "@prisma/client";

const subscriptionNodeKey = (subscriptionId: string, proxyNodeId: string) =>
  `${subscriptionId}\u0000${proxyNodeId}`;

export async function createSubscriptionNodesIfMissing(
  tx: Pick<Prisma.TransactionClient, "subscriptionNode">,
  data: Prisma.SubscriptionNodeCreateManyInput[],
) {
  const batchSize = 400;
  for (let start = 0; start < data.length; start += batchSize) {
    const unique = new Map<string, Prisma.SubscriptionNodeCreateManyInput>();
    for (const row of data.slice(start, start + batchSize)) {
      const key = subscriptionNodeKey(row.subscriptionId, row.proxyNodeId);
      if (!unique.has(key)) unique.set(key, row);
    }

    const batch = [...unique.values()];
    const existing = await tx.subscriptionNode.findMany({
      where: {
        subscriptionId: { in: [...new Set(batch.map((row) => row.subscriptionId))] },
        proxyNodeId: { in: [...new Set(batch.map((row) => row.proxyNodeId))] },
      },
      select: { subscriptionId: true, proxyNodeId: true },
    });
    const existingKeys = new Set(
      existing.map((row) => subscriptionNodeKey(row.subscriptionId, row.proxyNodeId)),
    );
    const missing = batch.filter(
      (row) => !existingKeys.has(subscriptionNodeKey(row.subscriptionId, row.proxyNodeId)),
    );
    if (missing.length) await tx.subscriptionNode.createMany({ data: missing });
  }
}
