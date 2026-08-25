export type UsageProgress = {
  percent: number;
  status: "success" | "normal" | "exception";
};

export const remainingTrafficBytes = (
  used?: string | null,
  total?: string | null,
): string | null => {
  try {
    const usedBytes = BigInt(used || "0");
    const totalBytes = BigInt(total || "0");
    if (totalBytes <= 0n) return null;
    return (totalBytes - usedBytes > 0n ? totalBytes - usedBytes : 0n).toString();
  } catch {
    return null;
  }
};

export const usageProgress = (
  used?: string | null,
  total?: string | null,
): UsageProgress | null => {
  try {
    const totalBytes = BigInt(total || "0");
    if (totalBytes <= 0n) return null;
    const remainingBytes = remainingTrafficBytes(used, total);
    if (!remainingBytes) return null;
    const percent = Number((BigInt(remainingBytes) * 100n) / totalBytes);
    const remaining = Math.max(0, Math.min(100, percent));
    return {
      percent: remaining,
      status: remaining > 30 ? "success" : remaining > 10 ? "normal" : "exception",
    };
  } catch {
    return null;
  }
};
